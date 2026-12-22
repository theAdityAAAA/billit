import { $, esc, money, api, lastPath, when, lineText } from './common.js';
import { printOrder } from './receipt.js';

const PAID = ['paid', 'preparing', 'ready', 'collected', 'not_collected'];
try {
  const { order: o, shop } = await api('GET', `/api/o/${lastPath()}`);
  document.title = `${shop.name} bill ${o.token}`;
  $('#app').innerHTML = `<div style="max-width:76mm;margin:0 auto;padding:4mm;background:#fff;font-size:13px">
    <div class="center"><h2>${esc(shop.name)}</h2><p>${esc(shop.address)}</p><p>Phone: ${esc(shop.phone)}</p>
      ${shop.gstin ? `<p>GSTIN: ${esc(shop.gstin)}</p>` : ''}${shop.fssai ? `<p>FSSAI: ${esc(shop.fssai)}</p>` : ''}</div>
    <hr><p><b style="font-size:20px">#${esc(o.token)}</b> ${esc(o.name)}</p><p>${when(o.paidAt || o.createdAt)}</p>
    ${o.pickupAt ? `<p>Ready from ${when(o.pickupAt)}</p>` : ''}<hr>
    <table>${o.lines.map(l => `<tr><td>${lineText(l)}${l.note ? `<br>“${esc(l.note)}”` : ''}</td><td class="r num">${money(l.price * l.qty)}</td></tr>`).join('')}
      ${o.tax && o.gst.startsWith('extra') ? `<tr><td>Items</td><td class="r num">${money(o.total - o.tax)}</td></tr><tr><td>CGST ${Number(o.gst.split(':')[1]) / 2}%</td><td class="r num">${money(Math.floor(o.tax / 2))}</td></tr><tr><td>SGST ${Number(o.gst.split(':')[1]) / 2}%</td><td class="r num">${money(o.tax - Math.floor(o.tax / 2))}</td></tr>` : ''}
      <tr><td><b>Total</b></td><td class="r num"><b>${money(o.total)}</b></td></tr>${o.tax && o.gst.startsWith('included') ? `<tr><td colspan="2">Includes GST of ${money(o.tax)}</td></tr>` : ''}</table><hr>
    <p class="center"><b>${PAID.includes(o.status) ? `Paid by ${o.payMethod === 'upi' ? 'UPI' : 'cash'}` : o.status === 'refunded' ? 'REFUNDED' : 'NOT PAID'}</b></p>
    <p class="center">Thank you</p><p class="center">Ordering by <b>Billit</b></p>
    <p class="center noprint" style="margin-top:14px"><button class="primary" id="print">Print or save as PDF</button></p></div>`;
  $('#print').onclick = () => printOrder(o, shop);
} catch (e) {
  $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`;
}
