// Prints a bill on the shop's receipt printer: a table's whole bill, or one order. Uses the browser's own print window,
// so any printer this phone or computer can print to works, USB, Wi-Fi or Bluetooth. Thermal receipt rolls are 58 mm or 80 mm wide.
import { esc, money } from './common.js';

const KEY = 'billit-printer';
export const printer = () => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  return { width: [58, 80, 210].includes(saved.width) ? saved.width : 80, auto: saved.auto === true };
};
export const setPrinter = change => localStorage.setItem(KEY, JSON.stringify({ ...printer(), ...change }));

const stamp = ms => new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const SALE = ['paid', 'open', 'preparing', 'ready', 'collected', 'not_collected'];

// The same item ordered twice on one bill prints as one line.
function merge(orders) {
  const all = new Map();
  for (const l of orders.flatMap(o => o.lines)) {
    const key = JSON.stringify([l.name, l.variant || '', l.price]), had = all.get(key);
    if (had) had.qty += l.qty; else all.set(key, { name: l.name, variant: l.variant || '', price: l.price, qty: l.qty });
  }
  return [...all.values()];
}

// GST as Indian bills show it: half central, half state.
function sums(orders) {
  const items = orders.reduce((n, o) => n + o.lines.reduce((m, l) => m + l.price * l.qty, 0), 0);
  const extra = orders.filter(o => o.gst?.startsWith('extra')).reduce((n, o) => n + o.tax, 0);
  const tax = orders.reduce((n, o) => n + (o.tax || 0), 0), rates = [...new Set(orders.map(o => o.gst).filter(Boolean))];
  const [mode, rate] = rates.length === 1 ? [rates[0].split(':')[0], Number(rates[0].split(':')[1])] : [rates.length ? 'mixed' : '', 0];
  return { items, tax, extra, total: items + extra, mode, rate };
}
const row = (a, b, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="r">${b}</td></tr>`;
function taxRows({ items, tax, total, mode, rate }) {
  const c = Math.floor(tax / 2), half = `${rate / 2}%`;
  if (!tax) return row('<b>TOTAL</b>', `<b>${money(total)}</b>`, 'rc-total');
  if (mode === 'extra') return row('Items', money(items)) + row(`CGST ${half}`, money(c)) + row(`SGST ${half}`, money(tax - c)) + row('<b>TOTAL</b>', `<b>${money(total)}</b>`, 'rc-total');
  if (mode === 'included') return row('<b>TOTAL</b>', `<b>${money(total)}</b>`, 'rc-total') + row(`Includes CGST ${half}`, money(c), 'rc-soft') + row(`Includes SGST ${half}`, money(tax - c), 'rc-soft');
  return row('<b>TOTAL</b>', `<b>${money(total)}</b>`, 'rc-total') + row('Includes GST', money(tax), 'rc-soft');
}

function receipt({ shop, table, name, tokens, at, orders, state, copy }) {
  const s = sums(orders);
  return `<div class="rc">
    <h1>${esc(shop.name)}</h1>
    ${shop.address ? `<p>${esc(shop.address)}</p>` : ''}${shop.phone ? `<p>Phone ${esc(shop.phone)}</p>` : ''}
    ${shop.gstin ? `<p>GSTIN ${esc(shop.gstin)}</p>` : ''}${shop.fssai ? `<p>FSSAI ${esc(shop.fssai)}</p>` : ''}
    <hr><p class="rc-big">${table ? `Table ${table}` : 'Bill'}</p>
    <p>${name ? `${esc(name)} · ` : ''}Order ${tokens.map(t => '#' + esc(t)).join(', ')}</p><p>${stamp(at)}</p>${copy ? '<p><b>COPY</b></p>' : ''}
    <hr><table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Amount</th></tr></thead><tbody>
    ${merge(orders).map(l => `<tr><td>${esc(l.name)}${l.variant ? ` (${esc(l.variant)})` : ''}<br><small>${money(l.price)} each</small></td><td class="r">${l.qty}</td><td class="r">${money(l.price * l.qty)}</td></tr>`).join('')}
    </tbody></table><hr><table>${taxRows(s)}</table><hr>
    <p class="rc-big">${state}</p><p>Thank you! Please visit again.</p><p class="by">Billit</p></div>`;
}

// The receipt stays the thing to print until the print window has closed and the page is used again, so changing the printer,
// paper or landscape in that window still shows the receipt. Then the page prints as before, like the QR poster or Ctrl+P.
export const clearReceipt = () => { document.documentElement.classList.remove('receipt'); const p = document.getElementById('receipt-page'); if (p) p.textContent = ''; };
// A receipt roll is one long strip. The page is made exactly as long as the bill, so the printer stops (and cuts, if it can)
// right after it, instead of feeding paper to the end of a long page. A4 keeps its own size, with no browser headers.
function fitPage(box, width) {
  let style = document.getElementById('receipt-page');
  if (!style) { style = document.createElement('style'); style.id = 'receipt-page'; document.head.append(style); }
  if (width === 210) { style.textContent = '@page { margin: 0; }'; return; }
  box.style.cssText = 'display:block;position:absolute;left:-10000px;top:0;visibility:hidden';
  const mm = Math.ceil(box.getBoundingClientRect().height * 25.4 / 96) + 6;
  box.style.cssText = '';
  style.textContent = `@page { size: ${width}mm ${Math.max(40, Math.min(mm, 2000))}mm; margin: 0; }`;
}
const later = () => { for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, clearReceipt, { once: true, capture: true }); };
function send(html) {
  let box = document.getElementById('receipt');
  if (!box) { box = document.createElement('div'); box.id = 'receipt'; document.body.append(box); }
  const { width } = printer();
  box.className = `w${width}`;
  box.innerHTML = html;
  fitPage(box, width);
  document.documentElement.classList.add('receipt');
  addEventListener('afterprint', later, { once: true });
  print();
}

const PAID = { cash: 'PAID · CASH', upi: 'PAID · UPI' };
// A table's bill, from /api/b/:pid. Orders still waiting for staff, and cancelled ones, are left off.
export function printBill(view) {
  const { bill: b, shop } = view, orders = view.orders.filter(o => SALE.includes(o.status));
  const waiting = view.orders.filter(o => o.status === 'new').length;
  if (!orders.length) throw new Error(waiting ? 'The orders on this bill are still waiting to be accepted.' : 'Nothing on this bill to print yet.');
  send(receipt({ shop, table: b.table, name: b.name, tokens: orders.map(o => o.token), at: b.status === 'paid' ? b.paidAt : Date.now(), orders,
    state: b.status === 'paid' ? PAID[b.payMethod] || 'PAID' : 'NOT PAID YET', copy: false }));
  return waiting;
}
// One order that is not on a table's bill: a counter order, or one the customer paid for when ordering.
export function printOrder(o, shop) {
  send(receipt({ shop, table: o.table, name: o.name, tokens: [o.token], at: o.paidAt || o.createdAt, orders: [o],
    state: o.status === 'refunded' ? 'REFUNDED' : PAID[o.payMethod] || 'PAID', copy: false }));
}
// So the owner can check the paper width and that the printer works, without a real order.
export function printTest(shop) {
  send(receipt({ shop, table: 5, name: 'Test', tokens: ['0'], at: Date.now(), state: 'TEST PRINT', orders: [{ lines: [{ name: 'Masala Chai', variant: '', price: 2000, qty: 2 }, { name: 'Veg Sandwich', variant: 'Grilled', price: 12000, qty: 1 }], tax: 0, gst: '' }] }));
}
