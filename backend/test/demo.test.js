import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keep } from './jar.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '', BILLIT_RAZORPAY_KEY_ID: 'rzp_test_x', BILLIT_RAZORPAY_KEY_SECRET: 'x', BILLIT_CHANGES_PER_MINUTE: '5000' });
let db, demo, server, base, n = 0;
const client = () => {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    cookie = keep(cookie, r);
    return { status: r.status, data: await r.json() };
  };
};
const visitor = client(), guest = client(), real = client();
const order = async (who, over = {}) => {
  const { menu } = (await guest('GET', '/api/s/demo-cafe')).data, i = menu[0], price = i.variants[0].price;
  return who('POST', '/api/s/demo-cafe/orders', { clientKey: 'k' + ++n, device: 'd' + n, name: 'RUDE NAME', items: [{ id: i.id, variant: '', qty: 1, note: 'RUDE NOTE' }], expectedTotal: price + Math.round(price * 0.05), pay: 'later', ...over });
};

before(async () => {
  db = await import('../db.js');
  demo = await import('../demo.js');
  server = http.createServer((await import('../app.js')).handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  assert.equal((await real('POST', '/api/register', { name: 'Sharma Dhaba', ownerName: 'Om', phone: '9876543210', password: 'secret-pass', upiId: 'om@okaxis', kind: 'restaurant' })).status, 200);
});
after(async () => { server.close(); server.closeAllConnections(); await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('many visitors opening the demo at once make one shop, filled once', async () => {
  const all = await Promise.all(Array.from({ length: 6 }, () => client()('POST', '/api/demo', {})));
  assert.deepEqual(all.map(r => r.status), Array(6).fill(200));
  assert.equal((await db.all("SELECT id FROM shops WHERE slug='demo-cafe'")).length, 1);
  assert.equal((await db.get("SELECT COUNT(*)::int AS n FROM bills")).n, 3);
});
test('the login shown on the page works, and a wrong password does not', async () => {
  assert.equal((await visitor('POST', '/api/login', { phone: '0000000000', password: 'nope' })).status, 401);
  assert.equal((await visitor('POST', '/api/login', { phone: '0000000000', password: 'demo1234' })).status, 200);
  const me = (await visitor('GET', '/api/me')).data;
  assert.equal(me.shop.demo, true);
  assert.equal(me.plan.locked, false);
  assert.ok((await visitor('GET', '/api/reports?span=30')).data.orders > 200);
  assert.equal((await db.get("SELECT COUNT(*)::int AS n FROM sessions s JOIN shops ON shops.id=s.shop_id WHERE slug='demo-cafe' AND s.kind='device'")).n, 0);
});
test('a visitor can accept and close an order, and nothing they typed is kept', async () => {
  const placed = await order(guest, { table: 3 });
  assert.equal(placed.status, 200);
  const { pid } = placed.data;
  assert.equal((await visitor('POST', `/api/orders/${pid}/status`, { from: 'new', to: 'open' })).status, 200);
  assert.equal((await visitor('POST', `/api/orders/${pid}/time`, { minutes: 5 })).status, 200);
  const list = (await visitor('GET', '/api/orders')).data;
  assert.ok(!JSON.stringify(list).includes('RUDE'));
  const bill = (await guest('GET', `/api/o/${pid}`)).data.billPid;
  assert.equal((await guest('POST', `/api/b/${bill}/claim`, { utr: 'RUDE' })).status, 200);
  assert.equal((await db.get('SELECT utr FROM bills WHERE pid=?', bill)).utr, '');
  assert.equal((await visitor('POST', `/api/bills/${bill}/close`, { method: 'cash' })).status, 200);
  assert.equal((await visitor('POST', `/api/print/bill/${bill}`, {})).data.billNo, 1);
  assert.equal((await order(visitor, { staff: true, payMethod: 'cash', items: [{ custom: true, name: 'RUDE', price: 1000, qty: 1 }], expectedTotal: 1050 })).status, 403);
});
test('every other change is refused on the server', async () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'app.js'), 'utf8');
  const own = [...src.matchAll(/^on\('(POST|PUT|DELETE)', '([^']+)'/gm)].map(m => [m[1], m[2]])
    .filter(([, p]) => !/^\/api\/(admin|s|o|b|hook|register|login|logout|demo)(\/|$)/.test(p) && !demo.demoMay('POST', p.replace(/:\w+/g, 'abc')));
  assert.ok(own.length > 25);
  const before = JSON.stringify([await db.get("SELECT * FROM shops WHERE slug='demo-cafe'"), await db.all('SELECT * FROM items ORDER BY id')]);
  for (const [method, p] of own) assert.equal((await visitor(method, p.replace(/:\w+/g, '1'), {})).status, 403, `${method} ${p}`);
  assert.equal(JSON.stringify([await db.get("SELECT * FROM shops WHERE slug='demo-cafe'"), await db.all('SELECT * FROM items ORDER BY id')]), before);
});
test('the demo login reaches no other shop, and real owners are not affected', async () => {
  const slug = (await real('GET', '/api/me')).data.shop.slug;
  assert.equal((await real('POST', '/api/pause', { paused: false })).status, 200);
  const item = (await real('POST', '/api/items', { category: 'Main', name: 'Dal', variants: [{ label: '', price: 100 }] })).data.id;
  assert.equal((await visitor('POST', `/api/s/${slug}/orders`, { staff: true, clientKey: 'x', name: 'A', payMethod: 'cash', items: [{ id: item, variant: '', qty: 1 }], expectedTotal: 10000 })).status, 403);
  assert.equal((await visitor('GET', '/api/admin')).status, 401);
  assert.equal((await client()('POST', '/api/register', { name: 'X', ownerName: 'Y', phone: '0000000000', password: 'long-enough-1', kind: 'cafe' })).status, 400);
});
test('it starts again later, and only its own orders are cleared', async () => {
  const item = (await real('GET', '/api/me')).data, id = item.menu[0].id;
  const mine = await real('POST', `/api/s/${item.shop.slug}/orders`, { staff: true, clientKey: 'keep', name: 'Asha', payMethod: 'cash', items: [{ id, variant: '', qty: 1 }], expectedTotal: 10000 });
  assert.equal(mine.status, 200);
  const old = (await order(guest, { table: 4 })).data.pid;
  await demo.demoShop(Date.now() + 3 * 3_600_000);
  assert.equal(await db.get('SELECT id FROM orders WHERE pid=?', old), undefined);
  assert.ok(await db.get('SELECT id FROM orders WHERE pid=?', mine.data.pid));
  assert.equal((await visitor('GET', '/api/me')).status, 200);
});
