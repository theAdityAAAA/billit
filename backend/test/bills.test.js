import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keep } from './jar.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '', BILLIT_RAZORPAY_KEY_ID: '', BILLIT_RAZORPAY_KEY_SECRET: '' });
let db, server, base, slug, dal, roti, cake, n = 0;
const client = () => {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    cookie = keep(cookie, r);
    return { status: r.status, data: await r.json() };
  };
};
const owner = client(), other = client(), guest = client();
const reg = { name: 'Sharma Dhaba', ownerName: 'Om', phone: '9876543210', password: 'secret-pass', upiId: 'om@okaxis', kind: 'restaurant' };
const settings = over => owner('PUT', '/api/shop', { name: 'Sharma Dhaba', opens: '00:00', closes: '23:59', upiId: 'om@okaxis', gstin: '27ABCDE1234F1Z5', payMode: 'both', tables: 10, gstMode: 'none', gstRate: 5, ...over });
const line = (id, qty = 1) => ({ id, variant: '', qty });
// price in rupees, before GST
const order = (items, sum, over = {}) => guest('POST', `/api/s/${slug}/orders`, { clientKey: 'k' + ++n, device: 'd' + n, name: 'Asha', items, expectedTotal: sum * 100, pay: 'later', ...over });
const bill = async pid => (await guest('GET', '/api/b/' + pid)).data;
const list = async () => (await owner('GET', '/api/orders')).data;
const move = (pid, from, to, who = owner) => who('POST', `/api/orders/${pid}/status`, { from, to });

before(async () => {
  db = await import('../db.js');
  server = http.createServer((await import('../app.js')).handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  assert.equal((await owner('POST', '/api/register', reg)).status, 200);
  await other('POST', '/api/register', { ...reg, name: 'Other', phone: '9876543211' });
  assert.equal((await settings()).status, 200);
  slug = (await owner('GET', '/api/me')).data.shop.slug;
  dal = (await owner('POST', '/api/items', { category: 'Main', name: 'Dal Tadka', variants: [{ label: '', price: 180 }] })).data.id;
  roti = (await owner('POST', '/api/items', { category: 'Breads', name: 'Butter Roti', variants: [{ label: '', price: 30 }] })).data.id;
  cake = (await owner('POST', '/api/items', { category: 'Cakes', name: 'Truffle', leadHours: 24, variants: [{ label: '', price: 450 }] })).data.id;
});
after(async () => { server.close(); server.closeAllConnections(); await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a restaurant starts with "customer chooses", a bakery with "pay now"', async () => {
  assert.equal((await owner('GET', '/api/me')).data.shop.payMode, 'both');
  const b = client();
  await b('POST', '/api/register', { ...reg, phone: '9876500001', kind: 'bakery' });
  assert.equal((await b('GET', '/api/me')).data.shop.payMode, 'now');
  const p = (await guest('GET', '/api/s/' + slug)).data.shop;
  assert.deepEqual([p.payMode, p.tables, p.gst.mode], ['both', 10, 'none']);
});

test('a table bill: the first order waits to be accepted, more food goes straight to the kitchen', async () => {
  const first = (await order([line(dal), line(roti, 2)], 240, { table: 5 })).data;
  assert.ok(first.bill);
  let l = await list();
  const o1 = l.active.find(o => o.pid === first.pid);
  assert.deepEqual([o1.status, o1.table, o1.seen], ['new', 5, false]);
  assert.equal((await move(first.pid, 'new', 'paid')).status, 400);      // paid with the bill, not alone
  assert.equal((await move(first.pid, 'new', 'open')).status, 200);
  // The same phone orders more: straight to the kitchen.
  const more = (await order([line(roti)], 30, { table: 5, bill: first.bill })).data;
  assert.equal(more.bill, first.bill);
  l = await list();
  assert.equal(l.active.find(o => o.pid === more.pid).status, 'open');
  assert.ok(l.active.find(o => o.pid === more.pid).readyAt > Date.now());
  // Another phone types table 5: same bill, but staff check it first, since anyone can type a number.
  // Until staff accept, that phone is not shown the table's bill, so a stranger learns nothing about table 5.
  const ravi = { table: 5, device: 'phone2', name: 'Ravi', clientKey: 'ravi1' };
  const second = (await order([line(roti)], 30, ravi)).data;
  assert.equal(second.bill, null);
  assert.equal((await order([line(roti)], 30, ravi)).data.bill, null);      // sending it again does not show it either
  assert.equal((await guest('GET', '/api/o/' + second.pid)).data.billPid, null);
  const waiting = (await list()).active.find(o => o.pid === second.pid);
  assert.deepEqual([waiting.status, waiting.billId], ['new', (await list()).bills.find(b => b.pid === first.bill).id]);
  assert.equal((await move(second.pid, 'new', 'open')).status, 200);
  assert.equal((await guest('GET', '/api/o/' + second.pid)).data.billPid, first.bill);      // accepted: now it is their bill too
  assert.equal((await guest('GET', '/api/o/' + first.pid)).data.billPid, first.bill);
  const v = await bill(first.bill);
  assert.deepEqual([v.bill.table, v.orders.length, v.total, v.tax, v.upi.link.includes('am=300.00')], [5, 3, 30000, 0, true]);
  const shown = (await list()).bills.find(b => b.pid === first.bill);
  assert.deepEqual([shown.total, shown.orders, shown.status], [30000, 3, 'open']);
  // Another table gets its own bill.
  assert.notEqual((await order([line(dal)], 180, { table: 6 })).data.bill, first.bill);
});

test('paying the bill makes its orders sales, at that time; it can be undone', async () => {
  const { bill: pid } = (await order([line(dal)], 180, { table: 2 })).data;
  const sales = async () => (await owner('GET', '/api/reports')).data.total;
  const before = await sales();
  assert.equal((await owner('POST', `/api/bills/${pid}/close`, { method: 'cash' })).status, 409);      // first order not accepted yet
  const [o] = (await bill(pid)).orders;
  await move(o.pid, 'new', 'open');
  assert.equal(await sales(), before);      // not paid yet
  assert.equal((await guest('POST', `/api/b/${pid}/claim`, { utr: '4321' })).status, 200);
  assert.equal((await list()).bills.find(b => b.pid === pid).claimed, true);
  assert.equal((await other('POST', `/api/bills/${pid}/close`, { method: 'upi' })).status, 404);
  assert.equal((await owner('POST', `/api/bills/${pid}/close`, { method: 'upi' })).status, 200);
  assert.equal(await sales(), before + 18000);
  assert.deepEqual([(await bill(pid)).bill.status, (await bill(pid)).upi], ['paid', null]);
  // The table is free again: the next order there starts a new bill.
  assert.notEqual((await order([line(roti)], 30, { table: 2 })).data.bill, pid);
  assert.equal((await order([line(roti)], 30, { bill: pid })).data.billClosed, true);
  // Closed by mistake: open it again. Table 2 already has a new bill, so that one is refused.
  assert.equal((await owner('POST', `/api/bills/${pid}/reopen`, {})).status, 409);
});

test('without tables, a phone keeps adding to its own bill', async () => {
  const a = (await order([line(dal)], 180, { device: 'solo' })).data;
  await move(a.pid, 'new', 'open');
  const b = (await order([line(roti)], 30, { device: 'solo', bill: a.bill })).data;
  assert.equal(b.bill, a.bill);
  assert.equal((await bill(a.bill)).total, 21000);
  // A customer can take back an order the shop has not accepted yet, but not one being made.
  const c = (await order([line(roti)], 30, { device: 'solo2' })).data;
  assert.equal((await guest('POST', `/api/o/${c.pid}/cancel`, {})).status, 200);
  assert.equal((await guest('POST', `/api/o/${b.pid}/cancel`, {})).status, 409);
  // Staff remove one order from the bill; the total drops.
  assert.equal((await move(b.pid, 'open', 'cancelled')).status, 200);
  assert.equal((await bill(a.bill)).total, 18000);
  assert.equal((await owner('POST', `/api/bills/${a.bill}/cancel`, {})).status, 200);
  assert.equal((await bill(a.bill)).bill.status, 'cancelled');
  assert.equal((await owner('POST', `/api/bills/${a.bill}/reopen`, {})).status, 200);
  assert.equal((await bill(a.bill)).bill.status, 'open');
});

test('GST: added on top or included, kept with each order', async () => {
  await settings({ gstMode: 'extra', gstRate: 5 });
  assert.equal((await order([line(dal)], 180, { table: 8 })).status, 409);      // price without GST is refused
  const a = (await order([line(dal), line(roti)], 220.5, { table: 8 })).data;      // 210 + 5%
  await move(a.pid, 'new', 'open');
  await settings({ gstMode: 'included', gstRate: 12 });
  await order([line(roti)], 30, { table: 8 });
  const v = await bill(a.bill);
  assert.deepEqual([v.subtotal, v.total], [24000, 25050]);
  assert.equal(v.tax, 1050 + (3000 - Math.round(3000 * 100 / 112)));
  assert.equal(v.gst.mode, 'mixed');
  // Pay now orders get GST too.
  await settings({ gstMode: 'extra', gstRate: 18 });
  const now = (await order([line(roti)], 35.4, { pay: 'now' })).data;
  const seen = (await guest('GET', '/api/o/' + now.pid)).data.order;
  assert.deepEqual([seen.total, seen.tax], [3540, 540]);
  assert.equal((await settings({ gstMode: 'extra', gstin: '' })).status, 400);      // no GST without a GSTIN
  await settings();
});

test('the shop decides how customers pay', async () => {
  await settings({ payMode: 'now' });
  assert.equal((await order([line(roti)], 30)).status, 409);
  assert.equal((await order([line(roti)], 30, { pay: 'now' })).status, 200);
  await settings({ payMode: 'later' });
  assert.equal((await order([line(roti)], 30, { pay: 'now' })).status, 409);
  const r = await order([line(roti)], 30, { pay: undefined });      // nothing chosen: pay later
  assert.ok(r.data.bill);
  // Even without a UPI ID, pay-later orders work.
  await settings({ payMode: 'later', upiId: '', password: 'secret-pass' });
  assert.equal((await order([line(roti)], 30, { device: 'p9' })).status, 200);
  await settings({ password: 'secret-pass' });
  // Cakes that need notice must be paid first.
  assert.equal((await order([line(cake)], 450)).status, 409);
});

test('only staff can add any item at any price, and tables must exist', async () => {
  const custom = { custom: true, name: 'Extra butter', price: 1500, qty: 2 };
  assert.equal((await order([custom], 30)).status, 409);      // customers can't make up items
  assert.equal((await order([line(roti)], 30, { table: 11 })).status, 400);
  assert.equal((await order([line(roti)], 30, { table: 0 })).status, 400);
  const { bill: pid } = (await order([line(roti)], 30, { table: 9 })).data;
  const staff = { clientKey: 'staff' + ++n, staff: true, payMethod: 'later', name: 'Waiter', bill: pid, items: [custom, line(dal)], expectedTotal: 21000 };
  assert.equal((await other('POST', `/api/s/${slug}/orders`, staff)).status, 403);
  for (const price of [50, 1.5, 20_000_000]) assert.equal((await owner('POST', `/api/s/${slug}/orders`, { ...staff, clientKey: 'x' + price, items: [{ ...custom, price }] })).status, 400);
  const r = await owner('POST', `/api/s/${slug}/orders`, staff);
  assert.equal(r.status, 200);
  const v = await bill(pid);
  assert.deepEqual(v.orders.at(-1).lines.map(l => [l.name, l.price, l.qty]), [['Extra butter', 1500, 2], ['Dal Tadka', 18000, 1]]);
  assert.equal(v.orders.at(-1).status, 'open');      // staff orders are accepted already
  assert.equal(v.total, 24000);
});

test('the shop has one QR for everyone, and each table can have its own that fills in its number', async () => {
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: reg.phone, password: reg.password }) });
  const cookie = login.headers.get('set-cookie').split(';')[0], qr = q => fetch(`${base}/api/qr${q}`, { headers: { cookie } }).then(r => r.text());
  assert.notEqual(await qr('?t=3'), await qr(''));
  assert.equal(await qr(''), await qr(''));
});

test('one phone cannot flood a shop with bills', async () => {
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await order([line(roti)], 30, { device: 'spam' })).status);
  assert.deepEqual(codes, [200, 200, 429]);
  assert.equal((await guest('POST', '/api/b/nothing/claim', {})).status, 404);
  assert.equal((await guest('POST', `/api/bills/x/close`, { method: 'cash' })).status, 401);
});

test('a whole category can be renamed, joined with another, or sold out, only by its own shop', async () => {
  const cat = c => owner('GET', '/api/me').then(r => r.data.menu.filter(i => i.category === c).map(i => i.name));
  const soup = (await owner('POST', '/api/items', { category: 'Soups', name: 'Tomato Soup', variants: [{ label: '', price: 90 }] })).data.id;
  // Another shop, a logged-out visitor, and names that are not on the menu are all turned away.
  assert.equal((await other('POST', '/api/categories/rename', { category: 'Soups', to: 'Hacked' })).status, 404);
  assert.equal((await other('POST', '/api/categories/available', { category: 'Soups', available: false })).status, 404);
  assert.equal((await guest('POST', '/api/categories/rename', { category: 'Soups', to: 'Hacked' })).status, 401);
  assert.equal((await owner('POST', '/api/categories/rename', { category: 'Nope', to: 'X' })).status, 404);
  assert.equal((await owner('POST', '/api/categories/rename', { category: 'Soups', to: '' })).status, 400);
  assert.equal((await owner('POST', '/api/categories/rename', { category: 'Soups', to: 'x'.repeat(41) })).status, 400);
  assert.equal((await owner('POST', '/api/categories/rename', { category: ['Soups'], to: 'X' })).status, 400);
  assert.deepEqual(await cat('Soups'), ['Tomato Soup']);
  // Sold out: customers cannot order it. Back on: they can.
  assert.equal((await owner('POST', '/api/categories/available', { category: 'Soups', available: false })).status, 200);
  assert.equal((await order([line(soup)], 90)).status, 409);
  assert.equal((await owner('POST', '/api/categories/available', { category: 'Soups', available: true })).status, 200);
  assert.equal((await order([line(soup)], 90, { device: 'soupfan' })).status, 200);
  // Renaming to an existing category puts both together.
  assert.equal((await owner('POST', '/api/categories/rename', { category: 'Soups', to: 'Main' })).status, 200);
  assert.deepEqual((await cat('Main')).sort(), ['Dal Tadka', 'Tomato Soup']);
  assert.deepEqual(await cat('Soups'), []);
  assert.equal((await other('GET', '/api/me')).data.menu.length, 0);
});
