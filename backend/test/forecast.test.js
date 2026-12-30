import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keep } from './jar.js';
import { forecast, train, weekday } from '../forecast.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
const SECRET = 'a-long-random-cron-secret';
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'team-password', BASE_URL: '', TRUST_PROXY: '', BILLIT_RAZORPAY_KEY_ID: '', BILLIT_RAZORPAY_KEY_SECRET: '', BILLIT_CHANGES_PER_MINUTE: '5000', CRON_SECRET: SECRET });
let db, server, base;
const client = () => {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: body && JSON.stringify(body) });
    cookie = keep(cookie, r);
    return { status: r.status, data: await r.json() };
  };
};
const DAY = 86_400_000, IST = 19_800_000, today = () => Math.floor((Date.now() + IST) / DAY);
const WEEK = [1.5, 0.8, 0.9, 0.9, 1, 1.1, 1.6];      // Sunday first
// A made-up shop: n days of sales before day T, with small steady ups and downs.
const made = (n, T = 20000, change = v => v) => Array.from({ length: n }, (_, i) => { const day = T - n + i; return { day, orders: 20, revenue: Math.round(change(500_000 * WEEK[weekday(day)] * (1 + 0.06 * Math.sin(i * 2.4)), i, day)) }; }).filter(d => d.revenue > 0);
const near = (a, b, by) => assert.ok(Math.abs(a / b - 1) < by, `${a} is not near ${b}`);

test('nothing is shown before 28 days with sales', () => {
  assert.deepEqual(forecast([], 20000), { state: 'collecting', have: 0, need: 28 });
  assert.equal(forecast(made(27), 20000).have, 27);
  assert.equal(forecast(made(28), 20000).state, 'ready');
});
test('it learns weekdays, growth and the average bill', () => {
  const f = forecast(made(56), 20000);
  for (const d of f.days) { near(d.mid, 500_000 * WEEK[weekday(d.day)], 0.12); assert.ok(d.low < d.mid && d.mid < d.high); }
  assert.ok(f.week.low < f.week.mid && f.week.mid < f.week.high);
  const grow = forecast(made(56, 20000, (v, i) => v * 1.01 ** i), 20000);
  near(grow.week.mid, 500_000 * 7.8 * 1.01 ** 58, 0.12);
});
test('one huge party order hardly moves it, and a weekly holiday is left empty', () => {
  const plain = forecast(made(56), 20000), party = forecast(made(56, 20000, (v, i) => (i === 50 ? v * 8 : v)), 20000);
  near(party.week.mid, plain.week.mid, 0.06);
  const f = forecast(made(63, 20000, (v, i, day) => (weekday(day) === 1 ? 0 : v)), 20000);
  assert.deepEqual(f.days.filter(d => d.shut).map(d => weekday(d.day)), [1]);
  assert.equal(f.days.find(d => d.shut).mid, 0);
});
test('sales nobody could forecast stay hidden, and so does a shop that stopped', () => {
  let s = 7;
  const wild = made(56, 20000, v => { s = (s * 16807) % 2147483647; return v * [0.05, 0.2, 1, 4, 9][s % 5]; });
  assert.equal(forecast(wild, 20000).state, 'learning');
  assert.equal(forecast(made(56), 20015).state, 'quiet');
});
test('it never looks at today or later, and leaves out days marked as unusual', () => {
  const days = made(56), later = [...days, { day: 20000, orders: 1, revenue: 9e9 }, { day: 20001, orders: 1, revenue: 9e9 }];
  assert.deepEqual(forecast(later, 20000), forecast(days, 20000));
  assert.deepEqual(train(later, 19999), train(days, 19999));
  assert.equal(forecast(days.map((d, i) => ({ ...d, skip: i > 20 })), 20000).have, 21);
});

const owner = client(), other = client();
let id, slug;
const fill = async (shopId, n) => {
  for (const d of made(n, today())) await db.run(`INSERT INTO orders (pid,client_key,shop_id,token,name,lines,total,pay_method,status,paid_at,created_at,updated_at) VALUES (?,?,?,'1','x','[]',?,'cash','paid',?,?,?)`,
    `p${shopId}-${d.day}`, `k${d.day}`, shopId, d.revenue, d.day * DAY - IST + 23.9 * 3_600_000, 1, 1);      // late at night in India: the next day in UTC terms is easy to get wrong
};
before(async () => {
  db = await import('../db.js');
  server = http.createServer((await import('../app.js')).handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  const reg = { name: 'Sharma Dhaba', ownerName: 'Om', phone: '9876543210', password: 'secret-pass', upiId: 'om@okaxis', kind: 'restaurant' };
  assert.equal((await owner('POST', '/api/register', reg)).status, 200);
  assert.equal((await other('POST', '/api/register', { ...reg, name: 'Other Cafe', ownerName: 'Meera', phone: '9876543211' })).status, 200);
  slug = (await owner('GET', '/api/me')).data.shop.slug;
  id = (await db.get('SELECT id FROM shops WHERE slug=?', slug)).id;
  assert.equal((await owner('PUT', '/api/shop', { name: reg.name, opens: '00:00', closes: '23:59', upiId: reg.upiId })).status, 200);
});
after(async () => { server.close(); server.closeAllConnections(); await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('it is off until the team turns it on, and only the owner can see it', async () => {
  assert.deepEqual((await owner('GET', '/api/forecast')).data, { state: 'off' });
  await db.run('UPDATE shops SET extras=1 WHERE id=?', id);
  assert.equal((await client()('GET', '/api/forecast')).status, 401);
  assert.equal((await owner('POST', '/api/staff', { name: 'Ravi', phone: '9000000001', password: 'tea-and-toast-7', ownerPassword: 'secret-pass' })).status, 200);
  const ravi = client();
  assert.equal((await ravi('POST', '/api/login', { phone: '9000000001', password: 'tea-and-toast-7' })).status, 200);
  assert.equal((await ravi('GET', '/api/forecast')).status, 403);
});
test('the nightly run needs the secret, trains each shop once and keeps going after a mistake', async () => {
  await fill(id, 40);
  assert.equal((await client()('GET', '/api/cron/forecast')).status, 401);
  assert.equal((await owner('GET', '/api/cron/forecast', undefined, { authorization: 'Bearer wrong' })).status, 401);
  const go = () => client()('GET', '/api/cron/forecast', undefined, { authorization: 'Bearer ' + SECRET });
  assert.deepEqual((await go()).data, { done: 1, failed: 0, left: 0 });
  assert.deepEqual((await go()).data, { done: 0, failed: 0, left: 0 });
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM forecasts WHERE shop_id=?', id)).n, 7);
});
test('the owner sees 7 days, and each sale is on the right day in India', async () => {
  const f = (await owner('GET', '/api/forecast')).data;
  assert.equal(f.state, 'ready');
  assert.equal(f.days.length, 7);
  assert.equal(f.days[0].day, new Date(Date.now() + IST).toISOString().slice(0, 10));
  assert.deepEqual(f.past.map(d => d.total), made(40, today()).slice(-28).map(d => d.revenue));
  assert.equal(f.last, null);
  assert.equal(f.model, undefined);
});
test('a refund changes past days the next time, and last week is compared with what was forecast', async () => {
  const t = today();
  await db.run("UPDATE orders SET status='refunded' WHERE pid=?", `p${id}-${t - 2}`);
  for (let i = 0; i < 7; i++) await db.run('INSERT INTO forecasts VALUES (?,?,?,100000,90000,110000,5)', id, t - 7, t - 7 + i);
  await db.run('UPDATE forecast_models SET trained_on=? WHERE shop_id=?', t - 1, id);
  const all = await Promise.all([1, 2, 3].map(() => owner('GET', '/api/forecast')));      // opened on three screens at once
  for (const r of all) assert.equal(r.status, 200);
  const f = all[0].data;
  assert.equal(f.past.at(-2).total, 0);
  assert.equal(f.last.guess, 700_000);
  assert.equal(f.last.happened, f.past.slice(-7).reduce((a, d) => a + d.total, 0));
});
test('a long pause is noted once, and that day is not learned from', async () => {
  const t = today(), start = (t - 1) * DAY - IST;
  await owner('POST', '/api/pause', { paused: true });
  await db.run('UPDATE shops SET paused_at=? WHERE id=?', start + 10 * 3_600_000, id);
  await owner('POST', '/api/pause', { paused: true });      // tapping again does not start the pause over
  assert.equal(Number((await db.get('SELECT paused_at FROM shops WHERE id=?', id)).paused_at), start + 10 * 3_600_000);
  await Promise.all([owner('POST', '/api/pause', { paused: false }), owner('POST', '/api/pause', { paused: false })]);
  assert.equal((await db.get('SELECT paused_min FROM sales_days WHERE shop_id=? AND day=?', id, t - 1)).paused_min, 13 * 60 + 59);
  assert.equal((await owner('GET', '/api/orders')).data.paused, false);
  await db.run('UPDATE forecast_models SET trained_on=? WHERE shop_id=?', t - 1, id);
  assert.equal(JSON.parse((await owner('GET', '/api/forecast'), await db.get('SELECT result FROM forecast_models WHERE shop_id=?', id)).result).have, 38);      // 40, less a refunded day and this one
});
test('one shop that fails does not stop the others, and its owner sees no details', async t => {
  t.mock.method(console, 'error', () => {});
  const two = (await db.get("SELECT id FROM shops WHERE name='Other Cafe'")).id;
  await db.run('UPDATE shops SET extras=1 WHERE id=?', two);
  await fill(two, 40);
  await db.run('DELETE FROM forecast_models');
  await db.run(`ALTER TABLE forecast_models ADD CONSTRAINT broken CHECK (shop_id<>${id})`);
  const r = await client()('GET', '/api/cron/forecast', undefined, { authorization: 'Bearer ' + SECRET });
  assert.deepEqual(r.data, { done: 1, failed: 1, left: 0 });
  assert.deepEqual((await owner('GET', '/api/forecast')).data, { state: 'error' });
  assert.equal((await owner('GET', '/api/reports')).status, 200);
  await db.run('ALTER TABLE forecast_models DROP CONSTRAINT broken');
  assert.equal((await owner('GET', '/api/forecast')).data.state, 'ready');
});
test('no address or login gets around the checks', async () => {
  const two = (await db.get("SELECT id FROM shops WHERE name='Other Cafe'")).id;
  await db.run("UPDATE orders SET total=99999900 WHERE shop_id=?", two);
  assert.ok(!JSON.stringify((await owner('GET', `/api/forecast?shop=${two}&id=${two}&shop_id=${two}`)).data).includes('999999'));
  assert.equal((await owner('GET', '/api/cron/forecast')).status, 401);
  assert.equal((await client()('GET', '/api/cron/forecast?secret=' + SECRET)).status, 401);
  for (const secret of ['', 'short']) {
    process.env.CRON_SECRET = secret;
    for (const sent of ['Bearer ' + secret, 'Bearer undefined', '']) assert.equal((await client()('GET', '/api/cron/forecast', undefined, { authorization: sent })).status, 401);
  }
  process.env.CRON_SECRET = SECRET;
});
test('the demo shows a forecast from its sample sales', async () => {
  const v = client();
  assert.equal((await v('POST', '/api/demo', {})).status, 200);
  const f = (await v('GET', '/api/forecast')).data;
  assert.equal(f.state, 'ready');
  assert.equal(f.past.length, 28);
});
