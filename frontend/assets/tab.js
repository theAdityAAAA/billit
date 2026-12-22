// The customer's bill when they pay at the end: every order on it, the total with GST, and how to pay.
import { $, esc, money, api, toast, poll, beep, lastPath, when, lineText, shopTitle, applyLook, tableName } from './common.js';
import { phone, APPS, appLink } from './upi.js';
import { printBill } from './receipt.js';

const pid = lastPath();
let shown = '', data = null, readyAt = {};
const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function stateOf(o) {
  if (o.status === 'new') return ['Waiting for the shop to accept', ''];
  if (['cancelled', 'expired', 'refunded'].includes(o.status)) return ['Cancelled', 'bad'];
  if (readyAt[o.pid] > Date.now()) return [`Ready in <b class="num" data-ready="${o.pid}">${mmss(readyAt[o.pid] - Date.now())}</b>`, 'warn'];
  return ['Served', 'ok'];
}

function render(d) {
  const { bill: b, shop, orders } = d, open = b.status === 'open', paid = b.status === 'paid';
  const half = d.gst?.mode === 'extra' || d.gst?.mode === 'included' ? d.gst.rate / 2 : 0;
  document.title = `${b.table ? `Table ${tableName(shop, b.table)}` : 'Your bill'} · ${shop.name}`;
  applyLook(shop);
  $('#app').innerHTML = `<header class="front plainfront"><h1>${shopTitle(shop)}</h1></header><div class="wrap stack">
    <p id="offline" class="note warn" hidden>No internet. This page may be out of date.</p>
    <div class="card number center stack"><p class="soft">${paid ? 'Bill paid' : open ? 'Your bill so far' : 'Bill cancelled'}</p><p class="token num">${b.table ? `Table ${esc(tableName(shop, b.table))}` : esc(b.name)}</p>
      ${open && !orders.some(o => o.status === 'new') && orders.length ? '' : ''}</div>
    ${open ? `<a class="btn primary full" href="/s/${esc(shop.slug)}${b.table ? `?t=${b.table}` : ''}">Add more items</a>` : ''}
    ${orders.map(o => { const [text, cls] = stateOf(o); return `<div class="card stack ${['cancelled', 'expired', 'refunded'].includes(o.status) ? 'out' : ''}">
      <div class="row between"><b>#${esc(o.token)} · ${esc(o.name)}</b><span class="tag ${cls}">${text}</span></div>
      <table>${o.lines.map(l => `<tr><td>${lineText(l)}${l.note ? `<br><span class="soft pre">“${esc(l.note)}”</span>` : ''}</td><td class="r num">${money(l.price * l.qty)}</td></tr>`).join('')}</table>
      ${o.status === 'new' ? `<button class="plain danger" data-cancel="${o.pid}">Cancel this order</button>` : ''}</div>`; }).join('')}
    <div class="card"><table>
      ${d.tax && d.gst?.mode === 'extra' ? `<tr><td>Items</td><td class="r num">${money(d.subtotal)}</td></tr>
        <tr><td>CGST ${half}%</td><td class="r num">${money(Math.floor(d.tax / 2))}</td></tr><tr><td>SGST ${half}%</td><td class="r num">${money(d.tax - Math.floor(d.tax / 2))}</td></tr>` : ''}
      <tr><td><b>Total</b></td><td class="r num"><b>${money(d.total)}</b></td></tr>
      ${d.tax && d.gst?.mode !== 'extra' ? `<tr><td class="soft" colspan="2">Includes GST of ${money(d.tax)}</td></tr>` : ''}</table>
      ${shop.gstin ? `<p class="soft">GSTIN ${esc(shop.gstin)}</p>` : ''}${shop.fssai ? `<p class="soft">FSSAI ${esc(shop.fssai)}</p>` : ''}</div>
    ${open ? payBlock(d) : ''}
    ${paid ? `<div class="note ok" role="status"><h2>${b.payMethod === 'own' ? 'Bill closed' : `Paid${b.payMethod ? ` by ${b.payMethod === 'upi' ? 'UPI' : 'cash'}` : ''}`}</h2><p>${when(b.paidAt)}. Thank you!</p></div>
      <button class="full" data-act="print">Save or print this bill</button>` : ''}
    <div class="row"><a class="btn grow" href="tel:${esc(shop.phone)}">Call shop</a></div>
    <p class="soft center">Ordering by <img class="logo small" src="/logo.svg" alt="Billit"></p></div>`;
}

function payBlock({ bill: b, upi, total }) {
  if (!total) return '';
  if (b.claimed) return '<div class="card stack center"><h2>Waiting for the shop</h2><p>The shop is checking your payment. They will close the bill.</p></div>';
  return `<div class="card stack center"><h2>Done eating?</h2><p>Pay <b>${money(total)}</b> at the counter${upi ? ', or pay now by UPI' : ''}.</p>
    ${upi ? `<details><summary>Pay ${money(total)} by UPI</summary><div class="stack" style="padding-top:10px">
      ${phone ? `<div class="apps">${APPS.map(a => `<a class="btn" href="${esc(appLink(upi.link, a))}">${a[0]}</a>`).join('')}<a class="btn" href="${esc(upi.link)}">Other UPI app</a></div>` : ''}
      <img class="qr" src="/api/b/${pid}/upi?t=${total}" alt="UPI payment QR code"><p class="pre">UPI ID: <b>${esc(upi.id)}</b></p>
      <p class="soft">Check that the name shown is <b>${esc(upi.name)}</b> before you pay.</p>
      <label style="text-align:left">After paying: last 4 digits of the UPI reference <small>(optional)</small><input id="utr" inputmode="numeric" maxlength="12"></label>
      <button class="primary full" data-act="claim">I have paid</button></div></details>` : ''}</div>`;
}

setInterval(() => {
  let over = false;
  for (const t of document.querySelectorAll('[data-ready]')) {
    const ms = readyAt[t.dataset.ready] - Date.now();
    t.textContent = mmss(ms);
    if (ms <= 0) over = true;
  }
  if (over && data) { beep(); navigator.vibrate?.(200); shown = ''; render(data); }
}, 1000);

async function refresh() {
  try {
    const d = await api('GET', `/api/b/${pid}`);
    for (const o of d.orders) readyAt[o.pid] = o.readyIn === null ? 0 : Date.now() + o.readyIn;
    // Redraw only when something changed, so typing the reference is never interrupted.
    const key = JSON.stringify([d.bill, d.total, d.orders.map(o => [o.status, Math.round((o.readyIn ?? 0) / 60000)])]);
    data = d;
    if (key !== shown && !document.activeElement?.matches('input')) { render(d); shown = key; }
    $('#offline').hidden = true;
  } catch (e) {
    if ($('#offline')) $('#offline').hidden = false;
    else $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`;
  }
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.act === 'print') { try { printBill(data); } catch (e2) { toast(e2.message); } return; }
  b.disabled = true;
  try {
    if (b.dataset.cancel) {
      if (!confirm('Cancel this order?')) return;
      await api('POST', `/api/o/${b.dataset.cancel}/cancel`, {});
    } else if (b.dataset.act === 'claim') {
      await api('POST', `/api/b/${pid}/claim`, { utr: $('#utr')?.value || '' });
      toast('Thank you. The shop will check and close your bill.');
    }
    shown = '';
    await refresh();
  } catch (e2) { toast(e2.message); }
  finally { b.disabled = false; }
});

poll(refresh, () => (data?.bill.status === 'open' ? 5000 : 60000));
