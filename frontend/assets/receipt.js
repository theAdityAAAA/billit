// Prints a bill on the shop's receipt printer: a table's whole bill, or one order. Uses the browser's own print window,
// so any printer this phone or computer can print to works, USB, Wi-Fi or Bluetooth. Thermal receipt rolls are 58 mm or 80 mm wide.
import { esc, tableName } from './common.js';

const KEY = 'billit-printer';
export const printer = () => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  return { width: [58, 80, 210].includes(saved.width) ? saved.width : 80, auto: saved.auto === true, kitchen: saved.kitchen === true, counter: saved.counter === true };
};
export const setPrinter = change => localStorage.setItem(KEY, JSON.stringify({ ...printer(), ...change }));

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
// Amounts on the bill are plain rupees with paise, like a shop's own billing machine: 120.00. The ₹ sign only on the grand total.
const rs = p => (p / 100).toFixed(2);
const pct = r => `${Number((r / 2).toFixed(2))}%`;
const dmy = ms => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
};
// Sub total is the price before tax: for GST added on top that is the items; for GST already in the prices, the items less the tax.
function taxRows({ items, tax, total, mode, rate }, qty) {
  const c = Math.floor(tax / 2), sub = mode === 'extra' ? items : total - tax;
  const r = (a, b, c2, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="r">${b}</td><td class="r">${c2}</td></tr>`;
  let out = r(`Total Qty: ${qty}`, 'Sub Total', rs(sub));
  if (tax && rate) out += r(`CGST@${pct(rate)}`, '', rs(c)) + r(`SGST@${pct(rate)}`, '', rs(tax - c));
  else if (tax) out += r('GST', '', rs(tax));
  return out;
}

// The address in short lines, broken after commas, like a printed bill head.
function addressLines(text) {
  const out = [];
  for (const part of String(text || '').split('\n')) {
    let line = '';
    for (const bit of part.split(/(?<=,)\s*/).map(x => x.trim()).filter(Boolean)) {
      if (line && (line + ' ' + bit).length > 34) { out.push(line.replace(/,$/, '')); line = bit; } else line = line ? `${line} ${bit}` : bit;
    }
    if (line) out.push(line.replace(/,$/, ''));
  }
  return out;
}

function receipt({ shop, table, name, tokens, billNo, at, orders, state, copy }) {
  const s = sums(orders), lines = merge(orders), qty = lines.reduce((n, l) => n + l.qty, 0);
  const address = addressLines(shop.address);
  return `<div class="rc">
    <h1>${esc(shop.name).toUpperCase()}</h1>
    ${address.map(a => `<p>${esc(a)}</p>`).join('')}${shop.phone ? `<p>Contact No: ${esc(shop.phone)}</p>` : ''}
    ${shop.gstin ? `<p>GSTIN: ${esc(shop.gstin)}</p>` : ''}${copy ? '<p><b>COPY</b></p>' : ''}
    <hr>${name ? `<p class="l">Name: ${esc(name)}</p><hr>` : ''}
    <table class="rc-meta"><tr><td>Date: ${dmy(at)}</td><td class="r"><b>${table ? `Dine In: ${esc(tableName(shop, table))}` : 'Parcel'}</b></td></tr>
    <tr><td><b>Token No.: ${tokens.map(esc).join(', ')}</b></td><td class="r">${billNo ? `Bill No.: ${esc(billNo)}` : ''}</td></tr></table>
    <hr><table class="rc-items"><thead><tr><th>Item</th><th class="r">Qty.</th><th class="r">Price</th><th class="r">Amount</th></tr></thead><tbody>
    ${lines.map(l => `<tr><td>${esc(l.name)}${l.variant ? ` (${esc(l.variant)})` : ''}</td><td class="r">${l.qty}</td><td class="r">${rs(l.price)}</td><td class="r">${rs(l.price * l.qty)}</td></tr>`).join('')}
    </tbody></table><hr><table class="rc-sum">${taxRows(s, qty)}</table><hr>
    <table class="rc-grand"><tr><td class="r">Grand Total</td><td class="r">₹${rs(s.total)}</td></tr></table><hr>
    ${shop.fssai ? `<p>FSSAI Lic No. ${esc(shop.fssai)}</p>` : ''}${state && !shop.selfPay ? `<p class="rc-state">${state}</p>` : ''}<p>Thank You.<br>Visit Again.</p></div>`;
}

// The receipt stays the thing to print until the print window has closed and the page is used again, so changing the printer,
// paper or landscape in that window still shows the receipt. Then the page prints as before, like the QR poster or Ctrl+P.
export const clearReceipt = () => { document.documentElement.classList.remove('receipt'); const p = document.getElementById('receipt-page'); if (p) p.textContent = ''; };
// The bill starts at the very top of whatever paper the print window has chosen, with no browser date or title on it.
// The page size is left to the printer: when a web page sets its own size, Chrome centres that page on the printer's paper,
// which put a short bill in the middle of a long blank sheet. A thermal printer stops feeding after the last printed line.
function fitPage() {
  let style = document.getElementById('receipt-page');
  if (!style) { style = document.createElement('style'); style.id = 'receipt-page'; document.head.append(style); }
  style.textContent = '@page { margin: 0; }';
}
const later = () => { for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, clearReceipt, { once: true, capture: true }); };
function send(html) {
  let box = document.getElementById('receipt');
  if (!box) { box = document.createElement('div'); box.id = 'receipt'; document.body.append(box); }
  const { width } = printer();
  box.className = `w${width}`;
  box.innerHTML = html;
  fitPage();
  document.documentElement.classList.add('receipt');
  addEventListener('afterprint', later, { once: true });
  print();
}

// A shop that takes payment at its own counter prints no paid line at all (see receipt).
const PAID = { cash: 'PAID · CASH', upi: 'PAID · UPI', own: '' };
// A table's bill, from /api/b/:pid. Orders still waiting for staff, and cancelled ones, are left off.
export function printBill(view) {
  const { bill: b, shop } = view, orders = view.orders.filter(o => SALE.includes(o.status));
  const waiting = view.orders.filter(o => o.status === 'new').length;
  if (!orders.length) throw new Error(waiting ? 'The orders on this bill are still waiting to be accepted.' : 'Nothing on this bill to print yet.');
  send(receipt({ shop, table: b.table, name: b.name, tokens: orders.map(o => o.token), billNo: b.billNo, at: b.status === 'paid' ? b.paidAt : Date.now(), orders,
    state: b.status === 'paid' ? PAID[b.payMethod] ?? 'PAID' : 'NOT PAID YET', copy: false }));
  return waiting;
}
// One order that is not on a table's bill: a counter order, or one the customer paid for when ordering.
export function printOrder(o, shop) {
  send(receipt({ shop, table: o.table, name: o.name, tokens: [o.token], billNo: o.billNo, at: o.paidAt || o.createdAt, orders: [o],
    state: o.status === 'refunded' ? 'REFUNDED' : PAID[o.payMethod] ?? 'PAID', copy: false }));
}
// Kitchen tickets: what to cook, big and clear, with no prices. Only the lines that go to the kitchen. Several new orders
// print together, one after the other, with a line to tear along between them.
const ticketTime = ms => new Date(ms).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const ticket = ({ order: o, lines, kind = 'kitchen' }, again, shop) => `<div class="kt">
    <p class="kt-head">${kind === 'counter' ? 'COUNTER' : 'KITCHEN'}${again ? ' · REPRINT' : ''}</p>
    <p class="kt-where">${o.table ? `TABLE ${esc(tableName(shop, o.table))}` : o.payMethod === 'later' ? esc(o.name).toUpperCase() : 'PARCEL'}</p>
    <p>#${esc(o.token)} · ${esc(o.name)} · ${ticketTime(Date.now())}</p>${o.pickupAt ? `<p><b>For ${ticketTime(o.pickupAt)}</b></p>` : ''}
    <hr><table>${lines.map(l => `<tr><td class="kt-qty">${l.qty} ×</td><td><b>${esc(l.name)}</b>${l.variant ? `<br>${esc(l.variant)}` : ''}${l.note ? `<br><i>“${esc(l.note)}”</i>` : ''}</td></tr>`).join('')}</table>
    <hr><p>${lines.reduce((n, l) => n + l.qty, 0)} item${lines.reduce((n, l) => n + l.qty, 0) === 1 ? '' : 's'}</p></div>`;
export function printKitchen(tickets, again = false, shop = null) {
  if (!tickets.length) return;
  send(`<div class="rc kts">${tickets.map(t => ticket(t, again || !!t.again, shop)).join('<p class="kt-cut">- - - - - - tear here - - - - - -</p>')}</div>`);
}

// So the owner can check the paper width and that the printer works, without a real order.
export function printTest(shop) {
  send(receipt({ shop, table: 5, name: 'Test', tokens: ['0'], at: Date.now(), state: 'TEST PRINT', orders: [{ lines: [{ name: 'Masala Chai', variant: '', price: 2000, qty: 2 }, { name: 'Veg Sandwich', variant: 'Grilled', price: 12000, qty: 1 }], tax: 0, gst: '' }] }));
}
