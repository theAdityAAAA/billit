import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addMonths } from '../plan.js';

const KEY = 'rzp_test_billitteam', SECRET = 'the-team-secret', DAY = 86400e3;
const rzp = { orders: new Map(), down: false };
const pretend = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const say = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (rzp.down) return say(500, {});
  if (req.headers.authorization !== 'Basic ' + Buffer.from(`${KEY}:${SECRET}`).toString('base64')) return say(401, {});
  if (req.url === '/v1/orders') { const b = JSON.parse(body), id = 'order_' + crypto.randomBytes(6).toString('hex'); rzp.orders.set(id, { amount: b.amount, payments: [] }); return say(200, { id, amount: b.amount, currency: 'INR' }); }
  say(200, { items: rzp.orders.get(/orders\/(\w+)\//.exec(req.url)?.[1])?.payments || [] });
});
const pay = (id, over = {}) => rzp.orders.get(id).payments.push({ id: 'pay_' + crypto.randomBytes(6).toString('hex'), order_id: id, amount: rzp.orders.get(id).amount, currency: 'INR', status: 'captured', ...over });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '', BILLIT_RAZORPAY_KEY_ID: KEY, BILLIT_RAZORPAY_KEY_SECRET: SECRET });
let db, server, base, slug, item, id, n = 0;
const client = () => {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie;
    const text = await r.text();
    return { status: r.status, text, headers: r.headers, data: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
};
const owner = client(), other = client(), guest = client(), admin = client();
const reg = { name: 'Test Cakes', ownerName: 'Ravi', phone: '9876543210', password: 'secret-pass', upiId: 'ravi@okaxis' };
const order = (who = guest, over = {}) => who('POST', `/api/s/${slug}/orders`, { clientKey: 'k' + ++n, device: 'd' + n, name: 'Asha', items: [{ id: item, variant: '', qty: 1 }], expectedTotal: 6000, ...over });
const row = () => db.get('SELECT * FROM shops WHERE id=?', id);
const endPlan = () => db.run('UPDATE shops SET paid_until=0, created_at=? WHERE id=?', Date.now() - 120 * DAY, id);
const plan = async () => (await owner('GET', '/api/plan')).data;
const start = async months => (await owner('POST', '/api/plan/pay', { months })).data;
const check = async () => { await db.run('UPDATE plan_payments SET checked_at=0'); return (await owner('POST', '/api/plan/check', {})).data; };

before(async () => {
  await new Promise(r => pretend.listen(0, r));
  process.env.RAZORPAY_API = `http://localhost:${pretend.address().port}`;
  db = await import('../db.js');
  server = http.createServer((await import('../app.js')).handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  await owner('POST', '/api/register', reg);
  await other('POST', '/api/register', { ...reg, name: 'Other', phone: '9876543211' });
  await admin('POST', '/api/admin/login', { password: 'team-password' });
  await owner('PUT', '/api/shop', { name: 'Test Cakes', opens: '00:00', closes: '23:59', upiId: 'ravi@okaxis' });
  slug = (await owner('GET', '/api/me')).data.shop.slug;
  id = (await db.get('SELECT id FROM shops WHERE slug=?', slug)).id;
  item = (await owner('POST', '/api/items', { category: 'c', name: 'Pastry', variants: [{ label: '', price: 60 }] })).data.id;
});
beforeEach(() => { rzp.down = false; });
after(async () => {
  for (const s of [server, pretend]) { s.close(); s.closeAllConnections(); }
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('months are counted in India time and end with the day', () => {
  const at = s => Date.parse(s + '+05:30'), show = ms => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 19);
  assert.equal(show(addMonths(at('2026-12-20T15:00'), 3)), '2027-03-20T23:59:59');
  assert.equal(show(addMonths(at('2027-01-31T00:10'), 1)), '2027-02-28T23:59:59');
  assert.equal(show(addMonths(at('2026-11-30T23:50'), 3)), '2027-02-28T23:59:59');
  assert.equal(show(addMonths(at('2026-12-05T01:00'), 12)), '2027-12-05T23:59:59');
});

test('a new shop is free for 3 months, and is reminded in the last week', async () => {
  const p = await plan();
  assert.equal(p.until, addMonths((await row()).created_at, 3));
  assert.deepEqual([p.free, p.locked, p.soon, p.price], [true, false, false, 10500]);
  assert.equal((await order()).status, 200);
  await db.run('UPDATE shops SET paid_until=? WHERE id=?', Date.now() + 3 * DAY, id);
  assert.deepEqual([(await plan()).soon, (await plan()).locked], [true, false]);
  assert.equal((await order()).status, 200);
});

test('when the time is up the shop locks, but old orders can be finished', async () => {
  const { data: { pid } } = await order();
  await endPlan();
  assert.equal((await order()).status, 409);
  assert.equal((await order(owner, { staff: true })).status, 402);
  const shop = (await guest('GET', '/api/s/' + slug)).data.shop;
  assert.equal(shop.paused, true);
  for (const [m, u, b] of [['GET', '/api/qr'], ['GET', '/api/reports?span=1'], ['POST', '/api/items', { category: 'c', name: 'x', variants: [{ price: 5 }] }], ['PUT', '/api/items/' + item, {}], ['DELETE', '/api/items/' + item, {}], ['POST', '/api/import', { items: [] }], ['PUT', '/api/gateway', {}]]) assert.equal((await owner(m, u, b)).status, 402, m + u);
  assert.equal((await owner('GET', '/api/orders')).data.plan.locked, true);
  assert.equal((await owner('GET', '/api/me')).data.menu.length, 1);      // nothing is lost
  await guest('POST', `/api/o/${pid}/claim`, {});
  assert.equal((await owner('POST', `/api/orders/${pid}/status`, { from: 'new', to: 'paid' })).status, 200);
  assert.equal((await other('GET', '/api/qr')).status, 200);      // only this shop
});

test('paying opens the shop at once, and only a real full payment counts', async () => {
  await endPlan();
  assert.equal((await owner('POST', '/api/plan/pay', { months: 2 })).status, 400);
  assert.equal((await guest('POST', '/api/plan/pay', { months: 1 })).status, 401);
  const p = await start(1);
  assert.deepEqual([p.key, p.amount], [KEY, 10500]);
  assert.equal((await check()).paid, false);
  for (const over of [{ status: 'failed' }, { amount: 100 }, { currency: 'USD' }, { order_id: 'order_other' }]) { pay(p.orderId, over); assert.equal((await check()).locked, true, JSON.stringify(over)); }
  pay(p.orderId);
  const done = await check();
  assert.deepEqual([done.paid, done.locked, done.free], [true, false, false]);
  assert.equal(done.until, addMonths(Date.now(), 1));      // a late shop gets a full month from today
  assert.equal((await order()).status, 200);
  assert.equal((await check()).until, done.until);      // asking again adds nothing
  assert.equal((await plan()).past.length, 1);
});

test('one payment adds its months once, even when checked many times together', async () => {
  const before = (await plan()).until, p = await start(3);
  pay(p.orderId);
  await db.run('UPDATE plan_payments SET checked_at=0');
  await Promise.all(Array.from({ length: 6 }, () => owner('POST', '/api/plan/check', {})));
  assert.equal((await plan()).until, addMonths(before, 3));      // early payment is added to the end
});

test('a payment is found even if the owner closed the page', async () => {
  await endPlan();
  const p = await start(1);
  pay(p.orderId);
  await db.run('UPDATE plan_payments SET checked_at=0');
  assert.equal((await owner('GET', '/api/me')).data.plan.locked, false);
});

test('a shop cannot use another shop\'s payment', async () => {
  await endPlan();
  const p = (await other('POST', '/api/plan/pay', { months: 12 })).data;
  pay(p.orderId);
  assert.equal((await check()).locked, true);
});

test('the team can add months, and others cannot', async () => {
  await endPlan();
  assert.equal((await owner('POST', `/api/admin/shops/${id}/extend`, { months: 1 })).status, 401);
  for (const months of [0, -1, 1.5, 99, 'x']) assert.equal((await admin('POST', `/api/admin/shops/${id}/extend`, { months })).status, 400);
  assert.equal((await admin('POST', `/api/admin/shops/${id}/extend`, { months: 2 })).status, 200);
  assert.equal((await plan()).until, addMonths(Date.now(), 2));
  const a = (await admin('GET', '/api/admin')).data;
  assert.ok(a.plans.month >= 10500 && a.plans.ready && a.plans.test);
});

test('nobody is locked while Razorpay is down or not set up, and the secret stays secret', async () => {
  await endPlan();
  rzp.down = true;
  assert.equal((await owner('POST', '/api/plan/pay', { months: 1 })).status, 502);
  assert.equal((await owner('GET', '/api/me')).status, 200);
  const all = (await Promise.all([owner('GET', '/api/plan'), owner('GET', '/api/me'), admin('GET', '/api/admin'), admin('GET', '/api/admin/export')])).map(r => r.text).join();
  assert.ok(!all.includes(SECRET));
  delete process.env.BILLIT_RAZORPAY_KEY_SECRET;
  assert.equal((await plan()).locked, false);
  assert.equal((await order()).status, 200);
  process.env.BILLIT_RAZORPAY_KEY_SECRET = SECRET;
  assert.equal((await order()).status, 409);
});
