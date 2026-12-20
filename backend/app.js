import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import QRCode from 'qrcode';
import { get, all, run, tx, log, isDuplicate, DATA_DIR } from './db.js';
import { readMenu, ReaderError } from './menu-reader.js';
import * as gateway from './gateway.js';
import * as plan from './plan.js';
import * as push from './push.js';

const FRONTEND = path.join(import.meta.dirname, '..', 'frontend');
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const PAY_WITHIN = 10 * MIN;
const MAX_ITEMS = 500, MAX_ROWS = 5000, MAX_PHOTO = 500_000, MAX_PHOTOS_TOTAL = 30_000_000;      // per shop, so one shop can't fill the database
const PHOTOS_PER_SHOP = 15, PHOTOS_PER_DAY = 200;      // each photo read costs money

// ---------- helpers ----------
class Fail extends Error {
  constructor(code, msg, extra) { super(msg); this.code = code; this.extra = extra; }
}
const fail = (code, msg, extra) => { throw new Fail(code, msg, extra); };

const str = (v, max, label, required = true) => {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';
  if (required && !s) fail(400, `${label} is required`);
  if (s.length > max) fail(400, `${label} is too long`);
  return s;
};
const phoneOf = (v, required = true) => {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!d && !required) return '';
  if (!/^[6-9]\d{9}$/.test(d)) fail(400, 'Enter a valid 10-digit mobile number');
  return d;
};
const upiOf = v => {
  const s = str(v, 100, 'UPI ID', false);
  if (s && !/^[\w.\-]{2,}@[A-Za-z][A-Za-z0-9.\-]+$/.test(s)) fail(400, 'That UPI ID does not look right. Example: shopname@okaxis');
  return s;
};
const timeOf = (v, label) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fail(400, `${label} time is not valid`));
const COMMON = new Set(('password password1 password123 pass1234 passw0rd 12345678 123456789 1234567890 0123456789 87654321 98765432 9876543210 qwertyuiop qwerty123 qwerty12 '
  + 'asdfghjkl 1q2w3e4r abcd1234 abc12345 abcdefgh aa123456 admin123 admin1234 welcome1 welcome123 test1234 iloveyou sunshine princess football india123 krishna123 billit123').split(' '));
const passOf = (v, phone) => {
  if (typeof v !== 'string' || v.length < 8 || v.length > 100) fail(400, 'Password must be 8 to 100 characters');
  if (COMMON.has(v.toLowerCase()) || /^(.)\1+$/.test(v) || v.replace(/\D/g, '').includes(phone)) fail(400, 'That password is too easy to guess. Do not use your mobile number or a common password.');
  return v;
};
const idOf = v => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0; };
const jpeg = (data, max) => {
  const buf = Buffer.from(String(data || '').replace(/^data:image\/jpeg;base64,/, ''), 'base64');
  return buf.length > 100 && buf.length <= max && buf.readUIntBE(0, 3) === 0xffd8ff ? buf : fail(400, 'That photo could not be used');
};

const rand = n => crypto.randomBytes(n).toString('base64url');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = promisify(crypto.scrypt);
async function hashPass(p) {
  const salt = rand(12);
  return `${salt}:${(await scrypt(p, salt, 32)).toString('hex')}`;
}
const NOBODY = `x:${'0'.repeat(64)}`;      // checked when a number has no shop, so both cases take equally long
async function checkPass(p, stored) {
  const [salt, hex] = stored.split(':');
  return crypto.timingSafeEqual(await scrypt(String(p ?? '').slice(0, 200), salt, 32), Buffer.from(hex, 'hex'));
}

// India time, whatever timezone the server runs in.
const istDay = ms => new Date(ms + 5.5 * HOUR).toISOString().slice(0, 10);
const istTime = ms => new Date(ms + 5.5 * HOUR).toISOString().slice(11, 16);
const dayStart = day => Date.parse(`${day}T00:00:00+05:30`);

const behindProxy = process.env.TRUST_PROXY || process.env.VERCEL;
// One IPv6 customer owns billions of addresses, so those are counted by network (the first four groups).
function network(ip) {
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (v4 || !ip.includes(':')) return v4 ? v4[1] : ip;
  const [a, b] = ip.toLowerCase().split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [];
  const all = b === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':');
}
const clientIp = req => network((behindProxy && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket?.remoteAddress || '');

// Turns away a flood from one network before it reaches the database. High, because a whole shop can share one Wi-Fi.
const PER_MINUTE = 1500, CHANGES_PER_MINUTE = 300;
let hits = new Map(), minuteEnds = 0;
function floodGuard(req) {
  const now = Date.now();
  if (now > minuteEnds || hits.size > 50_000) { hits = new Map(); minuteEnds = now + MIN; }
  const add = (key, max) => { const n = (hits.get(key) || 0) + 1; hits.set(key, n); if (n > max) fail(429, 'Too many requests. Please wait a minute.'); };
  const ip = clientIp(req);
  add(ip, PER_MINUTE);
  if (req.method !== 'GET' && req.method !== 'HEAD') add('w' + ip, CHANGES_PER_MINUTE);
}
const isHttps = req => process.env.BASE_URL?.startsWith('https:') || req.headers['x-forwarded-proto'] === 'https';
const origin = req => process.env.BASE_URL?.replace(/\/+$/, '') || `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;

// Counted in the database, so it holds when several copies of the app are running.
async function limit(key, max, windowMs, msg = 'Too many attempts. Please wait a few minutes.') {
  const now = Date.now();
  const { n } = await get(`INSERT INTO limits VALUES (?,1,?) ON CONFLICT (key) DO UPDATE SET
    n = CASE WHEN limits.reset_at <= ? THEN 1 ELSE limits.n + 1 END,
    reset_at = CASE WHEN limits.reset_at <= ? THEN excluded.reset_at ELSE limits.reset_at END RETURNING n`, sha(key), now + windowMs, now, now);
  if (Math.random() < 0.02) {      // now and then, clear out old rows
    await run('DELETE FROM limits WHERE reset_at<?', now);
    await run('DELETE FROM sessions WHERE expires<?', now);
  }
  if (n > max) fail(429, msg);
}
const count = async (shopId, key) =>
  (await get('INSERT INTO counters VALUES (?,?,1) ON CONFLICT (shop_id, key) DO UPDATE SET n = counters.n + 1 RETURNING n', shopId, key)).n;

// ---------- sessions ----------
const cookie = (req, name) => req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
function setCookie(ctx, kind, value, ttl) {
  ctx.res.setHeader('Set-Cookie', `billit_${kind}=${value}; Path=/; HttpOnly; SameSite=${kind === 'admin' ? 'Strict' : 'Lax'}; Max-Age=${Math.floor(ttl / 1000)}${isHttps(ctx.req) ? '; Secure' : ''}`);
}
const OWNER_LOGIN = 60 * DAY;
async function startSession(ctx, kind, shopId) {
  const t = rand(32), ttl = kind === 'admin' ? 12 * HOUR : OWNER_LOGIN;
  await run('INSERT INTO sessions VALUES (?,?,?,?)', sha(t), kind, shopId, Date.now() + ttl);
  setCookie(ctx, kind, t, ttl);
}
// A shop in use stays logged in. Otherwise its alerts would stop after 60 days without anyone noticing.
async function keepLogin(ctx) {
  const t = cookie(ctx.req, 'billit_owner'), now = Date.now();
  if (await get("UPDATE sessions SET expires=? WHERE hash=? AND kind='owner' AND expires>? AND expires<? RETURNING hash", now + OWNER_LOGIN, sha(t), now, now + OWNER_LOGIN - DAY)) setCookie(ctx, 'owner', t, OWNER_LOGIN);
}
async function endSession(ctx, kind) {
  const t = cookie(ctx.req, 'billit_' + kind);
  if (t) await run('DELETE FROM sessions WHERE hash=?', sha(t));
  setCookie(ctx, kind, '', 0);
  return { ok: true };
}
async function owner(ctx) {
  const t = cookie(ctx.req, 'billit_owner');
  const shop = t && await get(`SELECT shops.* FROM sessions JOIN shops ON shops.id=sessions.shop_id WHERE hash=? AND kind='owner' AND expires>?`, sha(t), Date.now());
  return shop || fail(401, 'Please log in');
}
async function admin(ctx) {
  const t = cookie(ctx.req, 'billit_admin');
  const s = t && await get(`SELECT hash FROM sessions WHERE hash=? AND kind='admin' AND expires>?`, sha(t), Date.now());
  return s || fail(401, 'Please log in');
}
function adminPassword() {
  const set = process.env.ADMIN_PASSWORD;
  if (set && set.length < 12) fail(503, 'Admin login is off. ADMIN_PASSWORD must be at least 12 characters');
  if (set) return set;
  if (process.env.DATABASE_URL) fail(503, 'Admin login is off until ADMIN_PASSWORD is set');
  const f = path.join(DATA_DIR, 'admin-password.txt');
  if (!fs.existsSync(f)) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(f, rand(12)); }
  return fs.readFileSync(f, 'utf8').trim();
}

// ---------- what each side is allowed to see ----------
const isTest = s => s.gateway_key.startsWith('rzp_test_');
const canPay = s => !!(s.gateway_key || s.upi_id);
const ownerShop = s => ({
  name: s.name, ownerName: s.owner_name, phone: s.phone, slug: s.slug, address: s.address, upiId: s.upi_id, upiName: s.upi_name,
  gstin: s.gstin, fssai: s.fssai, opens: s.opens, closes: s.closes, paused: !!s.paused, blocked: !!s.blocked,
  gateway: s.gateway_key ? { key: s.gateway_key, test: isTest(s), error: !!s.gateway_error } : null,
});
const isOpen = s => { const t = istTime(Date.now()); return t >= s.opens && t < s.closes; };
const publicShop = (s, locked) => ({
  name: s.name, slug: s.slug, address: s.address, phone: s.phone, opens: s.opens, closes: s.closes,
  open: isOpen(s), paused: !!s.paused || !!s.blocked || !!locked, upi: canPay(s),
});
const itemOut = i => ({
  id: i.id, category: i.category, name: i.name, description: i.description, diet: i.diet, variants: JSON.parse(i.variants),
  photo: i.photo && `/uploads/${i.photo}`, leadHours: i.lead_hours, allowNote: !!i.allow_note, available: !!i.available,
});
const orderOut = o => ({
  pid: o.pid, token: o.token, name: o.name, phone: o.phone, lines: JSON.parse(o.lines), total: o.total, payMethod: o.pay_method,
  status: o.status, pickupAt: o.pickup_at, utr: o.utr, claimed: !!o.claimed_at, paidAt: o.paid_at, seen: !!o.seen, verified: !!o.gateway_payment,
  createdAt: o.created_at, updatedAt: o.updated_at,
});
const menuOf = async shopId => (await all('SELECT * FROM items WHERE shop_id=? AND deleted=0 ORDER BY id', shopId)).map(itemOut);
const shopBySlug = async slug => (await get('SELECT * FROM shops WHERE slug=?', slug)) || fail(404, 'Shop not found');
const shopById = id => get('SELECT * FROM shops WHERE id=?', id);

// Unpaid orders expire, unless the customer says they have paid.
const expire = shopId => run(`UPDATE orders SET status='expired', updated_at=? WHERE shop_id=? AND status='new' AND claimed_at IS NULL AND created_at<?`,
  Date.now(), shopId, Date.now() - PAY_WITHIN);
async function orderByPid(pid) {
  const find = async () => (await get('SELECT * FROM orders WHERE pid=?', pid)) || fail(404, 'Order not found');
  const o = await find();
  if (o.status !== 'new' || o.claimed_at || o.created_at >= Date.now() - PAY_WITHIN) return o;
  await expire(o.shop_id);
  return find();
}

// ---------- what shops pay for Billit ----------
// The team's own Razorpay account. Until it is set up nobody can pay, so nobody is locked out.
const billitKeys = () => (process.env.BILLIT_RAZORPAY_KEY_ID && process.env.BILLIT_RAZORPAY_KEY_SECRET
  ? { id: process.env.BILLIT_RAZORPAY_KEY_ID.trim(), secret: process.env.BILLIT_RAZORPAY_KEY_SECRET.trim() } : null);
const isLocked = s => !!billitKeys() && plan.timeIsUp(s);
const ENDED = 'Your Billit plan has ended. Pay to open your shop again.';
async function openOwner(ctx) {
  const s = await owner(ctx);
  if (isLocked(s)) fail(402, ENDED, { locked: true });
  return s;
}
const planOf = s => ({ until: plan.paidUntil(s), free: !s.paid_until, left: plan.daysLeft(s), soon: !!billitKeys() && plan.daysLeft(s) <= plan.WARN_DAYS, locked: isLocked(s), price: plan.PRICE });
// A new period starts when the old one ends, or today if it has already ended.
async function extend(id, months) {
  const s = await get('SELECT * FROM shops WHERE id=? FOR UPDATE', id);
  await run('UPDATE shops SET paid_until=? WHERE id=?', plan.addMonths(Math.max(plan.paidUntil(s), Date.now()), months), id);
}
// Asks Razorpay about payments this shop has started. Returns true if one has gone through. Nothing the browser says is trusted.
async function checkPlan(shopId, gap) {
  const keys = billitKeys(), now = Date.now();
  if (!keys) return false;
  const rows = await all("SELECT * FROM plan_payments WHERE shop_id=? AND gateway_payment='' AND created_at>? AND checked_at<? ORDER BY id DESC LIMIT 5", shopId, now - 4 * DAY, now - gap);
  const paid = await Promise.all(rows.map(async p => {
    await run('UPDATE plan_payments SET checked_at=? WHERE id=?', now, p.id);
    try {
      const payment = await gateway.findPayment(keys, p.gateway_order, p.amount);
      if (!payment) return false;
      return await tx(async () => {
        // Only the first answer counts, so a payment can never add its months twice.
        if (!await get("UPDATE plan_payments SET gateway_payment=?, paid_at=? WHERE id=? AND gateway_payment='' RETURNING id", payment, now, p.id)) return true;
        await extend(shopId, p.months);
        await log('owner', shopId, 'plan_paid', `${p.months} month${p.months > 1 ? 's' : ''}, ₹${p.amount / 100}`);
        return true;
      });
    } catch (e) { if (!(e instanceof gateway.GatewayError)) throw e; console.error('Plan payment check:', e.message); return false; }
  }));
  return paid.includes(true);
}

// ---------- automatic payments ----------
async function keysOf(s) {
  const g = await get('SELECT secret FROM gateways WHERE shop_id=?', s.id);
  return g && { id: s.gateway_key, secret: gateway.unlock(g.secret, s.id) };
}
// Remembers when Razorpay refuses a shop's keys, so the owner is told.
async function withKeys(s, fn) {
  const keys = await keysOf(s);
  if (!keys) throw new gateway.GatewayError(503, 'The saved keys are missing');
  try {
    const out = await fn(keys);
    if (s.gateway_error) await run('UPDATE shops SET gateway_error=0 WHERE id=? AND gateway_key=?', s.id, s.gateway_key);
    return out;
  } catch (e) {
    if (e.status === 401 && !s.gateway_error) await run('UPDATE shops SET gateway_error=1 WHERE id=? AND gateway_key=?', s.id, s.gateway_key);
    throw e;
  }
}
const UNSETTLED = ['new', 'expired', 'cancelled'];
const awaiting = (o, s) => !!(s.gateway_key && o.gateway_order && !o.gateway_payment && UNSETTLED.includes(o.status));
// Asks Razorpay whether an order is paid. This is the only way an order is marked paid automatically:
// nothing the customer's browser or a webhook says is trusted by itself.
async function settle(o, s) {
  const payment = await withKeys(s, keys => gateway.findPayment(keys, o.gateway_order, o.total));
  if (!payment) return false;
  const now = Date.now();
  // Also when the order had expired or was cancelled: the money has arrived, so the shop must see it. Only once, so staff can still undo.
  const done = await get(`UPDATE orders SET status='paid', paid_at=?, claimed_at=COALESCE(claimed_at, ?), seen=0, gateway_payment=?, updated_at=?
    WHERE id=? AND gateway_payment='' AND status IN ('new','expired','cancelled') RETURNING id`, now, now, payment, now, o.id);
  if (done) await push.alertShop(s.id);
  return !!done;
}
// Pages ask often, so each order is looked up at Razorpay at most once in every `gap`.
async function check(o, s, gap) {
  if (!awaiting(o, s)) return false;
  const now = Date.now();
  if (!await get('UPDATE orders SET gateway_checked=? WHERE id=? AND gateway_checked<? RETURNING id', now, o.id, now - gap)) return false;
  try { return await settle(o, s); }
  catch (e) { if (!(e instanceof gateway.GatewayError)) throw e; console.error(`Payment check for shop ${s.id}:`, e.message); return false; }
}
const gapFor = o => Math.max(8000, Math.round((Date.now() - o.created_at) / 10));      // less and less often as an order gets older
// Finds payments even if the customer closed the page and the webhook never came.
async function checkPending(s) {
  if (!s.gateway_key) return;
  const now = Date.now();
  const rows = await all(`SELECT * FROM orders WHERE shop_id=? AND gateway_order<>'' AND gateway_payment='' AND status IN ('new','expired','cancelled')
    AND created_at>? ORDER BY gateway_checked LIMIT 20`, s.id, now - 6 * HOUR);
  await Promise.all(rows.filter(o => o.gateway_checked < now - gapFor(o)).slice(0, 4).map(o => check(o, s, gapFor(o))));
}

// Which status changes staff can make. The backward ones are for Undo.
const NEXT = {
  new: ['paid', 'cancelled'], expired: ['paid'], cancelled: ['paid', 'new'],
  paid: ['preparing', 'ready', 'new', 'refunded'], preparing: ['ready', 'paid', 'refunded'],
  ready: ['collected', 'preparing', 'paid', 'not_collected', 'refunded'], collected: ['ready', 'refunded'],
  not_collected: ['ready', 'collected', 'refunded'], refunded: ['paid'],
};
const SALE = `('paid','preparing','ready','collected','not_collected')`;

function itemInput(b) {
  const variants = (Array.isArray(b.variants) ? b.variants : []).slice(0, 12).map(v => {
    const price = Math.round(Number(v?.price) * 100);
    if (!Number.isFinite(price) || price < 100 || price > 10_000_000) fail(400, 'Each price must be between ₹1 and ₹1,00,000');
    return { label: str(v.label, 30, 'Size', false), price };
  });
  if (!variants.length) fail(400, 'Add at least one price');
  const names = new Set(variants.map(v => v.label.toLowerCase()));
  if (variants.length > 1 && (names.has('') || names.size < variants.length)) fail(400, 'Give each size a different name, like 500 g and 1 kg');
  const lead = Math.round(Number(b.leadHours) || 0);
  if (lead < 0 || lead > 336) fail(400, 'Notice needed must be 0 to 336 hours');
  return [
    str(b.category, 40, 'Category'), str(b.name, 80, 'Item name'), str(b.description, 200, 'Description', false),
    ['egg', 'eggless'].includes(b.diet) ? b.diet : '', JSON.stringify(variants), lead, b.allowNote ? 1 : 0,
  ];
}
const myItem = async ctx => {
  const s = await openOwner(ctx);
  return (await get('SELECT * FROM items WHERE id=? AND shop_id=? AND deleted=0', idOf(ctx.params.id), s.id)) || fail(404, 'Item not found');
};
const addItem = async (shopId, b) => (await get(`INSERT INTO items (category,name,description,diet,variants,lead_hours,allow_note,shop_id,created_at)
  VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`, ...itemInput(b), shopId, Date.now())).id;

async function roomFor(shopId, extra) {
  const { live, every } = await get('SELECT COUNT(*) FILTER (WHERE deleted=0) AS live, COUNT(*) AS every FROM items WHERE shop_id=?', shopId);
  if (live + extra > MAX_ITEMS || every + extra > MAX_ROWS) fail(409, `A menu can have up to ${MAX_ITEMS} items. Delete some first.`);
}

// When an order with items that need notice will be ready: after the notice, and while the shop is open.
function readyTime(shop, hours, now) {
  const t = Math.ceil((now + hours * HOUR) / (15 * MIN)) * 15 * MIN, day = dayStart(istDay(t)), [h, m] = shop.opens.split(':');
  const opening = day + h * HOUR + m * MIN;
  return istTime(t) > shop.closes ? opening + DAY : Math.max(t, opening);
}

async function placeOrder(ctx, shop) {
  const b = ctx.body, now = Date.now(), staff = !!b.staff;
  if (staff && (await owner(ctx)).id !== shop.id) fail(403, 'Not your shop');

  // Same key means a double tap, or a retry after a bad connection: return the first order.
  const clientKey = str(b.clientKey, 60, 'Order key');
  const existing = () => get('SELECT pid, token FROM orders WHERE shop_id=? AND client_key=?', shop.id, clientKey);
  const dup = await existing();
  if (dup) return dup;

  if (shop.blocked) fail(403, 'This shop is not taking orders');
  if (isLocked(shop)) fail(...(staff ? [402, ENDED] : [409, 'This shop is not taking online orders right now. Please order at the counter.', { menuChanged: true }]));
  if (shop.paused && !staff) fail(409, 'The shop has paused new orders. Please try again in a little while.', { menuChanged: true });
  if (!staff && !isOpen(shop)) fail(409, 'The shop is closed right now, so it is not taking orders.', { menuChanged: true });
  const name = str(b.name, 40, 'Name');
  // Customers pay by UPI before the shop sees the order. Only staff can enter cash sales.
  const payMethod = staff && b.payMethod === 'cash' ? 'cash' : 'upi';
  if (!staff && !canPay(shop)) fail(409, 'This shop is not taking online orders yet. Please order at the counter.');
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) fail(400, 'Your cart is empty');

  // Prices always come from our menu, never from the customer's browser.
  const menu = new Map((await all('SELECT * FROM items WHERE shop_id=?', shop.id)).map(i => [i.id, i]));
  let total = 0, lead = 0;
  const lines = b.items.map(l => {
    const row = menu.get(Number(l?.id)), item = row && itemOut(row);
    const v = item?.variants.find(x => x.label === (l.variant ?? ''));
    if (!v || row.deleted || !item.available) fail(409, `${item?.name || 'An item'} is no longer available. Please check your cart.`, { menuChanged: true });
    const qty = Number(l.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) fail(400, 'Quantity must be 1 to 50');
    total += v.price * qty;
    lead = Math.max(lead, item.leadHours);
    return { id: item.id, name: item.name, category: item.category, variant: v.label, price: v.price, qty, note: item.allowNote ? str(l.note, 150, 'Note', false) : '' };
  });
  if (b.expectedTotal !== total) fail(409, 'A price has changed. Please check your cart and try again.', { menuChanged: true });

  // Customers are never asked for a time. Staff can book an order for another day.
  let pickupAt = null;
  if (!staff) pickupAt = lead ? readyTime(shop, lead, now) : null;
  else if (b.pickupAt) {
    pickupAt = Math.round(Number(b.pickupAt));
    if (!Number.isFinite(pickupAt) || pickupAt < now - 5 * MIN || pickupAt > now + 60 * DAY) fail(400, 'Choose a pickup time within the next 60 days');
    const t = istTime(pickupAt);
    if (t < shop.opens || t > shop.closes) fail(400, `Pickup must be between ${shop.opens} and ${shop.closes}`);
  }
  const phone = staff ? phoneOf(b.phone, false) : '';
  const device = staff ? '' : str(b.device, 60, 'Device');
  if (!staff) {
    await expire(shop.id);
    await limit(`order:${shop.id}:${clientIp(ctx.req)}`, 60, 10 * MIN, 'Too many orders from this network. Please order at the counter.');
  }

  try {
    return await tx(async () => {
      // Orders for another day get A-numbers that never restart, so they can't clash with that day's tokens.
      // Taking a number also makes other orders for this shop wait, so the checks below can't be raced.
      const advance = pickupAt && istDay(pickupAt) !== istDay(now);
      const token = (advance ? 'A' : '') + await count(shop.id, advance ? 'ADV' : istDay(now)), pid = rand(12);
      if (!staff) {
        const open = await get(`SELECT COUNT(*) AS n FROM orders WHERE shop_id=? AND device=? AND status='new' AND client_key<>?`, shop.id, device, clientKey);
        if (open.n >= 3) fail(429, 'You already have 3 unpaid orders. Please pay or cancel one first.');
      }
      await run(`INSERT INTO orders (pid,client_key,shop_id,token,name,phone,device,lines,total,pay_method,status,pickup_at,paid_at,seen,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        pid, clientKey, shop.id, token, name, phone, device, JSON.stringify(lines), total, payMethod,
        staff ? 'paid' : 'new', pickupAt, staff ? now : null, staff ? 1 : 0, now, now);
      return { pid, token };
    });
  } catch (e) {
    // The same order arrived twice at the same moment. The number it took was given back.
    if (isDuplicate(e)) return (await existing()) || fail(409, 'Please try again');
    throw e;
  }
}

async function reportFor(shop, day, span) {
  const end = dayStart(day) + DAY, start = end - span * DAY;
  // Compare like with like: today so far against the same part of the same day last week.
  const cut = Math.min(end, Math.max(start, Date.now()));
  const back = Math.max(span, 7) * DAY;
  const sum = 'SELECT COALESCE(SUM(total),0)::bigint AS total, COUNT(*) AS n FROM orders WHERE shop_id=? AND paid_at>=? AND paid_at<? AND status';
  const inRange = `shop_id=? AND paid_at>=? AND paid_at<? AND status IN ${SALE}`;
  const [rows, prev, refunds, before] = await Promise.all([
    all(`SELECT * FROM orders WHERE ${inRange}`, shop.id, start, end),
    get(`${sum} IN ${SALE}`, shop.id, start - back, cut - back),
    get(`${sum}='refunded'`, shop.id, start, end),
    all(`SELECT DISTINCT device FROM orders WHERE shop_id=? AND paid_at<? AND status IN ${SALE} AND device IN (SELECT device FROM orders WHERE ${inRange} AND device<>'')`,
      shop.id, start, shop.id, start, end),
  ]);

  const items = new Map(), cats = new Map(), hours = Array(24).fill(0), pay = { upi: 0, cash: 0 }, devices = new Set();
  const add = (map, key, l) => {
    if (!map.has(key)) map.set(key, { name: key, qty: 0, total: 0 });
    const row = map.get(key);
    row.qty += l.qty;
    row.total += l.qty * l.price;
  };
  let total = 0;
  for (const o of rows) {
    total += o.total;
    pay[o.pay_method] += o.total;
    hours[Number(istTime(o.paid_at).slice(0, 2))]++;
    if (o.device) devices.add(o.device);
    for (const l of JSON.parse(o.lines)) { add(items, l.name, l); add(cats, l.category, l); }
  }
  const rank = m => [...m.values()].sort((a, b) => b.total - a.total);
  const topItems = rank(items), categories = rank(cats), tips = [];
  if (rows.length >= 5) {
    const h = hours.indexOf(Math.max(...hours));
    const clock = x => `${x % 12 || 12} ${x % 24 < 12 ? 'am' : 'pm'}`;
    tips.push(`${topItems[0].name} made ${Math.round(topItems[0].total / total * 100)}% of sales.`);
    tips.push(`Your busiest time was ${clock(h)} to ${clock(h + 1)}, with ${hours[h]} orders.`);
    if (prev.n >= 5) {
      const c = Math.round((total / prev.total - 1) * 100), than = span === 1 ? 'the same day last week' : 'the period before';
      tips.push(c === 0 ? `Sales are level with ${than}.` : `Sales are ${c > 0 ? 'up' : 'down'} ${Math.abs(c)}% on ${than}.`);
    }
  }
  return {
    day, span, total, orders: rows.length, average: rows.length ? Math.round(total / rows.length) : 0, refunds, pay, hours,
    topItems, categories, customers: { fresh: devices.size - before.length, returning: before.length }, tips,
  };
}

async function svg(ctx, text) {
  const out = await QRCode.toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
  ctx.res.setHeader('Content-Type', 'image/svg+xml');
  ctx.res.setHeader('Cache-Control', 'no-store');
  ctx.res.end(out);
}

// ---------- routes: shop owner ----------
const OK = { ok: true };
const routes = [];
const SMALL = 64_000;      // most bytes a request may send. Routes that need more say so, and then only for logged-in owners.
const on = (method, pattern, fn, max = SMALL) => routes.push([method, new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[\\w-]+)') + '$'), fn, max]);

on('POST', '/api/register', async ctx => {
  const b = ctx.body;
  await limit('reg:' + clientIp(ctx.req), 5, HOUR);
  const name = str(b.name, 60, 'Shop name'), ownerName = str(b.ownerName, 60, 'Your name');
  const phone = phoneOf(b.phone), upi = upiOf(b.upiId), address = str(b.address, 200, 'Address', false);
  passOf(b.password, phone);
  await limit('reg:all', 200, DAY, 'Too many new shops today. Please try again tomorrow.');
  const pass = await hashPass(b.password);
  const taken = 'This number already has a shop. Please log in.';
  if (await get('SELECT id FROM shops WHERE phone=?', phone)) fail(409, taken);
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'shop';
  let id;
  try {
    ({ id } = await get('INSERT INTO shops (slug,name,owner_name,phone,pass,address,upi_id,upi_name,created_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
      `${base}-${crypto.randomInt(10000, 100000)}`, name, ownerName, phone, pass, address, upi, name, Date.now()));
  } catch (e) { throw isDuplicate(e) ? new Fail(409, taken) : e; }
  await log('owner', id, 'registered', name);
  await startSession(ctx, 'owner', id);
  return OK;
});
on('POST', '/api/login', async ctx => {
  const phone = phoneOf(ctx.body.phone);
  // A shop's number is public, so a stranger's wrong guesses must not easily lock the real owner out.
  await limit(`login:${phone}:${clientIp(ctx.req)}`, 10, 15 * MIN);
  await limit('loginip:' + clientIp(ctx.req), 50, 15 * MIN);
  await limit('login:' + phone, 100, 15 * MIN);
  const shop = await get('SELECT * FROM shops WHERE phone=?', phone);
  if (!await checkPass(ctx.body.password, shop?.pass || NOBODY) || !shop) fail(401, 'Wrong mobile number or password');
  await startSession(ctx, 'owner', shop.id);
  return OK;
});
on('POST', '/api/logout', ctx => endSession(ctx, 'owner'));
on('POST', '/api/password', async ctx => {
  const s = await owner(ctx);
  await limit('pw:' + s.id, 10, 15 * MIN);
  if (!await checkPass(ctx.body.current, s.pass)) fail(403, 'Current password is wrong');
  await run('UPDATE shops SET pass=? WHERE id=?', await hashPass(passOf(ctx.body.next, s.phone)), s.id);
  await run('DELETE FROM sessions WHERE shop_id=?', s.id);
  await startSession(ctx, 'owner', s.id);
  return OK;
});
on('GET', '/api/me', async ctx => {
  let s = await owner(ctx);
  await keepLogin(ctx);
  const base = origin(ctx.req);
  if (await checkPlan(s.id, 5000)) s = await shopById(s.id);      // someone may have paid and closed the page
  return { shop: ownerShop(s), plan: planOf(s), menu: await menuOf(s.id), alertKey: await push.publicKey(), shopUrl: `${base}/s/${s.slug}`, boardUrl: `${base}/board/${s.slug}` };
});
on('POST', '/api/pause', async ctx => { await run('UPDATE shops SET paused=? WHERE id=?', ctx.body.paused ? 1 : 0, (await owner(ctx)).id); return OK; });
on('PUT', '/api/shop', async ctx => {
  const s = await owner(ctx), b = ctx.body;
  const opens = timeOf(b.opens, 'Opening'), closes = timeOf(b.closes, 'Closing');
  if (opens >= closes) fail(400, 'Closing time must be after opening time');
  const upi = upiOf(b.upiId);
  if (upi !== s.upi_id) {
    await limit('pw:' + s.id, 10, 15 * MIN);
    if (!await checkPass(b.password, s.pass)) fail(403, 'Enter your password to change the UPI ID');
  }
  await run('UPDATE shops SET name=?,address=?,gstin=?,fssai=?,opens=?,closes=?,upi_id=?,upi_name=? WHERE id=?',
    str(b.name, 60, 'Shop name'), str(b.address, 200, 'Address', false), str(b.gstin, 20, 'GSTIN', false), str(b.fssai, 20, 'FSSAI number', false),
    opens, closes, upi, str(b.upiName, 60, 'Name on UPI account', false), s.id);
  if (upi !== s.upi_id) await log('owner', s.id, 'upi_changed', `${s.upi_id || '(none)'} → ${upi || '(none)'}`);
  return OK;
});

// ---------- new-order alerts on the shop's phones ----------
const MAX_PHONES = 10;
const sessionOf = ctx => sha(cookie(ctx.req, 'billit_owner'));
// What a phone shows when it is woken. Also used for a test, when there is nothing new.
on('GET', '/api/alerts', async ctx => {
  const s = await owner(ctx);
  await keepLogin(ctx);
  const rows = await all("SELECT * FROM orders WHERE shop_id=? AND seen=0 AND claimed_at IS NOT NULL AND status IN ('new','paid') ORDER BY claimed_at DESC, id DESC LIMIT 100", s.id);
  if (!rows.length) return { title: 'Billit alerts are on', body: 'New orders will show here like this. None are waiting now.', test: true };
  if (rows.length > 1) return { title: `${rows.length} new orders`, body: rows.slice(0, 8).map(o => '#' + o.token).join(', ') + (rows.length > 8 ? ' and more' : '') };
  const [o] = rows, lines = JSON.parse(o.lines);
  const food = lines.slice(0, 3).map(l => `${l.qty} × ${l.name}${l.variant ? ` (${l.variant})` : ''}`).join(', ') + (lines.length > 3 ? ` and ${lines.length - 3} more` : '');
  return { title: `New order #${o.token} · ₹${(o.total / 100).toLocaleString('en-IN')}`, body: `${food}\n${o.gateway_payment ? 'Payment confirmed.' : 'Customer says paid. Check your UPI app.'}` };
});
on('POST', '/api/alerts', async ctx => {
  const s = await owner(ctx), { endpoint } = ctx.body;
  if (!push.allowed(endpoint)) {
    if (URL.canParse(endpoint)) console.error('Alerts: unknown message service', new URL(endpoint).hostname);
    fail(400, 'Alerts do not work in this browser yet. Please use Chrome.');
  }
  await run('INSERT INTO push_subs (shop_id,session,endpoint,created_at) VALUES (?,?,?,?) ON CONFLICT (endpoint) DO UPDATE SET shop_id=excluded.shop_id, session=excluded.session',
    s.id, sessionOf(ctx), endpoint, Date.now());
  await run('DELETE FROM push_subs WHERE shop_id=? AND id NOT IN (SELECT id FROM push_subs WHERE shop_id=? ORDER BY id DESC LIMIT ?)', s.id, s.id, MAX_PHONES);
  return OK;
});
on('DELETE', '/api/alerts', async ctx => { await run('DELETE FROM push_subs WHERE shop_id=? AND endpoint=?', (await owner(ctx)).id, String(ctx.body.endpoint ?? '')); return OK; });
on('POST', '/api/alerts/test', async ctx => {
  const s = await owner(ctx);
  await limit('alert:' + s.id, 20, HOUR);
  if (!await push.alertShop(s.id, sessionOf(ctx))) fail(502, 'The test alert could not be sent. Turn alerts off and on again.');
  return OK;
});

// ---------- the shop's Billit plan ----------
on('GET', '/api/plan', async ctx => {
  let s = await owner(ctx);
  if (await checkPlan(s.id, 5000)) s = await shopById(s.id);
  const keys = billitKeys(), past = await all("SELECT months, amount, gateway_payment AS ref, paid_at FROM plan_payments WHERE shop_id=? AND gateway_payment<>'' ORDER BY id DESC LIMIT 24", s.id);
  return { ...planOf(s), shop: s.name, choices: plan.CHOICES.map(n => ({ months: n, amount: n * plan.PRICE })), ready: !!keys, test: !!keys?.id.startsWith('rzp_test_'), past };
});
on('POST', '/api/plan/pay', async ctx => {
  const s = await owner(ctx), keys = billitKeys(), months = Number(ctx.body.months);
  if (!plan.CHOICES.includes(months)) fail(400, 'Choose how many months to pay for');
  if (!keys) fail(409, 'Billit is not taking payments yet. Your shop stays open.');
  await limit('plan:' + s.id, 30, HOUR);
  const amount = months * plan.PRICE;
  let orderId;
  try { orderId = await gateway.createOrder(keys, amount, `plan-${s.id}`, `Billit shop ${s.id}`); }
  catch (e) {
    if (!(e instanceof gateway.GatewayError)) throw e;
    console.error('Plan payment start:', e.message);
    fail(502, 'The payment service is not answering. Please try again in a few minutes.');
  }
  await run('INSERT INTO plan_payments (shop_id,months,amount,gateway_order,created_at) VALUES (?,?,?,?,?)', s.id, months, amount, orderId, Date.now());
  return { key: keys.id, orderId, amount, months, name: s.owner_name, phone: s.phone };
});
on('POST', '/api/plan/check', async ctx => {
  const s = await owner(ctx), paid = await checkPlan(s.id, 1500);
  return { paid, ...planOf(paid ? await shopById(s.id) : s) };
});

// ---------- the shop's Razorpay account ----------
const gatewayPassword = async (s, b) => {
  await limit('pw:' + s.id, 10, 15 * MIN);
  if (!await checkPass(b.password, s.pass)) fail(403, 'Your Billit password is wrong');
};
on('GET', '/api/gateway', async ctx => {
  const s = await owner(ctx), g = await get('SELECT * FROM gateways WHERE shop_id=?', s.id);
  if (!g || !s.gateway_key) fail(404, 'Razorpay is not connected');
  return { url: `${origin(ctx.req)}/api/hook/${g.hook_id}`, secret: gateway.unlock(g.hook_secret, s.id) };
});
on('PUT', '/api/gateway', async ctx => {
  const s = await openOwner(ctx), b = ctx.body, id = str(b.keyId, 60, 'Key ID'), secret = str(b.keySecret, 100, 'Key Secret');
  if (!/^rzp_(test|live)_\w{6,40}$/.test(id)) fail(400, 'The Key ID should start with rzp_live_ or rzp_test_');
  await gatewayPassword(s, b);
  let locked, hook;
  try { locked = gateway.lock(secret, s.id); hook = gateway.lock(rand(24), s.id); }
  catch (e) { console.error(e.message); fail(503, 'Automatic payments are not switched on for Billit yet. Please contact the Billit team.'); }
  try { await gateway.testKeys({ id, secret }); }
  catch (e) { fail(400, e.status === 401 ? 'Razorpay did not accept these keys. Copy both again, or create a new pair.' : 'Could not check the keys with Razorpay. Please try again in a minute.'); }
  await tx(async () => {
    await run('INSERT INTO gateways VALUES (?,?,?,?) ON CONFLICT (shop_id) DO UPDATE SET secret=excluded.secret', s.id, locked, rand(18), hook);
    await run('UPDATE shops SET gateway_key=?, gateway_error=0 WHERE id=?', id, s.id);
    // Payments started with other keys can't be finished with these.
    if (id !== s.gateway_key) await run("UPDATE orders SET gateway_order='' WHERE shop_id=? AND status='new' AND gateway_payment=''", s.id);
  });
  await log('owner', s.id, 'gateway_connected', id);
  return OK;
});
on('DELETE', '/api/gateway', async ctx => {
  const s = await owner(ctx);
  await gatewayPassword(s, ctx.body);
  await tx(async () => {
    await run("UPDATE shops SET gateway_key='', gateway_error=0 WHERE id=?", s.id);
    await run('DELETE FROM gateways WHERE shop_id=?', s.id);
  });
  await log('owner', s.id, 'gateway_removed', s.gateway_key);
  return OK;
});
// Razorpay calls this the moment a payment goes through. If anything fails here, it calls again later.
on('POST', '/api/hook/:id', async ctx => {
  const g = (await get('SELECT * FROM gateways WHERE hook_id=?', ctx.params.id)) || fail(404, 'Not found');
  if (!gateway.signedBy(gateway.unlock(g.hook_secret, g.shop_id), ctx.raw, ctx.req.headers['x-razorpay-signature'])) fail(400, 'Wrong signature');
  const { payment, order } = ctx.body.payload || {}, id = payment?.entity?.order_id || order?.entity?.id;
  const o = typeof id === 'string' && id && await get('SELECT * FROM orders WHERE shop_id=? AND gateway_order=?', g.shop_id, id);
  const s = o && await shopById(g.shop_id);
  if (o && awaiting(o, s)) await settle(o, s);
  return OK;
});

on('POST', '/api/items', async ctx => {
  const s = await openOwner(ctx);
  await roomFor(s.id, 1);
  return { id: await addItem(s.id, ctx.body) };
});
on('PUT', '/api/items/:id', async ctx => {
  const i = await myItem(ctx);
  await run('UPDATE items SET category=?,name=?,description=?,diet=?,variants=?,lead_hours=?,allow_note=? WHERE id=?', ...itemInput(ctx.body), i.id);
  return { id: i.id };
});
on('POST', '/api/items/:id/available', async ctx => { await run('UPDATE items SET available=? WHERE id=?', ctx.body.available ? 1 : 0, (await myItem(ctx)).id); return OK; });
on('DELETE', '/api/items/:id', async ctx => {
  const i = await myItem(ctx);
  await run("UPDATE items SET deleted=1, photo='' WHERE id=?", i.id);
  if (i.photo) await run('DELETE FROM photos WHERE id=?', i.photo);
  return OK;
});
on('POST', '/api/items/:id/photo', async ctx => {
  const i = await myItem(ctx), buf = jpeg(ctx.body.data, MAX_PHOTO), file = rand(12) + '.jpg';
  await limit('photo:' + i.shop_id, 300, DAY, 'You have added many photos today. Please continue tomorrow.');
  const { used } = await get('SELECT COALESCE(SUM(OCTET_LENGTH(p.data)),0)::bigint AS used FROM items i JOIN photos p ON p.id=i.photo WHERE i.shop_id=? AND i.id<>?', i.shop_id, i.id);
  if (used + buf.length > MAX_PHOTOS_TOTAL) fail(409, 'Your shop has used all its photo space. Delete some photos first.');
  await tx(async () => {
    await run('INSERT INTO photos VALUES (?,?)', file, buf);
    await run('UPDATE items SET photo=? WHERE id=?', file, i.id);
    if (i.photo) await run('DELETE FROM photos WHERE id=?', i.photo);
  });
  return OK;
}, 700_000);
// Saves a checked list: all of it, or none if any item has a mistake.
on('POST', '/api/import', async ctx => {
  const s = await openOwner(ctx), list = ctx.body.items;
  if (!Array.isArray(list) || !list.length || list.length > 300) fail(400, 'Choose 1 to 300 items');
  await roomFor(s.id, list.length);
  await tx(async () => {
    for (const [n, b] of list.entries()) {
      try { await addItem(s.id, b ?? {}); }
      catch (e) { throw e instanceof Fail ? new Fail(e.code, `${String(b?.name || `Item ${n + 1}`).slice(0, 80)}: ${e.message}`) : e; }
    }
  });
  return { added: list.length };
}, 1_500_000);
on('POST', '/api/import/photo', async ctx => {
  const s = await openOwner(ctx), buf = jpeg(ctx.body.data, 3_200_000), today = 'PHOTO' + istDay(Date.now());
  if (s.blocked) fail(403, 'Your shop is blocked');
  if (await count(s.id, today) > PHOTOS_PER_SHOP || await count(0, today) > PHOTOS_PER_DAY) fail(429, 'The daily limit for photos is reached. Paste the menu as text, or try again tomorrow.');
  try { return { items: await readMenu(buf.toString('base64')) }; }
  catch (e) { throw e instanceof ReaderError ? new Fail(502, e.message) : e; }
}, 4_400_000);

on('GET', '/api/orders', async ctx => {
  const s = await owner(ctx), since = Date.now() - 2 * DAY;
  await expire(s.id);
  await checkPending(s);
  // An order reaches the shop only once the customer has paid. Unpaid ones are kept apart, with no alert,
  // so staff can still find the order of someone who paid and closed the page.
  const UNPAID = `status IN ('new','expired','cancelled') AND claimed_at IS NULL`;
  const recent = where => all(`SELECT * FROM orders WHERE shop_id=? AND ${where} AND updated_at>? ORDER BY updated_at DESC LIMIT 100`, s.id, since);
  const [active, done, unpaid] = await Promise.all([
    all(`SELECT * FROM orders WHERE shop_id=? AND (status IN ('paid','preparing','ready') OR (status='new' AND claimed_at IS NOT NULL)) ORDER BY COALESCE(pickup_at, created_at), id LIMIT 500`, s.id),
    recent(`status IN ('collected','not_collected','cancelled','expired','refunded') AND NOT (${UNPAID})`),
    recent(UNPAID),
  ]);
  return { active: active.map(orderOut), done: done.map(orderOut), unpaid: unpaid.map(orderOut), paused: !!s.paused, blocked: !!s.blocked, gatewayError: !!s.gateway_error, plan: planOf(s), tomorrow: dayStart(istDay(Date.now())) + DAY };
});
on('POST', '/api/orders/seen', async ctx => { await run('UPDATE orders SET seen=1 WHERE shop_id=? AND seen=0 AND claimed_at IS NOT NULL', (await owner(ctx)).id); return OK; });
on('POST', '/api/orders/:pid/status', async ctx => {
  const s = await owner(ctx), o = await orderByPid(ctx.params.pid), { from, to } = ctx.body;
  const clash = 'This order was just changed on another screen.';
  if (o.shop_id !== s.id) fail(404, 'Order not found');
  if (o.status !== from) fail(409, clash);
  if (!NEXT[from]?.includes(to)) fail(400, 'That change is not allowed');
  // The first payment time is kept, so undoing a step never moves a sale to another day.
  const now = Date.now(), paidAt = to === 'new' || to === 'cancelled' ? null : o.paid_at ?? now;
  // Undoing back to "new" keeps the order on the shop's screen instead of hiding it as unpaid.
  const claimedAt = to === 'new' ? o.claimed_at ?? now : o.claimed_at;
  const done = await get('UPDATE orders SET status=?, paid_at=?, claimed_at=?, seen=1, updated_at=? WHERE id=? AND status=? RETURNING id', to, paidAt, claimedAt, now, o.id, from);
  if (!done) fail(409, clash);
  if (to === 'refunded') await log('owner', s.id, 'refunded', `#${o.token}`);
  return OK;
});
on('GET', '/api/reports', async ctx => {
  const s = await openOwner(ctx), q = ctx.url.searchParams, day = q.get('day') || istDay(Date.now()), span = Number(q.get('span'));
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(dayStart(day))) fail(400, 'Date is not valid');
  return reportFor(s, day, [1, 7, 30].includes(span) ? span : 1);
});
on('GET', '/api/qr', async ctx => {
  const s = await openOwner(ctx);
  if (!s.qr_at) await run('UPDATE shops SET qr_at=? WHERE id=?', Date.now(), s.id);
  return svg(ctx, `${origin(ctx.req)}/s/${s.slug}`);
});

// ---------- routes: customer ----------
// Vercel answers repeat visits itself for 5 seconds, so a crowd or a flood does not reach the database.
const shareBriefly = ctx => ctx.res.setHeader('Vercel-CDN-Cache-Control', 'max-age=5');
on('GET', '/api/s/:slug', async ctx => { 
  const s = await shopBySlug(ctx.params.slug), menu = await menuOf(s.id);
  shareBriefly(ctx);
  return { shop: publicShop(s, isLocked(s)), menu };
});
on('POST', '/api/s/:slug/orders', async ctx => placeOrder(ctx, await shopBySlug(ctx.params.slug)));
on('POST', '/api/s/:slug/report', async ctx => {
  const s = await shopBySlug(ctx.params.slug);
  await limit('report:' + clientIp(ctx.req), 5, HOUR);
  await run('INSERT INTO reports (shop_id,message,contact,created_at) VALUES (?,?,?,?)', s.id, str(ctx.body.message, 1000, 'Message'), str(ctx.body.contact, 60, 'Contact', false), Date.now());
  return OK;
});
const upiLink = (s, o) => 'upi://pay?' + Object.entries({ pa: s.upi_id, pn: s.upi_name || s.name, am: (o.total / 100).toFixed(2), cu: 'INR', tn: `Order ${o.token}` })
  .map(([k, v]) => `${k}=${encodeURIComponent(v).replace('%40', '@')}`).join('&');
on('GET', '/api/o/:pid', async ctx => {
  let o = await orderByPid(ctx.params.pid);
  const s = await shopById(o.shop_id);
  if (await check(o, s, gapFor(o))) o = await orderByPid(o.pid);
  const { phone, seen, ...order } = orderOut(o);
  const payable = o.status === 'new' && o.pay_method === 'upi' && !s.blocked;
  return {
    order, shop: { ...publicShop(s), gstin: s.gstin, fssai: s.fssai },
    msLeft: o.status !== 'new' || o.claimed_at ? null : Math.max(0, o.created_at + PAY_WITHIN - Date.now()),
    auto: !!s.gateway_key && { test: isTest(s), open: payable && !o.claimed_at },
    upi: payable && s.upi_id && !s.gateway_key ? { id: s.upi_id, name: s.upi_name || s.name, link: upiLink(s, o) } : null,
  };
});
on('GET', '/api/o/:pid/upi', async ctx => {
  const o = await orderByPid(ctx.params.pid), s = await shopById(o.shop_id);
  return s.upi_id && !s.blocked && !s.gateway_key ? svg(ctx, upiLink(s, o)) : fail(404, 'Not available');
});
// Starts an automatic payment.
on('POST', '/api/o/:pid/pay', async ctx => {
  const o = await orderByPid(ctx.params.pid), s = await shopById(o.shop_id);
  if (!s.gateway_key) fail(409, 'Please reload this page and try again.');
  if (s.blocked) fail(403, 'This shop is not taking orders');
  if (o.status !== 'new' || o.claimed_at) fail(409, 'This order can no longer be paid. Please reload this page.');
  await limit(`pay:${s.id}:${clientIp(ctx.req)}`, 100, 10 * MIN, 'Too many payments from this network. Please order at the counter.');
  let id = o.gateway_order;
  if (!id) {
    try { id = await withKeys(s, keys => gateway.createOrder(keys, o.total, o.pid, o.token)); }
    catch (e) {
      if (!(e instanceof gateway.GatewayError)) throw e;
      console.error(`Payment start for shop ${s.id}:`, e.message);
      fail(502, e.status === 0 ? 'The payment service is not answering. Please try again in a moment.' : 'Online payment is not working for this shop right now. Please order at the counter.');
    }
    // Two taps at once: both use the first one saved.
    const saved = await get("UPDATE orders SET gateway_order=? WHERE id=? AND gateway_order='' RETURNING id", id, o.id);
    if (!saved) id = (await get('SELECT gateway_order FROM orders WHERE id=?', o.id)).gateway_order;
  }
  return { key: s.gateway_key, orderId: id, amount: o.total, shop: s.name, name: o.name, token: o.token, seconds: Math.max(60, Math.floor((o.created_at + PAY_WITHIN - Date.now()) / 1000)) };
});
on('POST', '/api/o/:pid/check', async ctx => {
  const o = await orderByPid(ctx.params.pid);
  await check(o, await shopById(o.shop_id), 1500);
  return { status: (await get('SELECT status FROM orders WHERE id=?', o.id)).status };
});
on('POST', '/api/o/:pid/claim', async ctx => {
  const now = Date.now(), utr = str(ctx.body.utr, 30, 'Reference', false);
  const { shop_id } = await orderByPid(ctx.params.pid);
  if ((await shopById(shop_id)).gateway_key) fail(409, 'Payments at this shop are confirmed automatically. Please reload this page.');
  await limit(`claim:${shop_id}:${clientIp(ctx.req)}`, 30, 10 * MIN, 'Too many payments from this network. Please show your payment at the counter.');
  // Only the first "I have paid" rings at the shop. Tapping again can't ring it once staff have seen it.
  const done = await get(`UPDATE orders SET status='new', seen=CASE WHEN claimed_at IS NULL THEN 0 ELSE seen END, claimed_at=COALESCE(claimed_at, ?), utr=?, updated_at=? WHERE pid=? AND status IN ('new','expired') AND created_at>? RETURNING claimed_at`,
    now, utr, now, ctx.params.pid, now - DAY);
  if (!done) { await orderByPid(ctx.params.pid); fail(409, 'This order can no longer be updated. Please speak to the shop.'); }
  if (done.claimed_at === now) await push.alertShop(shop_id);      // the first tap only
  return OK;
});
on('POST', '/api/o/:pid/cancel', async ctx => {
  const done = await get(`UPDATE orders SET status='cancelled', updated_at=? WHERE pid=? AND status='new' AND claimed_at IS NULL RETURNING id`, Date.now(), ctx.params.pid);
  if (!done) { await orderByPid(ctx.params.pid); fail(409, 'Please ask the shop to cancel this order.'); }
  return OK;
});
on('GET', '/api/board/:slug', async ctx => {
  const s = await shopBySlug(ctx.params.slug), tomorrow = dayStart(istDay(Date.now())) + DAY;
  const rows = await all(`SELECT token, status FROM orders WHERE shop_id=? AND status IN ('paid','preparing','ready') AND (pickup_at IS NULL OR pickup_at<?) ORDER BY updated_at, id`, s.id, tomorrow);
  const tokens = ready => rows.filter(o => (o.status === 'ready') === ready).map(o => o.token);
  shareBriefly(ctx);
  return { name: s.name, preparing: tokens(false), ready: tokens(true) };
});
on('GET', '/uploads/:id.jpg', async ctx => {
  const p = (await get('SELECT data FROM photos WHERE id=?', ctx.params.id + '.jpg')) || fail(404, 'Not found');
  ctx.res.setHeader('Content-Type', 'image/jpeg');
  ctx.res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
  ctx.res.end(Buffer.from(p.data));
});

// ---------- routes: Billit team ----------
on('POST', '/api/admin/login', async ctx => {
  await limit('admin:' + clientIp(ctx.req), 8, 15 * MIN);
  if (!crypto.timingSafeEqual(Buffer.from(sha(String(ctx.body.password ?? ''))), Buffer.from(sha(adminPassword())))) {
    await log('admin', null, 'login_failed');
    fail(401, 'Wrong password');
  }
  await startSession(ctx, 'admin', null);
  await log('admin', null, 'logged_in');
  return OK;
});
on('POST', '/api/admin/logout', ctx => endSession(ctx, 'admin'));
on('GET', '/api/admin', async ctx => {
  await admin(ctx);
  const t0 = dayStart(istDay(Date.now())), sold = `status IN ${SALE}`;
  const [shops, reports, activity, income] = await Promise.all([
    all(`SELECT s.*, COALESCE(i.n,0) AS items, COALESCE(o.orders,0) AS orders, COALESCE(o.today,0) AS today, COALESCE(o.sales,0)::bigint AS sales, COALESCE(o.unpaid,0) AS unpaid FROM shops s
      LEFT JOIN (SELECT shop_id, COUNT(*) AS n FROM items WHERE deleted=0 GROUP BY shop_id) i ON i.shop_id=s.id
      LEFT JOIN (SELECT shop_id, COUNT(*) FILTER (WHERE ${sold}) AS orders, COUNT(*) FILTER (WHERE ${sold} AND paid_at>=?) AS today,
        SUM(total) FILTER (WHERE ${sold} AND paid_at>=?) AS sales, COUNT(*) FILTER (WHERE status='expired' AND created_at>=?) AS unpaid
        FROM orders GROUP BY shop_id) o ON o.shop_id=s.id ORDER BY s.id DESC`, t0, t0, t0),
    all('SELECT r.*, s.name AS shop FROM reports r JOIN shops s ON s.id=r.shop_id ORDER BY resolved, r.id DESC LIMIT 100'),
    all('SELECT l.*, s.name AS shop FROM log l LEFT JOIN shops s ON s.id=l.shop_id ORDER BY l.id DESC LIMIT 100'),
    get("SELECT COALESCE(SUM(amount),0)::bigint AS month FROM plan_payments WHERE gateway_payment<>'' AND paid_at>=?", dayStart(istDay(Date.now()).slice(0, 8) + '01')),
  ]);
  return {
    shops: shops.map(s => ({
      id: s.id, name: s.name, slug: s.slug, ownerName: s.owner_name, phone: s.phone, address: s.address, upiId: s.upi_id, until: plan.paidUntil(s), free: !s.paid_until, locked: isLocked(s),
      auto: s.gateway_key ? (isTest(s) ? 'test' : 'live') : '',
      blocked: !!s.blocked, createdAt: s.created_at, items: s.items, orders: s.orders, today: s.today, sales: s.sales, unpaid: s.unpaid,
      stage: s.orders ? 'Taking orders' : !s.items ? 'No menu yet' : !canPay(s) ? 'No UPI ID' : !s.qr_at ? 'QR not opened' : 'Waiting for first order',
    })),
    plans: { ready: !!billitKeys(), test: !!billitKeys()?.id.startsWith('rzp_test_'), price: plan.PRICE, month: income.month },
    newToday: shops.filter(s => s.created_at >= t0).length, reports, log: activity,
  };
});
on('GET', '/api/admin/export', async ctx => {
  await admin(ctx);
  const out = { exportedAt: new Date().toISOString() };
  for (const t of ['shops', 'items', 'orders', 'reports', 'log', 'plan_payments']) out[t] = await all(`SELECT * FROM ${t} ORDER BY id`);
  for (const s of out.shops) delete s.pass;
  await log('admin', null, 'data_downloaded');
  ctx.res.setHeader('Content-Disposition', `attachment; filename="billit-${istDay(Date.now())}.json"`);
  return out;
});
const anyShop = async ctx => { await admin(ctx); return (await shopById(idOf(ctx.params.id))) || fail(404, 'Shop not found'); };
on('POST', '/api/admin/shops/:id/block', async ctx => {
  const s = await anyShop(ctx), b = ctx.body.blocked ? 1 : 0;
  await run('UPDATE shops SET blocked=? WHERE id=?', b, s.id);
  await log('admin', s.id, b ? 'blocked' : 'unblocked');
  return OK;
});
on('POST', '/api/admin/shops/:id/extend', async ctx => {
  const s = await anyShop(ctx), n = Number(ctx.body.months);
  if (!Number.isInteger(n) || n < 1 || n > 24) fail(400, 'Choose 1 to 24 months');
  await tx(async () => { await extend(s.id, n); await log('admin', s.id, 'plan_extended', `${n} month${n > 1 ? 's' : ''}`); });
  return OK;
});
on('POST', '/api/admin/shops/:id/reset-password', async ctx => {
  const s = await anyShop(ctx), password = rand(8);
  await run('UPDATE shops SET pass=? WHERE id=?', await hashPass(password), s.id);
  await run('DELETE FROM sessions WHERE shop_id=?', s.id);
  await log('admin', s.id, 'password_reset');
  return { password };
});
on('POST', '/api/admin/reports/:id/resolve', async ctx => {
  await admin(ctx);
  await run('UPDATE reports SET resolved=1 WHERE id=?', idOf(ctx.params.id));
  await log('admin', null, 'report_resolved', ctx.params.id);
  return OK;
});

// ---------- files and requests ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};
const INFO = ['about', 'pricing', 'contact', 'terms', 'privacy', 'refunds'];
const PAGES = [
  [/^\/$/, 'owner.html'], [/^\/s\/[\w-]+$/, 'menu.html'], [/^\/o\/[\w-]+$/, 'order.html'],
  [/^\/bill\/[\w-]+$/, 'bill.html'], [/^\/board\/[\w-]+$/, 'board.html'], [/^\/admin$/, 'admin.html'], [/^\/plan$/, 'plan.html'],
  ...INFO.map(p => [new RegExp(`^/${p}$`), p + '.html']),
];
const RZP = 'https://*.razorpay.com';
const PAY_CSP = `default-src 'self'; script-src 'self' ${RZP}; frame-src ${RZP}; connect-src 'self' ${RZP}; img-src 'self' data: blob: ${RZP}; style-src 'self' 'unsafe-inline' ${RZP}; font-src 'self' ${RZP}; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' ${RZP}`;
async function serveFile(res, name) {
  const folder = name.endsWith('.html') ? 'pages' : 'assets';
  const data = await fs.promises.readFile(path.join(FRONTEND, folder, name)).catch(() => fail(404, 'Not found'));
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)], 'Cache-Control': name.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.end(data);
}
async function readBody(ctx, max) {
  const { req } = ctx;
  if (!/^application\/json/.test(req.headers['content-type'] || '')) fail(415, 'Expected JSON');
  const chunks = [];
  let size = 0;
  // Keep the connection open when refusing, so the person sees the message and not "No connection".
  for await (const c of req.iterator({ destroyOnReturn: false })) { size += c.length; if (size > max) fail(413, 'Too large'); chunks.push(c); }
  ctx.raw = Buffer.concat(chunks);
  try {
    const b = JSON.parse(ctx.raw.toString() || '{}');
    if (b && typeof b === 'object' && !Array.isArray(b)) return b;
  } catch {}
  fail(400, 'Bad request');
}

export async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  try {
    floodGuard(req);
    const url = URL.canParse(req.url, 'http://x') ? new URL(req.url, 'http://x') : fail(400, 'Bad request'), p = url.pathname;
    // Other websites must not be able to make changes using a visitor's login.
    const site = req.headers['sec-fetch-site'];
    if (req.method !== 'GET' && req.method !== 'HEAD' && site && site !== 'same-origin' && site !== 'none') fail(403, 'Not allowed');
    if (!/^\/($|s\/)/.test(p) && !INFO.includes(p.slice(1))) res.setHeader('X-Robots-Tag', 'noindex');      // keep orders, bills and admin out of Google
    for (const [method, re, fn, max] of routes) {
      const hit = method === req.method && re.exec(p);
      if (!hit) continue;
      const ctx = { req, res, url, params: hit.groups || {}, body: {} };
      if (max > SMALL) await owner(ctx);
      if (method !== 'GET') ctx.body = await readBody(ctx, max);
      const out = await fn(ctx);
      if (!res.writableEnded) {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(out));
      }
      return;
    }
    if (p.startsWith('/api/')) fail(404, 'Not found');
    if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Not allowed');
    const page = PAGES.find(([re]) => re.test(p));
    if (['order.html', 'plan.html'].includes(page?.[1])) {      // the only pages that open Razorpay's payment window
      res.setHeader('Content-Security-Policy', PAY_CSP);
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');      // Razorpay sees the site's name, never the order's address
    }
    if (page) return await serveFile(res, page[1]);
    if (/^\/[\w-]+\.(js|css|svg|png|webmanifest|woff2)$/.test(p)) return await serveFile(res, path.basename(p));
    fail(404, 'Not found');
  } catch (e) {
    const known = e instanceof Fail;
    if (!known) console.error(e);
    req.resume();      // let the rest of a refused upload drain away
    if (res.headersSent) return res.end();
    res.writeHead(known ? e.code : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: known ? e.message : 'Something went wrong. Please try again.', ...e.extra }));
  }
}
