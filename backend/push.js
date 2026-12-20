// Wakes a shop's phone when an order is paid, even if Billit is closed.
// The message is empty. The phone then asks Billit what is new, so order details never pass through Google or Apple.
import crypto from 'node:crypto';
import { get, all, run } from './db.js';

const HOUR = 3600_000;
// Only the browsers' own message services. Otherwise a shop could make this server call any address.
const SERVICES = /^(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.notify\.windows\.com)$/;
export const allowed = v => {
  if (typeof v !== 'string' || v.length > 1000 || !URL.canParse(v)) return false;
  const u = new URL(v);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && SERVICES.test(u.hostname);
};

// One key pair for all of Billit, made the first time it is needed. Phones accept alerts only from the key they signed up with.
let keys;
async function load() {
  const find = () => get('SELECT public, private FROM push_keys WHERE id=1');
  let k = await find();
  if (!k) {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), { x, y } = pair.publicKey.export({ format: 'jwk' });
    const pub = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url');
    await run('INSERT INTO push_keys VALUES (1,?,?) ON CONFLICT DO NOTHING', pub, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    k = await find();      // another copy of the app may have been first
  }
  return k;
}
const ready = () => (keys ??= load().catch(e => { keys = null; throw e; }));
export const publicKey = async () => (await ready()).public;

function pass(k, endpoint) {
  const part = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor((Date.now() + 12 * HOUR) / 1000), sub: 'https://billit.services' })}`;
  return `${text}.${crypto.sign('sha256', Buffer.from(text), { key: k.private, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

async function wake(k, { id, endpoint }) {
  try {
    const res = await fetch(endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(3000),
      headers: { TTL: String(4 * 3600), Urgency: 'high', Authorization: `vapid t=${pass(k, endpoint)}, k=${k.public}` },
    });
    if (res.status === 404 || res.status === 410) await run('DELETE FROM push_subs WHERE id=?', id);      // alerts were turned off on that phone
    else if (!res.ok) console.error(`Alert refused by ${new URL(endpoint).hostname}: ${res.status}`);
    return res.ok;
  } catch (e) { console.error(`Alert not sent to ${new URL(endpoint).hostname}:`, e.message); return false; }
}

// Returns how many phones were reached. Never throws, because an order must go through even if an alert can't.
export async function alertShop(shopId, session = null) {
  try {
    const subs = await all(`SELECT p.id, p.endpoint FROM push_subs p JOIN sessions s ON s.hash=p.session WHERE p.shop_id=? AND s.expires>?${session ? ' AND p.session=?' : ''}`,
      shopId, Date.now(), ...(session ? [session] : []));
    if (!subs.length) return 0;
    const k = await ready();
    return (await Promise.all(subs.map(p => wake(k, p)))).filter(Boolean).length;
  } catch (e) { console.error('Alerts:', e.message); return 0; }
}
