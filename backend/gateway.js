// Talks to Razorpay using the shop's own account, so the money goes straight to the shop and never through Billit.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

export class GatewayError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }      // 0 means Razorpay could not be reached
}

// Shops' Razorpay secrets are locked with this before they are saved, so a copy of the database alone can't use them.
function masterKey() {
  let key = process.env.SECRETS_KEY;
  if (!key && !process.env.DATABASE_URL) {
    const f = path.join(DATA_DIR, 'secrets-key.txt');
    if (!fs.existsSync(f)) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(f, crypto.randomBytes(32).toString('base64url')); }
    key = fs.readFileSync(f, 'utf8').trim();
  }
  if (!key || key.length < 32) throw new GatewayError(503, 'SECRETS_KEY is missing or shorter than 32 characters');
  return crypto.createHash('sha256').update(key).digest();
}
export function lock(text, shopId) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv).setAAD(Buffer.from(`shop:${shopId}`));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unlock(locked, shopId) {
  const b = Buffer.from(locked, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), b.subarray(0, 12)).setAAD(Buffer.from(`shop:${shopId}`)).setAuthTag(b.subarray(12, 28));
  try { return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
  catch { throw new GatewayError(503, 'A saved Razorpay secret cannot be opened. SECRETS_KEY may have changed'); }
}

async function call(keys, method, url, body) {
  let res;
  try {
    res = await fetch((process.env.RAZORPAY_API || 'https://api.razorpay.com') + url, {
      method, redirect: 'error', signal: AbortSignal.timeout(4000), body: body && JSON.stringify(body),
      headers: { Authorization: 'Basic ' + Buffer.from(`${keys.id}:${keys.secret}`).toString('base64'), ...(body && { 'Content-Type': 'application/json' }) },
    });
  } catch (e) { throw new GatewayError(0, `Razorpay could not be reached: ${e.name}`); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new GatewayError(res.ok ? 0 : res.status, `Razorpay said: ${data?.error?.description || res.status}`);
  return data;
}

export const testKeys = keys => call(keys, 'GET', '/v1/orders?count=1');

export async function createOrder(keys, amount, pid, token) {
  const o = await call(keys, 'POST', '/v1/orders', { amount, currency: 'INR', receipt: `${pid}-${crypto.randomBytes(4).toString('hex')}`, notes: { billit_order: token } });
  if (!/^order_\w+$/.test(o.id) || o.amount !== amount || o.currency !== 'INR') throw new GatewayError(0, 'Razorpay sent an unexpected order');
  return o.id;
}

// The id of the payment that really covers this order, or '' if there is none yet. Only Razorpay's own answer counts.
export async function findPayment(keys, orderId, amount) {
  const { items } = await call(keys, 'GET', `/v1/orders/${orderId}/payments`);
  const good = (p, status) => p?.status === status && p.order_id === orderId && p.amount === amount && p.currency === 'INR' && /^pay_\w+$/.test(p.id);
  const list = Array.isArray(items) ? items : [], done = list.find(p => good(p, 'captured'));
  if (done) return done.id;
  // Approved by the bank but not collected yet. Razorpay returns such money after a few days, so collect it.
  const held = list.find(p => good(p, 'authorized'));
  if (!held) return '';
  const p = await call(keys, 'POST', `/v1/payments/${held.id}/capture`, { amount, currency: 'INR' }).catch(e => { if (e.status === 400) return null; throw e; });      // 400: already collected, so the next check finds it
  return good(p, 'captured') ? p.id : '';
}

export function signedBy(secret, raw, signature) {
  const want = crypto.createHmac('sha256', secret).update(raw).digest(), got = Buffer.from(String(signature || ''), 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
