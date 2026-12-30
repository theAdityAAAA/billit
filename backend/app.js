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
import { forecast, AHEAD, WINDOW } from './forecast.js';
import { specialDay } from './special-days.js';
import { DEMO, isDemo, isDemoPhone, demoMay, demoShop } from './demo.js';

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
// The shop's name is on its menu and its QR stand, so its name plus a few digits is among the first things anyone would try.
const fromName = (v, names) => {
  const letters = v.toLowerCase().replace(/[^a-z]/g, '');
  return letters.length >= 3 && names.some(n => String(n ?? '').toLowerCase().replace(/[^a-z]/g, '').includes(letters));
};
const passOf = (v, phone, names = []) => {
  if (typeof v !== 'string' || v.length < 8 || v.length > 100) fail(400, 'Password must be 8 to 100 characters');
  if (COMMON.has(v.toLowerCase()) || /^(.)\1+$/.test(v) || v.replace(/\D/g, '').includes(phone)) fail(400, 'That password is too easy to guess. Do not use your mobile number or a common password.');
  if (fromName(v, names)) fail(400, 'That password is too easy to guess. Do not use your shop\'s name or your own name.');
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
// Four times the work of Node's default (about 0.2 s and 64 MB per check), so a stolen copy of the database is slow to guess.
// Passwords saved the old way ("salt:hash") still work, and are saved the new way ("s2$salt$hash") at the owner's next login.
const STRONG = { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
async function hashPass(p) {
  const salt = rand(12);
  return `s2$${salt}$${(await scrypt(p, salt, 32, STRONG)).toString('hex')}`;
}
const isOldHash = stored => !stored.startsWith('s2$');
const NOBODY = `s2$x$${'0'.repeat(64)}`;      // checked when a number has no shop, so both cases take equally long
async function checkPass(p, stored) {
  const [salt, hex] = isOldHash(stored) ? stored.split(':') : stored.slice(3).split('$');
  return crypto.timingSafeEqual(await scrypt(String(p ?? '').slice(0, 200), salt, 32, isOldHash(stored) ? {} : STRONG), Buffer.from(hex, 'hex'));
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
const PER_MINUTE = 1500, CHANGES_PER_MINUTE = Number(process.env.BILLIT_CHANGES_PER_MINUTE) || 300;      // tests that make many changes raise it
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
// Asking for a password again before a big change. Only wrong passwords are counted: a stolen login still can't guess
// the password, but an owner adding all their staff at once is never stopped.
async function confirmPass(key, plain, stored, msg) {
  const seen = await get('SELECT n FROM limits WHERE key=? AND reset_at>?', sha(key), Date.now());
  if (seen && seen.n >= 10) fail(429, 'Too many wrong passwords. Please wait a few minutes.');
  if (!await checkPass(plain, stored)) { await limit(key, 10, 15 * MIN, 'Too many wrong passwords. Please wait a few minutes.'); fail(403, msg); }
}
const count = async (shopId, key) =>
  (await get('INSERT INTO counters VALUES (?,?,1) ON CONFLICT (shop_id, key) DO UPDATE SET n = counters.n + 1 RETURNING n', shopId, key)).n;

// ---------- sessions ----------
const cookie = (req, name) => req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
function setCookie(ctx, kind, value, ttl) {
  const c = `billit_${kind}=${value}; Path=/; HttpOnly; SameSite=${kind === 'admin' ? 'Strict' : 'Lax'}; Max-Age=${Math.floor(ttl / 1000)}${isHttps(ctx.req) ? '; Secure' : ''}`;
  const before = ctx.res.getHeader('Set-Cookie');
  ctx.res.setHeader('Set-Cookie', before ? [].concat(before, c) : c);
}
const OWNER_LOGIN = 60 * DAY;
// Staff use the same cookie as the owner. Their login row says which staff member it is.
async function startSession(ctx, kind, shopId, staffId = null, ttl = kind === 'admin' ? 12 * HOUR : OWNER_LOGIN) {
  const t = rand(32);
  await run('INSERT INTO sessions (hash,kind,shop_id,expires,staff_id) VALUES (?,?,?,?,?)', sha(t), kind, shopId, Date.now() + ttl, staffId);
  setCookie(ctx, kind === 'admin' ? 'admin' : 'owner', t, ttl);
}
// A shop in use stays logged in. Otherwise its alerts would stop after 60 days without anyone noticing.
async function keepLogin(ctx) {
  const t = cookie(ctx.req, 'billit_owner'), now = Date.now();
  if (await get("UPDATE sessions SET expires=? WHERE hash=? AND kind IN ('owner','staff') AND expires>? AND expires<? RETURNING hash", now + OWNER_LOGIN, sha(t), now, now + OWNER_LOGIN - DAY)) setCookie(ctx, 'owner', t, OWNER_LOGIN);
}
// A phone that has logged in to a shop is remembered for a year, even after logging out. A stranger guessing that shop's password
// from other phones then can't lock the owner out of their own phone. Kept with the logins; a new password forgets every phone.
const KNOWN = 365 * DAY;
// Which shop, and which staff member of it (none for the owner), this phone has logged in as before.
async function knownPhone(ctx) {
  const t = cookie(ctx.req, 'billit_device');
  return t ? (await get("SELECT shop_id, staff_id FROM sessions WHERE hash=? AND kind='device' AND expires>?", sha(t), Date.now())) || null : null;
}
const isKnown = (seen, shopId, staffId) => !!seen && seen.shop_id === shopId && (seen.staff_id ?? null) === (staffId ?? null);
async function rememberPhone(ctx, shopId, staffId = null) {
  const t = rand(32);
  await run('INSERT INTO sessions (hash,kind,shop_id,expires,staff_id) VALUES (?,?,?,?,?)', sha(t), 'device', shopId, Date.now() + KNOWN, staffId);
  setCookie(ctx, 'device', t, KNOWN);
}
async function endSession(ctx, kind) {
  const t = cookie(ctx.req, 'billit_' + kind);
  if (t) await run('DELETE FROM sessions WHERE hash=?', sha(t));
  setCookie(ctx, kind, '', 0);
  return { ok: true };
}
// Who is using the shop's screens: its owner, or a staff member the owner added. A removed staff member's login stops at once.
async function member(ctx) {
  const t = cookie(ctx.req, 'billit_owner');
  const s = t && await get(`SELECT shops.*, sessions.kind AS who, staff.id AS staff_id, staff.name AS staff_name FROM sessions JOIN shops ON shops.id=sessions.shop_id
    LEFT JOIN staff ON staff.id=sessions.staff_id AND staff.shop_id=sessions.shop_id
    WHERE sessions.hash=? AND sessions.expires>? AND (sessions.kind='owner' OR (sessions.kind='staff' AND staff.id IS NOT NULL))`, sha(t), Date.now());
  if (!s) fail(401, 'Please log in');
  if (isDemo(s) && !demoMay(ctx.req.method, ctx.url.pathname)) fail(403, 'This is turned off in the demo. Register your own shop to try it.');
  return s;
}
const ONLY_OWNER = 'Only the shop owner can do this.';
async function owner(ctx) {
  const s = await member(ctx);
  return s.who === 'owner' ? s : fail(403, ONLY_OWNER);
}
const by = s => (s.who === 'staff' ? ` · by ${s.staff_name}` : '');      // for the activity log
const rupees = p => `₹${(Number(p) / 100).toLocaleString('en-IN')}`;
const UNDO = 10 * MIN, UNDO_LATE = 'Only the shop owner can undo a sale after 10 minutes.';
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

// The kind of shop sets how long an order usually takes. The shop can change it.
// [name, usual minutes, how customers pay at first]. Places where people sit and eat start with "customer chooses".
const KINDS = { bakery: ['Bakery or cake shop', 5, 'now'], sweets: ['Sweet shop', 5, 'now'], cafe: ['Café or tea stall', 10, 'both'], restaurant: ['Restaurant or hotel', 20, 'both'], fastfood: ['Fast food or snacks', 10, 'both'], other: ['Other', 10, 'now'] };
const LOOKS = ['bright', 'classic'];
const lookOf = v => (LOOKS.includes(v) ? v : fail(400, 'Choose how your menu looks'));
const logoOf = s => (s.logo ? `/uploads/${s.logo}` : '');
const PAY_MODES = ['now', 'later', 'both'], GST_MODES = ['none', 'included', 'extra'], GST_RATES = [5, 12, 18];
const canNow = s => s.pay_mode !== 'later' && canPay(s), canLater = s => s.pay_mode !== 'now';
// GST on an order, worked out once when it is placed. "extra" is added on top, "included" is already inside the prices.
const taxOf = (s, sub) => (s.gst_mode === 'extra' ? Math.round(sub * s.gst_rate / 100) : s.gst_mode === 'included' ? sub - Math.round(sub * 100 / (100 + s.gst_rate)) : 0);
const gstOf = s => (s.gst_mode === 'none' ? '' : `${s.gst_mode}:${s.gst_rate}`);
const kindOf = v => (Object.hasOwn(KINDS, v) ? v : fail(400, 'Choose what kind of shop it is'));
const minutesOf = v => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 240 ? n : fail(400, 'Usual time must be 1 to 240 minutes'); };
// When a paid order will be ready: its pickup time if it has one, otherwise after the shop's usual time.
const readyAfterPay = (o, s, now) => o.pickup_at ?? now + s.prep_min * MIN;

// ---------- what each side is allowed to see ----------
const isTest = s => s.gateway_key.startsWith('rzp_test_');
const canPay = s => !!(s.gateway_key || s.upi_id);
const ownerShop = s => ({
  name: s.name, ownerName: s.owner_name, phone: s.phone, slug: s.slug, address: s.address, upiId: s.upi_id, upiName: s.upi_name,
  gstin: s.gstin, fssai: s.fssai, opens: s.opens, closes: s.closes, paused: !!s.paused, blocked: !!s.blocked, kind: s.shop_type, prepMin: s.prep_min,
  payMode: s.pay_mode, tables: s.table_count, tableNames: namesOf(s), gstMode: s.gst_mode, gstRate: s.gst_rate, selfPay: selfPayOf(s), extras: !!s.extras, look: s.look, logo: logoOf(s),
  gateway: s.gateway_key ? { key: s.gateway_key, test: isTest(s), error: !!s.gateway_error } : null, hide: hideOf(s), kitchenSkip: skipOf(s), demo: isDemo(s),
});
// Tables keep their number inside Billit (1, 2, 3…); a shop can give them names like G1 or U3, shown wherever a table is.
// Table names, own payments and kitchen/counter tickets are extras the Billit team turns on per shop. Off, they act as if unset.
const selfPayOf = s => !!(s.extras && s.self_pay);
const namesOf = s => { if (!s.extras) return []; try { const v = JSON.parse(s.table_names || '[]'); return Array.isArray(v) && v.length === s.table_count ? v : []; } catch { return []; } };
const tableOf = (s, n) => (n ? `Table ${namesOf(s)[n - 1] || n}` : '');
const skipOf = s => { if (!s.extras) return []; try { const v = JSON.parse(s.kitchen_skip || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; } catch { return []; } };
// Parts of the shop's screens the owner can hide. Hiding changes only what is shown; nothing stops working.
const HIDEABLE = ['razorpay', 'look', 'gst', 'staff', 'printer', 'reports', 'advance', 'kitchen', 'unpaid'];
const hideOf = s => (s.hide ? s.hide.split(',').filter(k => HIDEABLE.includes(k)) : []);
const isOpen = s => { const t = istTime(Date.now()); return t >= s.opens && t < s.closes; };
const publicShop = (s, locked) => ({
  name: s.name, slug: s.slug, address: s.address, phone: s.phone, opens: s.opens, closes: s.closes,
  open: isOpen(s), paused: !!s.paused || !!s.blocked || !!locked, upi: canPay(s), prepMin: s.prep_min, kind: s.shop_type,
  payMode: s.pay_mode, tables: s.table_count, tableNames: namesOf(s), gst: { mode: s.gst_mode, rate: s.gst_rate }, selfPay: selfPayOf(s), look: s.look, logo: logoOf(s),
});
const itemOut = i => ({
  id: i.id, category: i.category, name: i.name, description: i.description, diet: i.diet, variants: JSON.parse(i.variants),
  photo: i.photo && `/uploads/${i.photo}`, leadHours: i.lead_hours, allowNote: !!i.allow_note, available: !!i.available,
});
const orderOut = o => ({
  pid: o.pid, token: o.token, name: o.name, phone: o.phone, lines: JSON.parse(o.lines), total: o.total, payMethod: o.pay_method,
  status: o.status, pickupAt: o.pickup_at, utr: o.utr, claimed: !!o.claimed_at, paidAt: o.paid_at, readyAt: o.ready_at, table: o.table_no, billId: o.bill_id, billNo: o.bill_no || null, kotSeq: o.kot_seq || 0, tax: o.tax, gst: o.gst, seen: !!o.seen, verified: !!o.gateway_payment,
  createdAt: o.created_at, updatedAt: o.updated_at,
});
const menuOf = async shopId => (await all('SELECT * FROM items WHERE shop_id=? AND deleted=0 ORDER BY id', shopId)).map(itemOut);
const shopBySlug = async slug => (slug === DEMO.slug ? await demoShop() : await get('SELECT * FROM shops WHERE slug=?', slug)) || fail(404, 'Shop not found');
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
async function openOwner(ctx, who = owner) {
  const s = await who(ctx);
  if (isLocked(s)) fail(402, ENDED, { locked: true });
  return s;
}
const openMember = ctx => openOwner(ctx, member);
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
  const done = await get(`UPDATE orders SET status='paid', paid_at=?, claimed_at=COALESCE(claimed_at, ?), seen=0, gateway_payment=?, updated_at=?, ready_at=COALESCE(pickup_at, ?)
    WHERE id=? AND gateway_payment='' AND status IN ('new','expired','cancelled') RETURNING id`, now, now, payment, now, now + s.prep_min * MIN, o.id);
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
  new: ['paid', 'cancelled', 'open'], expired: ['paid'], cancelled: ['paid', 'new', 'open'],
  paid: ['new', 'refunded'], refunded: ['paid'],
  open: ['new', 'cancelled'],      // part of a bill that is paid at the end
  collected: ['refunded'], not_collected: ['refunded'],      // only in orders from before the timer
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
const myItem = async (ctx, who = openOwner) => {
  const s = await who(ctx);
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
  if (isDemo(shop)) {      // everyone can see the demo's orders, so nothing a visitor types is kept
    if (Array.isArray(b.items) && b.items.some(l => l?.custom)) fail(403, 'Your own items are turned off in the demo. Please choose from the menu.');
    Object.assign(b, { name: 'Guest', phone: '', items: Array.isArray(b.items) ? b.items.map(l => ({ ...l, note: '' })) : b.items });
  }
  if (staff && (await member(ctx)).id !== shop.id) fail(403, 'Not your shop');

  // Same key means a double tap, or a retry after a bad connection: return the first order.
  const clientKey = str(b.clientKey, 60, 'Order key');
  const existing = async () => {
    const o = await get('SELECT o.pid, o.token, o.status, o.device, b.pid AS bill, b.device AS starter FROM orders o LEFT JOIN bills b ON b.id=o.bill_id WHERE o.shop_id=? AND o.client_key=?', shop.id, clientKey);
    return o && { pid: o.pid, token: o.token, bill: seesBill(o, { pid: o.bill, device: o.starter }) };
  };
  const dup = await existing();
  if (dup) return dup;

  if (shop.blocked) fail(403, 'This shop is not taking orders');
  if (isLocked(shop)) fail(...(staff ? [402, ENDED] : [409, 'This shop is not taking online orders right now. Please order at the counter.', { menuChanged: true }]));
  if (shop.paused && !staff) fail(409, 'The shop has paused new orders. Please try again in a little while.', { menuChanged: true });
  if (!staff && !isOpen(shop)) fail(409, 'The shop is closed right now, so it is not taking orders.', { menuChanged: true });
  const name = str(b.name, 40, 'Name');
  // Customers pay by UPI before the shop sees the order, or, if the shop allows it, pay later on one bill. Only staff can enter cash sales.
  const later = staff ? b.payMethod === 'later' : b.pay === 'later' || (b.pay === undefined && !canNow(shop) && canLater(shop));
  const payMethod = later ? 'later' : staff && b.payMethod === 'cash' ? 'cash' : 'upi';
  if (!staff && later && !canLater(shop)) fail(409, 'This shop takes payment when you order. Please pay now.', { menuChanged: true });
  if (!staff && !later && !canNow(shop)) fail(409, canLater(shop) ? 'Please choose pay at the counter.' : 'This shop is not taking online orders yet. Please order at the counter.', { menuChanged: true });
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) fail(400, 'Your cart is empty');
  const table = b.table === undefined || b.table === null || b.table === '' ? null : Number(b.table);
  if (table !== null && !(Number.isInteger(table) && table >= 1 && table <= shop.table_count)) fail(400, 'That table number is not in this shop', { menuChanged: true });

  // Prices always come from our menu, never from the customer's browser. Staff can also add any item with their own price.
  const menu = new Map((await all('SELECT * FROM items WHERE shop_id=?', shop.id)).map(i => [i.id, i]));
  let sub = 0, lead = 0;
  const lines = b.items.map(l => {
    const qty = Number(l?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) fail(400, 'Quantity must be 1 to 50');
    if (staff && l.custom) {
      const price = Number(l.price);
      if (!Number.isInteger(price) || price < 100 || price > 10_000_000) fail(400, 'Each price must be between ₹1 and ₹1,00,000');
      sub += price * qty;
      return { id: 0, name: str(l.name, 60, 'Item name'), category: 'Other', variant: '', price, qty, note: '' };
    }
    const row = menu.get(Number(l?.id)), item = row && itemOut(row);
    const v = item?.variants.find(x => x.label === (l.variant ?? ''));
    if (!v || row.deleted || !item.available) fail(409, `${item?.name || 'An item'} is no longer available. Please check your cart.`, { menuChanged: true });
    sub += v.price * qty;
    lead = Math.max(lead, item.leadHours);
    return { id: item.id, name: item.name, category: item.category, variant: v.label, price: v.price, qty, note: item.allowNote ? str(l.note, 150, 'Note', false) : '' };
  });
  const tax = taxOf(shop, sub), total = sub + (shop.gst_mode === 'extra' ? tax : 0);
  if (b.expectedTotal !== total) fail(409, 'A price has changed. Please check your cart and try again.', { menuChanged: true });
  if (later && lead && !staff) fail(409, 'Items that need notice, like cakes, must be paid when you order.');

  // Customers are never asked for a time. Staff can book an order for another day.
  let pickupAt = null;
  if (!staff) pickupAt = lead ? readyTime(shop, lead, now) : null;
  else if (b.pickupAt && !later) {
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

  let out;
  try {
    out = await tx(async () => {
      // Orders for another day get A-numbers that never restart, so they can't clash with that day's tokens.
      // Taking a number also makes other orders for this shop wait, so the checks below can't be raced.
      const advance = pickupAt && istDay(pickupAt) !== istDay(now);
      const token = (advance ? 'A' : '') + await count(shop.id, advance ? 'ADV' : istDay(now)), pid = rand(12);
      if (!staff && !later) {
        const open = await get(`SELECT COUNT(*) AS n FROM orders WHERE shop_id=? AND device=? AND status='new' AND pay_method<>'later' AND client_key<>?`, shop.id, device, clientKey);
        if (open.n >= 3) fail(429, 'You already have 3 unpaid orders. Please pay or cancel one first.');
      }
      // Orders waiting for staff come from phones nobody has checked yet. A flood of fake ones stops here, not on the shop's screen.
      if (!staff && later && (await get("SELECT COUNT(*)::int AS n FROM orders WHERE shop_id=? AND status='new' AND pay_method='later' AND created_at>?", shop.id, now - 2 * HOUR)).n >= 30)
        fail(429, 'Many orders are waiting for the shop. Please ask a staff member.');
      // Pay later: join the table's open bill, or the bill this phone is adding to, or start one.
      let bill = null;
      if (later) {
        const closed = 'This bill is already closed. Please start a new order.';
        if (b.bill) {
          bill = await get('SELECT * FROM bills WHERE pid=? AND shop_id=? FOR UPDATE', String(b.bill), shop.id);
          if (bill?.status !== 'open') fail(409, closed, { billClosed: true });
        } else if (table !== null) bill = await get("SELECT * FROM bills WHERE shop_id=? AND table_no=? AND status='open' FOR UPDATE", shop.id, table);
        if (!bill) {
          if (!staff) {
            const mine = await get("SELECT COUNT(*) AS n FROM bills WHERE shop_id=? AND device=? AND status='open' AND accepted=0", shop.id, device);
            if (mine.n >= 2) fail(429, 'You already have orders waiting for the shop. Please ask a staff member.');
          }
          bill = await get(`INSERT INTO bills (pid,shop_id,table_no,name,device,accepted,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?) RETURNING *`,
            rand(12), shop.id, table, name, device, staff ? 1 : 0, now, now);
        }
        if ((await get('SELECT COUNT(*) AS n FROM orders WHERE bill_id=?', bill.id)).n >= 60) fail(409, 'This bill is very long. Please ask the staff to close it and start a new one.');
        await run('UPDATE bills SET updated_at=? WHERE id=?', now, bill.id);
      }
      // A bill's first order waits for staff to accept it, so nobody can order to a table from home. After that, more food from a phone
      // already on the bill goes straight to the kitchen. Customers type their table number, so a new phone at that table is checked too.
      const status = staff ? (later ? 'open' : 'paid') : later ? (bill.accepted && b.bill === bill.pid ? 'open' : 'new') : 'new';
      const cooking = status === 'open' || status === 'paid';
      await run(`INSERT INTO orders (pid,client_key,shop_id,token,name,phone,device,lines,total,pay_method,status,pickup_at,paid_at,claimed_at,seen,created_at,updated_at,ready_at,bill_id,table_no,tax,gst)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        pid, clientKey, shop.id, token, name, phone, device, JSON.stringify(lines), total, payMethod, status, pickupAt,
        status === 'paid' ? now : null, later && !staff ? now : null, staff ? 1 : 0, now, now,
        cooking ? readyAfterPay({ pickup_at: pickupAt }, shop, now) : null, bill?.id ?? null, bill?.table_no ?? table, tax, gstOf(shop));
      return { pid, token, bill: seesBill({ status, device }, bill) };
    });
  } catch (e) {
    // The same order arrived twice at the same moment. The number it took was given back.
    if (isDuplicate(e)) return (await existing()) || fail(409, 'Please try again');
    throw e;
  }
  if (later && !staff) await push.alertShop(shop.id);      // nothing to pay first, so the shop hears now
  return out;
}

// A phone sees a table's bill only if it started the bill or staff accepted its order. So typing another table's number shows
// nothing about that table: the order just waits for staff, and is cancelled if nobody at that table ordered it.
const seesBill = (o, bill) => (bill?.pid && (bill.device === o.device || ['open', 'paid'].includes(o.status)) ? bill.pid : null);

async function reportFor(shop, day, span) {
  const end = dayStart(day) + DAY, start = end - span * DAY;
  // Compare like with like: today so far against the same part of the same day last week.
  const cut = Math.min(end, Math.max(start, Date.now()));
  const back = Math.max(span, 7) * DAY;
  const sum = 'SELECT COALESCE(SUM(total),0)::bigint AS total, COUNT(*) AS n FROM orders WHERE shop_id=? AND paid_at>=? AND paid_at<? AND status';
  const inRange = `shop_id=? AND paid_at>=? AND paid_at<? AND status IN ${SALE}`;
  const [rows, prev, refunds, before, unbilled] = await Promise.all([
    all(`SELECT * FROM orders WHERE ${inRange}`, shop.id, start, end),
    get(`${sum} IN ${SALE}`, shop.id, start - back, cut - back),
    get(`${sum}='refunded'`, shop.id, start, end),
    all(`SELECT DISTINCT device FROM orders WHERE shop_id=? AND paid_at<? AND status IN ${SALE} AND device IN (SELECT device FROM orders WHERE ${inRange} AND device<>'')`,
      shop.id, start, shop.id, start, end),
    // Accepted onto a table's bill but not paid yet, so not a sale. Shown so the owner doesn't think orders are missing.
    get("SELECT COALESCE(SUM(o.total),0)::bigint AS total, COUNT(DISTINCT o.bill_id)::int AS bills FROM orders o JOIN bills b ON b.id=o.bill_id WHERE o.shop_id=? AND o.status='open' AND b.status='open'", shop.id),
  ]);

  const items = new Map(), cats = new Map(), hours = Array(24).fill(0), pay = { upi: 0, cash: 0, own: 0 }, devices = new Set();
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
    topItems, categories, customers: { fresh: devices.size - before.length, returning: before.length }, tips, unbilled: { total: Number(unbilled.total), bills: unbilled.bills },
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
  const name = str(b.name, 60, 'Shop name'), ownerName = str(b.ownerName, 60, 'Your name'), kind = b.kind === undefined ? 'other' : kindOf(b.kind);
  const phone = phoneOf(b.phone), upi = upiOf(b.upiId), address = str(b.address, 200, 'Address', false);
  passOf(b.password, phone, [name, ownerName]);
  await limit('reg:all', 200, DAY, 'Too many new shops today. Please try again tomorrow.');
  const pass = await hashPass(b.password);
  const taken = 'This number already has a shop. Please log in.';
  if (await get('SELECT id FROM shops WHERE phone=?', phone)) fail(409, taken);
  if (await get('SELECT id FROM staff WHERE phone=?', phone)) fail(409, 'This number is a staff login at a Billit shop. Use another number for your shop.');
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'shop';
  let id;
  try {
    ({ id } = await get('INSERT INTO shops (slug,name,owner_name,phone,pass,address,upi_id,upi_name,shop_type,prep_min,pay_mode,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id',
      `${base}-${crypto.randomInt(10000, 100000)}`, name, ownerName, phone, pass, address, upi, name, kind, KINDS[kind][1], KINDS[kind][2], Date.now()));
  } catch (e) { throw isDuplicate(e) ? new Fail(409, taken) : e; }
  await log('owner', id, 'registered', name);
  await startSession(ctx, 'owner', id);
  await rememberPhone(ctx, id);
  return OK;
});
// The public demo. Its login is short and not remembered on the phone, so it never replaces a real shop's.
async function openDemo(ctx) {
  await limit('demo:' + clientIp(ctx.req), 30, 15 * MIN);
  await startSession(ctx, 'owner', (await demoShop()).id, null, 3 * HOUR);
  return OK;
}
on('POST', '/api/demo', openDemo);
on('POST', '/api/login', async ctx => {
  if (isDemoPhone(ctx.body.phone)) return ctx.body.password === DEMO.password ? openDemo(ctx) : fail(401, `The demo password is ${DEMO.password}`);
  const phone = phoneOf(ctx.body.phone), ip = clientIp(ctx.req);
  // A number belongs to a shop's owner, or to one of its staff.
  const shop = await get('SELECT id, pass FROM shops WHERE phone=?', phone), staff = shop ? null : await get('SELECT id, shop_id, name, pass FROM staff WHERE phone=?', phone);
  const who = shop ? { shopId: shop.id, staffId: null, pass: shop.pass } : staff ? { shopId: staff.shop_id, staffId: staff.id, pass: staff.pass } : null;
  const known = !!who && isKnown(await knownPhone(ctx), who.shopId, who.staffId);
  await limit('loginip:' + ip, 50, 15 * MIN);
  if (known) await limit(`login:${phone}:${cookie(ctx.req, 'billit_device')}`, 10, 15 * MIN);
  else {
    // A shop's number is public. Guesses from phones that never logged in to it share a small allowance, however many networks they use.
    await limit(`login:${phone}:${ip}`, 10, 15 * MIN);
    await limit('loginnew:' + phone, 10, HOUR, 'Too many wrong tries for this number. Log in on a phone you have used before, or wait an hour.');
  }
  if (!await checkPass(ctx.body.password, who?.pass || NOBODY) || !who) fail(401, 'Wrong mobile number or password');
  if (shop && isOldHash(shop.pass)) await run('UPDATE shops SET pass=? WHERE id=? AND pass=?', await hashPass(String(ctx.body.password)), shop.id, shop.pass);
  await startSession(ctx, staff ? 'staff' : 'owner', who.shopId, who.staffId);
  if (!known) await rememberPhone(ctx, who.shopId, who.staffId);
  await log(staff ? 'staff' : 'owner', who.shopId, 'logged_in', `${staff ? staff.name + ' ' : ''}${known ? 'on a phone used before' : 'on a new phone'}`);
  return OK;
});
on('POST', '/api/logout', ctx => endSession(ctx, 'owner'));
// Owners and staff change their own password. Their other phones are logged out and forgotten; nobody else's are.
on('POST', '/api/password', async ctx => {
  const s = await member(ctx), staff = s.who === 'staff' ? await get('SELECT * FROM staff WHERE id=?', s.staff_id) : null;
  await confirmPass('pw:' + (staff ? 'staff' + staff.id : s.id), ctx.body.current, staff ? staff.pass : s.pass, 'Current password is wrong');
  if (staff) {
    await run('UPDATE staff SET pass=? WHERE id=?', await hashPass(passOf(ctx.body.next, staff.phone, [s.name, staff.name])), staff.id);
    await run('DELETE FROM sessions WHERE staff_id=?', staff.id);
  } else {
    await run('UPDATE shops SET pass=? WHERE id=?', await hashPass(passOf(ctx.body.next, s.phone, [s.name, s.owner_name])), s.id);
    await run('DELETE FROM sessions WHERE shop_id=? AND staff_id IS NULL', s.id);
  }
  await startSession(ctx, s.who, s.id, staff?.id ?? null);
  await rememberPhone(ctx, s.id, staff?.id ?? null);
  await log(s.who, s.id, 'password_changed', staff ? staff.name : '');
  return OK;
});
// The owner's login number. It is also the contact number on the shop's bills and menu. Needs the password.
on('POST', '/api/shop/phone', async ctx => {
  const s = await owner(ctx), phone = phoneOf(ctx.body.phone);
  await confirmPass('pw:' + s.id, ctx.body.password, s.pass, 'Enter your password to change your login number');
  if (phone === s.phone) return OK;
  const taken = () => fail(409, 'This number is already a Billit login. Use another number.');
  if (await get('SELECT id FROM shops WHERE phone=?', phone) || await get('SELECT id FROM staff WHERE phone=?', phone)) taken();
  try { await run('UPDATE shops SET phone=? WHERE id=?', phone, s.id); } catch (e) { if (/unique|duplicate/i.test(e.message)) taken(); throw e; }
  await log('owner', s.id, 'phone_changed', `${s.phone} → ${phone}`);
  return OK;
});
on('GET', '/api/me', async ctx => {
  let s = await member(ctx);
  const me = { role: s.who, name: s.who === 'staff' ? s.staff_name : s.owner_name }, staffId = s.staff_id ?? null;
  if (!isDemo(s)) await keepLogin(ctx);
  if (!isDemo(s) && !isKnown(await knownPhone(ctx), s.id, staffId)) await rememberPhone(ctx, s.id, staffId);      // phones logged in before phones were remembered
  const base = origin(ctx.req);
  if (await checkPlan(s.id, 5000)) s = await shopById(s.id);      // someone may have paid and closed the page
  return { me, shop: ownerShop(s), plan: planOf(s), menu: await menuOf(s.id), alertKey: await push.publicKey(), shopUrl: `${base}/s/${s.slug}`, boardUrl: `${base}/board/${s.slug}` };
});
on('POST', '/api/pause', async ctx => {
  const s = await member(ctx), now = Date.now();
  if (ctx.body.paused) await run('UPDATE shops SET paused=1, paused_at=? WHERE id=? AND paused=0', now, s.id);
  else { await notePause(s, now, null); await run('UPDATE shops SET paused=0, paused_at=NULL WHERE id=?', s.id); }
  return OK;
});
// Which categories are left off kitchen tickets and the kitchen screen. Everything else goes to the kitchen.
on('PUT', '/api/shop/kitchen', async ctx => {
  const s = await owner(ctx), list = ctx.body.skip;
  if (!s.extras) fail(403, 'Kitchen tickets are not turned on for this shop');
  if (!Array.isArray(list) || list.length > MAX_ITEMS || !list.every(c => typeof c === 'string')) fail(400, 'Choose the categories');
  const skip = [...new Set(list.map(c => str(c, 40, 'Category')))];
  await run('UPDATE shops SET kitchen_skip=? WHERE id=?', JSON.stringify(skip), s.id);
  return { kitchenSkip: skip };
});
on('PUT', '/api/shop/hide', async ctx => {
  const s = await owner(ctx), list = ctx.body.hide;
  if (!Array.isArray(list) || list.length > HIDEABLE.length || !list.every(k => HIDEABLE.includes(k))) fail(400, 'Choose what to hide');
  const hide = [...new Set(list)].join(',');
  await run('UPDATE shops SET hide=? WHERE id=?', hide, s.id);
  return { hide: hideOf({ hide }) };
});
on('PUT', '/api/shop', async ctx => {
  const s = await owner(ctx), b = ctx.body;
  const opens = timeOf(b.opens, 'Opening'), closes = timeOf(b.closes, 'Closing');
  if (opens >= closes) fail(400, 'Closing time must be after opening time');
  const upi = upiOf(b.upiId);
  if (upi !== s.upi_id) {
    await confirmPass('pw:' + s.id, b.password, s.pass, 'Enter your password to change the UPI ID');
  }
  await run('UPDATE shops SET name=?,address=?,gstin=?,fssai=?,opens=?,closes=?,upi_id=?,upi_name=?,shop_type=?,prep_min=? WHERE id=?',
    str(b.name, 60, 'Shop name'), str(b.address, 200, 'Address', false), str(b.gstin, 20, 'GSTIN', false), str(b.fssai, 20, 'FSSAI number', false),
    opens, closes, upi, str(b.upiName, 60, 'Name on UPI account', false),
    b.kind === undefined ? s.shop_type : kindOf(b.kind), b.prepMin === undefined ? s.prep_min : minutesOf(b.prepMin), s.id);
  if (b.payMode !== undefined) await savePayments(s, b);
  if (upi !== s.upi_id) await log('owner', s.id, 'upi_changed', `${s.upi_id || '(none)'} → ${upi || '(none)'}`);
  return OK;
});
// The shop's logo, shown at the top of its menu and bill. PNG keeps a see-through background. Huge images are refused,
// since a phone opening the menu would have to unpack them.
function logoFile(data) {
  const m = /^data:image\/(png|jpeg);base64,/.exec(String(data || '')), buf = m && Buffer.from(String(data).slice(m[0].length), 'base64');
  if (!buf || buf.length < 100 || buf.length > 300_000) fail(400, 'Use a PNG or JPG logo under 300 KB');
  if (m[1] === 'png') {
    const ok = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buf.toString('latin1', 12, 16) === 'IHDR';
    const w = ok && buf.readUInt32BE(16), h = ok && buf.readUInt32BE(20);
    if (!ok || !w || !h || w > 2000 || h > 2000) fail(400, 'That logo could not be used. Try a PNG or JPG up to 2000 pixels wide.');
    return { buf, file: rand(12) + '.png' };
  }
  return { buf: jpeg(data, 300_000), file: rand(12) + '.jpg' };
}
on('PUT', '/api/shop/look', async ctx => {
  const s = await owner(ctx);
  await run('UPDATE shops SET look=? WHERE id=?', lookOf(ctx.body.look), s.id);
  return OK;
});
on('POST', '/api/shop/logo', async ctx => {
  const s = await openOwner(ctx), { buf, file } = logoFile(ctx.body.data);
  await limit('photo:' + s.id, 300, DAY, 'You have added many photos today. Please continue tomorrow.');
  await tx(async () => {
    await run('INSERT INTO photos VALUES (?,?)', file, buf);
    await run('UPDATE shops SET logo=? WHERE id=?', file, s.id);
    if (s.logo) await run('DELETE FROM photos WHERE id=?', s.logo);
  });
  return { logo: `/uploads/${file}` };
}, 450_000);
on('DELETE', '/api/shop/logo', async ctx => {
  const s = await owner(ctx);
  await tx(async () => {
    await run("UPDATE shops SET logo='' WHERE id=?", s.id);
    if (s.logo) await run('DELETE FROM photos WHERE id=?', s.logo);
  });
  return OK;
});

// ---------- new-order alerts on the shop's phones ----------
const MAX_PHONES = 10;
const sessionOf = ctx => sha(cookie(ctx.req, 'billit_owner'));
// What a phone shows when it is woken. Also used for a test, when there is nothing new.
on('GET', '/api/alerts', async ctx => {
  const s = await member(ctx);
  await keepLogin(ctx);
  const rows = await all("SELECT * FROM orders WHERE shop_id=? AND seen=0 AND claimed_at IS NOT NULL AND status IN ('new','paid','open') ORDER BY claimed_at DESC, id DESC LIMIT 100", s.id);
  if (!rows.length) return { title: 'Billit alerts are on', body: 'New orders will show here like this. None are waiting now.', test: true };
  if (rows.length > 1) return { title: `${rows.length} new orders`, body: rows.slice(0, 8).map(o => '#' + o.token).join(', ') + (rows.length > 8 ? ' and more' : '') };
  const [o] = rows, lines = JSON.parse(o.lines);
  const food = lines.slice(0, 3).map(l => `${l.qty} × ${l.name}${l.variant ? ` (${l.variant})` : ''}`).join(', ') + (lines.length > 3 ? ` and ${lines.length - 3} more` : '');
  const where = o.table_no ? `${tableOf(s, o.table_no)} · ` : '';
  return { title: `${where}New order #${o.token} · ₹${(o.total / 100).toLocaleString('en-IN')}`, body: `${food}\n${o.pay_method === 'later' ? (o.status === 'new' ? 'Pay later. Tap to accept it.' : 'Added to the bill.') : o.gateway_payment ? 'Payment confirmed.' : 'Customer says paid. Check your UPI app.'}` };
});
on('POST', '/api/alerts', async ctx => {
  const s = await member(ctx), { endpoint } = ctx.body;
  if (!push.allowed(endpoint)) {
    if (URL.canParse(endpoint)) console.error('Alerts: unknown message service', new URL(endpoint).hostname);
    fail(400, 'Alerts do not work in this browser yet. Please use Chrome.');
  }
  await run('INSERT INTO push_subs (shop_id,session,endpoint,created_at) VALUES (?,?,?,?) ON CONFLICT (endpoint) DO UPDATE SET shop_id=excluded.shop_id, session=excluded.session',
    s.id, sessionOf(ctx), endpoint, Date.now());
  await run('DELETE FROM push_subs WHERE shop_id=? AND id NOT IN (SELECT id FROM push_subs WHERE shop_id=? ORDER BY id DESC LIMIT ?)', s.id, s.id, MAX_PHONES);
  return OK;
});
on('DELETE', '/api/alerts', async ctx => { await run('DELETE FROM push_subs WHERE shop_id=? AND endpoint=?', (await member(ctx)).id, String(ctx.body.endpoint ?? '')); return OK; });
on('POST', '/api/alerts/test', async ctx => {
  const s = await member(ctx);
  await limit('alert:' + s.id, 20, HOUR);
  if (!await push.alertShop(s.id, sessionOf(ctx))) fail(502, 'The test alert could not be sent. Turn alerts off and on again.');
  return OK;
});

// ---------- bills that are paid at the end ----------
async function savePayments(s, b) {
  if (!PAY_MODES.includes(b.payMode)) fail(400, 'Choose how customers pay');
  // Without extras, table names and "we take payment ourselves" are left as they are.
  const names = s.extras ? tableNamesOf(b.tableNames, s) : null;
  const tables = names ? (names.length || Number(b.tables ?? s.table_count)) : Number(b.tables ?? s.table_count), rate = Number(b.gstRate ?? s.gst_rate);
  if (!Number.isInteger(tables) || tables < 0 || tables > 200) fail(400, 'Tables must be 0 to 200');
  if (!GST_MODES.includes(b.gstMode ?? s.gst_mode) || !GST_RATES.includes(rate)) fail(400, 'Choose a GST setting');
  if ((b.gstMode ?? s.gst_mode) !== 'none' && !str(b.gstin ?? s.gstin, 20, 'GSTIN', false)) fail(400, 'Add your GSTIN to show GST on bills');
  if (!s.extras) b = { ...b, selfPay: undefined };
  if (b.selfPay !== undefined && typeof b.selfPay !== 'boolean') fail(400, 'Choose who takes the payment');
  // Names stay only while they match the number of tables; changing the number without names drops them.
  const keepNames = names ? (names.length ? JSON.stringify(names) : '') : tables === s.table_count ? s.table_names : '';
  await run('UPDATE shops SET pay_mode=?, table_count=?, gst_mode=?, gst_rate=?, self_pay=?, table_names=? WHERE id=?', b.payMode, tables, b.gstMode ?? s.gst_mode, rate,
    b.selfPay === undefined ? s.self_pay : Number(b.selfPay), keepNames, s.id);
}
// Table names from the Shop tab: short, letters and numbers (G1, U3, 12A), each used once. [] clears them; undefined keeps them.
function tableNamesOf(list, s) {
  if (list === undefined) return null;
  if (!Array.isArray(list) || list.length > 200) fail(400, 'Table names: up to 200');
  const names = list.map(n => (typeof n === 'string' ? n.trim().toUpperCase() : ''));
  const bad = names.find(n => !/^[A-Z0-9][A-Z0-9-]{0,5}$/.test(n));
  if (bad !== undefined) fail(400, `Table names are up to 6 letters or numbers, like G1 or U3${bad ? `. Check "${bad.slice(0, 10)}"` : ''}`);
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) fail(400, `Table ${twice} is named twice`);
  return names;
}
// What a bill adds up to, from its orders. Cancelled ones don't count.
const COUNTED = "status IN ('new','open','paid','preparing','ready','collected','not_collected')";
async function billsOf(shopId, since) {
  const rows = await all(`SELECT b.*, COALESCE(SUM(o.total) FILTER (WHERE o.${COUNTED}), 0)::bigint AS total, COUNT(o.id) FILTER (WHERE o.${COUNTED})::int AS orders,
      COUNT(o.id) FILTER (WHERE o.status='new')::int AS waiting
    FROM bills b LEFT JOIN orders o ON o.bill_id=b.id WHERE b.shop_id=? AND (b.status='open' OR b.updated_at>?) GROUP BY b.id ORDER BY b.status<>'open', b.table_no NULLS LAST, b.created_at LIMIT 200`, shopId, since);
  return rows.map(billOut);
}
const billOut = b => ({ pid: b.pid, id: b.id, table: b.table_no, name: b.name, status: b.status, total: Number(b.total ?? 0), orders: b.orders, waiting: b.waiting,
  claimed: !!b.claimed_at, utr: b.utr, payMethod: b.pay_method, paidAt: b.paid_at, createdAt: b.created_at, updatedAt: b.updated_at });
const myBill = async ctx => {
  const s = await member(ctx), bill = await get('SELECT * FROM bills WHERE pid=? AND shop_id=?', ctx.params.pid, s.id);
  return { s, bill: bill || fail(404, 'Bill not found') };
};
// Everything the customer's phone shows: each order on the bill, then the total with GST.
async function billView(bill, s) {
  const now = Date.now(), rows = await all('SELECT * FROM orders WHERE bill_id=? ORDER BY id', bill.id);
  const counted = rows.filter(o => !['cancelled', 'expired', 'refunded'].includes(o.status));
  const total = counted.reduce((n, o) => n + o.total, 0), tax = counted.reduce((n, o) => n + o.tax, 0);
  const extra = counted.filter(o => o.gst.startsWith('extra')).reduce((n, o) => n + o.tax, 0);
  const rates = [...new Set(counted.map(o => o.gst).filter(Boolean))];
  const payable = bill.status === 'open' && total > 0 && !!s.upi_id && !s.blocked && !selfPayOf(s);
  return {
    bill: { pid: bill.pid, billNo: bill.bill_no || null, table: bill.table_no, name: bill.name, status: bill.status, claimed: !!bill.claimed_at, payMethod: bill.pay_method, paidAt: bill.paid_at, createdAt: bill.created_at },
    orders: rows.map(o => ({ pid: o.pid, token: o.token, name: o.name, status: o.status, lines: JSON.parse(o.lines), total: o.total, tax: o.tax, gst: o.gst, createdAt: o.created_at,
      readyIn: ['paid', 'open'].includes(o.status) && o.ready_at ? Math.max(0, o.ready_at - now) : null })),
    subtotal: total - extra, tax, total, gst: rates.length === 1 ? { mode: rates[0].split(':')[0], rate: Number(rates[0].split(':')[1]) } : rates.length ? { mode: 'mixed' } : null,
    shop: { ...publicShop(s), gstin: s.gstin, fssai: s.fssai },
    upi: payable ? { id: s.upi_id, name: s.upi_name || s.name, link: upiLink(s, { total, token: bill.table_no ? tableOf(s, bill.table_no) : bill.name }) } : null,
  };
}
const billByPid = async pid => (await get('SELECT * FROM bills WHERE pid=?', pid)) || fail(404, 'Bill not found');
on('GET', '/api/b/:pid', async ctx => { const bill = await billByPid(ctx.params.pid); return billView(bill, await shopById(bill.shop_id)); });
on('GET', '/api/b/:pid/upi', async ctx => {
  const bill = await billByPid(ctx.params.pid), v = await billView(bill, await shopById(bill.shop_id));
  return v.upi ? svg(ctx, v.upi.link) : fail(404, 'Not available');
});
// The customer says they paid the bill by UPI. Staff still check their UPI app before closing it.
on('POST', '/api/b/:pid/claim', async ctx => {
  const bill = await billByPid(ctx.params.pid), now = Date.now();
  if (isDemo(await shopById(bill.shop_id))) return OK;      // nothing to pay in the demo
  await limit(`claim:${bill.shop_id}:${clientIp(ctx.req)}`, 30, 10 * MIN, 'Too many payments from this network. Please show your payment at the counter.');
  const done = await get("UPDATE bills SET claimed_at=COALESCE(claimed_at, ?), utr=?, updated_at=? WHERE id=? AND status='open' RETURNING claimed_at", now, str(ctx.body.utr, 30, 'Reference', false), now, bill.id);
  if (!done) fail(409, 'This bill is already closed.');
  if (done.claimed_at === now) await push.alertShop(bill.shop_id);
  return OK;
});
// Staff close a bill when it is paid. Its orders then count as sales, at this time.
on('POST', '/api/bills/:pid/close', async ctx => {
  const { s, bill } = await myBill(ctx), method = ctx.body.method, now = Date.now();
  // 'own': the shop took the payment itself, at its counter. Only for shops that chose that.
  if (!['cash', 'upi'].includes(method) && !(method === 'own' && selfPayOf(s))) fail(400, 'Choose cash or UPI');
  await tx(async () => {
    const b = await get('SELECT * FROM bills WHERE id=? FOR UPDATE', bill.id);
    if (b.status !== 'open') fail(409, 'This bill was just changed on another screen.');
    if (await get("SELECT id FROM orders WHERE bill_id=? AND status='new'", b.id)) fail(409, 'An order on this bill is waiting. Accept or cancel it first.');
    const paid = await all("UPDATE orders SET status='paid', paid_at=?, pay_method=?, seen=1, updated_at=? WHERE bill_id=? AND status='open' RETURNING id", now, method, now, b.id);
    await run('UPDATE bills SET status=?, pay_method=?, paid_at=?, updated_at=? WHERE id=?', paid.length ? 'paid' : 'cancelled', method, now, now, b.id);
    if (paid.length && !b.bill_no) await nextBillNo('bills', b.id, s.id);
  });
  return OK;
});

// Bill numbers. The shop's row is locked while its count goes up, so two bills never get the same number. Call inside a
// transaction that holds the bill's or order's row. The first is 1.
async function nextBillNo(table, id, shopId) {
  const { bill_seq: n } = await get('UPDATE shops SET bill_seq=bill_seq+1 WHERE id=? RETURNING bill_seq', shopId);
  await run(`UPDATE ${table} SET bill_no=? WHERE id=?`, n, id);
  return n;
}
// Printing a bill gives it its number, if it doesn't have one yet: a table's bill with something on it, or an order that is
// a sale and not on a table's bill (those print as the bill's number). Reprints keep the number.
on('POST', '/api/print/:kind/:pid', async ctx => {
  const s = await member(ctx), table = { bill: 'bills', order: 'orders' }[ctx.params.kind] || fail(404, 'Not found');
  return tx(async () => {
    const row = await get(`SELECT * FROM ${table} WHERE pid=? AND shop_id=? FOR UPDATE`, ctx.params.pid, s.id) || fail(404, 'Not found');
    if (row.bill_no) return { billNo: row.bill_no };
    const sale = table === 'bills'
      ? ['open', 'paid'].includes(row.status) && !!await get(`SELECT id FROM orders WHERE bill_id=? AND status IN ('open',${SALE.slice(1)}`, row.id)
      : !row.bill_id && SALE.includes(`'${row.status}'`);
    return { billNo: sale ? await nextBillNo(table, row.id, s.id) : null };
  });
});
// One button prints an order's tickets again: the device with the kitchen printer prints the kitchen's food, the one with
// the counter printer the drinks and desserts. Each device sees the count go up and prints its own part once.
on('POST', '/api/orders/:pid/reprint', async ctx => {
  const s = await member(ctx);
  if (!s.extras) fail(403, 'Kitchen tickets are not turned on for this shop');
  await limit('kot:' + s.id, 300, HOUR, 'Too many reprints. Please wait a few minutes.');
  const o = await get("UPDATE orders SET kot_seq=kot_seq+1 WHERE pid=? AND shop_id=? AND status IN ('paid','open') RETURNING kot_seq, token, table_no", String(ctx.params.pid), s.id);
  if (!o) {
    await get('SELECT id FROM orders WHERE pid=? AND shop_id=?', String(ctx.params.pid), s.id) || fail(404, 'Order not found');
    fail(409, 'This order is not being made any more, so it has no tickets to print.');
  }
  await log(s.who, s.id, 'tickets_reprinted', `Token ${o.token}${o.table_no ? `, ${tableOf(s, o.table_no)}` : ''}${by(s)}`);
  return { kotSeq: o.kot_seq };
});
on('POST', '/api/bills/:pid/cancel', async ctx => {
  const { s, bill } = await myBill(ctx), now = Date.now();
  await tx(async () => {
    const b = await get('SELECT * FROM bills WHERE id=? FOR UPDATE', bill.id);
    if (b.status !== 'open') fail(409, 'This bill was just changed on another screen.');
    await run("UPDATE orders SET status='cancelled', seen=1, updated_at=? WHERE bill_id=? AND status IN ('new','open')", now, b.id);
    await run("UPDATE bills SET status='cancelled', updated_at=? WHERE id=?", now, b.id);
  });
  await log(s.who, s.id, 'bill_cancelled', (bill.table_no ? tableOf(s, bill.table_no) : bill.name) + by(s));
  return OK;
});
// Undo for a bill closed or cancelled by mistake, the same day.
on('POST', '/api/bills/:pid/reopen', async ctx => {
  const { s, bill } = await myBill(ctx), now = Date.now();
  if (bill.status === 'open') return OK;
  if (bill.updated_at < now - 12 * HOUR) fail(409, 'This bill is too old to open again.');
  if (s.who === 'staff' && bill.status === 'paid' && !(bill.paid_at > now - UNDO)) fail(403, UNDO_LATE);
  const paid = bill.status === 'paid' && (await get("SELECT COALESCE(SUM(total),0)::bigint AS t FROM orders WHERE bill_id=? AND status='paid'", bill.id)).t;
  try {
    await tx(async () => {
      await run("UPDATE orders SET status='open', paid_at=NULL, pay_method='later', updated_at=? WHERE bill_id=? AND status IN ('paid','cancelled') AND updated_at>=?", now, bill.id, bill.updated_at);
      await run("UPDATE bills SET status='open', paid_at=NULL, pay_method='', updated_at=? WHERE id=?", now, bill.id);
    });
  } catch (e) { throw isDuplicate(e) ? new Fail(409, `${tableOf(s, bill.table_no)} already has a new bill.`) : e; }
  await log(s.who, s.id, 'bill_reopened', (bill.table_no ? tableOf(s, bill.table_no) : bill.name) + (bill.status === 'paid' ? `, was paid ${rupees(paid)}` : '') + by(s));
  return OK;
});

// ---------- staff ----------
// The owner adds staff with their own mobile number and a password. Staff handle orders and bills, and mark items sold out.
const MAX_STAFF = 20;
const staffOf = async shopId => (await all(`SELECT st.id, st.name, st.phone, st.created_at,
    (SELECT COUNT(*) FROM sessions se WHERE se.staff_id=st.id AND se.kind='staff' AND se.expires>?)::int AS phones FROM staff st WHERE st.shop_id=? ORDER BY st.id`, Date.now(), shopId))
  .map(r => ({ id: r.id, name: r.name, phone: r.phone, phones: r.phones, createdAt: r.created_at }));
const myStaff = async ctx => {
  const s = await owner(ctx);
  return { s, m: (await get('SELECT * FROM staff WHERE id=? AND shop_id=?', idOf(ctx.params.id), s.id)) || fail(404, 'Staff member not found') };
};
on('GET', '/api/staff', async ctx => staffOf((await owner(ctx)).id));
on('POST', '/api/staff', async ctx => {
  const s = await owner(ctx), b = ctx.body, name = str(b.name, 40, 'Staff name'), phone = phoneOf(b.phone);
  // Adding someone gives them the orders, so it needs the owner's password, like changing the UPI ID.
  await confirmPass('pw:' + s.id, b.ownerPassword, s.pass, 'Your own password is wrong');
  passOf(b.password, phone, [s.name, s.owner_name, name]);
  const taken = 'This number already has a Billit login. Use the staff member\'s own mobile number.';
  if (await get('SELECT id FROM shops WHERE phone=?', phone)) fail(409, taken);
  if ((await get('SELECT COUNT(*)::int AS n FROM staff WHERE shop_id=?', s.id)).n >= MAX_STAFF) fail(409, `A shop can have up to ${MAX_STAFF} staff. Remove someone first.`);
  try { await run('INSERT INTO staff (shop_id,name,phone,pass,created_at) VALUES (?,?,?,?,?)', s.id, name, phone, await hashPass(b.password), Date.now()); }
  catch (e) { throw isDuplicate(e) ? new Fail(409, taken) : e; }
  await log('owner', s.id, 'staff_added', name);
  return staffOf(s.id);
});
// A new password logs the staff member out on every phone.
on('POST', '/api/staff/:id/password', async ctx => {
  const { s, m } = await myStaff(ctx);
  await run('UPDATE staff SET pass=? WHERE id=?', await hashPass(passOf(ctx.body.password, m.phone, [s.name, s.owner_name, m.name])), m.id);
  await run('DELETE FROM sessions WHERE staff_id=?', m.id);
  await log('owner', s.id, 'staff_password_reset', m.name);
  return staffOf(s.id);
});
on('DELETE', '/api/staff/:id', async ctx => {
  const { s, m } = await myStaff(ctx);
  await tx(async () => {
    await run('DELETE FROM sessions WHERE staff_id=?', m.id);      // their alerts go with their logins
    await run('DELETE FROM staff WHERE id=?', m.id);
  });
  await log('owner', s.id, 'staff_removed', m.name);
  return staffOf(s.id);
});

// What has happened in the shop: logins, password and UPI changes, staff changes, and sales taken off the books.
on('GET', '/api/activity', async ctx => {
  const s = await owner(ctx);
  return (await all('SELECT at, actor, action, detail FROM log WHERE shop_id=? ORDER BY id DESC LIMIT 100', s.id)).map(r => ({ at: Number(r.at), actor: r.actor, action: r.action, detail: r.detail }));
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
  await confirmPass('pw:' + s.id, b.password, s.pass, 'Your Billit password is wrong');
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
on('POST', '/api/items/:id/available', async ctx => { await run('UPDATE items SET available=? WHERE id=?', ctx.body.available ? 1 : 0, (await myItem(ctx, openMember)).id); return OK; });
// A whole category at once: rename it (an existing name joins the two), or mark every item in it sold out or back on.
const myCategory = async (ctx, s) => {
  const name = str(ctx.body.category, 40, 'Category');
  const { n } = await get('SELECT COUNT(*)::int AS n FROM items WHERE shop_id=? AND category=? AND deleted=0', s.id, name);
  return n ? name : fail(404, 'That category is not on your menu');
};
on('POST', '/api/categories/rename', async ctx => {
  const s = await openOwner(ctx), from = await myCategory(ctx, s), to = str(ctx.body.to, 40, 'New name');
  await run('UPDATE items SET category=? WHERE shop_id=? AND category=? AND deleted=0', to, s.id, from);
  // A renamed category keeps its place: in or out of the kitchen.
  const skip = skipOf(s);
  if (skip.includes(from)) await run('UPDATE shops SET kitchen_skip=? WHERE id=?', JSON.stringify([...new Set(skip.map(c => (c === from ? to : c)))]), s.id);
  return OK;
});
on('POST', '/api/categories/available', async ctx => {
  const s = await openMember(ctx), name = await myCategory(ctx, s);
  await run('UPDATE items SET available=? WHERE shop_id=? AND category=? AND deleted=0', ctx.body.available ? 1 : 0, s.id, name);
  return OK;
});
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
  const s = await member(ctx), now = Date.now(), since = now - 2 * DAY;
  await expire(s.id);
  await checkPending(s);
  // An order reaches the shop only once the customer has paid. Unpaid ones are kept apart, with no alert,
  // so staff can still find the order of someone who paid and closed the page.
  const UNPAID = `status IN ('new','expired','cancelled') AND claimed_at IS NULL`;
  const recent = where => all(`SELECT * FROM orders WHERE shop_id=? AND ${where} AND updated_at>? ORDER BY updated_at DESC LIMIT 100`, s.id, since);
  const [active, done, unpaid] = await Promise.all([
    // While its timer runs an order is on the screen. When the time is up it moves to Finished by itself.
    all(`SELECT * FROM orders WHERE shop_id=? AND ((status IN ('paid','open') AND ready_at>?) OR (status='new' AND claimed_at IS NOT NULL)) ORDER BY COALESCE(ready_at, created_at), id LIMIT 500`, s.id, now),
    all(`SELECT * FROM orders WHERE shop_id=? AND (status IN ('collected','not_collected','refunded') OR (status IN ('cancelled','expired') AND claimed_at IS NOT NULL)
      OR (status IN ('paid','open','preparing','ready') AND COALESCE(ready_at, 0)<=?)) AND GREATEST(updated_at, COALESCE(ready_at, 0))>? ORDER BY GREATEST(updated_at, COALESCE(ready_at, 0)) DESC LIMIT 100`, s.id, now, since),
    recent(UNPAID),
  ]);
  const bills = await billsOf(s.id, since);
  return { active: active.map(orderOut), done: done.map(orderOut), unpaid: unpaid.map(orderOut), paused: !!s.paused, blocked: !!s.blocked, gatewayError: !!s.gateway_error, plan: planOf(s), tomorrow: dayStart(istDay(now)) + DAY, now, bills, kitchenSkip: skipOf(s) };
});
on('POST', '/api/orders/seen', async ctx => { await run('UPDATE orders SET seen=1 WHERE shop_id=? AND seen=0 AND claimed_at IS NOT NULL', (await member(ctx)).id); return OK; });
on('POST', '/api/orders/:pid/status', async ctx => {
  const s = await member(ctx), o = await orderByPid(ctx.params.pid), { from, to } = ctx.body;
  const clash = 'This order was just changed on another screen.';
  if (o.shop_id !== s.id) fail(404, 'Order not found');
  if (s.who === 'staff' && (to === 'refunded' || from === 'refunded')) fail(403, 'Only the shop owner can mark refunds.');
  if (o.status !== from) fail(409, clash);
  // Undoing a sale takes money off the books, so staff can do it only just after, to fix a wrong tap.
  if (s.who === 'staff' && from === 'paid' && to === 'new' && !(o.paid_at > Date.now() - UNDO)) fail(403, UNDO_LATE);
  if (!NEXT[from]?.includes(to)) fail(400, 'That change is not allowed');
  // Pay-later orders are accepted into their bill, and are paid when the whole bill is.
  const onBill = o.pay_method === 'later';
  if (onBill !== (to === 'open' || from === 'open') && !(onBill && ['new', 'cancelled'].includes(to))) fail(400, onBill ? 'This order is paid with its bill. Use Bills.' : 'That change is not allowed');
  if (onBill && (await get('SELECT status FROM bills WHERE id=?', o.bill_id))?.status !== 'open') fail(409, 'This bill is already closed.');
  // The first payment time is kept, so undoing a step never moves a sale to another day.
  const now = Date.now(), paidAt = ['new', 'cancelled', 'open'].includes(to) ? null : o.paid_at ?? now;
  // Undoing back to "new" keeps the order on the shop's screen instead of hiding it as unpaid.
  const claimedAt = to === 'new' ? o.claimed_at ?? now : o.claimed_at;
  // Marking paid starts the timer. Undoing a refund keeps the time it had.
  const readyAt = (to === 'paid' && from !== 'refunded') || to === 'open' ? readyAfterPay(o, s, now) : to === 'new' ? null : o.ready_at;
  const done = await get('UPDATE orders SET status=?, paid_at=?, claimed_at=?, ready_at=?, seen=1, updated_at=? WHERE id=? AND status=? RETURNING id', to, paidAt, claimedAt, readyAt, now, o.id, from);
  if (!done) fail(409, clash);
  if (to === 'open') await run('UPDATE bills SET accepted=1, updated_at=? WHERE id=?', now, o.bill_id);
  if (to === 'refunded') await log('owner', s.id, 'refunded', `#${o.token}`);
  // Taking food or a sale off the books is shown to the owner, with who did it.
  if (from === 'paid' && to === 'new') await log(s.who, s.id, 'sale_undone', `#${o.token}, ${rupees(o.total)}${by(s)}`);
  if (from === 'open' && to === 'cancelled') await log(s.who, s.id, 'removed_from_bill', `#${o.token}, ${rupees(o.total)}${o.table_no ? `, ${tableOf(s, o.table_no)}` : ''}${by(s)}`);
  return OK;
});
// "+5 min" moves the time on, "Ready now" ends it, and a finished order can be brought back for a few more minutes.
on('POST', '/api/orders/:pid/time', async ctx => {
  const s = await member(ctx), o = await orderByPid(ctx.params.pid), now = Date.now(), { minutes, done } = ctx.body;
  if (o.shop_id !== s.id) fail(404, 'Order not found');
  if (!['paid', 'open'].includes(o.status)) fail(409, 'Only orders being made have a timer');
  if (!done && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 60)) fail(400, 'Add 1 to 60 minutes');
  const readyAt = done ? now : Math.max(o.ready_at ?? 0, now) + minutes * MIN;
  await run('UPDATE orders SET ready_at=?, updated_at=? WHERE id=?', readyAt, now, o.id);
  return { readyAt };
});
on('GET', '/api/reports', async ctx => {
  const s = await openOwner(ctx), q = ctx.url.searchParams, day = q.get('day') || istDay(Date.now()), span = Number(q.get('span'));
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(dayStart(day))) fail(400, 'Date is not valid');
  return reportFor(s, day, [1, 7, 30].includes(span) ? span : 1);
});
// ---------- sales forecast ----------
// For the shops the Billit team turned extras on for, and the demo. The model itself is in forecast.js.
const canForecast = s => !!s.extras || isDemo(s);
const dayNo = ms => Math.floor((ms + 5.5 * HOUR) / DAY), dayText = n => new Date(n * DAY).toISOString().slice(0, 10);
const LONG_PAUSE = 120;      // minutes. A day paused longer than this is not a normal day, so the model doesn't learn from it.

// Adds the time a shop has been paused to its days, counting only opening hours: many shops stay paused overnight.
async function notePause(s, now, next) {
  if (!s.paused || !s.paused_at) return;
  if (!await get('UPDATE shops SET paused_at=? WHERE id=? AND paused_at=? RETURNING id', next, s.id, s.paused_at)) return;      // noted on another screen
  const clock = (day, t) => dayStart(day) + Number(t.slice(0, 2)) * HOUR + Number(t.slice(3)) * MIN;
  for (let n = Math.max(dayNo(s.paused_at), dayNo(now) - WINDOW); n <= dayNo(now); n++) {
    const day = dayText(n), min = Math.round((Math.min(now, clock(day, s.closes)) - Math.max(s.paused_at, clock(day, s.opens))) / MIN);
    if (min > 0) await run('INSERT INTO sales_days (shop_id,day,paused_min) VALUES (?,?,?) ON CONFLICT (shop_id, day) DO UPDATE SET paused_min=sales_days.paused_min+excluded.paused_min', s.id, n, min);
  }
}
// Saves the shop's daily sales up to yesterday, trains on them and saves the next 7 days. Safe to run any number of times.
async function learnShop(s, now = Date.now()) {
  const today = dayNo(now), saved = await get('SELECT result FROM forecast_models WHERE shop_id=? AND trained_on=?', s.id, today);
  if (saved) return JSON.parse(saved.result);
  return tx(async () => {
    await run('SELECT pg_advisory_xact_lock(7240116, CAST(? AS integer))', s.id);      // one at a time for each shop
    const last = await get('SELECT trained_on, result FROM forecast_models WHERE shop_id=?', s.id);
    if (last?.trained_on === today) return JSON.parse(last.result);
    await notePause(await shopById(s.id), now, now);
    // Recent days are counted again each time, because a sale can still be undone or refunded, and a missed night is caught up.
    const from = last ? Math.min(today - 35, last.trained_on - 1) : today - WINDOW, since = from * DAY - 5.5 * HOUR;
    await run('UPDATE sales_days SET orders=0, revenue=0 WHERE shop_id=? AND day>=?', s.id, from);
    await run(`INSERT INTO sales_days (shop_id,day,orders,revenue) SELECT shop_id, ((paid_at+19800000)/86400000)::int, COUNT(*)::int, SUM(total)::bigint FROM orders
      WHERE shop_id=? AND paid_at>=? AND paid_at<? AND status IN ${SALE} GROUP BY 1,2 ON CONFLICT (shop_id, day) DO UPDATE SET orders=excluded.orders, revenue=excluded.revenue`, s.id, since, today * DAY - 5.5 * HOUR);
    const days = await all('SELECT day, orders, revenue, paused_min FROM sales_days WHERE shop_id=? AND day>=? AND day<? ORDER BY day', s.id, today - WINDOW, today);
    const out = forecast(days.map(d => ({ ...d, revenue: Number(d.revenue), skip: d.paused_min > LONG_PAUSE })), today);
    await run('INSERT INTO forecast_models VALUES (?,?,?) ON CONFLICT (shop_id) DO UPDATE SET trained_on=excluded.trained_on, result=excluded.result', s.id, today, JSON.stringify(out));
    for (const d of out.days || []) await run('INSERT INTO forecasts VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING', s.id, today, d.day, d.mid, d.low, d.high, d.orders);
    await run('DELETE FROM forecasts WHERE shop_id=? AND made_on<?', s.id, today - 90);
    return out;
  });
}
on('GET', '/api/forecast', async ctx => {
  const s = await openOwner(ctx), today = dayNo(Date.now());
  if (!canForecast(s)) return { state: 'off' };
  let f;
  try { f = await learnShop(s); }      // already done last night, unless the nightly run was missed
  catch (e) { console.error(`Forecast for shop ${s.id}:`, e); return { state: 'error' }; }
  if (f.state !== 'ready') return { state: f.state, have: f.have, need: f.need };
  const [past, before] = await Promise.all([
    all('SELECT day, revenue FROM sales_days WHERE shop_id=? AND day>=? AND day<? ORDER BY day', s.id, today - 28, today),
    get(`SELECT COUNT(*)::int AS n, SUM(f.revenue)::bigint AS guess, SUM(COALESCE(d.revenue,0))::bigint AS happened FROM forecasts f
      LEFT JOIN sales_days d ON d.shop_id=f.shop_id AND d.day=f.for_day WHERE f.shop_id=? AND f.made_on=?`, s.id, today - AHEAD),
  ]);
  const sold = new Map(past.map(d => [d.day, Number(d.revenue)]));
  return {
    state: 'ready', week: f.week, off: Math.round(f.weekError * 100),
    days: f.days.map(d => ({ ...d, day: dayText(d.day), special: specialDay(dayText(d.day)) })),
    past: Array.from({ length: 28 }, (_, i) => ({ day: dayText(today - 28 + i), total: sold.get(today - 28 + i) || 0 })),
    last: before.n === AHEAD ? { guess: Number(before.guess), happened: Number(before.happened) } : null,
  };
});
// Every night, soon after midnight in India (see vercel.json). Vercel sends the secret. Without one this address is off, and
// forecasts are worked out when an owner opens Reports. Shops waiting longest go first, so a slow night is finished the next.
on('GET', '/api/cron/forecast', async ctx => {
  const secret = process.env.CRON_SECRET || '', sent = String(ctx.req.headers.authorization || '');
  if (secret.length < 16 || !crypto.timingSafeEqual(Buffer.from(sha(sent)), Buffer.from(sha('Bearer ' + secret)))) fail(401, 'Not allowed');
  const began = Date.now(), today = dayNo(began);
  const shops = await all('SELECT s.* FROM shops s LEFT JOIN forecast_models m ON m.shop_id=s.id WHERE s.blocked=0 AND (s.extras=1 OR s.slug=?) AND COALESCE(m.trained_on,0)<? ORDER BY COALESCE(m.trained_on,0), s.id', DEMO.slug, today);
  let done = 0, failed = 0;
  for (const s of shops) {
    if (Date.now() - began > 80_000) break;
    try { await learnShop(s); done++; } catch (e) { failed++; console.error(`Forecast for shop ${s.id}:`, e); }
  }
  return { done, failed, left: shops.length - done - failed };
});
on('GET', '/api/qr', async ctx => {
  const s = await openOwner(ctx);
  if (!s.qr_at) await run('UPDATE shops SET qr_at=? WHERE id=?', Date.now(), s.id);
  // A table's own QR opens the menu with its table number filled in (?t=5). Customers can still change it.
  const t = ctx.url.searchParams.get('t');
  if (t !== null && !s.extras) fail(403, 'Table QR codes are not turned on for this shop');
  if (t !== null && !(/^\d{1,3}$/.test(t) && Number(t) >= 1 && Number(t) <= s.table_count)) fail(400, 'No such table');
  return svg(ctx, `${origin(ctx.req)}/s/${s.slug}${t ? `?t=${Number(t)}` : ''}`);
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
  const { phone, seen, billId, ...order } = orderOut(o);
  const bill = o.bill_id && await get('SELECT pid, device FROM bills WHERE id=?', o.bill_id);
  const payable = o.status === 'new' && o.pay_method === 'upi' && !s.blocked;
  return {
    order, shop: { ...publicShop(s), gstin: s.gstin, fssai: s.fssai }, billPid: seesBill(o, bill),
    msLeft: o.status !== 'new' || o.claimed_at ? null : Math.max(0, o.created_at + PAY_WITHIN - Date.now()),
    readyIn: ['paid', 'open'].includes(o.status) && o.ready_at ? Math.max(0, o.ready_at - Date.now()) : null,      // counted here, so a wrong phone clock doesn't matter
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
  const shop = await shopById(shop_id);
  if (isDemo(shop)) return OK;      // nothing to pay in the demo
  if (shop.gateway_key) fail(409, 'Payments at this shop are confirmed automatically. Please reload this page.');
  await limit(`claim:${shop_id}:${clientIp(ctx.req)}`, 30, 10 * MIN, 'Too many payments from this network. Please show your payment at the counter.');
  // Only the first "I have paid" rings at the shop. Tapping again can't ring it once staff have seen it.
  const done = await get(`UPDATE orders SET status='new', seen=CASE WHEN claimed_at IS NULL THEN 0 ELSE seen END, claimed_at=COALESCE(claimed_at, ?), utr=?, updated_at=? WHERE pid=? AND status IN ('new','expired') AND created_at>? RETURNING claimed_at`,
    now, utr, now, ctx.params.pid, now - DAY);
  if (!done) { await orderByPid(ctx.params.pid); fail(409, 'This order can no longer be updated. Please speak to the shop.'); }
  if (done.claimed_at === now) await push.alertShop(shop_id);      // the first tap only
  return OK;
});
on('POST', '/api/o/:pid/cancel', async ctx => {
  const done = await get(`UPDATE orders SET status='cancelled', updated_at=? WHERE pid=? AND status='new' AND (claimed_at IS NULL OR pay_method='later') RETURNING id`, Date.now(), ctx.params.pid);
  if (!done) { await orderByPid(ctx.params.pid); fail(409, 'Please ask the shop to cancel this order.'); }
  return OK;
});
on('GET', '/api/board/:slug', async ctx => {
  const s = await shopBySlug(ctx.params.slug), tomorrow = dayStart(istDay(Date.now())) + DAY;
  // Numbers stay under "Ready" for 15 minutes after their time is up.
  const now = Date.now(), rows = await all(`SELECT token, ready_at FROM orders WHERE shop_id=? AND status IN ('paid','open') AND ready_at>? AND ready_at<? ORDER BY ready_at, id`, s.id, now - 15 * MIN, tomorrow);
  const tokens = ready => rows.filter(o => (o.ready_at <= now) === ready).map(o => o.token);
  shareBriefly(ctx);
  return { name: s.name, preparing: tokens(false), ready: tokens(true) };
});
on('GET', '/uploads/:id.:ext', async ctx => {
  const type = { jpg: 'image/jpeg', png: 'image/png' }[ctx.params.ext] || fail(404, 'Not found');
  const p = (await get('SELECT data FROM photos WHERE id=?', `${ctx.params.id}.${ctx.params.ext}`)) || fail(404, 'Not found');
  ctx.res.setHeader('Content-Type', type);
  ctx.res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
  ctx.res.end(Buffer.from(p.data));
});

// ---------- routes: Billit team ----------
on('POST', '/api/admin/login', async ctx => {
  const ip = clientIp(ctx.req);
  await limit('admin:' + ip, 8, 15 * MIN);
  await limit('admin:all', 30, HOUR, 'Admin login is paused for a while after many wrong tries.');      // however many networks are used
  if (!crypto.timingSafeEqual(Buffer.from(sha(String(ctx.body.password ?? ''))), Buffer.from(sha(adminPassword())))) {
    await log('admin', null, 'login_failed', `from ${ip}`);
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
    all('SELECT l.*, s.name AS shop FROM log l LEFT JOIN shops s ON s.id=l.shop_id WHERE s.slug IS DISTINCT FROM ? ORDER BY l.id DESC LIMIT 100', DEMO.slug),
    get("SELECT COALESCE(SUM(amount),0)::bigint AS month FROM plan_payments WHERE gateway_payment<>'' AND paid_at>=?", dayStart(istDay(Date.now()).slice(0, 8) + '01')),
  ]);
  return {
    shops: shops.map(s => ({
      id: s.id, name: s.name, kind: KINDS[s.shop_type]?.[0] || '', slug: s.slug, ownerName: s.owner_name, phone: s.phone, address: s.address, upiId: s.upi_id, until: plan.paidUntil(s), free: !s.paid_until, locked: isLocked(s),
      auto: s.gateway_key ? (isTest(s) ? 'test' : 'live') : '',
      blocked: !!s.blocked, extras: !!s.extras, createdAt: s.created_at, items: s.items, orders: s.orders, today: s.today, sales: s.sales, unpaid: s.unpaid,
      stage: s.orders ? 'Taking orders' : !s.items ? 'No menu yet' : !canPay(s) ? 'No UPI ID' : !s.qr_at ? 'QR not opened' : 'Waiting for first order',
    })),
    plans: { ready: !!billitKeys(), test: !!billitKeys()?.id.startsWith('rzp_test_'), price: plan.PRICE, month: income.month },
    newToday: shops.filter(s => s.created_at >= t0).length, reports, log: activity,
  };
});
on('GET', '/api/admin/export', async ctx => {
  await admin(ctx);
  const out = { exportedAt: new Date().toISOString() };
  for (const t of ['shops', 'staff', 'items', 'orders', 'reports', 'log', 'plan_payments']) out[t] = await all(`SELECT * FROM ${t} ORDER BY id`);
  for (const s of [...out.shops, ...out.staff]) delete s.pass;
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
// Extras: table names, own payments, kitchen and counter tickets. Only the Billit team turns them on.
on('POST', '/api/admin/shops/:id/extras', async ctx => {
  const s = await anyShop(ctx);
  if (typeof ctx.body.on !== 'boolean') fail(400, 'Choose on or off');
  await tx(async () => { await run('UPDATE shops SET extras=? WHERE id=?', ctx.body.on ? 1 : 0, s.id); await log('admin', s.id, ctx.body.on ? 'extras_on' : 'extras_off', ''); });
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
  [/^\/bill\/[\w-]+$/, 'bill.html'], [/^\/b\/[\w-]+$/, 'tab.html'], [/^\/board\/[\w-]+$/, 'board.html'], [/^\/admin$/, 'admin.html'], [/^\/plan$/, 'plan.html'],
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
