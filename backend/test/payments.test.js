import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A pretend Razorpay that answers the same addresses as the real one.
const KEY = 'rzp_test_abcdef1234', SECRET = 'razorpay-secret-value';
let rzp = { orders: new Map(), calls: [], down: false, refuse: false };
const pretend = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const say = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  rzp.calls.push(`${req.method} ${req.url}`);
  if (rzp.down) return say(500, { error: { description: 'down' } });
  if (rzp.refuse || req.headers.authorization !== 'Basic ' + Buffer.from(`${KEY}:${SECRET}`).toString('base64')) return say(401, { error: { description: 'Authentication failed' } });
  if (req.url.startsWith('/v1/orders?')) return say(200, { items: [] });
  if (req.url === '/v1/orders') {
    const b = JSON.parse(body), id = 'order_' + crypto.randomBytes(6).toString('hex');
    rzp.orders.set(id, { ...b, payments: [] });
    return say(200, { id, amount: b.amount, currency: b.currency, status: 'created' });
  }
  let m = /^\/v1\/orders\/(\w+)\/payments$/.exec(req.url);
  if (m) return rzp.orders.has(m[1]) ? say(200, { items: rzp.orders.get(m[1]).payments }) : say(400, { error: { description: 'no such order' } });
  m = /^\/v1\/payments\/(\w+)\/capture$/.exec(req.url);
  for (const o of rzp.orders.values()) for (const p of o.payments) if (m && p.id === m[1]) { p.status = 'captured'; return say(200, p); }
  say(404, {});
});
const pay = (id, over = {}) => { const o = rzp.orders.get(id), p = { id: 'pay_' + crypto.randomBytes(6).toString('hex'), order_id: id, amount: o.amount, currency: 'INR', status: 'captured', ...over }; o.payments.push(p); return p; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '' });
let db, server, base, slug, item, shopId, n = 0;
const client = () => {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: typeof body === 'string' ? body : body && JSON.stringify(body) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie;
    const text = await r.text();
    return { status: r.status, headers: r.headers, text, data: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
};
const owner = client(), thief = client(), guest = client(), admin = client();
const PASS = 'secret-pass';
const connect = (over = {}) => owner('PUT', '/api/gateway', { keyId: KEY, keySecret: SECRET, password: PASS, ...over });
const order = async () => (await guest('POST', `/api/s/${slug}/orders`, { clientKey: 'k' + ++n, device: 'd' + n, name: 'Asha', items: [{ id: item, variant: '', qty: 2 }], expectedTotal: 12000 })).data.pid;
const start = async pid => (await guest('POST', `/api/o/${pid}/pay`, {})).data;
const state = async pid => (await db.get('SELECT * FROM orders WHERE pid=?', pid));
const check = pid => guest('POST', `/api/o/${pid}/check`, {});
const forget = () => db.run('UPDATE orders SET gateway_checked=0');      // lets the next check go straight to Razorpay
const queue = async () => (await owner('GET', '/api/orders')).data;

before(async () => {
  await new Promise(r => pretend.listen(0, r));
  process.env.RAZORPAY_API = `http://localhost:${pretend.address().port}`;
  db = await import('../db.js');
  server = http.createServer((await import('../app.js')).handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  await owner('POST', '/api/register', { name: 'Test Cakes', ownerName: 'Ravi', phone: '9876543210', password: PASS });
  await thief('POST', '/api/register', { name: 'Other', ownerName: 'X', phone: '9876543211', password: PASS });
  await owner('PUT', '/api/shop', { name: 'Test Cakes', opens: '00:00', closes: '23:59' });
  slug = (await owner('GET', '/api/me')).data.shop.slug;
  shopId = (await db.get('SELECT id FROM shops WHERE slug=?', slug)).id;
  item = (await owner('POST', '/api/items', { category: 'Pastries', name: 'Pineapple', variants: [{ label: '', price: 60 }] })).data.id;
});
beforeEach(() => { rzp.down = rzp.refuse = false; rzp.calls = []; });
after(async () => {
  for (const s of [server, pretend]) { s.close(); s.closeAllConnections(); }
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an owner connects Razorpay, and the secret never comes back out', async () => {
  assert.equal((await guest('GET', '/api/s/' + slug)).data.shop.upi, false);
  assert.equal((await connect({ password: 'wrong-pass' })).status, 403);
  assert.equal((await connect({ keyId: 'abc' })).status, 400);
  assert.match((await connect({ keySecret: 'wrong-secret' })).data.error, /did not accept/);
  assert.equal((await guest('PUT', '/api/gateway', {})).status, 401);
  assert.equal((await connect()).status, 200);
  assert.equal((await guest('GET', '/api/s/' + slug)).data.shop.upi, true);      // can sell without a UPI ID
  assert.deepEqual((await owner('GET', '/api/me')).data.shop.gateway, { key: KEY, test: true, error: false });
  const saved = await db.get('SELECT * FROM gateways');
  assert.ok(!JSON.stringify(saved).includes(SECRET));
  await admin('POST', '/api/admin/login', { password: 'team-password' });
  const seen = (await Promise.all([owner('GET', '/api/me'), owner('GET', '/api/gateway'), guest('GET', '/api/s/' + slug), admin('GET', '/api/admin'), admin('GET', '/api/admin/export')])).map(r => r.text).join();
  assert.ok(!seen.includes(SECRET) && !seen.includes(saved.secret));
  assert.equal((await thief('GET', '/api/gateway')).status, 404);
});

test('a paid order reaches the shop by itself, once, and rings', async () => {
  const pid = await order(), p = await start(pid);
  assert.deepEqual([p.key, p.amount, p.shop], [KEY, 12000, 'Test Cakes']);
  assert.equal((await start(pid)).orderId, p.orderId);      // a second tap pays the same order
  assert.equal((await check(pid)).data.status, 'new');
  assert.ok(!(await queue()).active.some(o => o.pid === pid));
  pay(p.orderId); await forget();
  assert.equal((await check(pid)).data.status, 'paid');
  const o = (await queue()).active.find(x => x.pid === pid);
  assert.deepEqual([o.status, o.verified, o.seen], ['paid', true, false]);
  await owner('POST', '/api/orders/seen', {});
  await forget(); await check(pid);
  assert.equal((await queue()).active.find(x => x.pid === pid).seen, true);
  // Staff can still undo, and the next check does not fight them.
  await owner('POST', `/api/orders/${pid}/status`, { from: 'paid', to: 'new' });
  await forget();
  assert.equal((await check(pid)).data.status, 'new');
});

test('only a full, finished payment in rupees for this order counts', async () => {
  const pid = await order(), { orderId } = await start(pid);
  for (const over of [{ status: 'failed' }, { status: 'created' }, { status: 'refunded' }, { amount: 100 }, { currency: 'USD' }, { order_id: 'order_someoneelse' }]) {
    pay(orderId, over); await forget();
    assert.equal((await check(pid)).data.status, 'new', JSON.stringify(over));
  }
  pay(orderId, { status: 'authorized' }); await forget();      // approved but not collected: Billit collects it
  assert.equal((await check(pid)).data.status, 'paid');
  assert.ok(rzp.calls.some(c => c.endsWith('/capture')));
});

test('a customer cannot fake a payment', async () => {
  const pid = await order(), { orderId } = await start(pid);
  assert.equal((await guest('POST', `/api/o/${pid}/claim`, {})).status, 409);
  assert.equal((await guest('GET', `/api/o/${pid}/upi`)).status, 404);
  await forget();
  await guest('POST', `/api/o/${pid}/check`, { status: 'paid', razorpay_payment_id: 'pay_fake', razorpay_order_id: orderId, razorpay_signature: 'x' });
  assert.equal((await state(pid)).status, 'new');
  assert.ok(!(await queue()).active.some(o => o.pid === pid));
});

test('the webhook works, and forged or copied ones do nothing', async () => {
  const { url, secret } = (await owner('GET', '/api/gateway')).data, hook = new URL(url).pathname;
  const pid = await order(), { orderId } = await start(pid);
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { order_id: orderId, status: 'captured', amount: 12000 } } } });
  const send = (b, key = secret, to = hook) => guest('POST', to, b, { 'x-razorpay-signature': crypto.createHmac('sha256', key).update(b).digest('hex') });
  assert.equal((await send(body, 'guess')).status, 400);
  assert.equal((await guest('POST', hook, body)).status, 400);
  assert.equal((await send(body, secret, '/api/hook/nothing')).status, 404);
  assert.equal((await send(body)).status, 200);      // signed, but Razorpay itself says nothing was paid
  assert.equal((await state(pid)).status, 'new');
  pay(orderId);
  rzp.down = true;
  assert.equal((await send(body)).status, 500);      // so Razorpay tries again
  rzp.down = false;
  assert.equal((await send(body)).status, 200);
  const first = await state(pid);
  assert.equal(first.status, 'paid');
  assert.equal((await send(body)).status, 200);      // the same message twice
  assert.deepEqual(await state(pid), first);
  for (const odd of ['{}', '{"payload":null}', '{"payload":{"payment":{"entity":{"order_id":{"a":1}}}}}']) assert.equal((await send(odd)).status, 200);
});

test('money that arrives late or after the page is closed is still found', async () => {
  const late = await order(), a = await start(late), gone = await order(), b = await start(gone);
  await db.run('UPDATE orders SET created_at=created_at-1200000 WHERE pid IN (?,?)', late, gone);
  await guest('GET', '/api/o/' + late);
  assert.equal((await state(late)).status, 'expired');
  await guest('POST', `/api/o/${gone}/cancel`, {});
  pay(a.orderId); pay(b.orderId); await forget();
  const { active } = await queue();      // the shop's own screen does the checking
  for (const pid of [late, gone]) assert.equal(active.find(o => o.pid === pid)?.status, 'paid');
});

test('Razorpay is not asked too often', async () => {
  const pid = await order(); await start(pid);
  await forget(); rzp.calls = [];
  await Promise.all(Array.from({ length: 10 }, () => guest('GET', '/api/o/' + pid)));
  assert.equal(rzp.calls.filter(c => c.endsWith('/payments')).length, 1);
});

test('two taps at once pay for one order', async () => {
  const pid = await order(), ids = (await Promise.all([1, 2, 3].map(() => start(pid)))).map(p => p.orderId);
  assert.equal(new Set(ids).size, 1);
});

test('when Razorpay is down or refuses the keys, people are told and nothing breaks', async () => {
  const pid = await order();
  rzp.down = true;
  assert.equal((await guest('POST', `/api/o/${pid}/pay`, {})).status, 502);
  assert.equal((await guest('GET', '/api/o/' + pid)).status, 200);
  rzp.down = false; rzp.refuse = true;
  assert.match((await guest('POST', `/api/o/${pid}/pay`, {})).data.error, /at the counter/);
  assert.equal((await queue()).gatewayError, true);
  rzp.refuse = false;
  assert.equal((await guest('POST', `/api/o/${pid}/pay`, {})).status, 200);
  assert.equal((await queue()).gatewayError, false);
});

test('only the order page may load Razorpay', async () => {
  const csp = async u => (await guest('GET', u)).headers.get('content-security-policy');
  assert.match(await csp('/o/abc'), /razorpay/);
  for (const u of ['/', '/admin', '/s/' + slug, '/board/' + slug]) assert.doesNotMatch(await csp(u), /razorpay/);
});

test('disconnecting goes back to paying the UPI ID', async () => {
  assert.equal((await owner('DELETE', '/api/gateway', { password: 'nope' })).status, 403);
  assert.equal((await owner('DELETE', '/api/gateway', { password: PASS })).status, 200);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM gateways WHERE shop_id=?', shopId)).n, 0);
  assert.equal((await guest('GET', '/api/s/' + slug)).data.shop.upi, false);
  await owner('PUT', '/api/shop', { name: 'Test Cakes', opens: '00:00', closes: '23:59', upiId: 'ravi@okaxis', password: PASS });
  const pid = await order();
  assert.match((await guest('GET', '/api/o/' + pid)).data.upi.link, /^upi:/);
  assert.equal((await guest('POST', `/api/o/${pid}/claim`, {})).status, 200);
});
