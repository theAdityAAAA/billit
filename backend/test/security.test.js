// Each test tries a real attack and checks that it fails.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '1' });
const db = await import('../db.js');
const server = http.createServer((await import('../app.js')).handler);
let base, slug, item;

// Every visitor can pretend to come from a different address, and keeps the cookies it is given, like a browser.
function visitor(ip, jar = new Map()) {
  const go = async (method, url, body, headers = {}) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, cookie, ...headers }, body: body && JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) jar.set(k, v); else jar.delete(k); }
    const text = await r.text();
    return { status: r.status, headers: r.headers, data: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
  go.jar = jar;
  return go;
}
const owner = visitor('10.0.0.1'), thief = visitor('10.0.0.2'), customer = visitor('10.0.0.3');
const reg = { name: 'Safe Cakes', ownerName: 'Ravi', phone: '9876543210', password: 'secret-pass', upiId: 'safe@okaxis' };
let n = 0;
const order = (over = {}) => customer('POST', `/api/s/${slug}/orders`, { clientKey: 'k' + ++n, device: 'd' + n, name: 'Asha', items: [{ id: item, variant: '', qty: 1 }], expectedTotal: 6000, ...over });
const jpg = size => 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size)]).toString('base64');

before(async () => {
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  assert.equal((await owner('POST', '/api/register', reg)).status, 200);
  assert.equal((await thief('POST', '/api/register', { ...reg, name: 'Thief', phone: '9876543211' })).status, 200);
  await owner('PUT', '/api/shop', { name: 'Safe Cakes', opens: '00:00', closes: '23:59', upiId: 'safe@okaxis' });
  item = (await owner('POST', '/api/items', { category: 'Pastries', name: 'Pineapple', variants: [{ price: 60 }] })).data.id;
  slug = (await owner('GET', '/api/me')).data.shop.slug;
});
after(async () => {
  server.close();
  server.closeAllConnections();
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('SQL injection is treated as plain text', async () => {
  const evil = `'; DROP TABLE orders; --`, or = `' OR '1'='1`;
  for (const phone of [or, evil, `9876543210' --`]) assert.notEqual((await thief('POST', '/api/login', { phone, password: or })).status, 200);
  for (const x of [or, evil]) for (const u of ['/api/s/', '/api/o/', '/api/board/']) assert.equal((await thief('GET', u + encodeURIComponent(x))).status, 404);
  assert.equal((await thief('GET', `/api/reports?day=${encodeURIComponent(or)}`)).status, 400);
  const { data: { pid } } = await order({ name: evil });
  assert.equal((await customer('GET', '/api/o/' + pid)).data.order.name, evil);
  assert.equal((await owner('POST', `/api/orders/${pid}/status`, { from: { $ne: null }, to: 'paid' })).status, 409);
  assert.ok((await db.get('SELECT COUNT(*) AS n FROM orders')).n >= 1);
});

test('an item called __proto__ cannot damage the server', async () => {
  for (const name of ['__proto__', 'constructor']) {
    const { data: { id } } = await owner('POST', '/api/items', { category: name, name, variants: [{ price: 60 }] });
    assert.equal((await owner('POST', `/api/s/${slug}/orders`, { staff: true, clientKey: name, name: 'x', payMethod: 'cash', items: [{ id, variant: '', qty: 1 }], expectedTotal: 6000 })).status, 200);
  }
  const r = (await owner('GET', '/api/reports')).data;
  assert.ok(r.topItems.some(i => i.name === '__proto__' && i.total === 6000));
  assert.equal({}.qty, undefined);
  assert.equal({}.total, undefined);
  assert.equal(Object.qty, undefined);
});

test('guessing a password is stopped, without locking the real owner out', async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await visitor('10.1.1.1')('POST', '/api/login', { phone: reg.phone, password: 'guess' + i })).status);
  assert.ok(codes.slice(0, 5).every(c => c === 401));      // earlier tests already used a few of this number's tries
  assert.deepEqual(codes.slice(10), [429, 429]);
  // The owner's own phone, now on another network, still gets in.
  assert.equal((await visitor('10.1.1.2', owner.jar)('POST', '/api/login', { phone: reg.phone, password: reg.password })).status, 200);
});

test("guessing from many networks shares one small allowance, and the owner's phone is not affected", async () => {
  const shop = { ...reg, name: 'Many Nets', ownerName: 'Meera', phone: '9876500021', password: 'tulip-river-93' };
  const mine = visitor('10.2.0.1');
  assert.equal((await mine('POST', '/api/register', shop)).status, 200);
  assert.ok(mine.jar.has('billit_device'));
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await visitor(`10.2.${i + 1}.9`)('POST', '/api/login', { phone: shop.phone, password: 'guess' + i })).status);
  assert.deepEqual(codes.slice(9), [401, 429, 429]);
  // Now even the right password from a new phone waits, so guessing can't go on...
  const fresh = await visitor('10.2.99.9')('POST', '/api/login', { phone: shop.phone, password: shop.password });
  assert.equal(fresh.status, 429);
  assert.match(fresh.data.error, /phone you have used before/);
  // ...but the phone that registered the shop logs in, even after logging out.
  await mine('POST', '/api/logout', {});
  assert.equal((await mine('POST', '/api/login', { phone: shop.phone, password: shop.password })).status, 200);
  // A remembered phone of another shop counts as new here.
  const other = visitor('10.2.98.9', new Map(owner.jar));
  assert.equal((await other('POST', '/api/login', { phone: shop.phone, password: shop.password })).status, 429);
  // A new password forgets every phone except the one that set it.
  assert.equal((await mine('POST', '/api/password', { current: shop.password, next: 'quiet-harbour-58' })).status, 200);
  const id = (await db.get('SELECT id FROM shops WHERE phone=?', shop.phone)).id;
  assert.equal((await db.get("SELECT COUNT(*)::int AS n FROM sessions WHERE shop_id=? AND kind='device'", id)).n, 1);
  const actions = (await db.all('SELECT action, detail FROM log WHERE shop_id=? ORDER BY id', id)).map(l => `${l.action} ${l.detail}`.trim());
  assert.deepEqual(actions.slice(-2), ['logged_in on a phone used before', 'password_changed']);
});

test('a phone that was already logged in is remembered when it opens the shop', async () => {
  const v = visitor('10.5.0.1', new Map([['billit_owner', owner.jar.get('billit_owner')]]));
  assert.equal((await v('GET', '/api/me')).status, 200);
  assert.ok(v.jar.has('billit_device'));
  const again = (await v('GET', '/api/me')).headers.getSetCookie().filter(c => c.startsWith('billit_device='));
  assert.equal(again.length, 0);      // only once
});

test('old passwords keep working, and are saved more strongly at the next login', async () => {
  const shop = { ...reg, name: 'Old Hash', ownerName: 'Om', phone: '9876500022', password: 'maple-cloud-71' };
  const v = visitor('10.3.0.1');
  assert.equal((await v('POST', '/api/register', shop)).status, 200);
  assert.match((await db.get('SELECT pass FROM shops WHERE phone=?', shop.phone)).pass, /^s2\$/);
  // Saved the way Billit used to: Node's default scrypt, "salt:hash".
  const crypto = await import('node:crypto'), old = `oldsalt:${crypto.scryptSync(shop.password, 'oldsalt', 32).toString('hex')}`;
  await db.run('UPDATE shops SET pass=? WHERE phone=?', old, shop.phone);
  assert.equal((await v('POST', '/api/login', { phone: shop.phone, password: 'wrong-one-11' })).status, 401);
  assert.equal((await db.get('SELECT pass FROM shops WHERE phone=?', shop.phone)).pass, old);
  assert.equal((await v('POST', '/api/login', { phone: shop.phone, password: shop.password })).status, 200);
  const now = (await db.get('SELECT pass FROM shops WHERE phone=?', shop.phone)).pass;
  assert.match(now, /^s2\$/);
  assert.equal((await v('POST', '/api/login', { phone: shop.phone, password: shop.password })).status, 200);
});

test('guessing the admin password is stopped and recorded', async () => {
  const codes = [];
  for (let i = 0; i < 9; i++) codes.push((await visitor('10.1.2.1')('POST', '/api/admin/login', { password: 'guess' + i })).status);
  assert.equal(codes.at(-1), 429);
  const admin = visitor('10.1.2.2'), login = await admin('POST', '/api/admin/login', { password: 'team-password' });
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.ok((await admin('GET', '/api/admin')).data.log.some(l => l.action === 'login_failed'));
});

test('switching IPv6 address does not reset the limits', async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await visitor(`2401:4900:1c2a:77::${i + 1}`)('POST', '/api/login', { phone: '9876543211', password: 'x' + i })).status);
  assert.equal(codes.at(-1), 429);
  assert.equal((await visitor('2401:4900:1c2a:78::1')('POST', '/api/login', { phone: '9876543299', password: 'x' })).status, 401);
});

test('made-up or stolen-looking cookies do not log anyone in', async () => {
  for (const c of ['billit_owner=1', 'billit_owner=', `billit_owner=' OR 1=1 --`, 'billit_admin=true']) {
    assert.equal((await visitor('10.1.3.1')('GET', '/api/me', undefined, { cookie: c })).status, 401);
    assert.equal((await visitor('10.1.3.1')('GET', '/api/admin', undefined, { cookie: c })).status, 401);
  }
  const { hash } = await db.get(`SELECT hash FROM sessions WHERE kind='owner' LIMIT 1`);      // a leaked database must not give logins
  assert.equal((await visitor('10.1.3.1')('GET', '/api/me', undefined, { cookie: 'billit_owner=' + hash })).status, 401);
});

test('easy passwords are refused', async () => {
  for (const password of ['12345678', 'Password123', '11111111', 'cake9876500001', 'short', ['a-long-password'], null, 'safecakes1', 'Safe@Cakes2026', 'ravi@1234', 'CAKES#9999']) {
    assert.equal((await visitor('10.1.4.' + n++)('POST', '/api/register', { ...reg, phone: '9876500001', password })).status, 400, String(password));
  }
  // A longer password that only mentions the name is fine.
  assert.equal((await visitor('10.1.4.' + n++)('POST', '/api/register', { ...reg, phone: '9876500001', password: 'ravi-bakes-at-dawn-77' })).status, 200);
});

test('guessing the admin password from many networks is stopped too', async () => {
  const codes = [];
  for (let i = 0; i < 32; i++) codes.push((await visitor(`10.4.${i}.1`)('POST', '/api/admin/login', { password: 'guess' + i })).status);
  assert.ok(codes.slice(0, 20).every(c => c === 401 || c === 429));
  assert.equal(codes.at(-1), 429);
  const admin = visitor('10.1.2.2'), login = await admin('POST', '/api/admin/login', { password: 'team-password' });
  assert.equal(login.status, 429);
});

test('another website cannot act as the logged-in owner', async () => {
  assert.equal((await owner('POST', '/api/pause', { paused: true }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await owner('POST', '/api/pause', { paused: true }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await owner('GET', '/api/orders')).data.paused, false);
});

test('"I have paid" rings once, and cannot be used to flood the shop', async () => {
  const { data: { pid } } = await order(), claim = () => customer('POST', `/api/o/${pid}/claim`, { utr: '1234' });
  const seen = async () => (await owner('GET', '/api/orders')).data.active.find(o => o.pid === pid).seen;
  await claim();
  assert.equal(await seen(), false);
  await owner('POST', '/api/orders/seen', {});
  await claim();
  assert.equal(await seen(), true);
  const codes = [];
  for (let i = 0; i < 30; i++) codes.push((await claim()).status);
  assert.equal(codes.at(-1), 429);
  assert.equal((await owner('GET', '/api/orders')).data.active.find(o => o.pid === pid).status, 'new');      // claiming never marks it paid
});

test('a customer cannot change price, quantity or status', async () => {
  assert.equal((await order({ expectedTotal: 100 })).status, 409);
  for (const qty of [-1, 0, 0.5, 1e9, '2; DROP', null]) assert.equal((await order({ items: [{ id: item, variant: '', qty, price: 1 }] })).status, 400);
  const { data: { pid } } = await order();
  assert.equal((await customer('POST', `/api/orders/${pid}/status`, { from: 'new', to: 'paid' })).status, 401);
  assert.equal((await thief('POST', `/api/orders/${pid}/status`, { from: 'new', to: 'paid' })).status, 404);
});

test('huge and broken requests are refused', async () => {
  const big = 'x'.repeat(100_000);
  assert.equal((await customer('POST', '/api/login', { phone: big, password: big })).status, 413);
  assert.equal((await customer('POST', `/api/items/${item}/photo`, { data: big })).status, 401);      // refused before the upload is read
  assert.equal((await customer('POST', '/api/login', [1])).status, 400);
  const raw = line => new Promise(ok => { const s = net.connect(server.address().port, 'localhost', () => s.write(`${line}\r\nHost: x\r\nConnection: close\r\n\r\n`)); let t = ''; s.on('data', d => t += d); s.on('close', () => ok(Number(t.split(' ')[1]))); });
  assert.equal(await raw('GET // HTTP/1.1'), 400);
  assert.equal(await raw('GET /../../.env HTTP/1.1'), 404);
  assert.equal(await raw('GET /s/%00 HTTP/1.1'), 404);
});

test('one shop cannot fill the database', async () => {
  const photo = data => owner('POST', `/api/items/${item}/photo`, { data });
  assert.equal((await photo(jpg(505_000))).status, 400);
  assert.equal((await photo('data:image/jpeg;base64,' + Buffer.from('<script>alert(1)</script>'.repeat(9)).toString('base64'))).status, 400);
  const { data: { id } } = await owner('POST', '/api/items', { category: 'c', name: 'temp', variants: [{ price: 5 }] });
  await owner('POST', `/api/items/${id}/photo`, { data: jpg(500) });
  const had = (await db.get('SELECT COUNT(*) AS n FROM photos')).n;
  await owner('DELETE', '/api/items/' + id, {});
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM photos')).n, had - 1);
  const list = Array.from({ length: 300 }, (_, i) => ({ category: 'c', name: 'i' + i, variants: [{ price: 5 }] }));
  assert.equal((await thief('POST', '/api/import', { items: list })).status, 200);
  assert.equal((await thief('POST', '/api/import', { items: list })).status, 409);
});

test('one address cannot open endless shops', async () => {
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await visitor('10.1.5.1')('POST', '/api/register', { ...reg, phone: '980000000' + i })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);
});

test('pages carry the protective headers', async () => {
  const r = await customer('GET', '/admin');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'.*frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-robots-tag'), 'noindex');
  assert.equal((await customer('GET', '/s/' + slug)).headers.get('x-robots-tag'), null);
});

test('a flood from one address is turned away while others carry on', async () => {
  const flood = visitor('10.6.6.6'), codes = [];
  for (let i = 0; i < 17; i++) codes.push(...(await Promise.all(Array.from({ length: 100 }, () => flood('GET', '/style.css')))).map(r => r.status));
  assert.ok(codes.filter(c => c === 429).length >= 100);
  assert.equal((await customer('GET', '/api/s/' + slug)).status, 200);
});

test('the information pages open without a login and can be found by search engines', async () => {
  for (const p of ['about', 'pricing', 'contact', 'terms', 'privacy', 'refunds']) {
    const r = await customer('GET', '/' + p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('x-robots-tag'), null, p);
  }
});
