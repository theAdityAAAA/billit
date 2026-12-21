import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '' });
const db = await import('../db.js');
const server = http.createServer((await import('../app.js')).handler);
let base, slug, pastry, cake;

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await r.text();
    return { status: r.status, data: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
}
const owner = {}, other = {}, anyone = {}, admin = {};
let n = 0;
const order = (over = {}) => anyone.go('POST', `/api/s/${slug}/orders`, {
  clientKey: 'key' + ++n, device: 'dev' + n, name: 'Asha', payMethod: 'upi', items: [{ id: pastry, variant: '', qty: 2 }], expectedTotal: 12000, ...over,
});
const look = async pid => (await anyone.go('GET', '/api/o/' + pid)).data;
const move = (pid, from, to, who = owner) => who.go('POST', `/api/orders/${pid}/status`, { from, to });
const later = h => Date.now() + h * 3600e3;

before(async () => {
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  for (const c of [owner, other, anyone, admin]) c.go = client();

  const reg = { name: 'Test Cakes', ownerName: 'Ravi', phone: '+91 98765 43210', password: 'secret-pass', upiId: 'test@okaxis' };
  assert.equal((await owner.go('POST', '/api/register', reg)).status, 200);
  assert.equal((await anyone.go('POST', '/api/register', reg)).status, 409);
  await other.go('POST', '/api/register', { ...reg, name: 'Other', phone: '9876543211' });
  slug = (await owner.go('GET', '/api/me')).data.shop.slug;
  const settings = { name: 'Test Cakes', opens: '00:00', closes: '23:59', upiId: 'test@okaxis', upiName: 'Ravi K' };
  assert.equal((await owner.go('PUT', '/api/shop', settings)).status, 200);
  pastry = (await owner.go('POST', '/api/items', { category: 'Pastries', name: 'Pineapple', variants: [{ label: '', price: 60 }] })).data.id;
  cake = (await owner.go('POST', '/api/items', { category: 'Cakes', name: 'Truffle', leadHours: 24, allowNote: true, variants: [{ label: '500 g', price: 450 }, { label: '1 kg', price: 850 }] })).data.id;
});
after(async () => {
  server.close();
  server.closeAllConnections();
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a full order from scan to pickup', async () => {
  const { data: { pid } } = await order();
  let o = await look(pid);
  assert.equal(o.order.total, 12000);
  assert.match(o.upi.link, /^upi:\/\/pay\?pa=test@okaxis&pn=Ravi%20K&am=120\.00&cu=INR&tn=Order%20\d+$/);
  assert.equal(o.order.phone, undefined);
  const board = async () => (await anyone.go('GET', '/api/board/' + slug)).data, t = o.order.token;
  const list = async () => (await owner.go('GET', '/api/orders')).data, inList = (l, k) => l[k].some(x => x.pid === pid);
  assert.equal((await move(pid, 'new', 'paid')).status, 200);
  // Paying starts the shop's usual time, here 10 minutes.
  o = await look(pid);
  assert.ok(Math.abs(o.readyIn - 10 * 60e3) < 5000, String(o.readyIn));
  assert.ok((await board()).preparing.includes(t));
  assert.ok(inList(await list(), 'active'));
  // +5 min, and nothing else can be added
  const time = body => owner.go('POST', `/api/orders/${pid}/time`, body);
  assert.equal((await time({ minutes: 5 })).status, 200);
  assert.ok(Math.abs((await look(pid)).readyIn - 15 * 60e3) < 5000);
  for (const minutes of [0, -5, 61, 2.5, '5']) assert.equal((await time({ minutes })).status, 400);
  assert.equal((await other.go('POST', `/api/orders/${pid}/time`, { minutes: 5 })).status, 404);
  // Ready now: it leaves the queue, goes to Finished, and shows as ready on the board and the customer's page.
  assert.equal((await time({ done: true })).status, 200);
  assert.equal((await look(pid)).readyIn, 0);
  let l = await list();
  assert.ok(!inList(l, 'active') && inList(l, 'done'));
  assert.ok((await board()).ready.includes(t) && !(await board()).preparing.includes(t));
  // 15 minutes later it leaves the board too. It still counts as a sale and can be refunded.
  await db.run('UPDATE orders SET ready_at=ready_at-960000 WHERE pid=?', pid);
  assert.ok(!(await board()).ready.includes(t));
  assert.equal((await owner.go('GET', '/api/reports')).data.orders >= 1, true);
  // Brought back for 5 minutes
  assert.equal((await time({ minutes: 5 })).status, 200);
  assert.ok(inList(await list(), 'active'));
  assert.equal((await move(pid, 'paid', 'refunded')).status, 200);
  assert.equal((await time({ minutes: 5 })).status, 409);
});

test('the shop type sets the usual time, and the shop can change it', async () => {
  const shop = async who => (await who.go('GET', '/api/me')).data.shop;
  const fresh = { go: client() }, reg = { name: 'Dhaba', ownerName: 'Om', password: 'secret-pass', upiId: 'om@okaxis' };
  assert.equal((await fresh.go('POST', '/api/register', { ...reg, phone: '9876500077', kind: 'pizza' })).status, 400);
  assert.equal((await fresh.go('POST', '/api/register', { ...reg, phone: '9876500077', kind: 'restaurant' })).status, 200);
  assert.deepEqual([(await shop(fresh)).kind, (await shop(fresh)).prepMin], ['restaurant', 20]);
  const s = await shop(fresh), base = { name: s.name, opens: s.opens, closes: s.closes, upiId: s.upiId };
  for (const prepMin of [0, 241, 1.5, 'x']) assert.equal((await fresh.go('PUT', '/api/shop', { ...base, prepMin })).status, 400);
  assert.equal((await fresh.go('PUT', '/api/shop', { ...base, kind: 'cafe', prepMin: 7 })).status, 200);
  assert.deepEqual([(await shop(fresh)).kind, (await shop(fresh)).prepMin], ['cafe', 7]);
  assert.equal((await anyone.go('GET', '/api/s/' + s.slug)).data.shop.prepMin, 7);
});

test('double tap creates one order', async () => {
  const [a, b] = await Promise.all([order({ clientKey: 'same', device: 'dd' }), order({ clientKey: 'same', device: 'dd' })]);
  assert.equal(a.data.pid, b.data.pid);
});

test('changed price, sold-out item and bad quantity are refused', async () => {
  assert.equal((await order({ expectedTotal: 100 })).data.menuChanged, true);
  await owner.go('POST', `/api/items/${pastry}/available`, { available: false });
  assert.equal((await order()).status, 409);
  await owner.go('POST', `/api/items/${pastry}/available`, { available: true });
  for (const qty of [0, -1, 1.5, 51]) assert.equal((await order({ items: [{ id: pastry, variant: '', qty }], expectedTotal: 6000 * qty })).status, 400);
});

test('old bills keep the old price', async () => {
  const { data: { pid } } = await order();
  const item = price => owner.go('PUT', '/api/items/' + pastry, { category: 'Pastries', name: 'Pineapple', variants: [{ label: '', price }] });
  await item(75);
  assert.equal((await look(pid)).order.total, 12000);
  await item(60);
});

test('unpaid orders expire, and can be restored if paid late', async () => {
  const { data: { pid } } = await order();
  await db.run('UPDATE orders SET created_at=created_at-660000 WHERE pid=?', pid);
  assert.equal((await look(pid)).order.status, 'expired');
  await anyone.go('POST', `/api/o/${pid}/claim`, { utr: '1234' });
  assert.equal((await look(pid)).order.status, 'new');
  assert.equal((await move(pid, 'new', 'paid')).status, 200);
});

test('the shop sees an order only after the customer pays', async () => {
  const { data: { pid } } = await order();
  const list = async () => (await owner.go('GET', '/api/orders')).data;
  const has = (l, p = pid) => l.some(o => o.pid === p);
  let l = await list();
  assert.equal(has(l.active), false);
  assert.equal(has(l.unpaid), true);
  await anyone.go('POST', `/api/o/${pid}/claim`, {});
  l = await list();
  assert.equal(l.active.find(o => o.pid === pid).seen, false);
  assert.equal(has(l.unpaid), false);
  // Paid but closed the page: staff can still add it, and undoing keeps it on screen.
  const b = (await order()).data.pid;
  await move(b, 'new', 'paid');
  await move(b, 'paid', 'new');
  assert.equal(has((await list()).active, b), true);
});

test('customers cannot choose cash, or order from a shop without a UPI ID', async () => {
  const { data: { pid } } = await order({ payMethod: 'cash' });
  assert.equal((await look(pid)).order.payMethod, 'upi');
  const s = (await other.go('GET', '/api/me')).data.shop;
  await other.go('PUT', '/api/shop', { name: s.name, opens: '00:00', closes: '23:59', upiId: '', password: 'secret-pass' });
  assert.match((await anyone.go('POST', `/api/s/${s.slug}/orders`, { clientKey: 'z', device: 'z', name: 'A', items: [] })).data.error, /not taking online orders/);
});

test('cancel only before paying', async () => {
  const a = (await order()).data.pid, b = (await order()).data.pid;
  assert.equal((await anyone.go('POST', `/api/o/${a}/cancel`, {})).status, 200);
  await move(b, 'new', 'paid');
  assert.equal((await anyone.go('POST', `/api/o/${b}/cancel`, {})).status, 409);
});

test('two staff changing the same order, skipping steps, undo', async () => {
  const { data: { pid } } = await order();
  assert.equal((await move(pid, 'new', 'ready')).status, 400);
  const both = await Promise.all([move(pid, 'new', 'paid'), move(pid, 'new', 'paid')]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  assert.equal((await move(pid, 'paid', 'new')).status, 200);
  assert.equal((await look(pid)).order.paidAt, null);
});

test('cakes that take time get a ready time by themselves, and an A number', async () => {
  const c = { items: [{ id: cake, variant: '1 kg', qty: 1, note: 'Happy Birthday <b>Asha</b>' }], expectedTotal: 85000 };
  const r = await order(c), o = (await look(r.data.pid)).order;
  assert.equal(r.status, 200);
  assert.match(r.data.token, /^A\d+$/);
  assert.ok(o.pickupAt >= later(24) - 60e3 && o.pickupAt <= later(25));
  assert.equal(o.lines[0].note, 'Happy Birthday <b>Asha</b>');
  const { data: { pid } } = await order({ pickupAt: later(48), phone: '9876500000' });      // customers cannot pick a time
  assert.equal((await look(pid)).order.pickupAt, null);
  const staff = { clientKey: 'adv', staff: true, name: 'Ravi', payMethod: 'cash', phone: '9876500000', pickupAt: later(48), ...c };
  assert.match((await owner.go('POST', `/api/s/${slug}/orders`, staff)).data.token, /^A\d+$/);
});

test('outside shop hours customers cannot order, but staff can', async () => {
  const hours = (opens, closes) => owner.go('PUT', '/api/shop', { name: 'Test Cakes', opens, closes, upiId: 'test@okaxis', upiName: 'Ravi K' });
  const hour = new Date(Date.now() + 5.5 * 3600e3).getUTCHours();
  await hours(...(hour < 12 ? ['20:00', '21:00'] : ['01:00', '02:00']));
  const r = await order();
  assert.equal(r.status, 409);
  assert.match(r.data.error, /closed/);
  assert.equal((await order({ pickupAt: later(24), phone: '9876500000' })).status, 409);
  assert.equal((await order({ items: [{ id: cake, variant: '1 kg', qty: 1 }], expectedTotal: 85000 })).status, 409);
  assert.equal((await anyone.go('GET', '/api/s/' + slug)).data.shop.open, false);
  assert.equal((await owner.go('POST', `/api/s/${slug}/orders`, { clientKey: 'late', staff: true, name: 'Walk in', payMethod: 'cash', items: [{ id: pastry, variant: '', qty: 1 }], expectedTotal: 6000 })).status, 200);
  await hours('00:00', '23:59');
  assert.equal((await order()).status, 200);
});

test('pause, fake order limit, counter orders', async () => {
  await owner.go('POST', '/api/pause', { paused: true });
  assert.equal((await order()).status, 409);
  const staff = { clientKey: 's1', staff: true, name: 'Walk in', payMethod: 'cash', items: [{ id: pastry, variant: '', qty: 1 }], expectedTotal: 6000 };
  assert.equal((await owner.go('POST', `/api/s/${slug}/orders`, staff)).status, 200);
  assert.equal((await other.go('POST', `/api/s/${slug}/orders`, staff)).status, 403);
  assert.equal((await anyone.go('POST', `/api/s/${slug}/orders`, staff)).status, 401);
  await owner.go('POST', '/api/pause', { paused: false });
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await order({ device: 'spammer' })).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
});

test('shops cannot touch each other', async () => {
  const { data: { pid } } = await order();
  assert.equal((await move(pid, 'new', 'paid', other)).status, 404);
  assert.equal((await other.go('DELETE', '/api/items/' + pastry, {})).status, 404);
  assert.equal((await other.go('GET', '/api/orders')).data.active.length, 0);
  for (const u of ['/api/orders', '/api/reports', '/api/me', '/api/qr']) assert.equal((await anyone.go('GET', u)).status, 401);
  assert.equal((await owner.go('GET', '/api/admin')).status, 401);
});

test('changing the UPI ID needs the password and is logged', async () => {
  const s = { name: 'Test Cakes', opens: '00:00', closes: '23:59', upiId: 'thief@okaxis' };
  assert.equal((await owner.go('PUT', '/api/shop', s)).status, 403);
  assert.equal((await owner.go('PUT', '/api/shop', { ...s, upiId: 'new@okaxis', password: 'secret-pass' })).status, 200);
  assert.equal((await admin.go('POST', '/api/admin/login', { password: 'wrong' })).status, 401);
  await admin.go('POST', '/api/admin/login', { password: 'team-password' });
  const a = (await admin.go('GET', '/api/admin')).data;
  assert.ok(a.log.some(l => l.action === 'upi_changed' && l.detail === 'test@okaxis → new@okaxis'));
  assert.equal(a.shops.find(x => x.slug === slug).stage, 'Taking orders');
});

test('reports add up and leave out refunds', async () => {
  const before = (await owner.go('GET', '/api/reports')).data;
  const a = (await order()).data.pid, b = (await order()).data.pid;
  await move(a, 'new', 'paid');
  await move(b, 'new', 'paid');
  await move(b, 'paid', 'refunded');
  const r = (await owner.go('GET', '/api/reports')).data;
  assert.equal(r.total - before.total, 12000);
  assert.equal(r.refunds.total - before.refunds.total, 12000);
  assert.equal(r.topItems.reduce((s, i) => s + i.total, 0), r.total);
  assert.equal(r.pay.upi + r.pay.cash, r.total);
});

test('blocked shop stops taking orders; admin password reset logs the owner out', async () => {
  const id = (await admin.go('GET', '/api/admin')).data.shops.find(x => x.slug === slug).id;
  await admin.go('POST', `/api/admin/shops/${id}/block`, { blocked: true });
  assert.equal((await order()).status, 403);
  await admin.go('POST', `/api/admin/shops/${id}/block`, { blocked: false });
  const { password } = (await admin.go('POST', `/api/admin/shops/${id}/reset-password`, {})).data;
  assert.equal((await owner.go('GET', '/api/me')).status, 401);
  assert.equal((await owner.go('POST', '/api/login', { phone: '9876543210', password })).status, 200);
});

test('files outside public are not served', async () => {
  for (const u of ['/server.js', '/db.js', '/.env', '/data/admin-password.txt', '/..%2fserver.js', '/uploads/..%2f.env', '/uploads/nothing.jpg']) assert.equal((await anyone.go('GET', u)).status, 404, u);
});

test('a rush of orders at the same moment gets separate numbers, with none skipped', async () => {
  const start = (await order({ device: 'r-first' })).data.token;
  const all = await Promise.all(Array.from({ length: 25 }, (_, i) => order({ device: 'rush' + i })));
  const nums = all.map(r => Number(r.data.token)).sort((a, b) => a - b);
  assert.deepEqual(nums, Array.from({ length: 25 }, (_, i) => Number(start) + 1 + i));
  const same = await Promise.all(Array.from({ length: 6 }, () => order({ clientKey: 'tapped-fast', device: 'tapper' })));
  assert.equal(new Set(same.map(r => r.data.pid)).size, 1);
  assert.equal(Number((await order({ device: 'r-last' })).data.token), Number(start) + 27);
  const spam = await Promise.all(Array.from({ length: 8 }, () => order({ device: 'fast-spammer' })));
  assert.equal(spam.filter(r => r.status === 200).length, 3);
});

test('photos are stored, replaced and served', async () => {
  const jpg = fill => 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, fill)]).toString('base64');
  const photo = async () => (await owner.go('GET', '/api/me')).data.menu.find(i => i.id === pastry).photo;
  await owner.go('POST', `/api/items/${pastry}/photo`, { data: jpg(1) });
  const first = await photo(), r = await fetch(base + first), bytes = Buffer.from(await r.arrayBuffer());
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal(bytes.length, 303);
  assert.equal(bytes[10], 1);
  await owner.go('POST', `/api/items/${pastry}/photo`, { data: jpg(2) });
  assert.equal((await fetch(base + first)).status, 404);
  assert.equal((await fetch(base + await photo())).status, 200);
});

test('data download is for admins only and has no passwords', async () => {
  assert.equal((await anyone.go('GET', '/api/admin/export')).status, 401);
  const { data } = await admin.go('GET', '/api/admin/export');
  assert.ok(data.shops.length >= 2 && data.orders.length && data.items.length);
  assert.ok(!JSON.stringify(data.shops).includes('pass'));
});

test('every table is closed to the public Supabase API', async () => {
  const open = await db.all(`SELECT relname FROM pg_class WHERE relkind='r' AND relnamespace='public'::regnamespace AND NOT relrowsecurity`);
  assert.deepEqual(open, []);
});
