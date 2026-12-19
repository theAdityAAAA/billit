import { $, esc, money, api, toast, poll, beep, lastPath, when, lineText } from './common.js';
import { draw } from './art.js';

const pid = lastPath();
const phone = /Android|iPhone|iPad/i.test(navigator.userAgent);
const STEPS = ['paid', 'preparing', 'ready', 'collected'];
let shown = '', status = '', deadline = 0;

const HEAD = {
  paid: ['Payment confirmed', 'Your order is in the queue.'],
  preparing: ['Being prepared', 'We will show it here when it is ready.'],
  ready: ['Ready to collect', 'Please go to the counter and show this number.'],
  collected: ['Collected', 'Thank you. Enjoy!'],
  not_collected: ['Not collected', 'Please speak to the shop.'],
  cancelled: ['Order cancelled', 'Nothing will be prepared. If you already paid, show this number at the counter.'],
  refunded: ['Refunded', 'The shop has marked this order as refunded.'],
};

function payBlock({ order: o, upi }) {
  if (o.claimed) return `<div class="card stack center"><h2>Waiting for the shop to confirm</h2><p>The shop is checking your payment. Keep this page open.</p>
    <p class="soft">Taking long? Show your payment and this number at the counter.</p></div>`;
  if (!upi) return '<div class="card">The shop cannot take UPI right now. Please order at the counter.</div>';
  return `<div class="card stack center"><h2>Pay ${money(o.total)} by UPI</h2>
    ${phone ? `<a class="btn primary full" id="pay" href="${esc(upi.link)}">Open UPI app</a>` : ''}
    <details ${phone ? '' : 'open'}><summary>${phone ? 'App not opening? Scan or copy instead' : 'Scan with any UPI app'}</summary>
      <img class="qr" src="/api/o/${pid}/upi" alt="UPI payment QR code">
      <p class="pre">UPI ID: <b>${esc(upi.id)}</b> <button class="plain" data-act="copy" data-text="${esc(upi.id)}">Copy</button></p></details>
    <p class="soft">Check that the name shown is <b>${esc(upi.name)}</b> before you pay.</p>
    <div class="stack" style="border-top:1px solid var(--line);padding-top:12px">
      <p class="note warn"><b>Come back here after paying and tap “I have paid”.</b> The shop does not get your order until you do.</p><label style="text-align:left">After paying: last 4 digits of the UPI reference <small>(optional, helps the shop find it)</small>
      <input id="utr" inputmode="numeric" maxlength="12"></label>
      <button class="full" id="claim" data-act="claim">I have paid</button></div>
    <p class="soft">Pay within <b id="left"></b></p></div>`;
}

function render(d) {
  const { order: o, shop } = d, at = STEPS.indexOf(o.status);
  const [title, text] = HEAD[o.status] || [];
  document.title = `${o.status === 'ready' ? 'READY ' : ''}#${o.token} · ${shop.name}`;
  $('#app').innerHTML = `<header class="front plainfront"><h1>${esc(shop.name)}</h1></header><div class="wrap stack">
    <p id="offline" class="note warn" hidden>No internet. This page may be out of date.</p>
    <div class="card number center stack"><p class="soft">Order number for ${esc(o.name)}</p><p class="token num">#${esc(o.token)}</p>
      ${o.pickupAt ? `<p>Ready from <b>${when(o.pickupAt)}</b></p>` : ''}
      ${at >= 0 ? `<ol class="steps">${['Paid', 'Preparing', 'Ready', 'Collected'].map((s, n) => `<li class="${n <= at ? 'on' : ''}">${s}</li>`).join('')}</ol>` : ''}</div>
    ${title ? `<div class="note ${o.status === 'ready' ? 'ok' : ''}" role="status"><h2>${title}</h2><p>${text}</p></div>` : ''}
    ${o.status === 'new' ? payBlock(d) : ''}
    ${o.status === 'expired' ? `<div class="card stack"><h2>This order expired</h2><p>It was not paid in time.</p>
      <button class="full" data-act="claim">I already paid</button><a class="btn full" href="/s/${esc(shop.slug)}">Order again</a></div>` : ''}
    <div class="card"><table>${o.lines.map(l => `<tr><td style="width:58px">${draw(l.name, l.category)}</td><td>${lineText(l)}${l.note ? `<br><span class="soft pre">“${esc(l.note)}”</span>` : ''}</td><td class="r num">${money(l.price * l.qty)}</td></tr>`).join('')}
      <tr><td colspan="2"><b>Total</b></td><td class="r num"><b>${money(o.total)}</b></td></tr></table></div>
    <div class="row">
      ${at >= 0 ? `<a class="btn grow" href="/bill/${pid}">View bill</a>` : ''}
      <a class="btn grow" href="/s/${esc(shop.slug)}">Menu</a>
      <a class="btn grow" href="tel:${esc(shop.phone)}">Call shop</a>
      ${o.status === 'new' && !o.claimed ? '<button class="grow danger" data-act="cancel">Cancel order</button>' : ''}</div>
  </div>`;
}

const countdown = () => {
  const s = Math.max(0, Math.round((deadline - Date.now()) / 1000));
  if ($('#left')) $('#left').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
setInterval(countdown, 1000);

async function refresh() {
  try {
    const d = await api('GET', `/api/o/${pid}`);
    if (d.msLeft !== null) deadline = Date.now() + d.msLeft;
    // Redraw only when something changed, so typing is never interrupted.
    const key = d.order.status + d.order.claimed;
    if (key !== shown) {
      render(d);
      if (d.order.status === 'ready' && status && status !== 'ready') { beep(); navigator.vibrate?.([300, 150, 300]); }
      shown = key;
      status = d.order.status;
    }
    $('#offline').hidden = true;
    countdown();
  } catch (e) {
    if ($('#offline')) $('#offline').hidden = false;
    else $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`;
  }
}

document.addEventListener('click', async e => {
  // Once they have gone to pay, "I have paid" becomes the main button.
  if (e.target.id === 'pay') { e.target.classList.remove('primary'); $('#claim').classList.add('primary'); }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'copy') {
    try { await navigator.clipboard.writeText(b.dataset.text); toast('UPI ID copied'); }
    catch { toast('Press and hold the UPI ID to copy it'); }
    return;
  }
  if (act === 'cancel' && !confirm('Cancel this order? Do not cancel if you have already paid.')) return;
  b.disabled = true;
  try { await api('POST', `/api/o/${pid}/${act}`, act === 'claim' ? { utr: $('#utr')?.value || '' } : {}); await refresh(); }
  catch (e2) { toast(e2.message); }
  b.disabled = false;
});

// Finished orders barely change, so check them rarely.
poll(refresh, () => (['new', 'paid', 'preparing', 'ready'].includes(status) || !status ? 5000 : 60000));
