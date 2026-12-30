// The public demo shop. Its login is shown to everyone, so visitors share it: they can take orders through the whole
// flow, but can't change settings, and nothing they type is kept. It fills itself with sample orders and starts again
// every few hours. Real shops can't be named or logged in to like this: their addresses end in five digits and their
// mobile numbers start with 6 to 9.
import crypto from 'node:crypto';
import { get, all, run, tx } from './db.js';

export const DEMO = { slug: 'demo-cafe', phone: '0000000000', password: 'demo1234' };
export const isDemo = s => s?.slug === DEMO.slug;
export const isDemoPhone = v => String(v ?? '').replace(/\D/g, '') === DEMO.phone;

// The only changes a visitor logged in to the demo can make. Anything not listed is refused, so new features start locked.
const ALLOWED = [/^\/api\/orders\/seen$/, /^\/api\/orders\/[\w-]+\/(status|time)$/, /^\/api\/bills\/[\w-]+\/(close|cancel|reopen)$/, /^\/api\/print\/\w+\/[\w-]+$/, /^\/api\/s\/demo-cafe\/orders$/];
export const demoMay = (method, path) => method === 'GET' || method === 'HEAD' || ALLOWED.some(re => re.test(path));

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, IST = 5.5 * HOUR;
const FRESH_FOR = 3 * HOUR, DAYS = 57, TABLES = 8, GST = 5;
const MENU = [      // category, name, rupees, about it
  ['Hot drinks', 'Masala Chai', 40, 'Ginger, cardamom and full-cream milk'], ['Hot drinks', 'Filter Coffee', 60, ''],
  ['Cold drinks', 'Cold Coffee', 120, 'Thick, with a scoop of ice cream'], ['Cold drinks', 'Fresh Lime Soda', 70, 'Sweet, salted or mixed'],
  ['Snacks', 'Vada Pav', 35, 'With garlic chutney'], ['Snacks', 'Paneer Tikka Sandwich', 150, 'Grilled, with mint chutney'],
  ['Snacks', 'Chicken Roll', 170, 'Egg paratha, onion and lime'], ['Snacks', 'Masala Fries', 110, ''],
  ['Mains', 'Veg Biryani', 190, 'With raita'], ['Mains', 'White Sauce Pasta', 210, ''],
  ['Desserts', 'Chocolate Brownie', 120, 'Served warm'], ['Desserts', 'Gulab Jamun', 80, 'Two pieces'],
];
// Orders for each hour of a normal day: a small morning rush, lunch, and a busy evening.
const HOURS = { 9: 1, 10: 2, 11: 1, 12: 1, 13: 3, 14: 2, 16: 1, 17: 2, 18: 3, 19: 3, 20: 2, 21: 1 };

const rand = () => crypto.randomBytes(12).toString('base64url');
const dayOf = ms => new Date(ms + IST).toISOString().slice(0, 10);
const startOf = ms => Math.floor((ms + IST) / DAY) * DAY - IST;
// The same numbers every time for the same day, so past sales don't change when the demo starts again.
const dice = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };

function cart(items, roll) {
  const picked = new Set();
  while (picked.size < 1 + Math.floor(roll() * 3)) picked.add(items[Math.floor(roll() * items.length)]);
  const lines = [...picked].map(i => ({ id: i.id, name: i.name, category: i.category, variant: '', price: JSON.parse(i.variants)[0].price, qty: roll() < 0.25 ? 2 : 1, note: '' }));
  const sub = lines.reduce((t, l) => t + l.price * l.qty, 0), tax = Math.round(sub * GST / 100);
  return { lines: JSON.stringify(lines), tax, total: sub + tax };
}
const addOrders = rows => run(`INSERT INTO orders (pid,client_key,shop_id,token,name,lines,total,pay_method,status,paid_at,claimed_at,seen,created_at,updated_at,ready_at,bill_id,table_no,tax,gst)
  SELECT pid,pid,shop_id,token,'Guest',lines,total,pay_method,status,paid_at,claimed_at,1,created_at,created_at,ready_at,bill_id,table_no,tax,'extra:${GST}'
  FROM jsonb_to_recordset(CAST(? AS jsonb)) AS r(pid text, shop_id int, token text, lines text, total bigint, pay_method text, status text, paid_at bigint, claimed_at bigint, created_at bigint, ready_at bigint, bill_id int, table_no int, tax bigint)`, JSON.stringify(rows));

async function fill(shopId, now) {
  for (const table of ['orders', 'bills']) await run(`DELETE FROM ${table} WHERE shop_id=?`, shopId);
  await run("DELETE FROM counters WHERE shop_id=? AND key<>'DEMO'", shopId);
  const items = await all('SELECT * FROM items WHERE shop_id=? AND deleted=0 ORDER BY id', shopId), today = startOf(now), rows = [];
  let token = 0;
  for (let d = DAYS - 1; d >= 0; d--) {
    const day = today - d * DAY, roll = dice(day / HOUR), weekday = new Date(day + IST).getUTCDay();
    const busy = [0, 6].includes(weekday) ? 1.6 : weekday === 5 ? 1.25 : 1;
    token = 0;
    for (const [hour, usual] of Object.entries(HOURS)) {
      for (let n = Math.round(usual * busy * (0.6 + roll() * 0.8)); n > 0; n--) {
        const at = day + hour * HOUR + Math.floor(roll() * 60) * MIN, order = cart(items, roll), pay = roll() < 0.65 ? 'upi' : 'cash', table = 1 + Math.floor(roll() * TABLES);
        if (at > now - 20 * MIN) continue;
        rows.push({ pid: rand(), shop_id: shopId, token: String(++token), ...order, pay_method: pay, status: 'paid', paid_at: at, claimed_at: null, created_at: at, ready_at: at + 10 * MIN, bill_id: null, table_no: table });
      }
    }
  }
  // Two tables eating now, and one order waiting to be accepted.
  const roll = dice(Math.floor(now / FRESH_FOR));
  for (const [table, ago, accepted] of [[2, 6, 1], [5, 2, 1], [7, 1, 0]]) {
    const at = now - ago * MIN;
    const { id } = await get('INSERT INTO bills (pid,shop_id,table_no,name,accepted,created_at,updated_at) VALUES (?,?,?,?,?,?,?) RETURNING id', rand(), shopId, table, 'Guest', accepted, at, at);
    rows.push({ pid: rand(), shop_id: shopId, token: String(++token), ...cart(items, roll), pay_method: 'later', status: accepted ? 'open' : 'new', paid_at: null, claimed_at: at, created_at: at, ready_at: accepted ? at + 15 * MIN : null, bill_id: id, table_no: table });
  }
  await addOrders(rows);
  await run('INSERT INTO counters VALUES (?,?,?)', shopId, dayOf(now), token);
}

// Makes the demo shop the first time it is opened, and starts it again when its sample orders are old. Returns the shop.
const find = () => get('SELECT * FROM shops WHERE slug=?', DEMO.slug);
export async function demoShop(now = Date.now()) {
  const round = Math.floor(now / FRESH_FOR), s = await find();
  if (s && (await get("SELECT n FROM counters WHERE shop_id=? AND key='DEMO'", s.id))?.n === round) return s;
  await tx(async () => {
    // No password matches this one: the demo has its own way in.
    const made = await get(`INSERT INTO shops (slug,name,owner_name,phone,pass,address,opens,closes,shop_type,prep_min,pay_mode,table_count,gst_mode,gst_rate,paid_until,created_at)
      VALUES (?,'Billit Demo Café','Demo owner',?,?,'Sample shop. Orders here are not real.','00:00','23:59','cafe',10,'later',?,'extra',?,?,?) ON CONFLICT DO NOTHING RETURNING id`,
      DEMO.slug, DEMO.phone, `s2$x$${'0'.repeat(64)}`, TABLES, GST, now + 36500 * DAY, now);
    if (made) {
      for (const [category, name, price, about] of MENU)
        await run('INSERT INTO items (shop_id,category,name,description,variants,created_at) VALUES (?,?,?,?,?,?)', made.id, category, name, about, JSON.stringify([{ label: '', price: price * 100 }]), now);
    }
    // Two visitors at once: the shop's row makes the second wait, and it then finds the work done.
    const { id } = await get('SELECT id FROM shops WHERE slug=? FOR UPDATE', DEMO.slug);
    if (await get("INSERT INTO counters VALUES (?,'DEMO',?) ON CONFLICT (shop_id, key) DO UPDATE SET n=excluded.n WHERE counters.n<>excluded.n RETURNING n", id, round)) await fill(id, now);
  });
  return find();
}
