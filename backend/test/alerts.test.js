import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '', BILLIT_RAZORPAY_KEY_ID: '', BILLIT_RAZORPAY_KEY_SECRET: '' });
// Stands in for Google's message service. Everything else goes to the real fetch.
const real = globalThis.fetch, sent = [];
let reply = 201;
globalThis.fetch = async (url, opts) => {
  if (!String(url).startsWith('https://')) return real(url, opts);
  sent.push({ url, ...opts });
  if (reply === 'down') throw new Error('no connection');
  return new Response(null, { status: reply });
};

let db, server, base, slug, item, n = 0;
const client = () => {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie;
    return { status: r.status, data: await r.json() };
  };
};
const owner = client(), phone2 = client(), other = client(), guest = client(), admin = client();
const reg = { name: 'Test Cakes', ownerName: 'Ravi', phone: '9876543210', password: 'secret-pass', upiId: 'ravi@okaxis' };
const at = x => 'https://fcm.googleapis.com/fcm/send/' + x;
const add = (who, x) => who('POST', '/api/alerts', { endpoint: at(x) });
const order = async () => (await guest('POST', `/api/s/${slug}/orders`, { clientKey: 'k' + ++n, device: 'd' + n, name: 'Asha', items: [{ id: item, variant: '', qty: 2 }], expectedTotal: 12000 })).data.pid;
const claim = pid => guest('POST', `/api/o/${pid}/claim`, { utr: '' });
const phones = async () => (await db.all('SELECT endpoint FROM push_subs ORDER BY id')).map(p => p.endpoint);

before(async () => {
  db = await import('../db.js');
  server = http.createServer((await import('../app.js')).handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  await owner('POST', '/api/register', reg);
  await other('POST', '/api/register', { ...reg, name: 'Other', phone: '9876543211' });
  await phone2('POST', '/api/login', { phone: reg.phone, password: reg.password });
  await admin('POST', '/api/admin/login', { password: 'team-password' });
  await owner('PUT', '/api/shop', { name: 'Test Cakes', opens: '00:00', closes: '23:59', upiId: 'ravi@okaxis' });
  slug = (await owner('GET', '/api/me')).data.shop.slug;
  item = (await owner('POST', '/api/items', { category: 'c', name: 'Pineapple Pastry', variants: [{ label: '', price: 60 }] })).data.id;
});
beforeEach(async () => { reply = 201; await db.run('DELETE FROM push_subs'); await db.run('UPDATE orders SET seen=1'); sent.length = 0; });
after(async () => {
  server.close(); server.closeAllConnections();
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('every phone of the shop is woken once, only when the customer has paid', async () => {
  await add(owner, 'a'); await add(phone2, 'b'); await add(other, 'c');
  const pid = await order();
  assert.equal(sent.length, 0);
  assert.equal((await claim(pid)).status, 200);
  assert.deepEqual(sent.map(s => s.url).sort(), [at('a'), at('b')]);
  await claim(pid);
  assert.equal(sent.length, 2);
});

test('the alert is empty and signed with the key the phone was given', async () => {
  await add(owner, 'a');
  await claim(await order());
  const [s] = sent, key = (await owner('GET', '/api/me')).data.alertKey;
  assert.equal(s.body, undefined);
  assert.equal(s.headers.Urgency, 'high');
  const [, t, k] = /^vapid t=(\S+), k=(\S+)$/.exec(s.headers.Authorization), [head, body, sig] = t.split('.'), raw = Buffer.from(key, 'base64url');
  assert.equal(k, key);
  const pub = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${body}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  const c = JSON.parse(Buffer.from(body, 'base64url'));
  assert.equal(c.aud, 'https://fcm.googleapis.com');
  assert.ok(c.exp * 1000 > Date.now() && c.exp * 1000 < Date.now() + 24 * 3600e3);
});

test('the phone is told what is new, and only about its own shop', async () => {
  const say = async who => (await who('GET', '/api/alerts')).data;
  assert.equal((await say(owner)).test, true);
  await claim(await order());
  const one = await say(owner);
  assert.match(one.title, /^New order #\d+ · ₹120$/);
  assert.match(one.body, /2 × Pineapple Pastry\nCustomer says paid/);
  assert.equal((await say(other)).test, true);
  await claim(await order());
  assert.equal((await say(owner)).title, '2 new orders');
  await owner('POST', '/api/orders/seen', {});
  assert.equal((await say(owner)).test, true);
  assert.equal((await guest('GET', '/api/alerts')).status, 401);
});

test('an order goes through even if the alert cannot be sent, and dead phones are forgotten', async () => {
  await add(owner, 'a');
  for (const r of ['down', 500]) { reply = r; assert.equal((await claim(await order())).status, 200); }
  assert.equal((await phones()).length, 1);
  reply = 410;
  assert.equal((await claim(await order())).status, 200);
  assert.deepEqual(await phones(), []);
});

test('only real message services are accepted', async () => {
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evil.com/fcm.googleapis.com',
    'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', at('x'.repeat(1000)), '', null, 5, {}]) {
    assert.equal((await owner('POST', '/api/alerts', { endpoint })).status, 400, String(endpoint));
  }
  for (const h of ['updates.push.services.mozilla.com', 'web.push.apple.com', 'wns2-par02p.notify.windows.com']) assert.equal((await owner('POST', '/api/alerts', { endpoint: `https://${h}/x` })).status, 200);
  assert.equal((await guest('POST', '/api/alerts', { endpoint: at('z') })).status, 401);
});

test('alerts stop on logout, on a password change and when turned off', async () => {
  await add(owner, 'a'); await add(phone2, 'b');
  await other('DELETE', '/api/alerts', { endpoint: at('a') });      // another shop can't turn them off
  assert.equal((await phones()).length, 2);
  await owner('DELETE', '/api/alerts', { endpoint: at('a') });
  assert.deepEqual(await phones(), [at('b')]);
  await phone2('POST', '/api/logout', {});
  assert.deepEqual(await phones(), []);
  await phone2('POST', '/api/login', { phone: reg.phone, password: reg.password });
  await add(phone2, 'b');
  await owner('POST', '/api/password', { current: reg.password, next: 'another-pass' });
  assert.deepEqual(await phones(), []);
});

test('a phone belongs to the last shop that used it, and a shop keeps 10 phones', async () => {
  await add(owner, 'a'); await add(other, 'a');
  await claim(await order());
  assert.equal(sent.length, 0);
  for (let i = 0; i < 12; i++) await add(owner, 'p' + i);
  assert.equal((await phones()).filter(p => p.includes('/p')).length, 10);
});

test('a test alert goes to this phone only, and the downloaded data holds no alert keys', async () => {
  await phone2('POST', '/api/login', { phone: reg.phone, password: 'another-pass' });
  await add(owner, 'a'); await add(phone2, 'b');
  assert.equal((await owner('POST', '/api/alerts/test', {})).status, 200);
  assert.deepEqual(sent.map(s => s.url), [at('a')]);
  assert.equal((await other('POST', '/api/alerts/test', {})).status, 502);
  assert.ok(!JSON.stringify((await admin('GET', '/api/admin/export')).data).includes('PRIVATE KEY'));
});

test('a shop that keeps getting alerts stays logged in, but an ended login is not brought back', async () => {
  const DAY = 86400e3, r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: reg.phone, password: 'another-pass' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0], hash = crypto.createHash('sha256').update(cookie.split('=')[1]).digest('hex');
  const ask = () => fetch(base + '/api/alerts', { headers: { cookie } });
  assert.equal((await ask()).headers.get('set-cookie'), null);      // a new login needs nothing
  await db.run('UPDATE sessions SET expires=? WHERE hash=?', Date.now() + 5 * DAY, hash);
  const renewed = (await ask()).headers.get('set-cookie');
  assert.ok(renewed.startsWith(cookie) && renewed.includes('HttpOnly') && renewed.includes(`Max-Age=${60 * 86400}`));
  assert.ok((await db.get('SELECT expires FROM sessions WHERE hash=?', hash)).expires > Date.now() + 59 * DAY);
  await db.run('UPDATE sessions SET expires=? WHERE hash=?', Date.now() - 1, hash);
  assert.equal((await ask()).status, 401);
});
