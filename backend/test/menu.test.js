import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseMenu, parsePrices } from '../../frontend/assets/menu-text.js';

// A stand-in for the AI service, so tests are free and need no key.
let sent, mode = 'ok';
const ai = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  sent = JSON.parse(body);
  const reply = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (mode === 'badkey') return reply(401, { type: 'error', error: { type: 'authentication_error', message: 'bad key' } });
  reply(200, {
    id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: mode === 'long' ? 'max_tokens' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: 'text', text: mode === 'long' ? '{"items":[' : JSON.stringify({ items: [{ category: 'Cakes', name: 'Truffle', description: '', diet: 'eggless', prices: [{ size: '500 g', rupees: 450 }] }] }) }],
  });
});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billit-'));
const photo = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString('base64');
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'x', ANTHROPIC_API_KEY: 'test', BASE_URL: '', TRUST_PROXY: '' });
const db = await import('../db.js');
const server = http.createServer((await import('../app.js')).handler);
let base, cookie;
const call = async (method, url, body, auth = true) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie: auth && cookie || '' }, body: body && JSON.stringify(body) });
  cookie ??= r.headers.get('set-cookie')?.split(';')[0];
  return { status: r.status, data: await r.json() };
};

before(async () => {
  await new Promise(r => ai.listen(0, r));
  process.env.ANTHROPIC_BASE_URL = `http://localhost:${ai.address().port}`;
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/api/register', { name: 'T', ownerName: 'R', phone: '9876543210', password: 'secret-pass' });
});
after(async () => {
  for (const s of [ai, server]) { s.close(); s.closeAllConnections(); }
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('reads prices the way shops write them', () => {
  const p = t => parsePrices(t)?.map(v => [v.label, v.price]);
  assert.deepEqual(p('60'), [['', 60]]);
  assert.deepEqual(p('500 g 450, 1 kg 850'), [['500 g', 450], ['1 kg', 850]]);
  assert.deepEqual(p('Half kg ₹450/-, 1kg - Rs. 1,200'), [['Half kg', 450], ['1kg', 1200]]);
  assert.equal(p('1 kg'), undefined);
  assert.deepEqual(p(''), []);
});

test('reads a pasted menu', () => {
  const list = parseMenu('Pastries:\nPineapple Pastry 60\n• Eggless Brownie ..... Rs 80/-\n\nCakes\nTruffle - 500 g 450, 1 kg 850\nRed Velvet | 1,200\n7UP 40\nपायनॅपल केक 500');
  assert.deepEqual(list.map(i => [i.category, i.name, i.diet, ...i.variants.map(v => `${v.label}=${v.price}`)]), [
    ['Pastries', 'Pineapple Pastry', '', '=60'], ['Pastries', 'Eggless Brownie', 'eggless', '=80'],
    ['Cakes', 'Truffle', '', '500 g=450', '1 kg=850'], ['Cakes', 'Red Velvet', '', '=1200'], ['Cakes', '7UP', '', '=40'], ['Cakes', 'पायनॅपल केक', '', '=500'],
  ]);
});

test('import saves all items, or none if one is wrong', async () => {
  const good = { category: 'Cakes', name: 'Truffle', variants: [{ label: '', price: 450 }] };
  const r = await call('POST', '/api/import', { items: [good, { ...good, name: 'Mango', variants: [] }] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /^Mango:/);
  assert.equal((await call('GET', '/api/me')).data.menu.length, 0);
  assert.equal((await call('POST', '/api/import', { items: [good, { ...good, name: 'Mango' }] })).data.added, 2);
  assert.equal((await call('GET', '/api/me')).data.menu[0].variants[0].price, 45000);
  assert.equal((await call('POST', '/api/import', { items: [good] }, false)).status, 401);
});

test('photo import: good photo, problems, and the daily limit', async () => {
  const read = (data = photo, auth) => call('POST', '/api/import/photo', { data }, auth);
  assert.equal((await read(photo, false)).status, 401);
  assert.equal((await read('data:image/jpeg;base64,aGVsbG8=')).status, 400);
  assert.deepEqual((await read()).data.items, [{ category: 'Cakes', name: 'Truffle', description: '', diet: 'eggless', variants: [{ label: '500 g', price: 450 }] }]);
  assert.equal(sent.messages[0].content[0].source.media_type, 'image/jpeg');
  mode = 'long';
  assert.match((await read()).data.error, /too long/);
  mode = 'badkey';
  assert.match((await read()).data.error, /not set up/);
  mode = 'ok';
  let last;
  for (let i = 0; i < 13; i++) last = await read();
  assert.equal(last.status, 429);
});

test('a shop can choose its look and add a logo, and only safe images are taken', async () => {
  const png = (w, h, size = 300) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return 'data:image/png;base64,' + b.toString('base64'); };
  assert.equal((await call('PUT', '/api/shop/look', { look: 'neon' })).status, 400);
  assert.equal((await call('PUT', '/api/shop/look', { look: 'classic' }, false)).status, 401);
  assert.equal((await call('PUT', '/api/shop/look', { look: 'classic' })).status, 200);
  // Not an image, an SVG (which can carry script), a lying header, a giant picture, too many bytes, or no login: all refused.
  for (const data of ['hello', 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64'), 'data:image/png;base64,' + Buffer.alloc(300, 1).toString('base64'), png(20000, 20000), png(400, 200, 400_000)]) {
    assert.equal((await call('POST', '/api/shop/logo', { data })).status, data.length > 450_000 ? 413 : 400, data.slice(0, 30));
  }
  assert.equal((await call('POST', '/api/shop/logo', { data: png(400, 200) }, false)).status, 401);
  const { logo } = (await call('POST', '/api/shop/logo', { data: png(400, 200) })).data;
  assert.match(logo, /^\/uploads\/[\w-]+\.png$/);
  const served = await fetch(base + logo);
  assert.deepEqual([served.status, served.headers.get('content-type'), served.headers.get('x-content-type-options')], [200, 'image/png', 'nosniff']);
  const me = (await call('GET', '/api/me')).data.shop;
  assert.deepEqual([me.look, me.logo], ['classic', logo]);
  const pub = (await call('GET', `/api/s/${me.slug}`, undefined, false)).data.shop;
  assert.deepEqual([pub.look, pub.logo], ['classic', logo]);
  // A new logo replaces the old one, and removing it deletes the file.
  const next = (await call('POST', '/api/shop/logo', { data: png(300, 300) })).data.logo;
  assert.equal((await fetch(base + logo)).status, 404);
  assert.equal((await call('DELETE', '/api/shop/logo', {})).status, 200);
  assert.equal((await fetch(base + next)).status, 404);
  assert.equal((await call('GET', '/api/me')).data.shop.logo, '');
  assert.equal((await fetch(base + '/uploads/x.svg')).status, 404);
});
