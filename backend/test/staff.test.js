import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keep } from './jar.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '', BILLIT_RAZORPAY_KEY_ID: '', BILLIT_RAZORPAY_KEY_SECRET: '', BILLIT_CHANGES_PER_MINUTE: '5000' });
let db, server, base, slug, dal, n = 0;
// Each client is one phone, with its own cookies.
const client = () => {
  let cookie = '';
  const go = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    cookie = keep(cookie, r);
    return { status: r.status, data: await r.json() };
  };
  return go;
};
const owner = client(), other = client(), guest = client();
const reg = { name: 'Sharma Dhaba', ownerName: 'Om', phone: '9876543210', password: 'secret-pass', upiId: 'om@okaxis', kind: 'restaurant' };
const OWNER_PW = reg.password;
const add = (who, body) => who('POST', '/api/staff', { name: 'Ravi', phone: '9000000001', password: 'tea-and-toast-7', ownerPassword: OWNER_PW, ...body });
// Like real staff, each person keeps using their own phone unless a test needs another one.
const phones = {};
const login = async (phone, password, fresh = false) => { const c = fresh ? client() : (phones[phone] ??= client()); return { c, r: await c('POST', '/api/login', { phone, password }) }; };
const base0 = () => base;
const cookieFor = async phone => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, password: OWNER_PW }) }); return r.headers.getSetCookie().map(x => x.split(';')[0]).join('; '); };
// What a customer pays for a cart, with GST added on top if an earlier test turned that on.
const priced = async paise => { const { gst } = (await guest('GET', `/api/s/${slug}`)).data.shop; return gst.mode === 'extra' ? paise + Math.round(paise * gst.rate / 100) : paise; };
const order = over => guest('POST', `/api/s/${slug}/orders`, { clientKey: 'k' + ++n, device: 'd' + n, name: 'Asha', items: [{ id: dal, variant: '', qty: 1 }], expectedTotal: 18000, pay: 'later', table: 3, ...over });
const logs = async action => (await db.all('SELECT detail FROM log WHERE action=? ORDER BY id', action)).map(r => r.detail);

before(async () => {
  db = await import('../db.js');
  server = http.createServer((await import('../app.js')).handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  assert.equal((await owner('POST', '/api/register', reg)).status, 200);
  assert.equal((await other('POST', '/api/register', { ...reg, name: 'Other Cafe', ownerName: 'Meera', phone: '9876543211' })).status, 200);
  assert.equal((await owner('PUT', '/api/shop', { name: reg.name, opens: '00:00', closes: '23:59', upiId: reg.upiId, payMode: 'both', tables: 10, gstMode: 'none', gstRate: 5 })).status, 200);
  slug = (await owner('GET', '/api/me')).data.shop.slug;
  await db.run('UPDATE shops SET extras=1 WHERE slug=?', slug);      // table names, own payments, tickets: turned on by the Billit team
  dal = (await owner('POST', '/api/items', { category: 'Main', name: 'Dal Tadka', variants: [{ label: '', price: 180 }] })).data.id;
});
after(async () => { server.close(); server.closeAllConnections(); await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the owner adds a staff member, who logs in with their own number and is told apart from the owner', async () => {
  const r = await add(owner);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.map(m => [m.name, m.phone, m.phones]), [['Ravi', '9000000001', 0]]);
  assert.ok(!JSON.stringify(r.data).includes('pass'));
  const { c, r: lr } = await login('9000000001', 'tea-and-toast-7');
  assert.equal(lr.status, 200);
  const me = (await c('GET', '/api/me')).data;
  assert.deepEqual(me.me, { role: 'staff', name: 'Ravi' });
  assert.equal(me.shop.slug, slug);
  assert.deepEqual((await owner('GET', '/api/me')).data.me, { role: 'owner', name: 'Om' });
  assert.equal((await owner('GET', '/api/staff')).data[0].phones, 1);
  assert.deepEqual(await logs('staff_added'), ['Ravi']);
  assert.ok((await logs('logged_in')).some(d => d.startsWith('Ravi ')));
});

test('adding staff needs the owner, their password, a new number and a hard password', async () => {
  const before = (await owner('GET', '/api/staff')).data.length;
  assert.equal((await add(owner, { phone: '9000000002', ownerPassword: 'wrong-pass-1' })).status, 403);
  assert.equal((await add(owner, { phone: '9000000002', ownerPassword: undefined })).status, 403);
  assert.equal((await add(owner, { phone: '9000000001' })).status, 409);      // already staff here
  assert.equal((await add(owner, { phone: '9876543211' })).status, 409);      // another shop's owner
  assert.equal((await add(owner, { phone: reg.phone })).status, 409);         // the owner's own number
  assert.equal((await add(other, { phone: '9000000001', ownerPassword: OWNER_PW })).status, 409);      // staff at another shop
  assert.equal((await add(owner, { phone: '9000000002', password: 'short' })).status, 400);
  assert.equal((await add(owner, { phone: '9000000002', password: '12345678' })).status, 400);
  assert.equal((await add(owner, { phone: '9000000002', name: 'Priya', password: 'priya@1234' })).status, 400);      // their own name
  assert.equal((await add(owner, { phone: '9000000002', password: 'sharmadhaba1' })).status, 400);                // the shop's name
  assert.equal((await add(owner, { phone: '12', name: 'Priya' })).status, 400);
  assert.equal((await add(owner, { phone: '9000000002', name: '' })).status, 400);
  assert.equal((await add(owner, { phone: '9000000002', name: 'x'.repeat(41) })).status, 400);
  assert.equal((await add(guest, { phone: '9000000002' })).status, 401);
  assert.equal((await owner('GET', '/api/staff')).data.length, before);
});

test('a staff number cannot register a shop, and a staff member cannot add staff', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/register', { ...reg, name: 'Ravi Snacks', phone: '9000000001' })).status, 409);
  const { c: ravi } = await login('9000000001', 'tea-and-toast-7');
  assert.equal((await add(ravi, { phone: '9000000003', ownerPassword: 'tea-and-toast-7' })).status, 403);
  assert.equal((await ravi('GET', '/api/staff')).status, 403);
});

test('staff run orders and bills, and mark items sold out', async () => {
  const { c: ravi } = await login('9000000001', 'tea-and-toast-7');
  const o = (await order()).data;
  const list = (await ravi('GET', '/api/orders')).data;
  assert.ok(list.active.some(x => x.pid === o.pid));
  assert.equal((await ravi('POST', `/api/orders/${o.pid}/status`, { from: 'new', to: 'open' })).status, 200);
  assert.equal((await ravi('POST', '/api/orders/seen', {})).status, 200);
  assert.equal((await ravi('POST', `/api/orders/${o.pid}/time`, { minutes: 5 })).status, 200);
  assert.equal((await ravi('POST', `/api/bills/${o.bill}/close`, { method: 'cash' })).status, 200);
  assert.equal((await ravi('POST', `/api/bills/${o.bill}/reopen`, {})).status, 200);
  assert.equal((await ravi('POST', `/api/bills/${o.bill}/close`, { method: 'upi' })).status, 200);
  const o2 = (await order({ table: 4 })).data;
  assert.equal((await ravi('POST', `/api/bills/${o2.bill}/cancel`, {})).status, 200);
  assert.deepEqual(await logs('bill_cancelled'), ['Table 4 · by Ravi']);
  // a counter order
  const counter = await ravi('POST', `/api/s/${slug}/orders`, { staff: true, clientKey: 'c1', name: 'Walk-in', items: [{ id: dal, variant: '', qty: 2 }], expectedTotal: 36000, payMethod: 'cash' });
  assert.equal(counter.status, 200);
  // sold out, one item and a whole category
  assert.equal((await ravi('POST', `/api/items/${dal}/available`, { available: false })).status, 200);
  assert.equal((await ravi('GET', '/api/me')).data.menu.find(i => i.id === dal).available, false);
  assert.equal((await ravi('POST', '/api/categories/available', { category: 'Main', available: true })).status, 200);
  assert.equal((await ravi('POST', '/api/pause', { paused: true })).status, 200);
  assert.equal((await ravi('POST', '/api/pause', { paused: false })).status, 200);
});

test('staff cannot touch money, settings, the menu, reports or refunds', async () => {
  const { c: ravi } = await login('9000000001', 'tea-and-toast-7');
  const shop = { name: 'Taken Over', opens: '00:00', closes: '23:59', upiId: 'thief@okaxis', password: 'tea-and-toast-7' };
  const tries = [
    ['PUT', '/api/shop', shop], ['PUT', '/api/shop/hide', { hide: [] }], ['PUT', '/api/shop/look', { look: 'classic' }],
    ['PUT', '/api/gateway', { keyId: 'rzp_test_x', keySecret: 'y', password: 'tea-and-toast-7' }], ['DELETE', '/api/gateway', { password: 'tea-and-toast-7' }], ['GET', '/api/gateway'],
    ['POST', '/api/items', { category: 'Main', name: 'Free Food', variants: [{ label: '', price: 1 }] }],
    ['PUT', `/api/items/${dal}`, { category: 'Main', name: 'Dal Tadka', variants: [{ label: '', price: 1 }] }], ['DELETE', `/api/items/${dal}`, {}],
    ['POST', '/api/categories/rename', { category: 'Main', to: 'Gone' }], ['POST', '/api/import', { items: [{ name: 'X', category: 'Y', variants: [{ label: '', price: 100 }] }] }],
    ['GET', '/api/reports?span=1&day='], ['GET', '/api/qr'], ['GET', '/api/plan'], ['POST', '/api/plan/pay', { months: 1 }], ['POST', '/api/plan/check', {}],
    ['GET', '/api/staff'], ['DELETE', '/api/staff/1', {}], ['POST', '/api/staff/1/password', { password: 'my-own-pass-9' }],
  ];
  for (const [m, u, b] of tries) assert.equal((await ravi(m, u, b)).status, 403, `${m} ${u}`);
  const s = (await owner('GET', '/api/me')).data;
  assert.equal(s.shop.upiId, reg.upiId);
  assert.equal(s.menu.find(i => i.id === dal).variants[0].price, 18000);
  // refunds, both ways
  const paid = await ravi('POST', `/api/s/${slug}/orders`, { staff: true, clientKey: 'c2', name: 'Walk-in', items: [{ id: dal, variant: '', qty: 1 }], expectedTotal: 18000, payMethod: 'cash' });
  assert.equal((await ravi('POST', `/api/orders/${paid.data.pid}/status`, { from: 'paid', to: 'refunded' })).status, 403);
  assert.equal((await owner('POST', `/api/orders/${paid.data.pid}/status`, { from: 'paid', to: 'refunded' })).status, 200);
  assert.equal((await ravi('POST', `/api/orders/${paid.data.pid}/status`, { from: 'refunded', to: 'paid' })).status, 403);
});

test("staff cannot see or change another shop's orders", async () => {
  const { c: ravi } = await login('9000000001', 'tea-and-toast-7');
  const otherSlug = (await other('GET', '/api/me')).data.shop.slug;
  assert.equal((await other('PUT', '/api/shop', { name: 'Other Cafe', opens: '00:00', closes: '23:59', upiId: 'meera@okaxis', password: OWNER_PW, payMode: 'both', tables: 5, gstMode: 'none', gstRate: 5 })).status, 200);
  const item = (await other('POST', '/api/items', { category: 'Tea', name: 'Chai', variants: [{ label: '', price: 20 }] })).data.id;
  const o = (await guest('POST', `/api/s/${otherSlug}/orders`, { clientKey: 'x1', device: 'dx', name: 'Asha', items: [{ id: item, variant: '', qty: 1 }], expectedTotal: 2000, pay: 'later', table: 1 })).data;
  assert.ok(!(await ravi('GET', '/api/orders')).data.active.some(x => x.pid === o.pid));
  assert.notEqual((await ravi('POST', `/api/orders/${o.pid}/status`, { from: 'new', to: 'open' })).status, 200);
  assert.notEqual((await ravi('POST', `/api/bills/${o.bill}/close`, { method: 'cash' })).status, 200);
  assert.notEqual((await ravi('POST', `/api/items/${item}/available`, { available: false })).status, 200);
  assert.equal((await ravi('POST', `/api/s/${otherSlug}/orders`, { staff: true, clientKey: 'x2', name: 'W', items: [{ id: item, variant: '', qty: 1 }], expectedTotal: 2000, payMethod: 'cash' })).status, 403);
  // and another owner cannot remove or reset this shop's staff
  const id = (await owner('GET', '/api/staff')).data[0].id;
  assert.equal((await other('DELETE', `/api/staff/${id}`, {})).status, 404);
  assert.equal((await other('POST', `/api/staff/${id}/password`, { password: 'hijacked-pass-1' })).status, 404);
});

test('a new password from the owner logs the staff member out everywhere, and the old one stops working', async () => {
  const id = (await owner('GET', '/api/staff')).data[0].id;
  const { c: ravi } = await login('9000000001', 'tea-and-toast-7');
  assert.equal((await owner('POST', `/api/staff/${id}/password`, { password: 'short' })).status, 400);
  assert.equal((await ravi('GET', '/api/me')).status, 200);      // a refused password changes nothing
  const r = await owner('POST', `/api/staff/${id}/password`, { password: 'masala-dosa-42' });
  assert.equal(r.status, 200);
  assert.equal(r.data[0].phones, 0);
  assert.equal((await ravi('GET', '/api/me')).status, 401);
  assert.equal((await login('9000000001', 'tea-and-toast-7')).r.status, 401);
  assert.equal((await login('9000000001', 'masala-dosa-42')).r.status, 200);
  assert.deepEqual(await logs('staff_password_reset'), ['Ravi']);
  assert.equal((await owner('POST', '/api/staff/999999/password', { password: 'masala-dosa-43' })).status, 404);
  assert.equal((await owner('POST', '/api/staff/abc/password', { password: 'masala-dosa-43' })).status, 404);
});

test('staff change their own password, and the owner changing theirs keeps staff logged in', async () => {
  const { c: ravi } = await login('9000000001', 'masala-dosa-42');
  const { c: ravi2 } = await login('9000000001', 'masala-dosa-42', true);
  assert.equal((await ravi('POST', '/api/password', { current: 'wrong-one-123', next: 'idli-sambar-88' })).status, 403);
  assert.equal((await ravi('POST', '/api/password', { current: 'masala-dosa-42', next: 'ravi-1234' })).status, 400);      // their own name
  assert.equal((await ravi('POST', '/api/password', { current: 'masala-dosa-42', next: 'idli-sambar-88' })).status, 200);
  assert.equal((await ravi('GET', '/api/me')).status, 200);       // this phone stays in
  assert.equal((await ravi2('GET', '/api/me')).status, 401);      // their other phone is out
  assert.equal((await owner('GET', '/api/me')).status, 200);      // the owner is untouched
  assert.equal((await login('9000000001', 'idli-sambar-88')).r.status, 200);
  // The owner's new password logs out the owner's other phones, not the staff.
  const { c: owner2 } = await login(reg.phone, OWNER_PW, true);
  assert.equal((await owner('POST', '/api/password', { current: OWNER_PW, next: 'brand-new-pass-5' })).status, 200);
  assert.equal((await owner2('GET', '/api/me')).status, 401);
  assert.equal((await ravi('GET', '/api/me')).status, 200);
  assert.equal((await owner('POST', '/api/password', { current: 'brand-new-pass-5', next: OWNER_PW })).status, 200);
  assert.equal((await ravi('GET', '/api/me')).status, 200);
});

test('removing a staff member logs them out at once, with their alerts, and frees their number', async () => {
  const id = (await owner('GET', '/api/staff')).data[0].id;
  const { c: ravi } = await login('9000000001', 'idli-sambar-88');
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/ravi-phone', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
  assert.equal((await ravi('POST', '/api/alerts', sub)).status, 200);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM push_subs WHERE endpoint=?', sub.endpoint)).n, 1);
  assert.equal((await ravi('DELETE', `/api/staff/${id}`, {})).status, 403);
  const r = await owner('DELETE', `/api/staff/${id}`, {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, []);
  assert.equal((await ravi('GET', '/api/me')).status, 401);
  assert.equal((await ravi('GET', '/api/orders')).status, 401);
  assert.equal((await login('9000000001', 'idli-sambar-88')).r.status, 401);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM push_subs WHERE endpoint=?', sub.endpoint)).n, 0);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM sessions WHERE staff_id=?', id)).n, 0);
  assert.equal((await owner('DELETE', `/api/staff/${id}`, {})).status, 404);      // twice
  assert.deepEqual(await logs('staff_removed'), ['Ravi']);
  // The number can be used again, here or for a new shop.
  assert.equal((await add(owner, { name: 'Ravi', phone: '9000000001', password: 'second-chance-3' })).status, 200);
  const again = (await owner('GET', '/api/staff')).data;
  assert.equal(again.length, 1);
  assert.notEqual(again[0].id, id);
  assert.equal((await login('9000000001', 'second-chance-3')).r.status, 200);
});

test('wrong owner passwords are limited, right ones never are', async () => {
  const s3 = client();
  assert.equal((await s3('POST', '/api/register', { ...reg, name: 'Third Shop', ownerName: 'Kiran', phone: '9876543212' })).status, 200);
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await add(s3, { name: 'Guess', phone: '9300000000', ownerPassword: 'wrong-guess-' + i })).status);
  assert.deepEqual(codes, [...Array(10).fill(403), 429]);
  assert.equal((await add(s3, { name: 'Guess', phone: '9300000000' })).status, 429);      // even the right one waits
  assert.equal((await s3('POST', '/api/password', { current: OWNER_PW, next: 'kiran-new-pass-1' })).status, 429);
  await db.run('DELETE FROM limits');
  assert.equal((await add(s3, { name: 'Guess', phone: '9300000000' })).status, 200);
});

test('a shop can have up to 20 staff', async () => {
  const have = (await owner('GET', '/api/staff')).data.length;
  for (let i = have; i < 20; i++) assert.equal((await add(owner, { name: 'Helper ' + i, phone: String(9100000000 + i), password: 'kitchen-team-' + i })).status, 200, 'staff ' + i);
  const r = await add(owner, { name: 'One Too Many', phone: '9199999999', password: 'kitchen-team-x' });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /up to 20/);
  for (const m of (await owner('GET', '/api/staff')).data.filter(x => x.name.startsWith('Helper'))) assert.equal((await owner('DELETE', `/api/staff/${m.id}`, {})).status, 200);
});

test('the owner hides parts of the screen; only known parts, and only the owner', async () => {
  assert.deepEqual((await owner('GET', '/api/me')).data.shop.hide, []);
  let r = await owner('PUT', '/api/shop/hide', { hide: ['razorpay', 'kitchen', 'razorpay'] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.hide, ['razorpay', 'kitchen']);
  assert.deepEqual((await owner('GET', '/api/me')).data.shop.hide, ['razorpay', 'kitchen']);
  for (const bad of [undefined, 'razorpay', ['menu'], ['razorpay', 'nope'], [1], [['razorpay']], Array(10).fill('gst'), null, {}])
    assert.equal((await owner('PUT', '/api/shop/hide', { hide: bad })).status, 400, JSON.stringify(bad));
  assert.deepEqual((await owner('GET', '/api/me')).data.shop.hide, ['razorpay', 'kitchen']);
  // Staff see the same choice, so their order lists match.
  const { c: ravi } = await login('9000000001', 'second-chance-3');
  assert.deepEqual((await ravi('GET', '/api/me')).data.shop.hide, ['razorpay', 'kitchen']);
  assert.equal((await ravi('PUT', '/api/shop/hide', { hide: [] })).status, 403);
  assert.equal((await guest('PUT', '/api/shop/hide', { hide: [] })).status, 401);
  // Another shop is unaffected, and hiding changes nothing customers see.
  assert.deepEqual((await other('GET', '/api/me')).data.shop.hide, []);
  assert.equal((await guest('GET', '/api/s/' + slug)).status, 200);
  r = await owner('PUT', '/api/shop/hide', { hide: [] });
  assert.deepEqual(r.data.hide, []);
});

test('a staff phone is remembered for its staff member only', async () => {
  const { c } = await login('9000000001', 'second-chance-3', true);
  const seen = await db.get("SELECT shop_id, staff_id FROM sessions WHERE kind='device' AND staff_id IS NOT NULL ORDER BY expires DESC LIMIT 1");
  assert.ok(seen.staff_id);
  await c('POST', '/api/logout', {});
  assert.equal((await c('GET', '/api/me')).status, 401);
  // The owner logging in on the staff's phone counts as a new phone for the owner.
  assert.equal((await c('POST', '/api/login', { phone: reg.phone, password: OWNER_PW })).status, 200);
  assert.ok((await logs('logged_in')).at(-1).includes('new phone'));
  assert.equal((await c('GET', '/api/me')).data.me.role, 'owner');
});

test('staff can undo a sale only just after, and the owner sees every sale taken off the books', async () => {
  const { c: ravi } = await login('9000000001', 'second-chance-3');
  const sell = async key => (await ravi('POST', `/api/s/${slug}/orders`, { staff: true, clientKey: key, name: 'Walk-in', items: [{ id: dal, variant: '', qty: 1 }], expectedTotal: 18000, payMethod: 'cash' })).data;
  // A wrong tap, fixed at once: allowed, and shown to the owner.
  const a = await sell('u1');
  assert.equal((await ravi('POST', `/api/orders/${a.pid}/status`, { from: 'paid', to: 'new' })).status, 200);
  // Later, to hide the cash: refused. The owner can still do it.
  const b = await sell('u2');
  await db.run('UPDATE orders SET paid_at=? WHERE pid=?', Date.now() - 11 * 60_000, b.pid);
  const late = await ravi('POST', `/api/orders/${b.pid}/status`, { from: 'paid', to: 'new' });
  assert.equal(late.status, 403);
  assert.match(late.data.error, /10 minutes/);
  assert.equal((await owner('POST', `/api/orders/${b.pid}/status`, { from: 'paid', to: 'new' })).status, 200);
  // A table bill paid in cash, then opened again to cancel it: same rule.
  const t = (await order({ table: 7, clientKey: 'tb1', device: 'tbd' })).data;
  assert.equal((await ravi('POST', `/api/orders/${t.pid}/status`, { from: 'new', to: 'open' })).status, 200);
  assert.equal((await ravi('POST', `/api/bills/${t.bill}/close`, { method: 'cash' })).status, 200);
  await db.run('UPDATE bills SET paid_at=? WHERE pid=?', Date.now() - 11 * 60_000, t.bill);
  assert.equal((await ravi('POST', `/api/bills/${t.bill}/reopen`, {})).status, 403);
  assert.equal((await owner('POST', `/api/bills/${t.bill}/reopen`, {})).status, 200);
  // Food taken off an open bill is shown too.
  assert.equal((await ravi('POST', `/api/orders/${t.pid}/status`, { from: 'open', to: 'cancelled' })).status, 200);
  const acts = (await owner('GET', '/api/activity')).data;
  const has = (action, re) => acts.some(x => x.action === action && re.test(x.detail));
  assert.ok(has('sale_undone', new RegExp(`^#${a.token}, ₹180 · by Ravi$`)), 'staff undo shown');
  assert.ok(has('sale_undone', new RegExp(`^#${b.token}, ₹180$`)), 'owner undo shown');
  assert.ok(has('bill_reopened', /^Table 7, was paid ₹180$/));
  assert.ok(has('removed_from_bill', /Table 7 · by Ravi$/));
  assert.ok(has('logged_in', /^Ravi /) && has('staff_added', /^Ravi$/));
  assert.ok(acts.every((x, i) => i === 0 || acts[i - 1].at >= x.at), 'newest first');
  // Only this shop's owner sees it.
  assert.equal((await ravi('GET', '/api/activity')).status, 403);
  assert.equal((await guest('GET', '/api/activity')).status, 401);
  assert.ok(!(await other('GET', '/api/activity')).data.some(x => /Ravi/.test(x.detail)));
});

test('a flood of fake table orders stops at 30 waiting, and staff orders still go through', async () => {
  const flood = await owner('PUT', '/api/shop', { name: reg.name, opens: '00:00', closes: '23:59', upiId: reg.upiId, payMode: 'later', tables: 10, gstMode: 'none', gstRate: 5 });
  assert.equal(flood.status, 200);
  const waiting = (await db.get("SELECT COUNT(*)::int AS n FROM orders o JOIN shops s ON s.id=o.shop_id WHERE s.slug=? AND o.status='new' AND o.pay_method='later'", slug)).n;
  const codes = [];
  for (let i = waiting; i < 31; i++) codes.push((await order({ table: undefined, clientKey: 'f' + i, device: 'flood' + i })).status);
  assert.deepEqual(codes.slice(0, -1).filter(c => c !== 200), []);
  assert.equal(codes.at(-1), 429);
  const { c: ravi } = await login('9000000001', 'second-chance-3');
  assert.equal((await ravi('POST', `/api/s/${slug}/orders`, { staff: true, clientKey: 'after-flood', name: 'Walk-in', items: [{ id: dal, variant: '', qty: 1 }], expectedTotal: 18000, payMethod: 'cash' })).status, 200);
  await db.run("UPDATE orders SET status='cancelled' WHERE status='new' AND pay_method='later'");
  assert.equal((await order({ table: undefined, clientKey: 'after', device: 'after' })).status, 200);
});

test('bills carry GST for printing, and reports show what is still on open bills', async () => {
  const s0 = await owner('PUT', '/api/shop', { name: reg.name, opens: '00:00', closes: '23:59', upiId: reg.upiId, payMode: 'later', tables: 10, gstMode: 'extra', gstRate: 5, gstin: '27ABCDE1234F1Z5' });
  assert.equal(s0.status, 200);
  await db.run("UPDATE orders SET status='cancelled' WHERE status IN ('new','open')");
  await db.run("UPDATE bills SET status='cancelled' WHERE status='open'");
  const before = (await owner('GET', '/api/reports?span=1&day=')).data;
  assert.deepEqual(before.unbilled, { total: 0, bills: 0 });
  const o = (await order({ table: 9, clientKey: 'g1', device: 'gd', expectedTotal: 18900 })).data;
  assert.equal((await owner('POST', `/api/orders/${o.pid}/status`, { from: 'new', to: 'open' })).status, 200);
  const view = (await guest('GET', '/api/b/' + o.bill)).data;
  assert.deepEqual([view.orders[0].tax, view.orders[0].gst, view.total, view.shop.gstin], [900, 'extra:5', 18900, '27ABCDE1234F1Z5']);
  let r = (await owner('GET', '/api/reports?span=1&day=')).data;
  assert.deepEqual(r.unbilled, { total: 18900, bills: 1 });
  assert.equal(r.total, before.total);      // not a sale yet
  assert.equal((await owner('POST', `/api/bills/${o.bill}/close`, { method: 'cash' })).status, 200);
  r = (await owner('GET', '/api/reports?span=1&day=')).data;
  assert.deepEqual(r.unbilled, { total: 0, bills: 0 });
  assert.equal(r.total, before.total + 18900);
  assert.equal((await owner('PUT', '/api/shop/hide', { hide: ['printer'] })).data.hide.join(), 'printer');
  await owner('PUT', '/api/shop/hide', { hide: [] });
});

test('the owner chooses which categories go to the kitchen, and a rename keeps the choice', async () => {
  assert.deepEqual((await owner('GET', '/api/me')).data.shop.kitchenSkip, []);
  await owner('POST', '/api/items', { category: 'Juices', name: 'Orange Juice', variants: [{ label: '', price: 90 }] });
  let r = await owner('PUT', '/api/shop/kitchen', { skip: ['Juices', 'Desserts', 'Juices', '  Desserts '] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.kitchenSkip, ['Juices', 'Desserts']);
  assert.deepEqual((await owner('GET', '/api/orders')).data.kitchenSkip, ['Juices', 'Desserts']);      // kitchen screens pick it up
  const { c: ravi } = await login('9000000001', 'second-chance-3');
  assert.deepEqual((await ravi('GET', '/api/orders')).data.kitchenSkip, ['Juices', 'Desserts']);
  assert.equal((await ravi('PUT', '/api/shop/kitchen', { skip: [] })).status, 403);
  assert.equal((await guest('PUT', '/api/shop/kitchen', { skip: [] })).status, 401);
  for (const bad of [undefined, 'Juices', [1], [''], ['x'.repeat(41)], [['Juices']], null])
    assert.equal((await owner('PUT', '/api/shop/kitchen', { skip: bad })).status, 400, JSON.stringify(bad));
  assert.equal((await owner('POST', '/api/categories/rename', { category: 'Juices', to: 'Fresh Juices' })).status, 200);
  assert.deepEqual((await owner('GET', '/api/me')).data.shop.kitchenSkip, ['Fresh Juices', 'Desserts']);
  assert.deepEqual((await other('GET', '/api/me')).data.shop.kitchenSkip, []);
  // Order lines carry their category, which is how tickets are split.
  const juice = (await owner('GET', '/api/me')).data.menu.find(i => i.name === 'Orange Juice');
  const sale = await ravi('POST', `/api/s/${slug}/orders`, { staff: true, clientKey: 'kot1', name: 'Walk-in', items: [{ id: juice.id, variant: '', qty: 1 }, { id: dal, variant: '', qty: 1 }], expectedTotal: 28350, payMethod: 'cash' });
  assert.equal(sale.status, 200, JSON.stringify(sale.data));
  const o = (await ravi('GET', '/api/orders')).data.active.find(x => x.pid === sale.data.pid);
  assert.deepEqual(o.lines.map(l => l.category), ['Fresh Juices', 'Main']);
  assert.equal((await owner('PUT', '/api/shop/kitchen', { skip: [] })).status, 200);
});

test('each shop numbers its bills from 1: on payment or first print, never twice, and reprints keep the number', async () => {
  const cafe = client();
  assert.equal((await cafe('POST', '/api/register', { ...reg, name: 'Number Cafe', ownerName: 'Neha', phone: '9876543299' })).status, 200);
  assert.equal((await cafe('PUT', '/api/shop', { name: 'Number Cafe', opens: '00:00', closes: '23:59', upiId: reg.upiId, payMode: 'later', tables: 10, gstMode: 'none', gstRate: 5 })).status, 200);
  const cs = (await cafe('GET', '/api/me')).data.shop.slug;
  const tea = (await cafe('POST', '/api/items', { category: 'Tea', name: 'Chai', variants: [{ label: '', price: 20 }] })).data.id;
  const put = (k, over) => guest('POST', `/api/s/${cs}/orders`, { clientKey: k, device: k, name: 'Asha', items: [{ id: tea, variant: '', qty: 1 }], expectedTotal: 2000, pay: 'later', ...over });
  const bill = async pid => (await guest('GET', `/api/b/${pid}`)).data.bill.billNo;
  // A waiting order's bill has nothing to bill yet: printing gives no number.
  const a = (await put('n1', { table: 1 })).data;
  assert.deepEqual((await cafe('POST', `/api/print/bill/${a.bill}`, {})).data, { billNo: null });
  assert.equal((await cafe('POST', `/api/orders/${a.pid}/status`, { from: 'new', to: 'open' })).status, 200);
  // Paying gives the first number; printing after keeps it.
  assert.equal((await cafe('POST', `/api/bills/${a.bill}/close`, { method: 'cash' })).status, 200);
  assert.equal(await bill(a.bill), 1);
  assert.deepEqual((await cafe('POST', `/api/print/bill/${a.bill}`, {})).data, { billNo: 1 });
  // Printing an open bill numbers it; paying it later keeps that number.
  const b = (await put('n2', { table: 2 })).data;
  await cafe('POST', `/api/orders/${b.pid}/status`, { from: 'new', to: 'open' });
  assert.deepEqual((await cafe('POST', `/api/print/bill/${b.bill}`, {})).data, { billNo: 2 });
  await cafe('POST', `/api/bills/${b.bill}/close`, { method: 'upi' });
  assert.equal(await bill(b.bill), 2);
  // A counter order numbers on print; an order on a table's bill prints with the bill's number instead.
  const c = (await cafe('POST', `/api/s/${cs}/orders`, { staff: true, clientKey: 'n3', name: 'Walk-in', items: [{ id: tea, variant: '', qty: 1 }], expectedTotal: 2000, payMethod: 'cash' })).data;
  assert.deepEqual((await cafe('POST', `/api/print/order/${c.pid}`, {})).data, { billNo: 3 });
  assert.deepEqual((await cafe('POST', `/api/print/order/${c.pid}`, {})).data, { billNo: 3 });
  assert.equal((await guest('GET', `/api/o/${c.pid}`)).data.order.billNo, 3);
  assert.deepEqual((await cafe('POST', `/api/print/order/${a.pid}`, {})).data, { billNo: null });
  // Many prints at once still hand out one number each, with no gaps or repeats.
  const many = [];
  for (let i = 0; i < 4; i++) many.push((await cafe('POST', `/api/s/${cs}/orders`, { staff: true, clientKey: 'm' + i, name: 'Walk-in', items: [{ id: tea, variant: '', qty: 1 }], expectedTotal: 2000, payMethod: 'cash' })).data.pid);
  const got = await Promise.all(many.flatMap(pid => [cafe('POST', `/api/print/order/${pid}`, {}), cafe('POST', `/api/print/order/${pid}`, {})]));
  const nos = got.map(r => r.data.billNo);
  for (let i = 0; i < nos.length; i += 2) assert.equal(nos[i], nos[i + 1]);
  assert.deepEqual([...new Set(nos)].sort((x, y) => x - y), [4, 5, 6, 7]);
  // Other shops count on their own, and nobody else can number this shop's bills.
  assert.equal((await other('PUT', '/api/shop', { name: 'Other Cafe', opens: '00:00', closes: '23:59', upiId: reg.upiId, password: OWNER_PW })).status, 200);
  const os = (await other('GET', '/api/me')).data.shop.slug, coffee = (await other('POST', '/api/items', { category: 'Coffee', name: 'Filter Coffee', variants: [{ label: '', price: 30 }] })).data.id;
  const e = (await other('POST', `/api/s/${os}/orders`, { staff: true, clientKey: 'o1', name: 'Walk-in', items: [{ id: coffee, variant: '', qty: 1 }], expectedTotal: 3000, payMethod: 'cash' })).data;
  assert.deepEqual((await other('POST', `/api/print/order/${e.pid}`, {})).data, { billNo: 1 });
  assert.equal((await other('POST', `/api/print/bill/${b.bill}`, {})).status, 404);
  assert.equal((await other('POST', `/api/print/order/${c.pid}`, {})).status, 404);
  assert.equal((await guest('POST', `/api/print/bill/${b.bill}`, {})).status, 401);
  assert.equal((await cafe('POST', `/api/print/table/${b.bill}`, {})).status, 404);
});

test('the owner changes their login number with their password; it must be free', async () => {
  const neha = client();
  assert.equal((await neha('POST', '/api/login', { phone: '9876543299', password: reg.password })).status, 200);
  assert.equal((await neha('POST', '/api/shop/phone', { phone: '9123456780', password: 'wrong-pass' })).status, 403);
  assert.equal((await neha('POST', '/api/shop/phone', { phone: '9876543210', password: reg.password })).status, 409);      // another shop
  assert.equal((await neha('POST', '/api/shop/phone', { phone: '9000000001', password: reg.password })).status, 409);      // a staff login
  assert.equal((await neha('POST', '/api/shop/phone', { phone: '12', password: reg.password })).status, 400);
  const { c: ravi } = await login('9000000001', 'second-chance-3');
  assert.equal((await ravi('POST', '/api/shop/phone', { phone: '9123456780', password: 'second-chance-3' })).status, 403);
  assert.equal((await neha('POST', '/api/shop/phone', { phone: '9123456780', password: reg.password })).status, 200);
  assert.equal((await neha('GET', '/api/me')).data.shop.phone, '9123456780');      // still logged in, and bills show it
  assert.equal((await client()('POST', '/api/login', { phone: '9876543299', password: reg.password })).status, 401);
  assert.equal((await client()('POST', '/api/login', { phone: '9123456780', password: reg.password })).status, 200);
  assert.deepEqual(await logs('phone_changed'), ['9876543299 → 9123456780']);
});

test('a shop that takes payment itself closes bills instead of marking them paid', async () => {
  const neha = client();
  assert.equal((await neha('POST', '/api/login', { phone: '9123456780', password: reg.password })).status, 200);
  const base = { name: 'Number Cafe', opens: '00:00', closes: '23:59', upiId: reg.upiId, payMode: 'later', tables: 10, gstMode: 'none', gstRate: 5 };
  const cs = (await neha('GET', '/api/me')).data.shop.slug, tea = (await neha('GET', '/api/me')).data.menu[0].id;
  await db.run('UPDATE shops SET extras=1 WHERE slug=?', cs);
  const put = k => guest('POST', `/api/s/${cs}/orders`, { clientKey: k, device: k, name: 'Asha', items: [{ id: tea, variant: '', qty: 1 }], expectedTotal: 2000, pay: 'later', table: 7 });
  const a = (await put('sp1')).data;
  await neha('POST', `/api/orders/${a.pid}/status`, { from: 'new', to: 'open' });
  assert.equal((await neha('POST', `/api/bills/${a.bill}/close`, { method: 'own' })).status, 400);      // not until the shop chooses it
  assert.ok((await guest('GET', `/api/b/${a.bill}`)).data.upi);      // customers can still pay by UPI
  assert.equal((await neha('PUT', '/api/shop', { ...base, selfPay: 'yes' })).status, 400);
  assert.equal((await neha('PUT', '/api/shop', { ...base, selfPay: true })).status, 200);
  assert.equal((await neha('GET', '/api/me')).data.shop.selfPay, true);
  assert.equal((await guest('GET', `/api/b/${a.bill}`)).data.upi, null);      // pay at the counter only
  assert.equal((await guest('GET', `/api/s/${cs}`)).data.shop.selfPay, true);
  const before = (await neha('GET', '/api/reports?days=1')).data;
  assert.equal((await neha('POST', `/api/bills/${a.bill}/close`, { method: 'own' })).status, 200);
  const b = (await guest('GET', `/api/b/${a.bill}`)).data.bill;
  assert.equal(b.status, 'paid'); assert.equal(b.payMethod, 'own'); assert.ok(b.billNo > 0);
  const after = (await neha('GET', '/api/reports?days=1')).data;
  assert.equal(after.pay.own - (before.pay?.own || 0), 2000);
  assert.equal(after.total - before.total, 2000);
  // Reopening and closing again still works; cash and UPI stay allowed.
  assert.equal((await neha('POST', `/api/bills/${a.bill}/reopen`, {})).status, 200);
  assert.equal((await neha('POST', `/api/bills/${a.bill}/close`, { method: 'cash' })).status, 200);
  assert.equal((await neha('PUT', '/api/shop', { ...base, selfPay: false })).status, 200);
  assert.equal((await neha('GET', '/api/me')).data.shop.selfPay, false);
  assert.equal((await neha('PUT', '/api/shop', { ...base })).status, 200);      // leaving it out keeps it
  assert.equal((await neha('GET', '/api/me')).data.shop.selfPay, false);
});

test("a table's QR opens the menu with its table number; only real tables, only the shop", async () => {
  const qr = async (who, q) => { const r = await fetch(base + '/api/qr' + q, { headers: { cookie: who } }); return { status: r.status, body: await r.text() }; };
  const me = await owner('GET', '/api/me');
  assert.equal(me.status, 200);
  const cookieOf = async () => { const c = []; const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: reg.phone, password: OWNER_PW }) }); for (const x of r.headers.getSetCookie()) c.push(x.split(';')[0]); return c.join('; '); };
  const ck = await cookieOf();
  const whole = await qr(ck, ''), five = await qr(ck, '?t=5'), ten = await qr(ck, '?t=10');
  assert.equal(whole.status, 200); assert.equal(five.status, 200); assert.equal(ten.status, 200);
  assert.notEqual(whole.body, five.body); assert.notEqual(five.body, ten.body);
  for (const bad of ['?t=0', '?t=11', '?t=abc', '?t=5.5', '?t=-1', '?t=', '?t=0005'])
    assert.equal((await qr(ck, bad)).status, 400, bad);
  assert.equal((await qr('', '?t=5')).status, 401);
});

test('a shop names its tables, like G1 or U3; the names follow the table everywhere', async () => {
  const neha = client();
  assert.equal((await neha('POST', '/api/login', { phone: '9123456780', password: reg.password })).status, 200);
  const base = { name: 'Number Cafe', opens: '00:00', closes: '23:59', upiId: reg.upiId, payMode: 'later', tables: 10, gstMode: 'none', gstRate: 5 };
  const names = ['G1', 'G2', 'C1', 'U1', 'o1'];
  let r = await neha('PUT', '/api/shop', { ...base, tableNames: names });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let shop = (await neha('GET', '/api/me')).data.shop;
  assert.equal(shop.tables, 5);      // the names set the number of tables
  assert.deepEqual(shop.tableNames, ['G1', 'G2', 'C1', 'U1', 'O1']);
  const cs = shop.slug;
  assert.deepEqual((await guest('GET', `/api/s/${cs}`)).data.shop.tableNames, ['G1', 'G2', 'C1', 'U1', 'O1']);
  for (const bad of [['G1', 'g1'], ['G 1'], [''], ['TOOLONG7'], 'G1', [5], Array(201).fill('A')])
    assert.equal((await neha('PUT', '/api/shop', { ...base, tableNames: bad })).status, 400, JSON.stringify(bad).slice(0, 40));
  // Orders still use the table's place in the list; messages use its name.
  const tea = (await neha('GET', '/api/me')).data.menu[0].id;
  const o = (await guest('POST', `/api/s/${cs}/orders`, { clientKey: 'tn1', device: 'tn1', name: 'Asha', items: [{ id: tea, variant: '', qty: 1 }], expectedTotal: 2000, pay: 'later', table: 4 })).data;
  assert.equal((await guest('POST', `/api/s/${cs}/orders`, { clientKey: 'tn2', device: 'tn2', name: 'Asha', items: [{ id: tea, variant: '', qty: 1 }], expectedTotal: 2000, pay: 'later', table: 6 })).status, 400);
  assert.equal((await guest('GET', `/api/b/${o.bill}`)).data.bill.table, 4);
  assert.equal((await neha('POST', `/api/bills/${o.bill}/cancel`, {})).status, 200);
  assert.match((await logs('bill_cancelled')).at(-1), /^Table U1/);
  // Leaving names out keeps them; a new number of tables without names drops them; [] clears them.
  assert.equal((await neha('PUT', '/api/shop', { ...base, tables: 5 })).status, 200);
  assert.deepEqual((await neha('GET', '/api/me')).data.shop.tableNames, ['G1', 'G2', 'C1', 'U1', 'O1']);
  assert.equal((await neha('PUT', '/api/shop', { ...base, tables: 6 })).status, 200);
  shop = (await neha('GET', '/api/me')).data.shop;
  assert.deepEqual([shop.tables, shop.tableNames], [6, []]);
  assert.equal((await neha('PUT', '/api/shop', { ...base, tables: 3, tableNames: ['A1', 'A2', 'A3'] })).status, 200);
  assert.equal((await neha('PUT', '/api/shop', { ...base, tables: 3, tableNames: [] })).status, 200);
  shop = (await neha('GET', '/api/me')).data.shop;
  assert.deepEqual([shop.tables, shop.tableNames], [3, []]);
  assert.equal((await neha('PUT', '/api/shop', { ...base })).status, 200);
});

test('the admin export has staff but never their passwords', async () => {
  const a = client();
  assert.equal((await a('POST', '/api/admin/login', { password: 'team-password' })).status, 200);
  const r = await a('GET', '/api/admin/export');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.staff) && r.data.staff.length >= 1);
  assert.ok(r.data.staff.every(m => !('pass' in m)));
  assert.ok(r.data.shops.every(s => !('pass' in s)));
});

test('extras stay off until the Billit team turns them on, and only the team can', async () => {
  const me = (await other('GET', '/api/me')).data.shop, oslug = me.slug;
  assert.equal(me.extras, false);
  const base = { name: 'Other Cafe', opens: '00:00', closes: '23:59', upiId: reg.upiId, payMode: 'later', tables: 4, gstMode: 'none', gstRate: 5, password: OWNER_PW };
  // Asking for them does nothing: saved settings stay plain, and the extra routes refuse.
  assert.equal((await other('PUT', '/api/shop', { ...base, selfPay: true, tableNames: ['A1', 'A2'] })).status, 200);
  let shop = (await other('GET', '/api/me')).data.shop;
  assert.equal(shop.selfPay, false); assert.deepEqual(shop.tableNames, []); assert.equal(shop.tables, 4);
  assert.equal((await other('PUT', '/api/shop/kitchen', { skip: ['Main'] })).status, 403);
  const qr = await fetch(base0() + '/api/qr?t=1', { headers: { cookie: await cookieFor('9876543211') } });
  assert.equal(qr.status, 403);
  const tea = (await other('POST', '/api/items', { category: 'Drinks', name: 'Tea', variants: [{ label: '', price: 20 }] })).data.id;
  const o = (await guest('POST', `/api/s/${oslug}/orders`, { clientKey: 'ex1', device: 'ex1', name: 'Asha', items: [{ id: tea, variant: '', qty: 1 }], expectedTotal: 2000, pay: 'later', table: 2 })).data;
  assert.equal((await other('POST', `/api/orders/${o.pid}/status`, { from: 'new', to: 'open' })).status, 200);
  assert.equal((await other('POST', `/api/orders/${o.pid}/reprint`, {})).status, 403);
  assert.equal((await other('POST', `/api/bills/${o.bill}/close`, { method: 'own' })).status, 400);
  // Only the admin turns them on.
  assert.equal((await other('POST', `/api/admin/shops/1/extras`, { on: true })).status, 401);
  const a = client();
  assert.equal((await a('POST', '/api/admin/login', { password: 'team-password' })).status, 200);
  const id = (await a('GET', '/api/admin')).data.shops.find(x => x.slug === oslug).id;
  assert.equal((await a('POST', `/api/admin/shops/${id}/extras`, { on: 'yes' })).status, 400);
  assert.equal((await a('POST', `/api/admin/shops/99999/extras`, { on: true })).status, 404);
  assert.equal((await a('POST', `/api/admin/shops/${id}/extras`, { on: true })).status, 200);
  assert.equal((await a('GET', '/api/admin')).data.shops.find(x => x.slug === oslug).extras, true);
  shop = (await other('GET', '/api/me')).data.shop;
  assert.equal(shop.extras, true); assert.equal(shop.selfPay, false);      // turning extras on changes no setting by itself
  assert.equal((await other('PUT', '/api/shop/kitchen', { skip: ['Drinks'] })).status, 200);
  assert.equal((await other('PUT', '/api/shop', { ...base, selfPay: true, tableNames: ['A1', 'A2', 'A3', 'A4'] })).status, 200);
  shop = (await other('GET', '/api/me')).data.shop;
  assert.equal(shop.selfPay, true); assert.deepEqual(shop.tableNames, ['A1', 'A2', 'A3', 'A4']);
  // Turned off again, the shop goes back to plain bills, and its choices come back if it is turned on later.
  assert.equal((await a('POST', `/api/admin/shops/${id}/extras`, { on: false })).status, 200);
  shop = (await other('GET', '/api/me')).data.shop;
  assert.equal(shop.selfPay, false); assert.deepEqual(shop.tableNames, []); assert.deepEqual(shop.kitchenSkip, []);
  assert.deepEqual((await logs('extras_on')).length, 1); assert.deepEqual((await logs('extras_off')).length, 1);
});

test("one button prints an order's tickets again on every printer, only while it is being made", async () => {
  const roti = (await owner('POST', '/api/items', { category: 'Breads', name: 'Roti', variants: [{ label: '', price: 15 }] })).data.id;
  const a = (await order({ clientKey: 'rp1', items: [{ id: roti, variant: '', qty: 2 }], expectedTotal: await priced(3000) })).data;
  assert.ok(a.pid, JSON.stringify(a));
  const ticketCount = async pid => (await owner('GET', '/api/orders')).data.active.concat((await owner('GET', '/api/orders')).data.done).find(x => x.pid === pid)?.kotSeq;
  assert.equal((await owner('POST', `/api/orders/${a.pid}/reprint`, {})).status, 409);      // not accepted yet: nothing printed to repeat
  assert.equal((await owner('POST', `/api/orders/${a.pid}/status`, { from: 'new', to: 'open' })).status, 200);
  assert.equal(await ticketCount(a.pid), 0);
  let r = await owner('POST', `/api/orders/${a.pid}/reprint`, {});
  assert.equal(r.status, 200); assert.equal(r.data.kotSeq, 1);
  assert.equal((await owner('POST', `/api/orders/${a.pid}/reprint`, {})).data.kotSeq, 2);
  assert.equal(await ticketCount(a.pid), 2);
  // Staff can, other shops and strangers cannot, and unknown orders are not found.
  await add(owner, { name: 'Kiran', phone: '9000000077' });
  const { c: kiran } = await login('9000000077', 'tea-and-toast-7');
  assert.equal((await kiran('POST', `/api/orders/${a.pid}/reprint`, {})).data.kotSeq, 3);
  assert.ok([403, 404].includes((await other('POST', `/api/orders/${a.pid}/reprint`, {})).status));
  assert.equal(await ticketCount(a.pid), 3);      // nothing they tried counted
  assert.equal((await guest('POST', `/api/orders/${a.pid}/reprint`, {})).status, 401);
  assert.equal((await owner('POST', '/api/orders/nope/reprint', {})).status, 404);
  const seen = await logs('tickets_reprinted');
  assert.ok(seen.some(d => d.includes('by Kiran')));
  // Once it is off the kitchen's list (removed from the bill), it has nothing to reprint.
  assert.equal((await owner('POST', `/api/orders/${a.pid}/status`, { from: 'open', to: 'cancelled' })).status, 200);
  assert.equal((await owner('POST', `/api/orders/${a.pid}/reprint`, {})).status, 409);
});
