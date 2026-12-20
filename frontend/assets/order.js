import { $, esc, money, api, toast, poll, beep, lastPath, when, lineText } from './common.js';
import { draw } from './art.js';

const pid = lastPath();
const phone = /Android|iPhone|iPad/i.test(navigator.userAgent);
const android = /Android/i.test(navigator.userAgent);
// name, Android package, iPhone link. iPhones have no "choose an app" list, so each app needs its own button.
const APPS = [
  ['PhonePe', 'com.phonepe.app', 'phonepe://pay?'],
  ['Google Pay', 'com.google.android.apps.nbu.paisa.user', 'tez://upi/pay?'],
  ['Paytm', 'net.one97.paytm', 'paytmmp://pay?'],
];
const appLink = (link, [name, pkg, ios]) => {
  const query = link.slice(link.indexOf('?') + 1);
  if (!android) return ios + query;
  // If the app is missing, Chrome comes back to this page instead of going to the Play Store.
  const back = encodeURIComponent(`${location.origin}${location.pathname}#no-${name.replace(' ', '')}`);
  return `intent://pay?${query}#Intent;scheme=upi;package=${pkg};S.browser_fallback_url=${back};end`;
};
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

// ---------- automatic payment (Razorpay) ----------
let loading;
const loadRazorpay = () => (loading ??= new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = 'https://checkout.razorpay.com/v1/checkout.js';
  s.onload = ok;
  s.onerror = () => { loading = null; s.remove(); no(new Error('The payment window could not open. Check your internet and try again.')); };
  document.head.append(s);
}));
// The browser only asks "is it paid yet?". The server gets the real answer from Razorpay.
async function confirmPaid(tries) {
  const box = $('#checking');
  if (box) box.hidden = false;
  for (let n = 0; n < tries && status === 'new'; n++) {
    await new Promise(ok => setTimeout(ok, n ? 2500 : 300));
    if ((await api('POST', `/api/o/${pid}/check`, {}).catch(() => ({}))).status === 'paid') break;
  }
  await refresh();
  if ($('#checking')) $('#checking').hidden = true;
}
async function payNow() {
  const [p] = await Promise.all([api('POST', `/api/o/${pid}/pay`, {}), loadRazorpay()]);
  new Razorpay({
    key: p.key, order_id: p.orderId, amount: p.amount, currency: 'INR', name: p.shop, description: `Order ${p.token}`,
    prefill: { name: p.name }, theme: { color: '#c4155a' }, timeout: p.seconds,
    config: { display: { blocks: { upi: { name: 'Pay by UPI', instruments: [{ method: 'upi' }] } }, sequence: ['block.upi'], preferences: { show_default_blocks: false } } },
    handler: () => confirmPaid(12),
    modal: { ondismiss: () => confirmPaid(2) },      // some people pay in their app and then close this window
  }).open();
}
const autoBlock = (o, auto) => `<div class="card stack center"><h2>Pay ${money(o.total)} by UPI</h2>
    ${auto.test ? '<p class="note warn"><b>Test mode.</b> This shop is trying out payments. No real money is taken.</p>' : ''}
    <button class="primary full" data-act="pay">Pay ${money(o.total)}</button>
    <p class="note" id="checking" role="status" hidden>Checking your payment. Keep this page open.</p>
    <p class="soft">Use PhonePe, Google Pay, Paytm or any UPI app. The shop gets your order as soon as the payment goes through.</p>
    <p class="soft">Pay within <b id="left"></b></p></div>`;

function payBlock({ order: o, upi, auto }) {
  if (o.claimed) return `<div class="card stack center"><h2>Waiting for the shop to confirm</h2><p>The shop is checking your payment. Keep this page open.</p>
    <p class="soft">Taking long? Show your payment and this number at the counter.</p></div>`;
  if (auto?.open) { loadRazorpay().catch(() => {}); return autoBlock(o, auto); }
  if (!upi) return '<div class="card">The shop cannot take UPI right now. Please order at the counter.</div>';
  return `<div class="card stack center"><h2>Pay ${money(o.total)} by UPI</h2>
    ${phone ? `<p>Tap your app</p><div class="apps">${APPS.map(a => `<a class="btn" data-app="${a[0]}" href="${esc(appLink(upi.link, a))}">${a[0]}</a>`).join('')}<a class="btn" data-app="your UPI app" href="${esc(upi.link)}">Other UPI app</a></div>
    <p class="note" id="noapp" role="status" hidden></p>
    <details id="manual"><summary>App not opening? Scan or copy instead</summary>` : `<p>Open PhonePe, Google Pay, Paytm or any UPI app <b>on your phone</b> and scan this. These apps cannot open on a computer.</p><div>`}
      <img class="qr" src="/api/o/${pid}/upi" alt="UPI payment QR code">
      <p class="pre">UPI ID: <b>${esc(upi.id)}</b> <button class="plain" data-act="copy" data-text="${esc(upi.id)}">Copy</button></p>${phone ? '</details>' : '</div>'}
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
      <button class="full" data-act="${d.auto ? 'check' : 'claim'}">I already paid</button><a class="btn full" href="/s/${esc(shop.slug)}">Order again</a></div>` : ''}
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
    const key = d.order.status + d.order.claimed + !!d.auto;
    if (key !== shown) {
      render(d);
      checkHash();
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

const appMissing = name => {
  if (!$('#noapp')) return;
  $('#noapp').textContent = `Did ${name} not open? It may not be on this phone. Try another app, or copy the UPI ID below and pay from your app.`;
  $('#noapp').hidden = false;
  $('#manual').open = true;
};
const checkHash = () => {
  const app = APPS.find(a => location.hash === '#no-' + a[0].replace(' ', ''));
  if (app) { history.replaceState(null, '', location.pathname); appMissing(app[0]); }
};
addEventListener('hashchange', checkHash);

document.addEventListener('click', async e => {
  const app = e.target.closest('[data-app]');
  if (app) {
    $('#claim').classList.add('primary');   // once they have gone to pay, "I have paid" becomes the main button
    $('#noapp').hidden = true;
    let left = false;
    const gone = () => { left = true; };
    addEventListener('blur', gone, { once: true });
    document.addEventListener('visibilitychange', gone, { once: true });
    setTimeout(() => {
      removeEventListener('blur', gone);
      document.removeEventListener('visibilitychange', gone);
      if (!left) appMissing(app.dataset.app);
    }, 3000);
  }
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
  if (act === 'pay') {
    try { await payNow(); } catch (e2) { toast(e2.message); }
    b.disabled = false;
    return;
  }
  try { await api('POST', `/api/o/${pid}/${act}`, act === 'claim' ? { utr: $('#utr')?.value || '' } : {}); await refresh(); if (act === 'check' && status === 'expired') toast('No payment found for this order yet. If money left your account, show it at the counter.'); }
  catch (e2) { toast(e2.message); }
  b.disabled = false;
});

// Finished orders barely change, so check them rarely.
poll(refresh, () => (['new', 'paid', 'preparing', 'ready'].includes(status) || !status ? 5000 : 60000));
