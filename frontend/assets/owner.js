import { $, esc, money, api, toast, poll, beep, soundOn, when, time, lineText, dietTag, tableName } from './common.js';
import * as alerts from './alerts.js';
import { parseMenu, parsePrices, showPrices } from './menu-text.js';
import { printBill, printOrder, printTest, printKitchen, printer, setPrinter, clearReceipt } from './receipt.js';

const params = new URLSearchParams(location.search);
let me, shop, menu, links, tab = 'orders', orders = null, ordersKey = '', view = params.get('view') || 'now', report = { span: 1, day: '' };

// ---------- log in and register ----------
let stopHero;
function welcome(mode = 'register') {
  const reg = mode === 'register';
  // The picture side stays put when switching between log in and register, so its 3D scene doesn't restart.
  if (!$('#app .hello')) {
    stopHero?.();
    $('#app').innerHTML = `<div class="hello"><section class="stage">
      <h1><img class="logo" src="/logo-on-pink.svg" alt="Billit"></h1>
      <div class="pitch"><p class="big">Scan. Order. Pay.</p><p>Customers order from their own phone at the table, and every order reaches yours.</p>
      <ul><li>No app to install</li><li>3 months free</li><li>Then ₹105 a month</li></ul></div></section><main class="side" id="side"></main></div>`;
    const stage = $('.stage');
    // Loaded after the form is on screen, so a slow network never holds up logging in.
    setTimeout(() => import('./hero.js').then(m => { if (stage.isConnected && m.canShow()) stopHero = m.startHero(stage); }).catch(() => {}), 60);
  }
  $('#side').innerHTML = `<div class="formbox stack"><div><h2>${reg ? 'Set up your shop' : 'Welcome back'}</h2>
    <p class="soft">${reg ? 'Let customers scan, order and pay from their own phone.' : 'Log in to your shop. Staff log in with their own mobile number.'}</p></div>
    <form class="card stack">
      ${reg ? `<label>Shop name<input name="name" required maxlength="60" autocomplete="organization"></label>
      <label>What kind of shop?<select name="kind" required>${kindOptions('')}</select></label>
      <label>Your name<input name="ownerName" required maxlength="60" autocomplete="name"></label>
      <label>Shop address <small>(shown to customers)</small><input name="address" maxlength="200"></label>` : ''}
      <label>Mobile number ${reg ? '<small>(customers can call it)</small>' : ''}<input name="phone" type="tel" inputmode="numeric" required maxlength="15" autocomplete="username"></label>
      <label>Password ${reg ? '<small>(at least 8 characters)</small>' : ''}<input name="password" type="password" required ${reg ? 'minlength="8"' : ''} maxlength="100" autocomplete="${reg ? 'new' : 'current'}-password"></label>
      ${reg ? '<label>UPI ID for payments <small>(needed before customers can order)</small><input name="upiId" maxlength="100" autocapitalize="none" placeholder="shopname@okaxis"></label>' : ''}
      <p class="error" role="alert" hidden></p>
      ${reg ? '<p class="soft">Free for 3 months, then ₹105 a month. By registering you agree to the <a href="/terms">terms</a> and <a href="/privacy">privacy policy</a>.</p>' : ''}
      <button class="primary full">${reg ? 'Create my shop' : 'Log in'}</button></form>
    <div class="card stack"><div><h2>Just looking?</h2><p class="soft">Try a sample café. Nothing to sign up for.</p></div>
      <button class="full" id="demo" type="button">Open the live demo</button>
      <p class="soft center">Or log in with mobile <b>0000000000</b> and password <b>demo1234</b></p></div>
    <p class="center"><button class="plain" id="swap">${reg ? 'I already have a shop. Log in' : 'Register a new shop'}</button></p>
    ${reg ? '' : '<p class="soft center">Forgot your password? Staff can ask their shop owner for a new one. Owners can contact the Billit team.</p>'}</div>`;
  $('#swap').onclick = () => welcome(reg ? 'login' : 'register');
  $('#demo').onclick = async e => {
    e.target.disabled = true;
    try { await api('POST', '/api/demo', {}); tab = 'orders'; await start(); } catch (err) { toast(err.message); e.target.disabled = false; }
  };
  submit($('form'), async f => {
    await api('POST', `/api/${mode}`, Object.fromEntries(new FormData(f)));
    if (reg) tab = 'menu';
    await start();
  });
}

function submit(form, fn) {
  form.onsubmit = async e => {
    e.preventDefault();
    const b = $('button.primary', form), err = $('.error', form);
    b.disabled = true;
    err.hidden = true;
    try { await fn(form); } catch (e2) { err.textContent = e2.message; err.hidden = false; }
    b.disabled = false;
  };
}

const KINDS = [['bakery', 'Bakery or cake shop'], ['sweets', 'Sweet shop'], ['cafe', 'Café or tea stall'], ['restaurant', 'Restaurant or hotel'], ['fastfood', 'Fast food or snacks'], ['other', 'Other']];
const SEATED = ['restaurant', 'cafe', 'fastfood'];
const needTables = (kind, payMode, tables) => !(tables > 0) && (SEATED.includes(kind) || payMode !== 'now');
const TABLE_TIP = 'You have 0 tables, so customers are not asked for a table number. Set the number of tables you have, then tap Save.';
const kindOptions = now => (now ? '' : '<option value="">Choose one</option>') + KINDS.map(([k, v]) => `<option value="${k}" ${k === now ? 'selected' : ''}>${v}</option>`).join('');

let plan;
const planDay = () => new Date(plan.until).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });
async function reload() { ({ me, shop, menu, plan, ...links } = await api('GET', '/api/me')); }
// Staff take orders, run bills and mark items sold out. Everything about money and settings is for the owner.
const boss = () => me.role === 'owner';
// Parts of the screens the owner has switched off in the Shop tab.
const hid = k => shop.hide.includes(k);

// ---------- frame ----------
const tabs = () => (boss() ? { orders: 'Orders', menu: 'Menu', qr: 'QR code', ...(hid('reports') ? {} : { reports: 'Reports' }), shop: 'Shop' }
  : { orders: 'Orders', menu: 'Menu', account: 'My account' });
function frame() {
  $('#sitefoot')?.remove();      // only for visitors who are not logged in
  const all = tabs();
  if (!all[tab]) tab = 'orders';
  $('#app').innerHTML = `<header class="brandbar noprint"><img class="logo" src="/logo-on-pink.svg" alt="Billit"><span class="who"><b>${esc(shop.name)}</b>${boss() ? '' : `<small>${esc(me.name)} · Staff</small>`}</span></header><nav class="tabs noprint">${Object.entries(all).map(([k, v]) => `<button data-tab="${k}" aria-current="${k === tab}">${v}</button>`).join('')}</nav>
    <p id="offline" class="note warn noprint" style="margin:10px 16px 0" hidden>No internet. Orders are not updating.</p>
    <div id="alert" class="noprint" style="margin:10px 16px 0"></div><main id="main" class="wrap ${['orders', 'menu'].includes(tab) ? 'wide' : ''}"></main>`;
  if (plan.locked && ['menu', 'qr', 'reports'].includes(tab)) drawLocked();
  else ({ orders: drawOrders, menu: drawMenu, qr: drawQr, reports: drawReports, shop: drawShop, account: drawAccount })[tab]();
  drawAlert();
}

// When the plan has ended, staff can still finish orders that came in before.
function drawLocked() {
  $('#main').innerHTML = `<div class="card stack center"><h1>Your shop is locked</h1><p>Your ${plan.free ? 'free months' : 'Billit plan'} ended on ${planDay()}. Customers cannot order until you pay.</p>
    <p class="soft">Your menu, orders and reports are safe and come back as soon as you pay.</p>${boss() ? `<a class="btn primary full" href="/plan">Pay ${money(plan.price)} a month</a>` : '<p><b>Ask the shop owner to pay.</b></p>'}</div>`;
}

// ---------- orders ----------
const fresh = () => orders?.active.filter(o => !o.seen) || [];
// The server's clock decides when time is up, so a phone with the wrong time still counts down correctly.
let skew = 0;
const left = until => until - (Date.now() + skew);
const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
setInterval(() => {
  let over = false;
  for (const t of document.querySelectorAll('[data-until]')) {
    const ms = left(Number(t.dataset.until));
    t.textContent = mmss(ms);
    t.classList.toggle('late', ms < 60_000);
    if (ms <= 0) over = true;
  }
  if (over) refresh();      // the server moves it to Finished
}, 1000);
let asked = 0, shown = 0;
async function refresh() {
  if (!shop) return;
  const ask = ++asked;
  try {
    const next = await api('GET', '/api/orders'), key = JSON.stringify(next);
    $('#offline').hidden = true;
    if (ask < shown) return;      // a newer list is already on screen
    shown = ask;
    if (fresh().length && !next.active.some(o => !o.seen)) alerts.clear();
    skew = next.now - Date.now();
    if (next.plan.locked !== plan.locked) { plan = next.plan; ordersKey = key; orders = next; frame(); return; }
    plan = next.plan;
    if (next.kitchenSkip) shop.kitchenSkip = next.kitchenSkip;
    if (key !== ordersKey) {
      ordersKey = key;
      orders = next;
      if (tab === 'orders') drawOrders();
    }
    kitchenTickets();
    drawAlert();
  } catch (e) {
    if (e.status === 401) { shop = null; welcome('login'); }
    else if ($('#offline')) $('#offline').hidden = false;
  }
}
// Keeps ringing until someone looks.
setInterval(() => { if (shop && fresh().length) { beep(); navigator.vibrate?.(200); } }, 4000);

function drawAlert() {
  const box = $('#alert'), n = fresh().length;
  if (!box) return;
  document.title = n ? `(${n}) new order · Billit` : `${shop.name} · Billit`;
  const html = (shop.demo ? `<p class="note"><b>This is a demo shop.</b> Everyone shares it, settings are locked, and it starts again every 3 hours. <a href="/s/${esc(shop.slug)}" target="_blank" rel="noopener">Order as a customer</a>, then accept the order here. <button class="plain" data-act="logout">Leave the demo</button></p>` : '')
    + (shop.blocked ? '<p class="note warn">Your shop is blocked and cannot take orders. Please contact the Billit team.</p>' : '')
    + (plan.locked ? `<p class="note warn"><b>Your shop is locked because your ${plan.free ? 'free months have' : 'Billit plan has'} ended.</b> You can finish the orders you already have. ${boss() ? '<a href="/plan">Pay to open it again</a>' : 'Ask the shop owner to pay.'}</p>`
      : plan.soon && boss() ? `<p class="note warn">Your ${plan.free ? 'free months end' : 'Billit plan ends'} on <b>${planDay()}</b>. <a href="/plan">Pay ${money(plan.price)} a month</a> to keep your shop open.</p>` : '')
    + (n ? `<button class="primary full" data-act="seen">${n} new order${n > 1 ? 's' : ''}. Tap to stop the sound</button>` : '')
    + (shop.gateway && orders?.gatewayError ? `<p class="note warn"><b>Customers cannot pay right now.</b> Razorpay is refusing the shop's keys. ${boss() ? 'Open the Shop tab and connect it again.' : 'Tell the shop owner.'}</p>` : '')
    + (shop.gateway?.test ? '<p class="note warn"><b>Razorpay is in test mode.</b> Orders marked paid are only tests, and no real money arrives. Do not give out food for them.</p>' : '')
    + (soundOn() ? '' : '<p class="note">Tap anywhere on this page to turn on the new-order sound.</p>');
  if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
}
addEventListener('pointerup', () => setTimeout(() => shop && drawAlert(), 200));
navigator.serviceWorker?.addEventListener('message', e => { if (e.data === 'orders') refresh(); });

// ---------- alerts on this phone ----------
const LATER = 'billit-alerts-later';
const IPHONE = 'On iPhone: tap the Share button in Safari, choose <b>Add to Home Screen</b>, then open Billit from your Home Screen and turn on alerts there.';
function offerAlerts() {
  if (!['off', 'iphone'].includes(alerts.state) || localStorage.getItem(LATER)) return '';
  return `<div class="card stack"><div><h2>Get new orders on this phone</h2><p>${alerts.state === 'iphone' ? IPHONE : 'See and hear an alert when an order is paid, even if Billit is closed or the phone is locked.'}</p></div>
    <div class="row">${alerts.state === 'off' ? '<button class="primary grow" data-act="alerton">Turn on alerts</button>' : ''}<button data-act="alertlater">Not now</button></div></div>`;
}
const alertCard = () => `<div class="card stack" id="alerts"><h2>New-order alerts</h2>${{
  on: `<p><span class="tag ok">On for this phone</span></p><p>You get an alert when an order is paid, even if Billit is closed or the phone is locked.</p>
    <p class="soft">Some phones delay alerts to save battery, so keep Billit open when the shop is busy. If no alert comes, allow notifications and sound for your browser in the phone's settings.</p>
    <div class="row"><button class="grow" data-act="alerttest">Send a test alert</button><button data-act="alertoff">Turn off</button></div>`,
  off: `<p>Get an alert on this phone when an order is paid, even if Billit is closed or the phone is locked. Turn it on separately on each phone.</p><button class="primary" data-act="alerton">Turn on alerts</button>`,
  blocked: `<p><span class="tag bad">Blocked</span></p><p>Notifications are blocked for Billit on this phone. In your browser, open the settings for this site, allow <b>Notifications</b>, then reload this page.</p>`,
  iphone: `<p>${IPHONE}</p>`,
  none: '<p>This browser cannot show alerts. Open Billit in Chrome on your phone to use them.</p>',
}[alerts.state]}</div>`;
function redrawAlerts() { if (tab === 'shop' || tab === 'account') { if ($('#alerts')) $('#alerts').outerHTML = alertCard(); } else if (tab === 'orders') drawOrders(); }

const ACTIONS = {
  new: [['paid', 'Mark paid', 'primary'], ['cancelled', 'Cancel', 'danger']],
  accept: [['open', 'Accept', 'primary'], ['cancelled', 'Cancel', 'danger']],
  unpaid: [['paid', 'Payment found. Add to queue', '']], cancelled: [['paid', 'Payment found. Add to queue', '']],
};
const DONE = { open: ['Served. On the bill', 'ok'], paid: ['Done', 'ok'], preparing: ['Done', 'ok'], ready: ['Done', 'ok'], collected: ['Collected', 'ok'], not_collected: ['Not collected', 'warn'], cancelled: ['Cancelled', ''], expired: ['Never paid', ''], refunded: ['Refunded', 'bad'] };

function orderCard(o) {
  const timing = ['paid', 'open'].includes(o.status) && o.readyAt > Date.now() + skew, advance = timing && o.pickupAt >= orders.tomorrow;
  const onBill = o.payMethod === 'later', billOf = o.billId && orders.bills.find(b => b.id === o.billId);
  const unpaid = !o.claimed && ['new', 'expired', 'cancelled'].includes(o.status), done = !timing && DONE[o.status];
  const canRefund = boss() && !onBill && ['paid', 'preparing', 'ready', 'collected', 'not_collected'].includes(o.status);
  const printable = !onBill && !o.billId && ['paid', 'preparing', 'ready', 'collected', 'not_collected', 'refunded'].includes(o.status);
  const actions = ACTIONS[onBill ? (o.status === 'new' ? 'accept' : '') : unpaid ? 'unpaid' : timing ? '' : o.status] || [];
  return `<article class="card order ${o.seen ? '' : 'fresh'}">
    <div class="row between"><span class="t num">#${esc(o.token)}</span>${o.table ? `<span class="tag table">Table ${esc(tableName(shop, o.table))}</span>` : ''}<span class="soft">${time(o.createdAt)}</span></div>
    <p class="pre"><b>${esc(o.name)}</b>${o.phone ? ` · <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a>` : ''}</p>
    ${o.pickupAt ? `<p><span class="tag warn">Pickup ${when(o.pickupAt)}</span></p>` : ''}
    <ul class="lines">${o.lines.map(l => `<li>${lineText(l)}${l.note ? `<em>“${esc(l.note)}”</em>` : ''}</li>`).join('')}</ul>
    <p class="row"><b class="num">${money(o.total)}</b> <span class="tag ${onBill ? 'warn' : ''}">${onBill ? 'Pay later' : o.payMethod === 'upi' ? 'UPI' : 'Cash'}</span>${o.billId && !onBill ? '<span class="tag">Bill paid</span>' : ''}
      ${done ? `<span class="tag ${done[1]}">${done[0]}</span>` : ''}${o.verified && o.status !== 'refunded' ? '<span class="tag ok">Payment confirmed</span>' : ''}${o.status === 'new' && o.claimed && !o.verified && o.payMethod !== 'later' ? '<span class="tag warn">Customer says paid</span>' : ''}</p>
    ${onBill && o.status === 'new' ? `<p class="soft">${billOf?.orders > 1 ? `More food for ${o.table ? `Table ${esc(tableName(shop, o.table))}` : 'an open bill'} from another phone. Check it is someone at that table, then accept.` : `A new bill${o.table ? ` for Table ${o.table}` : ''}. Check that this customer is in your shop, then accept.`}</p>` : ''}
    ${o.status === 'new' && o.claimed && !o.verified && !onBill ? `<p class="soft">Check your own UPI app for ${money(o.total)}${o.utr ? `, reference ending ${esc(o.utr)}` : ''}. Do not rely on a screenshot.</p>` : ''}
    ${timing && !advance ? `<div class="timer"><span class="soft">Ready in</span><b class="num" data-until="${o.readyAt}">${mmss(left(o.readyAt))}</b></div>
      <div class="row"><button class="grow" data-time="${o.pid}" data-minutes="5">+5 min</button><button class="primary grow" data-time="${o.pid}" data-done="1">Ready now</button></div>` : ''}
    ${['paid', 'open'].includes(o.status) && !timing ? `<div class="row"><button class="plain" data-time="${o.pid}" data-minutes="5">Bring back for 5 min</button></div>` : ''}
    ${shop.extras && ['paid', 'open'].includes(o.status) && o.lines.length ? `<div class="row"><button class="plain" data-reprint="${o.pid}">${ticketLabel(o)}</button></div>` : ''}
    ${o.status === 'open' && view !== 'kitchen' ? `<div class="row"><button class="plain danger" data-pid="${o.pid}" data-from="open" data-to="cancelled">Remove from bill</button></div>` : ''}
    <div class="row" style="margin-top:10px">${actions.map(([to, label, cls]) => `<button class="${cls} grow" data-pid="${o.pid}" data-from="${o.status}" data-to="${to}">${label}</button>`).join('')}</div>
    ${printable && view !== 'kitchen' ? `<div class="row"><button class="plain" data-printorder="${o.pid}">Print bill</button>${canRefund ? `<button class="plain danger" data-pid="${o.pid}" data-from="${o.status}" data-to="refunded">Refunded</button>` : ''}</div>` : ''}
  </article>`;
}

// Bills paid at the end, one per table or per customer.
function drawBills() {
  const open = orders.bills.filter(b => b.status === 'open'), closed = orders.bills.filter(b => b.status !== 'open').slice(0, 20);
  const card = b => `<article class="card order stack">
    <div class="row between"><span class="t">${b.table ? `Table ${esc(tableName(shop, b.table))}` : esc(b.name)}</span><b class="num">${money(b.total)}</b></div>
    <p class="soft">${b.orders} order${b.orders === 1 ? '' : 's'} · since ${time(b.createdAt)}${b.table ? ` · ${esc(b.name)}` : ''}</p>
    ${b.waiting ? '<p><span class="tag warn">An order is waiting to be accepted</span></p>' : ''}
    ${b.claimed ? `<p class="note warn">Customer says they paid ${money(b.total)} by UPI${b.utr ? `, reference ending ${esc(b.utr)}` : ''}. Check your UPI app.</p>` : ''}
    ${b.status === 'open' && shop.selfPay ? `<div class="row"><a class="btn grow" href="/s/${esc(shop.slug)}?staff=1&bill=${b.pid}">Add items</a><a class="btn plain" href="/b/${b.pid}" target="_blank">See bill</a></div>
      <button class="primary full" data-bill="${b.pid}" data-paid="own" data-final="1">Print bill</button>
      <div class="row"><button class="plain" data-bill="${b.pid}" data-paid="own">Close without printing</button><button class="plain danger" data-bill="${b.pid}" data-cancelbill="1">Cancel bill</button></div>`
    : b.status === 'open' ? `<div class="row"><a class="btn grow" href="/s/${esc(shop.slug)}?staff=1&bill=${b.pid}">Add items</a><button class="grow" data-printbill="${b.pid}">Print bill</button><a class="btn plain" href="/b/${b.pid}" target="_blank">See bill</a></div>
      <div class="row"><button class="primary grow" data-bill="${b.pid}" data-paid="cash">Paid: Cash</button><button class="primary grow" data-bill="${b.pid}" data-paid="upi">Paid: UPI</button></div>
      <button class="plain danger" data-bill="${b.pid}" data-cancelbill="1">Cancel bill</button>`
    : `<p><span class="tag ${b.status === 'paid' ? 'ok' : ''}">${b.status === 'paid' ? `${b.payMethod === 'own' ? 'Closed' : `Paid by ${b.payMethod === 'upi' ? 'UPI' : 'cash'}`} at ${time(b.paidAt)}` : 'Cancelled'}</span></p>
      ${b.status === 'paid' && shop.selfPay ? `<button class="full" data-bill="${b.pid}" data-addmore="1">Add more items</button>` : ''}
      <div class="row">${b.status === 'paid' ? `<button class="plain" data-printbill="${b.pid}">Print bill</button>` : ''}<a class="btn plain" href="/b/${b.pid}" target="_blank">See bill</a><button class="plain" data-bill="${b.pid}" data-reopen="1">Open again</button></div>`}</article>`;
  return `${shop.payMode === 'now' ? '<p class="note">Customers pay when they order. To let them pay at the end, change "How customers pay" in the Shop tab.</p>' : ''}
    ${needTables(shop.kind, shop.payMode, shop.tables) ? `<p class="note warn">${TABLE_TIP.replace('tap Save', 'tap Save in the Shop tab')}</p>` : ''}
    <div class="row"><a class="btn primary" href="/s/${esc(shop.slug)}?staff=1">New bill</a></div>
    <div class="queue">${open.map(card).join('') || '<p class="soft">No open bills.</p>'}</div>
    ${closed.length ? `<h2>Closed today</h2><div class="queue">${closed.map(card).join('')}</div>` : ''}`;
}

function drawOrders() {
  if (!orders) { $('#main').innerHTML = '<p class="soft">Loading orders…</p>'; return; }
  // Paid orders for another day wait in Advance so they don't crowd today's queue.
  const later = orders.active.filter(o => o.pickupAt >= orders.tomorrow && o.status === 'paid');
  const now = orders.active.filter(o => !later.includes(o));
  const col = (title, ...st) => {
    const list = now.filter(o => st.includes(o.status));
    return `<section class="stack"><h2>${title} <span class="soft num">${list.length}</span></h2>${list.map(orderCard).join('') || '<p class="soft">None</p>'}</section>`;
  };
  const bills = orders.bills.filter(b => b.status === 'open');
  // Advance stays while it has orders in it, even if switched off, so food for another day is never out of sight.
  const views = [['now', `Today (${now.length})`], ...(bills.length || shop.payMode !== 'now' ? [['bills', `Bills (${bills.length})`]] : []), ...(later.length || !hid('advance') ? [['later', `Advance (${later.length})`]] : []),
    ['done', 'Finished'], ...(hid('unpaid') ? [] : [['unpaid', 'Not paid']]), ...(hid('kitchen') ? [] : [['kitchen', 'Kitchen screen']])];
  if (!views.some(([k]) => k === view)) view = 'now';
  $('#main').innerHTML = `<div class="stack">${shop.demo ? '' : offerAlerts()}<div class="row between">
      <div class="row">${views.map(([k, v]) => `<button data-view="${k}" class="${k === view ? 'primary' : ''}">${v}</button>`).join('')}</div>
      <div class="row">${plan.locked ? '' : `<a class="btn" href="/s/${esc(shop.slug)}?staff=1">Add counter order</a>`}<button data-act="pause">${orders.paused ? 'Resume orders' : 'Pause orders'}</button></div></div>
    ${orders.paused ? '<p class="note warn">Orders are paused. Customers can see the menu but cannot order.</p>' : ''}
    ${view === 'now' ? `<div class="queue">${col(shop.payMode === 'now' ? 'Check payment' : 'New', 'new')}${col('Being made', 'paid', 'open')}</div>`
      : view === 'kitchen' ? `<p class="soft">Keep this open on a screen in the kitchen. New food appears here with its timer.${shop.kitchenSkip.length ? ' Drinks and other items made outside the kitchen are not shown.' : ''}</p><div class="queue kitchen">${now.filter(o => ['paid', 'open'].includes(o.status)).map(o => ({ ...o, lines: forKitchen(o) })).filter(o => o.lines.length).map(orderCard).join('') || '<p class="soft">Nothing to make right now.</p>'}</div>`
      : view === 'bills' ? drawBills()
      : `${view === 'unpaid' ? `<p class="note">These customers did not finish paying, so nothing needs to be made. ${shop.gateway ? 'Billit keeps checking them with Razorpay and moves an order to the queue if its payment arrives.' : 'If someone paid but their order is missing, find it here by number or name and check your UPI app first.'}</p>` : ''}<div class="queue">${({ later, done: orders.done, unpaid: orders.unpaid })[view].map(orderCard).join('') || '<p class="soft">Nothing here yet.</p>'}</div>`}</div>`;
}

const LABEL = { new: 'not accepted', open: 'accepted. Timer started', paid: 'paid. Timer started', preparing: 'preparing', ready: 'ready', collected: 'collected', not_collected: 'not collected', cancelled: 'cancelled', refunded: 'refunded' };
async function move(pid, from, to, undoable = true) {
  const o = [...orders.active, ...orders.done, ...orders.unpaid].find(x => x.pid === pid);
  try {
    await api('POST', `/api/orders/${pid}/status`, { from, to });
    if (undoable && from !== 'expired') toast(`#${o.token} marked ${LABEL[to]}`, 'Undo', () => move(pid, to, from, false));
  } catch (e) { toast(e.message); }
  await refresh();
}

// ---------- menu ----------
// One column for each category. On a phone the columns sit side by side and are swiped through.
let menuCats = [], menuFind = '';
const priceText = vs => {
  const ps = vs.map(v => v.price), lo = Math.min(...ps), hi = Math.max(...ps);
  return lo === hi ? money(lo) : `${money(lo)}–${money(hi)}`;
};
function drawMenu() {
  const old = $('.mboard'), keep = old && { x: old.scrollLeft, y: scrollY };
  const cats = menuCats = [...new Set(menu.map(i => i.category))], off = menu.filter(i => !i.available).length;
  const edit = boss(), tag = edit ? 'button' : 'div';      // staff can only turn items on and off
  const row = i => `<li class="mrow ${i.available ? '' : 'out'}" data-find="${esc(`${i.name} ${i.category}`.toLowerCase())}">
      <label class="sw"><input type="checkbox" data-avail="${i.id}" aria-label="${esc(i.name)} available" ${i.available ? 'checked' : ''}></label>
      <${tag} class="mbtn" ${edit ? `data-edit="${i.id}" aria-label="Edit ${esc(i.name)}"` : ''}>${i.photo ? `<img src="${esc(i.photo)}" alt="" loading="lazy">` : ''}
        <span class="grow"><span class="nm">${esc(i.name)}</span> ${dietTag(i.diet)}${i.available ? '' : ' <span class="tag bad">Sold out</span>'}
          ${i.leadHours ? `<small class="soft">Needs ${i.leadHours} h notice</small>` : ''}</span>
        <span class="num">${priceText(i.variants)}${i.variants.length > 1 ? `<small class="soft">${i.variants.length} sizes</small>` : ''}</span></${tag}></li>`;
  const col = (c, n) => {
    const list = menu.filter(i => i.category === c), allOff = list.every(i => !i.available);
    return `<section class="mcol" data-col="${n}"><header><h2>${esc(c)}</h2><span class="soft">${list.length}</span></header>
      <div class="colbar">${edit ? `<button class="plain" data-cat="${n}" data-catact="add">+ Add</button><button class="plain" data-cat="${n}" data-catact="rename">Rename</button>` : ''}
        <button class="plain" data-cat="${n}" data-catact="${allOff ? 'on' : 'off'}">${allOff ? 'Turn all on' : 'All sold out'}</button></div>
      <ul>${list.map(row).join('')}</ul></section>`;
  };
  $('#main').innerHTML = `<div class="stack"><div class="row between"><div><h1>Menu</h1>${menu.length ? `<p class="soft">${menu.length} item${menu.length > 1 ? 's' : ''} in ${cats.length} categor${cats.length > 1 ? 'ies' : 'y'}${off ? `, ${off} sold out` : ''}. ${edit ? 'Tap an item to change it. ' : ''}The box turns it on or off.</p>` : ''}</div>
      ${edit ? `<div class="row"><button class="${menu.length ? '' : 'primary'}" data-act="import">Add whole menu</button><button class="${menu.length ? 'primary' : ''}" data-act="additem">Add item</button></div>` : ''}</div>
    ${menu.length ? `<input type="search" id="find" placeholder="Find an item" aria-label="Find an item" maxlength="60" value="${esc(menuFind)}">
      ${cats.length > 1 ? `<nav class="cats jump" aria-label="Go to a category">${cats.map((c, n) => `<button data-jump="${n}">${esc(c)}</button>`).join('')}</nav>` : ''}
      <p class="soft" id="nofind" hidden>No item matches. Check the spelling, or add it with Add item.</p>
      <div class="mboard">${cats.map(col).join('')}${edit ? '<button class="mcol newcol" data-act="newcat">+ New category</button>' : ''}</div>`
    : `<p class="card">${edit ? 'Add your whole menu from a photo or a list, or add items one by one. Then open the QR code tab.' : 'The menu is empty. The shop owner adds the items.'}</p>`}</div>`;
  const find = $('#find');
  if (find) { find.oninput = () => { menuFind = find.value; findItems(); }; findItems(); }
  if (keep) { $('.mboard') && ($('.mboard').scrollLeft = keep.x); scrollTo(0, keep.y); }
}
function findItems() {
  const q = menuFind.trim().toLowerCase();
  let any = false;
  for (const c of document.querySelectorAll('.mcol[data-col]')) {
    let shown = 0;
    for (const r of c.querySelectorAll('.mrow')) { r.hidden = !!q && !r.dataset.find.includes(q); shown += !r.hidden; }
    c.hidden = !shown;
    any ||= !!shown;
  }
  if ($('.newcol')) $('.newcol').hidden = !!q;
  $('.jump')?.toggleAttribute('hidden', !!q);
  $('#nofind').hidden = any;
}
function renameCategory(c) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form class="stack"><h2>Rename category</h2><label>New name<input name="to" required maxlength="40" value="${esc(c)}"></label>
    <p class="soft">Use the name of another category to put both together.</p><p class="error" role="alert" hidden></p>
    <div class="row"><button class="primary grow">Save</button><button type="button" data-close>Cancel</button></div></form>`;
  document.body.append(d);
  const f = $('form', d);
  $('[data-close]', d).onclick = () => d.close();
  d.onclose = () => d.remove();
  submit(f, async () => {
    const to = f.to.value.trim();
    if (to !== c) { await api('POST', '/api/categories/rename', { category: c, to }); await reload(); toast(`Renamed to ${to}`); }
    d.close();
    if (tab === 'menu') drawMenu();
  });
  d.showModal();
  f.to.select();
}

function itemForm(i, category = '', newCategory = false) {
  const d = document.createElement('dialog');
  const row = v => `<div class="row" data-row style="margin-top:6px;flex-wrap:nowrap"><input data-label aria-label="Size" placeholder="Size, like 500 g" maxlength="30" value="${esc(v?.label)}"><input data-price aria-label="Price in rupees" type="number" inputmode="decimal" min="1" step="0.01" required placeholder="₹ price" value="${v ? v.price / 100 : ''}"></div>`;
  d.innerHTML = `<form class="stack"><h2>${i ? 'Edit item' : 'Add item'}</h2>
    <label>Item name<input name="name" required maxlength="80" value="${esc(i?.name)}"></label>
    <label>Category<input name="category" required maxlength="40" list="cats" placeholder="Cakes, Pastries…" value="${esc(i?.category ?? category)}"></label>
    <datalist id="cats">${[...new Set(menu.map(x => x.category))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    <div><label>Price <small>(leave size empty if there is only one)</small></label><div id="rows">${(i?.variants || [null]).map(row).join('')}</div>
      <button type="button" class="plain" id="more">Add another size</button><p class="soft">To remove a size, clear its price and size.</p></div>
    <label>Egg<select name="diet"><option value="">Don't show</option><option value="eggless">Eggless</option><option value="egg">Contains egg</option></select></label>
    <label>Description <small>(optional)</small><input name="description" maxlength="200" value="${esc(i?.description)}"></label>
    <label>Time needed to make it, in hours <small>(0 means ready now, 24 means a day)</small><input name="leadHours" type="number" min="0" max="336" value="${i?.leadHours || 0}"></label>
    <label class="check"><input type="checkbox" name="allowNote" ${i?.allowNote ? 'checked' : ''}> Let customers write a message, like on a cake</label>
    <label>Photo <small>(optional)</small><input name="photo" type="file" accept="image/*"></label>
    <p class="error" role="alert" hidden></p>
    <div class="row"><button class="primary grow">Save</button><button type="button" data-close>Cancel</button></div>
    ${i ? '<button type="button" class="plain danger" data-delitem>Delete this item</button>' : ''}</form>`;
  document.body.append(d);
  const f = $('form', d);
  if (i) {
    $('[data-delitem]', d).onclick = async () => {
      if (!confirm(`Delete ${i.name} from your menu?`)) return;
      try { await api('DELETE', `/api/items/${i.id}`, {}); await reload(); d.close(); if (tab === 'menu') drawMenu(); toast(`${i.name} deleted`); }
      catch (e) { toast(e.message); }
    };
  }
  f.diet.value = i?.diet || '';
  $('#more', d).onclick = () => $('#rows', d).insertAdjacentHTML('beforeend', row());
  // An emptied size row is being removed, so its price is no longer needed.
  f.addEventListener('input', () => {
    const rows = [...d.querySelectorAll('[data-row]')];
    rows.forEach(r => { $('[data-price]', r).required = rows.length === 1 || !!$('[data-label]', r).value; });
  });
  $('[data-close]', d).onclick = () => d.close();
  d.onclose = () => d.remove();
  submit(f, async () => {
    const variants = [...d.querySelectorAll('[data-row]')].map(r => ({ label: $('[data-label]', r).value, price: $('[data-price]', r).value })).filter(v => v.label || v.price);
    const body = { name: f.name.value, category: f.category.value, description: f.description.value, diet: f.diet.value, leadHours: f.leadHours.value, allowNote: f.allowNote.checked, variants };
    const photo = f.photo.files[0] && await shrink(f.photo.files[0]);
    const { id } = i ? await api('PUT', `/api/items/${i.id}`, body) : await api('POST', '/api/items', body);
    // If the photo upload fails and they retry, this must update the item, not add it twice.
    i = { ...i, id };
    if (photo) await api('POST', `/api/items/${id}/photo`, { data: photo });
    await reload();
    d.close();
    if (tab === 'menu') drawMenu();
    toast('Saved');
  });
  d.showModal();
  if (newCategory) { f.category.focus(); f.category.placeholder = 'Name of the new category'; }
}

async function shrink(file, size = 800) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error('That photo could not be opened. Try a JPG or PNG.'); }
  const k = Math.min(1, size / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

// ---------- whole menu at once ----------
function importMenu() {
  const d = document.createElement('dialog');
  d.style.width = 'min(860px, 96vw)';
  d.innerHTML = `<form class="stack"><h2>Add whole menu</h2>
    <label>Photos of your menu <small>(up to 6, taken straight on and in good light)</small><input type="file" name="photos" accept="image/*" multiple></label>
    <p class="soft center">or</p>
    <label>Paste or type your menu<textarea name="text" rows="9" placeholder="Pastries&#10;Pineapple Pastry 60&#10;&#10;Cakes&#10;Chocolate Truffle - 500 g 450, 1 kg 850"></textarea></label>
    <p class="soft">Put each category and each item on its own line. You can check everything before it is saved.</p>
    <p class="note" id="progress" role="status" hidden></p><p class="error" role="alert" hidden></p>
    <div class="row"><button class="primary grow">Continue</button><button type="button" data-close>Cancel</button></div></form>`;
  document.body.append(d);
  const f = $('form', d), progress = $('#progress', d);
  $('[data-close]', d).onclick = () => d.close();
  d.onclose = () => d.remove();
  submit(f, async () => {
    const photos = [...f.photos.files], found = parseMenu(f.text.value), failed = [];
    if (!photos.length && !found.length) throw new Error('Choose a photo, or type at least one item with its price.');
    if (photos.length > 6) throw new Error('Choose up to 6 photos at a time.');
    for (const [n, p] of photos.entries()) {
      progress.hidden = false;
      progress.textContent = `Reading photo ${n + 1} of ${photos.length}. This can take a minute.`;
      try { found.push(...(await api('POST', '/api/import/photo', { data: await shrink(p, 2200) }, 200000)).items); }
      catch (e) { failed.push(`Photo ${n + 1}: ${e.message}`); }
    }
    progress.hidden = true;
    if (!found.length) throw new Error(failed[0] || 'No menu items were found in that photo.');
    if (d.open) reviewMenu(d, found, failed, photos.length > 0);
  });
  d.showModal();
}

function reviewMenu(d, items, failed, fromPhoto) {
  const known = new Set(menu.map(i => i.name.toLowerCase()));
  d.innerHTML = `<form class="stack"><h2>Check your menu</h2>
    <p>${fromPhoto ? '<b>Compare every price with your menu.</b> Photos can be misread.' : 'Check the names and prices.'} Untick anything you don't want.</p>
    ${failed.map(m => `<p class="note warn">${esc(m)}</p>`).join('')}
    <div><table class="review"><thead><tr><th>Add</th><th>Item</th><th>Category</th><th>Prices</th><th>Egg</th></tr></thead><tbody>${items.map(i => {
      const dup = known.has(i.name.toLowerCase());
      return `<tr><td><input type="checkbox" aria-label="Add ${esc(i.name)}" ${dup ? '' : 'checked'}></td>
        <td><input data-f="name" aria-label="Item" maxlength="80" value="${esc(i.name)}">${dup ? '<small class="soft">Already in your menu</small>' : ''}</td>
        <td><input data-f="category" aria-label="Category" maxlength="40" value="${esc(i.category)}"></td>
        <td><input data-f="prices" aria-label="Prices" value="${esc(showPrices(i.variants))}" placeholder="500 g 450, 1 kg 850"></td>
        <td><select data-f="diet" aria-label="Egg" style="width:auto"><option value="">-</option><option value="eggless" ${i.diet === 'eggless' ? 'selected' : ''}>Eggless</option><option value="egg" ${i.diet === 'egg' ? 'selected' : ''}>Egg</option></select></td></tr>`;
    }).join('')}</tbody></table></div>
    <p class="soft">If a cake takes hours to make, or can have a message on it, tap Edit on that item after saving.</p>
    <p class="error" role="alert" hidden></p>
    <div class="row"><button class="primary grow">Save to menu</button><button type="button" data-close>Cancel</button></div></form>`;
  const rows = [...d.querySelectorAll('tbody tr')];
  const read = r => parsePrices($('[data-f=prices]', r).value);
  const mark = r => { const bad = $('[type=checkbox]', r).checked && !read(r)?.length; $('[data-f=prices]', r).style.borderColor = bad ? 'var(--bad)' : ''; return bad; };
  rows.forEach(r => { mark(r); r.oninput = () => mark(r); });
  $('[data-close]', d).onclick = () => d.close();
  submit($('form', d), async () => {
    const bad = rows.find(mark);
    if (bad) { $('[data-f=prices]', bad).focus(); throw new Error(`Check the price for ${$('[data-f=name]', bad).value}. Write it like 60, or 500 g 450, 1 kg 850.`); }
    const list = rows.map((r, n) => ({ r, i: items[n] })).filter(x => $('[type=checkbox]', x.r).checked).map(({ r, i }) => ({
      name: $('[data-f=name]', r).value, category: $('[data-f=category]', r).value, diet: $('[data-f=diet]', r).value, description: i.description, variants: read(r),
    }));
    if (!list.length) throw new Error('Tick at least one item.');
    const { added } = await api('POST', '/api/import', { items: list });
    await reload();
    d.close();
    if (tab === 'menu') drawMenu();
    toast(`${added} item${added > 1 ? 's' : ''} added`);
  });
}

// ---------- QR ----------
// Which QR to print: the whole shop, one table, or every table; and full-page posters or four on a page for table stands.
const qr = { pick: 'shop', size: 'big' };
const posterOf = t => `<div class="poster ${shop.look === 'classic' ? 'classic' : ''}"><div><h2>${shop.logo ? `<img class="plogo" src="${esc(shop.logo)}" alt="${esc(shop.name)}">` : esc(shop.name)}</h2>${t ? `<p class="tableno">${/^\d+$/.test(tableName(shop, t)) ? 'TABLE NO. ' : 'TABLE '}${esc(tableName(shop, t))}</p>` : ''}<p class="scan">SCAN TO ORDER</p><img class="code" src="/api/qr${t ? `?t=${t}` : ''}" alt="QR code for ${t ? `table ${t}` : 'your menu'}">
      <p class="how">Open your phone camera and point it here</p><p>${shop.payMode === 'now' ? 'Choose your food and pay by UPI.' : shop.payMode === 'later' ? 'Choose your food. Pay when you are done.' : 'Choose your food. Pay now or at the end.'} No app needed.</p><p class="by">Ordering by <img class="logo" src="/logo.svg" alt="Billit"></p></div></div>`;
function posters() {
  const n = shop.tables, pick = n ? qr.pick : 'shop';
  const list = pick === 'all' ? Array.from({ length: n }, (_, i) => i + 1) : pick === 'shop' || Number(pick) > n ? [null] : [Number(pick)];
  const per = qr.size === 'small' && list.length > 1 ? 4 : 1, pages = [];
  for (let i = 0; i < list.length; i += per) pages.push(list.slice(i, i + per));
  return `<div class="posters ${per > 1 ? 'small' : ''} ${list.length > 1 ? 'many' : ''}">${pages.map(p => `<div class="qpage">${p.map(posterOf).join('')}</div>`).join('')}</div>`;
}
function drawQr() {
  const host = new URL(links.shopUrl).hostname;
  const temporary = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|trycloudflare\.com$|ngrok/.test(host);
  $('#main').innerHTML = `<div class="stack">
    ${temporary ? '<p class="note warn noprint"><b>Test QR only. Do not print this one.</b> Billit is running on a temporary address, so this QR will stop working. Print it after Billit has its permanent web address.</p>' : ''}
    ${shop.upiId || shop.gateway || shop.payMode !== 'now' ? '' : '<p class="note noprint">You have not added a UPI ID, so customers cannot order yet. Add it in the Shop tab.</p>'}
    ${shop.tables && shop.extras ? `<div class="card stack noprint"><div class="row"><label class="grow">QR to print<select id="qrpick">
        <option value="shop">One QR for the whole shop (customers type their table number)</option>
        <option value="all">Every table (${shop.tables}), each with its ${shop.tableNames.length ? 'name' : 'number'}</option>
        ${Array.from({ length: shop.tables }, (_, i) => `<option value="${i + 1}">Table ${esc(tableName(shop, i + 1))} only</option>`).join('')}</select></label>
        <label class="grow">Size<select id="qrsize"><option value="big">Full page</option><option value="small">4 on a page, for table stands</option></select></label></div>
        <p class="soft">A table's QR shows its number and fills it in for the customer, so nobody has to type it.</p></div>` : ''}
    <div id="posters">${posters()}</div>
    <div class="row noprint"><button class="primary grow" data-act="print">Print</button><a class="btn grow" href="${esc(links.shopUrl)}" target="_blank">Open customer page</a></div>
    <div class="card noprint"><h3>Token screen</h3><p class="soft">Open this on a TV or spare phone so customers can see which orders are ready.</p><p class="pre"><a href="${esc(links.boardUrl)}" target="_blank">${esc(links.boardUrl)}</a></p></div></div>`;
  if ($('#qrpick')) {
    $('#qrpick').value = qr.pick; $('#qrsize').value = qr.size;
    $('#qrpick').onchange = $('#qrsize').onchange = () => { qr.pick = $('#qrpick').value; qr.size = $('#qrsize').value; $('#posters').innerHTML = posters(); };
  }
}

// ---------- reports ----------
let reportAsk = 0;
async function drawReports() {
  const main = $('#main'), ask = ++reportAsk;      // a slow, older reply must not replace a newer one
  let r;
  try { r = await api('GET', `/api/reports?span=${report.span}&day=${report.day}`); }
  catch (e) { if (ask === reportAsk) main.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  if (tab !== 'reports' || ask !== reportAsk) return;
  const clock = h => new Date(2000, 0, 1, h).toLocaleTimeString('en-IN', { hour: 'numeric' });
  const table = (title, rows) => `<div class="card"><h3>${title}</h3>${rows.length ? `<table>${rows.map(x => `<tr><td>${x[0]}</td><td class="r num">${x[1]}</td><td class="r num">${x[2]}</td></tr>`).join('')}</table>` : '<p class="soft">No sales yet.</p>'}</div>`;
  const list = l => l.slice(0, 10).map(x => [esc(x.name), `${x.qty} sold`, money(x.total)]);
  const busy = r.hours.map((n, h) => [n, h]).filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, 5);
  main.innerHTML = `<div class="stack"><h1>How business is going</h1>
    <div class="row">${[[1, 'Day'], [7, '7 days'], [30, '30 days']].map(([s, l]) => `<button data-span="${s}" class="${s === report.span ? 'primary' : ''}">${l}</button>`).join('')}
      <label class="grow">Up to<input type="date" id="day" value="${r.day}"></label></div>
    ${r.unbilled.bills ? `<p class="note warn">${money(r.unbilled.total)} is on ${r.unbilled.bills} open bill${r.unbilled.bills > 1 ? 's' : ''} right now. It counts as a sale when you mark the bill paid.</p>` : ''}
    ${r.tips.length ? `<div class="note">${r.tips.map(t => `<p>${esc(t)}</p>`).join('')}</div>` : '<p class="soft">Tips appear here after 5 orders.</p>'}
    <div class="stats">${[['Sales', money(r.total)], ['Orders', r.orders], ['Average bill', money(Math.round(r.average / 100) * 100)], ['New customers', r.customers.fresh], ['Returning', r.customers.returning], ['Refunds', money(r.refunds.total)]]
      .map(([k, v]) => `<div class="card"><span class="soft">${k}</span><b class="num">${v}</b></div>`).join('')}</div>
    <div id="forecast"></div>
    ${table('Top items', list(r.topItems))}${table('Categories', list(r.categories))}
    ${table('Busiest hours', busy.map(([n, h]) => [`${clock(h)} to ${clock((h + 1) % 24)}`, '', `${n} order${n > 1 ? 's' : ''}`]))}
    ${table('Paid by', [['UPI', '', money(r.pay.upi)], ['Cash', '', money(r.pay.cash)], ...(r.pay.own ? [['At your counter', '', money(r.pay.own)]] : [])])}
    <p class="soft">Sales count orders you marked as paid. Customer numbers cover QR orders only and are counted by phone browser, so they are approximate.</p></div>`;
  $('#day').onchange = e => { report.day = e.target.value; drawReports(); };
  drawForecast();
}

// ---------- sales forecast ----------
let guessed = null;      // kept for a few minutes, so changing the report's dates doesn't ask again
async function drawForecast() {
  const show = () => { const box = $('#forecast'); if (box && guessed) box.innerHTML = forecastCard(guessed.data); };
  if (guessed && Date.now() - guessed.at < 5 * 60_000) return show();
  try { guessed = { at: Date.now(), data: await api('GET', '/api/forecast') }; } catch { return; }      // the report works without it
  show();
}
const dayName = (day, opts) => new Date(day + 'T12:00:00+05:30').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', ...opts });
const near = p => { const step = p >= 1_000_000 ? 10_000 : 1000; return money(Math.round(p / step) * step); };      // a guess to the paisa would look exact
const between = d => `${near(d.low)} to ${near(d.high)}`;
function forecastCard(f) {
  const card = html => `<div class="card stack"><h2>Sales forecast</h2>${html}</div>`;
  if (f.state === 'off') return '';
  if (f.state === 'error') return card('<p class="soft">The forecast is not available right now. Please look again later.</p>');
  if (f.state === 'collecting') return card(`<p><b>${f.have} of ${f.need} days collected.</b></p><progress max="${f.need}" value="${f.have}" aria-label="Days of sales collected"></progress>
    <p class="soft">Billit is learning how your shop sells. After ${f.need} days with sales you will see what to expect for the next 7 days. Enter every order, also cash and walk-ins, or the forecast will be too low.</p>`);
  if (f.state === 'quiet') return card('<p class="soft">There were no sales in the last 10 days, so next week cannot be forecast. It comes back when you take orders again.</p>');
  if (f.state === 'learning') return card('<p><b>Still learning your sales.</b></p><p class="soft">We test the forecast on your past days every night. It is not accurate enough to show you yet.</p>');
  const [today, next] = f.days, best = f.days.reduce((a, b) => (b.mid > a.mid ? b : a)), top = Math.max(...f.past.map(d => d.total), ...f.days.map(d => d.high)) || 1;
  const pc = v => (v / top * 100).toFixed(1), full = { weekday: 'short', day: 'numeric', month: 'short' };
  const say = d => (d.shut ? 'Usually closed' : between(d));
  const bar = (d, i) => {
    const old = d.total !== undefined, text = `${dayName(d.day, full)}: ${old ? (d.total ? money(d.total) : 'no sales') : say(d).toLowerCase() === 'usually closed' ? 'usually closed' : `forecast ${say(d)}`}`;
    return `<button type="button" class="fbar ${old ? '' : 'next'}" data-fbar="${esc(text)}" aria-label="${esc(text)}" title="${esc(text)}"><i style="height:${pc(old ? d.total : d.mid)}%"></i>${old || d.shut ? '' : `<s style="bottom:${pc(d.low)}%;height:${pc(d.high - d.low)}%"></s>`}</button>`;
  };
  return card(`<div class="stats"><div><span class="soft">Today</span><b class="num small">${say(today)}</b></div><div><span class="soft">Tomorrow</span><b class="num small">${say(next)}</b></div>
      <div><span class="soft">Next 7 days</span><b class="num small">${between(f.week)}</b></div></div>
    <p>Your best day should be <b>${dayName(best.day, { weekday: 'long' })}</b>, with about ${best.orders} orders.</p>
    <figure class="fchart"><figcaption class="soft"><span class="key"></span>Sales, last 4 weeks <span class="key next"></span>Forecast, with its range</figcaption>
      <div class="ftop soft num">${near(top)}</div><div class="fbars">${f.past.map(bar).join('')}${f.days.map(bar).join('')}</div>
      <div class="row between soft"><span>${dayName(f.past[0].day, { day: 'numeric', month: 'short' })}</span><span>${dayName(f.days.at(-1).day, { day: 'numeric', month: 'short' })}</span></div>
      <p class="soft center" id="fsay" aria-live="polite">Tap a bar to see its day.</p></figure>
    <table><tr class="soft"><td>Day</td><td class="r">Sales</td><td class="r">Orders</td></tr>${f.days.map(d => `<tr><td>${dayName(d.day, full)}${d.special ? ` <span class="tag warn">${esc(d.special)}</span>` : ''}</td><td class="r num" style="white-space:nowrap">${say(d)}</td><td class="r num">${d.shut ? '' : d.orders}</td></tr>`).join('')}</table>
    ${f.days.some(d => d.special) ? '<p class="note warn">Sales can be very different on a festival or holiday. The forecast does not know about them yet.</p>' : ''}
    ${f.last ? `<p>A week ago we expected ${near(f.last.guess)} for these 7 days. You sold <b>${money(f.last.happened)}</b>.</p>` : ''}
    <details><summary>Last 4 weeks as a list</summary><table>${f.past.map(d => `<tr><td>${dayName(d.day, full)}</td><td class="r num">${d.total ? money(d.total) : 'No sales'}</td></tr>`).join('')}</table></details>
    <p class="soft">${shop.demo ? '<b>Sample data.</b> ' : ''}An estimate from the orders in Billit. When tested on your own past weeks it was ${f.off}% off in a typical week. Please don't use it alone for big decisions.</p>`);
}
document.addEventListener('click', e => { const b = e.target.closest?.('[data-fbar]'); if (b) $('#fsay').textContent = b.dataset.fbar; });
document.addEventListener('pointerover', e => { const b = e.target.closest?.('[data-fbar]'); if (b) $('#fsay').textContent = b.dataset.fbar; });

// ---------- shop settings ----------
const gatewayCard = s => `<form id="gateway" class="card stack"><h2>Automatic payment check</h2>${s.gateway
  ? `<p><span class="tag ${s.gateway.error ? 'bad' : s.gateway.test ? 'warn' : 'ok'}">${s.gateway.error ? 'Keys refused' : s.gateway.test ? 'Connected, test mode' : 'Connected'}</span></p>
    <p>Razorpay confirms each payment, and paid orders go straight to your queue. The money goes to your own Razorpay account. To return money, refund it in your Razorpay dashboard.</p>
    <p class="soft pre">Key ID: ${esc(s.gateway.key)}</p>
    <details id="hook"><summary>Make it faster with a webhook (optional)</summary><p class="soft">In Razorpay, open Account &amp; Settings, Webhooks, Add New Webhook. Paste these two, then tick <b>payment.captured</b> and <b>order.paid</b>.</p>
      <p class="pre">URL: <b id="hookurl">…</b></p><p class="pre">Secret: <b id="hooksecret">…</b></p></details>
    <label>Your Billit password<input name="password" type="password" required autocomplete="current-password"></label>
    <p class="error" role="alert" hidden></p><button class="primary">Disconnect Razorpay</button>`
  : `<p>Connect your own Razorpay account and you never have to check a payment by hand. Orders reach your queue only after Razorpay confirms the money.</p>
    <p class="soft">Razorpay charges a fee on each payment. In Razorpay, open Account &amp; Settings, API Keys, Generate Key, then paste both here.</p>
    <label>Key ID<input name="keyId" required maxlength="60" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="rzp_live_..."></label>
    <label>Key Secret<input name="keySecret" type="password" required maxlength="100" autocomplete="off"></label>
    <label>Your Billit password<input name="password" type="password" required autocomplete="current-password"></label>
    <p class="error" role="alert" hidden></p><button class="primary">Connect Razorpay</button>`}</form>`;
// How customers see the menu: the bright Billit look, or classic cream and gold. Either can show the shop's own logo.
const lookCard = s => `<form id="look" class="card stack"><h2>How your menu looks</h2>
    <div class="choice">${[['bright', 'Bright', 'Colourful, with drawings of the food'], ['classic', 'Classic', 'Cream and gold, a list like a printed menu']].map(([k, t, d]) => `<label><input type="radio" name="look" value="${k}" ${s.look === k ? 'checked' : ''}><span><b>${t}</b><br><small>${d}</small></span></label>`).join('')}</div>
    <div class="row">${s.logo ? `<img class="shoplogo" src="${esc(s.logo)}" alt="Your logo">` : '<p class="soft grow">No logo. Customers see your shop name.</p>'}
      <label class="btn">${s.logo ? 'Change logo' : 'Add logo'}<input type="file" name="logo" accept="image/png,image/jpeg" hidden></label>${s.logo ? '<button type="button" class="plain danger" data-act="nologo">Remove logo</button>' : ''}</div>
    <p class="soft">A PNG with a see-through background looks best.</p>
    <p class="error" role="alert" hidden></p><div class="row"><button class="primary grow">Save look</button><a class="btn grow" href="${esc(links.shopUrl)}" target="_blank">See my menu</a></div></form>`;
async function logoData(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error('That logo could not be opened. Try a PNG or JPG.'); }
  const png = file.type === 'image/png', k = Math.min(1, 600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  const g = c.getContext('2d');
  if (!png) { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.88);
}

// What the owner can switch off on their screens. Switching something off only hides it: nothing stops working.
const PARTS = [
  ['razorpay', 'Razorpay', s => (s.gateway ? 'Automatic payment check. Connected, and it keeps working while hidden.' : 'Automatic payment check, in this tab.')],
  ['gst', 'GST and FSSAI', s => (s.gstMode !== 'none' ? 'GST on bills. Your GST stays on while hidden.' : 'GST and licence number on bills.')],
  ['look', 'Menu look and logo', () => 'How customers see your menu.'],
  ['staff', 'Staff logins', () => 'Add and remove staff, in this tab.'],
  ['printer', 'Bill printer', () => 'Printer settings, in this tab. Print buttons stay.'],
  ['reports', 'Reports', () => 'Sales and top items tab.'],
  ['advance', 'Advance orders', () => 'Orders for another day. Still shown when there are some.'],
  ['unpaid', 'Not paid', () => 'Orders customers did not pay for.'],
  ['kitchen', 'Kitchen screen', () => 'A list of food to make, for a kitchen screen.'],
];
const partsCard = s => `<div class="card stack" id="parts"><div><h2>Show on my screen</h2><p class="soft">Switch off what your shop does not use. You can switch it back on any time. Order lists change for your staff too.</p></div>
  <ul class="parts">${PARTS.map(([k, t, d]) => `<li><label class="toggle"><span><b>${t}</b><small>${d(s)}</small></span><input type="checkbox" role="switch" data-part="${k}" ${hid(k) ? '' : 'checked'}></label></li>`).join('')}</ul></div>`;

// Staff log in on their own phones, so the owner never has to share their password.
const staffCard = () => `<div class="card stack" id="staff"><div><h2>Staff logins</h2><p class="soft">Each staff member logs in on their own phone with their own mobile number. They can accept orders, run bills, add counter orders and mark items sold out. They cannot change prices or settings, see reports, or mark refunds.</p></div>
    <div id="stafflist" aria-live="polite"><p class="soft">Loading…</p></div>
    <details id="addbox"><summary class="btn">Add a staff member</summary><form id="addstaff" class="stack" style="margin-top:12px">
      <label>Their name<input name="name" required maxlength="40" autocomplete="off"></label>
      <label>Their mobile number <small>(they log in with it)</small><input name="phone" type="tel" inputmode="numeric" required maxlength="15" autocomplete="off"></label>
      <label>Password for them <small>(at least 8 characters. Tell them, and they can change it)</small><input name="password" required minlength="8" maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <label>Your own password <small>(to confirm it is you)</small><input name="ownerPassword" type="password" required autocomplete="current-password"></label>
      <p class="error" role="alert" hidden></p><div class="row"><button class="primary grow">Add staff member</button><button type="button" data-act="closeadd">Cancel</button></div></form></details></div>`;
let staffList = [], staffAsk = 0;
function drawStaff() {
  const box = $('#stafflist');
  if (!box) return;
  box.innerHTML = staffList.length ? `<ul class="staffl">${staffList.map(m => `<li><div class="grow"><b>${esc(m.name)}</b> <span class="soft num">${esc(m.phone)}</span><br>
      <small class="soft">${m.phones ? `Logged in on ${m.phones} phone${m.phones > 1 ? 's' : ''}` : 'Not logged in'}</small></div>
      <div class="row"><button class="plain" data-staffpw="${m.id}">New password</button><button class="plain danger" data-staffdel="${m.id}">Remove</button></div></li>`).join('')}</ul>`
    : '<p class="soft">No staff yet. Only you can log in.</p>';
}
async function loadStaff() {
  const ask = ++staffAsk;
  try { const list = await api('GET', '/api/staff'); if (ask === staffAsk) { staffList = list; drawStaff(); } }
  catch (e) { if (ask === staffAsk && $('#stafflist')) $('#stafflist').innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}
function staffPassword(m) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form class="stack"><h2>New password for ${esc(m.name)}</h2><label>New password <small>(at least 8 characters)</small><input name="password" required minlength="8" maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
    <p class="soft">${esc(m.name)} is logged out on every phone and logs in again with this password.</p><p class="error" role="alert" hidden></p>
    <div class="row"><button class="primary grow">Save</button><button type="button" data-close>Cancel</button></div></form>`;
  document.body.append(d);
  const f = $('form', d);
  $('[data-close]', d).onclick = () => d.close();
  d.onclose = () => d.remove();
  submit(f, async () => {
    staffList = await api('POST', `/api/staff/${m.id}/password`, { password: f.password.value });
    staffAsk++;
    drawStaff();
    d.close();
    toast(`New password saved for ${m.name}`);
  });
  d.showModal();
}

// Everything that matters for safety, so the owner notices a stranger logging in or a sale taken off the books.
const DID = {
  registered: 'Shop registered', logged_in: 'Logged in', password_changed: 'Password changed', password_reset: 'Password reset by the Billit team',
  upi_changed: 'UPI ID changed', phone_changed: 'Mobile number changed', gateway_connected: 'Razorpay connected', gateway_removed: 'Razorpay disconnected',
  refunded: 'Order refunded', plan_paid: 'Billit plan paid', plan_extended: 'Months added by the Billit team', blocked: 'Shop blocked', unblocked: 'Shop unblocked',
  staff_added: 'Staff added', staff_removed: 'Staff removed', staff_password_reset: 'New password for staff', bill_cancelled: 'Bill cancelled',
  bill_reopened: 'Bill opened again', sale_undone: 'Sale undone', removed_from_bill: 'Removed from a bill', tickets_reprinted: 'Tickets printed again',
};
const WATCH = ['upi_changed', 'phone_changed', 'password_reset', 'sale_undone', 'removed_from_bill', 'bill_cancelled', 'gateway_removed'];
const activityCard = () => `<details class="card" id="activity"><summary><h2 style="display:inline">Recent activity</h2></summary>
  <p class="soft">Logins, password and UPI changes, staff changes, and sales taken off the books. If you see something you did not do, change your password at once.</p><div id="actlist"><p class="soft">Loading…</p></div></details>`;
async function loadActivity() {
  const box = $('#actlist');
  try {
    const rows = await api('GET', '/api/activity');
    if (!box.isConnected) return;
    box.innerHTML = rows.length ? `<ul class="acts">${rows.map(r => `<li><span class="soft num">${when(r.at)}</span><span><b class="${WATCH.includes(r.action) || /new phone/.test(r.detail) ? 'tag warn' : ''}">${esc(DID[r.action] || r.action)}</b> ${esc(r.detail)}</span></li>`).join('')}</ul>`
      : '<p class="soft">Nothing yet.</p>';
  } catch (e) { if (box.isConnected) box.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}

// ---------- bill printer ----------
// Printing first gives the bill its number (the next one for this shop), so even the first print shows it.
async function printBillOf(pid) {
  await api('POST', `/api/print/bill/${pid}`, {});
  const waiting = printBill(await api('GET', `/api/b/${pid}`));
  if (waiting) toast(`${waiting} order${waiting > 1 ? 's' : ''} waiting to be accepted ${waiting > 1 ? 'are' : 'is'} not on the printed bill.`);
}
// What the kitchen makes: every line except categories the owner keeps out of the kitchen, like drinks and desserts.
const forKitchen = o => o.lines.filter(l => !shop.kitchenSkip.includes(l.category));
// What the counter hands out itself: the rest, like drinks and desserts. They print on the counter's printer.
const forCounter = o => o.lines.filter(l => shop.kitchenSkip.includes(l.category));
const LINES = { kitchen: forKitchen, counter: forCounter };
// On the phone or computer by the kitchen printer, a ticket prints for each order as soon as it is being made:
// paid, accepted onto a table's bill, or entered at the counter. Each order prints once on this device.
const KOT = { kitchen: 'billit-kot-printed', counter: 'billit-cot-printed' };
// Each entry is { t: when, s: the order's reprint count when it printed }. Older entries were just the time.
const printedKot = (kind = 'kitchen') => {
  let v; try { v = JSON.parse(localStorage.getItem(KOT[kind])) || {}; } catch { v = {}; }
  return Object.fromEntries(Object.entries(v).map(([pid, e]) => [pid, typeof e === 'number' ? { t: e, s: 0 } : { t: Number(e?.t) || 0, s: Number(e?.s) || 0 }]));
};
function markKot(list, kind = 'kitchen') {
  const now = Date.now(), seen = Object.fromEntries(Object.entries(printedKot(kind)).filter(([, e]) => e.t > now - 3 * 86400e3));
  for (const o of list) seen[o.pid] = { t: now, s: Math.max(o.kotSeq || 0, seen[o.pid]?.s || 0) };
  try { localStorage.setItem(KOT[kind], JSON.stringify(seen)); } catch { /* storage full or blocked: tickets may print again */ }
}
const cooking = () => (orders?.active || []).filter(o => ['paid', 'open'].includes(o.status) && !(o.pickupAt >= orders.tomorrow));
// Orders still being made, including ones whose timer has run out, for "print the tickets again".
const making = () => [...(orders?.active || []), ...(orders?.done || [])].filter(o => ['paid', 'open'].includes(o.status));
const ticketLabel = o => {
  const k = forKitchen(o).length, c = forCounter(o).length;
  return k && c ? 'Print kitchen & counter tickets' : c ? 'Print counter ticket' : 'Print kitchen ticket';
};
// The kitchen's device prints the kitchen food; the counter's device prints the drinks and desserts. One device can do both.
function kitchenTickets() {
  const p = printer();
  if (!orders || !(p.kitchen || p.counter)) return;
  const tickets = [];
  for (const kind of ['kitchen', 'counter']) {
    if (!p[kind] || !shop.extras) continue;
    const seen = printedKot(kind);
    const fresh = cooking().filter(o => !seen[o.pid] && (o.pickupAt || o.createdAt > Date.now() + skew - 6 * 3600e3));
    // Asked to print again (on any phone or computer): the count went up since this device last printed it.
    const again = making().filter(o => !fresh.includes(o) && (o.kotSeq || 0) > (seen[o.pid]?.s ?? 0));
    markKot([...fresh, ...again], kind);      // before printing, so the next refresh can't print them twice
    for (const [list, re] of [[fresh, false], [again, true]]) {
      tickets.push(...list.map(o => ({ order: o, lines: LINES[kind](o), kind, again: re })).filter(t => t.lines.length));
    }
  }
  if (tickets.length) printKitchen(tickets, false, shop);
}

// Set on each phone or computer, since only the one at the counter has the printer.
const printerCard = () => { const p = printer(); return `<div class="card stack" id="printer"><div><h2>Bill printer</h2>
  <p class="soft">Print bills on a receipt printer connected to this phone or computer. Choose the printer once in the print window, and the browser remembers it.</p></div>
  <label>Paper width<select data-printer="width"><option value="80" ${p.width === 80 ? 'selected' : ''}>80 mm (3 inch), most counter printers</option><option value="58" ${p.width === 58 ? 'selected' : ''}>58 mm (2 inch), small and Bluetooth printers</option><option value="210" ${p.width === 210 ? 'selected' : ''}>A4, an ordinary office printer</option></select></label>
  <label class="toggle"><span><b>Print the bill when it is paid</b><small>Only on this phone or computer</small></span><input type="checkbox" role="switch" data-printer="auto" ${p.auto ? 'checked' : ''}></label>
  ${shop.extras ? `<label class="toggle"><span><b>Print kitchen tickets for new orders</b><small>The kitchen's food, as soon as an order is accepted. Turn on only on the device connected to the <b>Kitchen 1</b> printer</small></span><input type="checkbox" role="switch" data-printer="kitchen" ${p.kitchen ? 'checked' : ''}></label>
  <label class="toggle"><span><b>Print counter tickets for new orders</b><small>Only the items kept out of the kitchen, like drinks and desserts. Turn on only on the device connected to the <b>Bill printer</b></small></span><input type="checkbox" role="switch" data-printer="counter" ${p.counter ? 'checked' : ''}></label>
  <p class="soft">In the print window, choose <b>Kitchen 1</b> on the kitchen's device and <b>Bill printer</b> on the counter's. Each device remembers its own.</p>` : ''}
  <p class="soft">To print without pressing Print each time, use Chrome on a computer started with kiosk printing. Ask the Billit team to set it up.</p>
  <button data-act="testprint">Print a test bill</button>
  <details><summary>How to connect a printer</summary><ul class="soft">
    <li><b>Computer:</b> connect the printer by USB or Wi-Fi and install its driver. In the print window, choose the printer, then under More settings: Paper size: the printer's <b>roll</b> size, the longest one for your roll's width, such as <b>80 x 3275 mm</b> (not one marked [Margin]); Margins <b>None</b>; Scale <b>Default</b>. The preview shows a long strip, but the printer prints only the bill and cuts after it. Chrome remembers these for next time.</li>
    <li><b>Android phone or tablet:</b> pair the Bluetooth printer, and install a print service app for it from the Play Store, such as the printer maker's app or RawBT. It then appears in the print window.</li>
    <li>Print a test bill. If it comes out too wide or too narrow, change the paper width here.</li></ul></details></div>`; };

// The owner chooses which categories the kitchen makes. Saved for the whole shop, so every kitchen screen and printer agrees.
const kitchenCard = () => { const cats = [...new Set(menu.map(i => i.category))]; return `<div class="card stack" id="kitchencats"><div><h2>Kitchen tickets</h2>
  <p class="soft">Switch off what is not made in the kitchen, like drinks and desserts. Those stay on the bill but are left off kitchen tickets and the kitchen screen.</p></div>
  ${cats.length ? `<ul class="parts">${cats.map((c, n) => `<li><label class="toggle"><span><b>${esc(c)}</b><small>${shop.kitchenSkip.includes(c) ? 'Made outside the kitchen' : 'Goes to the kitchen'}</small></span><input type="checkbox" role="switch" data-kitchencat="${n}" ${shop.kitchenSkip.includes(c) ? '' : 'checked'}></label></li>`).join('')}</ul>` : '<p class="soft">Add your menu first.</p>'}</div>`; };
let kitchenBusy = false;
async function saveKitchen(box) {
  if (kitchenBusy) { box.checked = !box.checked; return; }
  kitchenBusy = true;
  const cats = [...new Set(menu.map(i => i.category))], all = [...document.querySelectorAll('[data-kitchencat]')];
  all.forEach(x => { x.disabled = true; });
  try {
    ({ kitchenSkip: shop.kitchenSkip } = await api('PUT', '/api/shop/kitchen', { skip: all.filter(x => !x.checked).map(x => cats[Number(x.dataset.kitchencat)]).filter(c => c !== undefined) }));
    box.closest('label').querySelector('small').textContent = box.checked ? 'Goes to the kitchen' : 'Made outside the kitchen';
  } catch (e) { box.checked = !box.checked; toast(e.message); }
  finally { kitchenBusy = false; document.querySelectorAll('[data-kitchencat]').forEach(x => { x.disabled = false; }); }
}

// A staff member's own page: alerts on their phone, their password, and logging out.
function drawAccount() {
  $('#main').innerHTML = `<div class="stack"><div class="card stack"><h2>${esc(me.name)}</h2><p>Staff at <b>${esc(shop.name)}</b>. You can accept orders, run bills, add counter orders and mark items sold out. For anything else, ask the shop owner.</p></div>
    ${alertCard()}
    ${hid('printer') ? '' : printerCard()}
    <form id="pw" class="card stack"><h2>Change your password</h2><label>Current password<input type="password" name="current" required autocomplete="current-password"></label>
      <label>New password<input type="password" name="next" required minlength="8" autocomplete="new-password"></label><p class="error" role="alert" hidden></p><button class="primary">Change password</button></form>
    <button data-act="logout">Log out</button></div>`;
  submit($('#pw'), async p => { await api('POST', '/api/password', Object.fromEntries(new FormData(p))); p.reset(); toast('Password changed'); });
}

// Table names typed as "G1-G5, C1-C5, U8" become G1…G5, C1…C5, U8; and back again for showing.
function namesFrom(text) {
  const out = [];
  for (const bit of text.toUpperCase().split(/[,;\s]+/).filter(Boolean)) {
    const m = /^([A-Z]*)(\d+)-\1?(\d+)$/.exec(bit);
    if (m && Number(m[3]) >= Number(m[2]) && Number(m[3]) - Number(m[2]) < 200) for (let i = Number(m[2]); i <= Number(m[3]) && out.length <= 200; i++) out.push(m[1] + i);
    else out.push(bit);
  }
  return out;
}
function rangesOf(names) {
  const out = [];
  for (let i = 0; i < names.length;) {
    const m = /^([A-Z]*)(\d+)$/.exec(names[i]);
    let j = i;
    if (m) while (j + 1 < names.length && names[j + 1] === m[1] + (Number(m[2]) + j + 1 - i)) j++;
    out.push(j > i ? `${names[i]}-${names[j]}` : names[i]); i = j + 1;
  }
  return out.join(', ');
}
function drawShop() {
  const s = shop;
  $('#main').innerHTML = `<div class="stack"><div class="card row between"><div><h2>Your Billit plan</h2><p>${plan.locked ? 'Ended on' : plan.free ? 'Free until' : 'Paid until'} <b>${planDay()}</b>. Then ${money(plan.price)} a month.</p></div><a class="btn" href="/plan">See plan</a></div>${partsCard(s)}<h1>Shop details</h1><form id="details" class="card stack">
      <label>Shop name<input name="name" required maxlength="60" value="${esc(s.name)}"></label>
      <label>Address<input name="address" maxlength="200" value="${esc(s.address)}"></label>
      <div class="row"><label class="grow">Kind of shop<select name="kind">${kindOptions(s.kind)}</select></label>
        <label class="grow">Usual time for an order <small>(minutes)</small><input name="prepMin" type="number" inputmode="numeric" min="1" max="240" required value="${s.prepMin}"></label></div>
      <div class="row"><label class="grow">Opens<input type="time" name="opens" required value="${s.opens}"></label><label class="grow">Closes<input type="time" name="closes" required value="${s.closes}"></label></div>
      <label>UPI ID <small>${s.gateway ? '(not used while Razorpay is connected)' : '(customers pay this directly)'}</small><input name="upiId" maxlength="100" autocapitalize="none" value="${esc(s.upiId)}"></label>
      <label>Name on the UPI account <small>(customers check this before paying)</small><input name="upiName" maxlength="60" value="${esc(s.upiName)}"></label>
      <label id="confirm" hidden>Your password <small>(needed to change the UPI ID)</small><input name="password" type="password" autocomplete="current-password"></label>
      <h2 style="margin-top:8px">Payments and bills</h2>
      <label>How customers pay<select name="payMode">${[['now', 'Pay now by UPI (the order reaches you after payment)'], ['later', 'Pay at the counter (orders come straight in, paid at the end)'], ['both', 'Customer chooses']].map(([k, v]) => `<option value="${k}" ${k === s.payMode ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Number of tables <small>(0 if you have none. Write a number on each table. Customers type it, and each table gets one bill)</small><input name="tables" type="number" inputmode="numeric" min="0" max="200" required value="${s.tables}"></label>
      <label ${s.extras ? '' : 'hidden'}>Table names <small>(optional, like G1-G5, C1-C5, U1-U8, O1-O2. Leave empty to number them 1, 2, 3)</small><input name="tableNamesText" maxlength="800" autocapitalize="characters" value="${esc(rangesOf(s.tableNames))}"></label>
      <p id="tabletip" class="note warn" role="status" ${needTables(s.kind, s.payMode, s.tables) ? '' : 'hidden'}>${TABLE_TIP}</p>
      <label ${s.extras ? '' : 'hidden'}>When a table's bill is done<select name="selfPay"><option value="0" ${s.selfPay ? '' : 'selected'}>Staff mark it paid by cash or UPI</option><option value="1" ${s.selfPay ? 'selected' : ''}>We take payment ourselves. Staff just close the bill</option></select></label>
      <div id="gstbox" class="stack" ${hid('gst') ? 'hidden' : ''}><div class="row"><label class="grow">GST on bills<select name="gstMode">${[['none', 'No GST'], ['included', 'Included in my prices'], ['extra', 'Added on top of my prices']].map(([k, v]) => `<option value="${k}" ${k === s.gstMode ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="grow">GST rate<select name="gstRate">${[5, 12, 18].map(r => `<option value="${r}" ${r === s.gstRate ? 'selected' : ''}>${r}%</option>`).join('')}</select></label></div>
      <p class="soft">Most restaurants charge 5% on top. Ask your CA which applies to you.</p>
      <label>GSTIN <small>(needed for GST, printed on bills)</small><input name="gstin" maxlength="20" value="${esc(s.gstin)}"></label>
      <label>FSSAI licence number <small>(optional, printed on bills)</small><input name="fssai" maxlength="20" value="${esc(s.fssai)}"></label></div>
      <p class="error" role="alert" hidden></p><button class="primary">Save</button></form>
    ${hid('look') ? '' : lookCard(s)}
    ${alertCard()}
    ${hid('printer') ? '' : printerCard()}
    ${hid('printer') || !shop.extras ? '' : kitchenCard()}
    ${hid('staff') ? '' : staffCard()}
    ${hid('razorpay') ? '' : gatewayCard(s)}
    ${activityCard()}
    <form id="phoneform" class="card stack"><h2>Login number</h2><p>You log in with <b>${esc(s.phone)}</b>. It is also the contact number on your bills and menu.</p>
      <label>New mobile number<input name="phone" type="tel" inputmode="numeric" required maxlength="15" autocomplete="off"></label>
      <label>Your password<input type="password" name="password" required autocomplete="current-password"></label><p class="error" role="alert" hidden></p><button class="primary">Change number</button></form>
    <form id="pw" class="card stack"><h2>Change password</h2><label>Current password<input type="password" name="current" required autocomplete="current-password"></label>
      <label>New password<input type="password" name="next" required minlength="8" autocomplete="new-password"></label><p class="error" role="alert" hidden></p><button class="primary">Change password</button></form>
    <button data-act="logout">Log out</button></div>`;
  const lf = $('#look');
  if (lf) {
    lf.logo.onchange = async () => {
      const file = lf.logo.files[0];
      if (!file) return;
      try { await api('POST', '/api/shop/logo', { data: await logoData(file) }, 60000); await reload(); drawShop(); toast('Logo saved'); }
      catch (e) { const err = $('.error', lf); err.textContent = e.message; err.hidden = false; }
    };
    submit(lf, async () => { await api('PUT', '/api/shop/look', { look: lf.look.value }); await reload(); drawShop(); toast('Saved. Open your menu to see it.'); });
  }
  if ($('#staff')) {
    drawStaff();      // the last list straight away, then the fresh one
    loadStaff();
    submit($('#addstaff'), async a => {
      const name = a.name.value.trim();
      staffList = await api('POST', '/api/staff', Object.fromEntries(new FormData(a)));
      staffAsk++;
      a.reset();
      $('#addbox').open = false;
      drawStaff();
      toast(`${name} can now log in on their phone`);
    });
  }
  const f = $('#details');
  f.upiId.oninput = () => { $('#confirm').hidden = f.upiId.value.trim() === s.upiId; };
  f.kind.onchange = f.payMode.onchange = f.tables.oninput = () => { $('#tabletip').hidden = !needTables(f.kind.value, f.payMode.value, Number(f.tables.value)); };
  // Named tables set the number of tables.
  f.tableNamesText.oninput = () => { const n = namesFrom(f.tableNamesText.value).length; if (n) { f.tables.value = n; f.tables.oninput(); } f.tables.readOnly = n > 0; };
  f.tableNamesText.oninput();
  submit(f, async () => { await api('PUT', '/api/shop', { ...Object.fromEntries(new FormData(f)), prepMin: Number(f.prepMin.value), tables: Number(f.tables.value), gstRate: Number(f.gstRate.value), selfPay: f.selfPay.value === '1', tableNames: namesFrom(f.tableNamesText.value) }); await reload(); if (tab === 'shop') drawShop(); toast('Saved'); });
  $('#activity').ontoggle = e => { if (e.target.open) loadActivity(); };
  if ($('#gateway')) submit($('#gateway'), async g => {
    const on = !!shop.gateway;
    if (on && !confirm('Disconnect Razorpay? Customers will pay your UPI ID directly, and you will check each payment yourself.')) return;
    await api(on ? 'DELETE' : 'PUT', '/api/gateway', Object.fromEntries(new FormData(g)));
    await reload(); await refresh();
    if (tab === 'shop') drawShop();
    drawAlert();
    toast(on ? 'Razorpay disconnected' : 'Razorpay connected');
  });
  if ($('#hook')) $('#hook').ontoggle = async e => {
    if (!e.target.open) return;
    try { const h = await api('GET', '/api/gateway'); if ($('#hookurl')) { $('#hookurl').textContent = h.url; $('#hooksecret').textContent = h.secret; } } catch (e2) { toast(e2.message); }
  };
  submit($('#pw'), async p => { await api('POST', '/api/password', Object.fromEntries(new FormData(p))); p.reset(); toast('Password changed'); });
  submit($('#phoneform'), async p => {
    await api('POST', '/api/shop/phone', Object.fromEntries(new FormData(p)));
    await reload(); drawShop(); toast('Login number changed. Log in with the new number from now on.');
  });
}

// ---------- clicks ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || !shop) return;
  const d = b.dataset;
  try {
    if (d.tab) { tab = d.tab; frame(); }
    else if (d.view) { view = d.view; drawOrders(); }
    else if (d.span) { report.span = Number(d.span); drawReports(); }
    else if (d.to) {
      if (d.to === 'refunded' && !confirm(`Have you returned the money${shop.gateway ? ' in your Razorpay dashboard' : ''}? Billit does not send it for you.`)) return;
      b.disabled = true;
      await move(d.pid, d.from, d.to);
      b.disabled = false;
    } else if (d.edit) itemForm(menu.find(i => i.id === Number(d.edit)));
    else if (d.jump) $(`[data-col="${Number(d.jump)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'start' });
    else if (d.catact) {
      const c = menuCats[Number(d.cat)], n = menu.filter(i => i.category === c).length;
      if (c === undefined) return;
      if (d.catact === 'add') itemForm(null, c);
      else if (d.catact === 'rename') renameCategory(c);
      else {
        const on = d.catact === 'on';
        if (!on && !confirm(`Mark all ${n} items in ${c} as sold out? Customers cannot order them until you turn them on again.`)) return;
        b.disabled = true;
        try { await api('POST', '/api/categories/available', { category: c, available: on }); } finally { b.disabled = false; }
        await reload();
        drawMenu();
        toast(on ? `${c} is back on the menu` : `${c} is sold out`);
      }
    } else if (d.act === 'newcat') itemForm(null, '', true);
    else if (d.act === 'additem') itemForm();
    else if (d.act === 'import') importMenu();
    else if (d.act === 'print') { clearReceipt(); print(); }
    else if (d.act === 'seen') { await api('POST', '/api/orders/seen', {}); if (tab !== 'orders') { tab = 'orders'; frame(); } await refresh(); }
    else if (d.act === 'pause') { await api('POST', '/api/pause', { paused: !orders.paused }); await refresh(); }
    else if (d.addmore) {
      // A customer wants one more thing after the final bill: the bill opens again and the counter adds to it, then prints it again.
      b.disabled = true;
      try { await api('POST', `/api/bills/${d.bill}/reopen`, {}); } catch (e3) { b.disabled = false; toast(`${e3.message} Start a New bill for the table instead.`); return; }
      location.href = `/s/${encodeURIComponent(shop.slug)}?staff=1&bill=${encodeURIComponent(d.bill)}`;
    }
    else if (d.bill) {
      const bl = orders.bills.find(x => x.pid === d.bill), name = bl.table ? `Table ${tableName(shop, bl.table)}` : bl.name;
      if (d.paid && !confirm(d.final ? `Print the final bill for ${name}, ${money(bl.total)}? The bill closes and the table is free for new customers.` : d.paid === 'own' ? `Close the bill for ${name}, ${money(bl.total)}, without printing?` : `${name}: ${money(bl.total)} paid by ${d.paid === 'upi' ? 'UPI' : 'cash'}? ${d.paid === 'upi' ? 'Check your UPI app first.' : ''}`)) return;
      if (d.cancelbill && !confirm(`Cancel the bill for ${name}? Nothing on it will be charged.`)) return;
      b.disabled = true;
      try { await api('POST', `/api/bills/${d.bill}/${d.paid ? 'close' : d.cancelbill ? 'cancel' : 'reopen'}`, d.paid ? { method: d.paid } : {}); }
      finally { b.disabled = false; }
      if (d.paid && (d.final || printer().auto)) await printBillOf(d.bill).catch(e3 => toast(e3.message));
      if (d.paid) toast(`${name} ${d.paid === 'own' ? 'closed' : 'paid'}. The table is free.`, 'Undo', async () => { await api('POST', `/api/bills/${d.bill}/reopen`, {}).catch(e3 => toast(e3.message)); await refresh(); });
      else toast(d.cancelbill ? `${name} cancelled` : `${name} is open again`);
      await refresh();
    }
    else if (d.time) {
      b.disabled = true;
      try { await api('POST', `/api/orders/${d.time}/time`, d.done ? { done: true } : { minutes: Number(d.minutes) }); }
      finally { b.disabled = false; }
      const o = orders.active.find(x => x.pid === d.time) || orders.done.find(x => x.pid === d.time);
      toast(d.done ? `#${o?.token} is ready` : `#${o?.token}: 5 more minutes`);
      await refresh();
    }
    else if (d.act === 'alerton') {
      b.disabled = true;
      b.textContent = 'Turning on…';
      try { await alerts.turnOn(links.alertKey); toast('Alerts are on. A test alert should come in a few seconds.'); await api('POST', '/api/alerts/test', {}); }
      finally { redrawAlerts(); }
    }
    else if (d.act === 'alertoff') { await alerts.turnOff(); localStorage.setItem(LATER, 1); redrawAlerts(); toast('Alerts are off on this phone'); }
    else if (d.act === 'alerttest') { b.disabled = true; try { await api('POST', '/api/alerts/test', {}); toast('Test alert sent'); } finally { b.disabled = false; } }
    else if (d.act === 'alertlater') { localStorage.setItem(LATER, 1); redrawAlerts(); toast('You can turn on alerts in the Shop tab'); }
    else if (d.act === 'nologo') { if (confirm('Remove your logo?')) { await api('DELETE', '/api/shop/logo', {}); await reload(); drawShop(); toast('Logo removed'); } }
    else if (d.printbill) { b.disabled = true; try { await printBillOf(d.printbill); } finally { b.disabled = false; } }
    else if (d.printorder) {
      const o = orders && [...orders.active, ...orders.done, ...orders.unpaid].find(x => x.pid === d.printorder);
      if (o) { b.disabled = true; try { const { billNo } = await api('POST', `/api/print/order/${o.pid}`, {}); printOrder({ ...o, billNo }, shop); } finally { b.disabled = false; } }
    }
    else if (d.act === 'testprint') printTest(shop);
    else if (d.reprint) {
      // Asks every printer device to print its part again. This device prints straight away if it has a printer on.
      const o = making().find(x => x.pid === d.reprint);
      if (!o) { toast('This order is not being made any more.'); return; }
      b.disabled = true;
      try {
        const { kotSeq } = await api('POST', `/api/orders/${o.pid}/reprint`, {});
        o.kotSeq = kotSeq;
        kitchenTickets();
        const p = printer(), kinds = ['kitchen', 'counter'].filter(kind => LINES[kind](o).length);
        const here = kinds.filter(kind => p[kind]), away = kinds.filter(kind => !p[kind]);
        const NAME = { kitchen: 'Kitchen 1', counter: 'the Bill printer' };
        toast(!away.length ? 'Printing the tickets again'
          : !here.length ? `Sent to ${away.map(kind => NAME[kind]).join(' and ')}. It prints on the phone or computer that has it turned on.`
          : `Printing the ${here[0]} ticket here. The ${away[0]} ticket goes to ${NAME[away[0]]}.`);
      } catch (e2) { toast(e2.message); if (e2.status === 409) refresh(); }
      finally { b.disabled = false; }
    }
    else if (d.act === 'closeadd') { $('#addstaff').reset(); $('.error', $('#addstaff')).hidden = true; $('#addbox').open = false; }
    else if (d.staffpw) { const m = staffList.find(x => x.id === Number(d.staffpw)); if (m) staffPassword(m); }
    else if (d.staffdel) {
      const m = staffList.find(x => x.id === Number(d.staffdel));
      if (!m || !confirm(`Remove ${m.name}? They are logged out at once and cannot log in again.`)) return;
      b.disabled = true;
      try { staffList = await api('DELETE', `/api/staff/${m.id}`, {}); staffAsk++; } finally { b.disabled = false; }
      drawStaff();
      toast(`${m.name} removed`);
    }
    else if (d.act === 'logout') { await api('POST', '/api/logout', {}); location.href = '/'; }
  } catch (e2) { toast(e2.message); }
});
// The switches save at once. While one is saving the others wait, so two quick taps can't undo each other.
let partsBusy = false;
async function savePart(box) {
  if (partsBusy) { box.checked = !box.checked; return; }
  partsBusy = true;
  const all = [...document.querySelectorAll('[data-part]')];
  all.forEach(x => { x.disabled = true; });
  const hide = all.filter(x => !x.checked).map(x => x.dataset.part);
  try {
    ({ hide: shop.hide } = await api('PUT', '/api/shop/hide', { hide }));
    const y = scrollY;
    frame();      // tabs and cards change
    scrollTo(0, y);
    $(`[data-part="${box.dataset.part}"]`)?.focus();
    toast(`${PARTS.find(x => x[0] === box.dataset.part)[1]} ${box.checked ? 'shown' : 'hidden'}`);
  } catch (e) {
    box.checked = !box.checked;
    toast(e.message);
  } finally {
    partsBusy = false;
    document.querySelectorAll('[data-part]').forEach(x => { x.disabled = false; });
  }
}
document.addEventListener('change', async e => {
  if (e.target.dataset.part) { savePart(e.target); return; }
  const set = e.target.dataset.printer;
  if (set === 'kitchen' || set === 'counter') {
    // Starting now: orders already being made are not printed again.
    if (e.target.checked) markKot(making(), set);
    setPrinter({ [set]: e.target.checked });
    toast(e.target.checked ? `New orders will print ${set} tickets on this device` : `${set === 'kitchen' ? 'Kitchen' : 'Counter'} tickets are off on this device`);
    return;
  }
  if (set) { setPrinter(set === 'width' ? { width: Number(e.target.value) } : { auto: e.target.checked }); toast('Saved on this device'); return; }
  if (e.target.dataset.kitchencat !== undefined) { saveKitchen(e.target); return; }
  const id = e.target.dataset.avail;
  if (!id) return;
  try { await api('POST', `/api/items/${id}/available`, { available: e.target.checked }); await reload(); if (tab === 'menu') drawMenu(); }
  catch (e2) { e.target.checked = !e.target.checked; toast(e2.message); }
});

async function start() {
  guessed = null;
  staffList = [];
  try { await reload(); }
  catch (e) {
    if (e.status === 401) welcome('login');
    else $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`;
    return;
  }
  frame();
  await refresh();
  if (!shop?.demo) alerts.look().then(() => { redrawAlerts(); if (orders && !fresh().length) alerts.clear(); });
}

await start();
if (params.has('added')) { toast(`#${params.get('added')} added to the queue`); history.replaceState(null, '', '/'); }
poll(refresh, 4000);

const wake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
document.addEventListener('visibilitychange', wake);
wake();
