import { $, esc, money, api, toast, newId, lastPath, dietTag } from './common.js';
import { draw, topping } from './art.js';

const slug = lastPath();
const staff = new URLSearchParams(location.search).has('staff');
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const cartKey = `cart:${slug}${staff ? ':staff' : ''}`, ordersKey = `orders:${slug}`;
let device = store.get('device', '');
if (!device) store.set('device', device = newId());

let shop, menu, orderKey = newId();
let cart = store.get(cartKey, []);       // [{ id, variant, qty, note }]

const itemOf = l => menu.find(i => i.id === l.id);
const priceOf = l => itemOf(l)?.variants.find(v => v.label === l.variant)?.price;
const usable = l => itemOf(l)?.available && priceOf(l) !== undefined;
const total = () => cart.reduce((s, l) => s + priceOf(l) * l.qty, 0);
const lead = () => Math.max(0, ...cart.map(l => itemOf(l).leadHours));
const save = () => { store.set(cartKey, cart); orderKey = newId(); };

async function load() {
  const data = await api('GET', `/api/s/${slug}`);
  shop = data.shop;
  menu = data.menu;
  const before = cart.length;
  cart = cart.filter(usable);
  if (cart.length !== before) save();
}

function change(id, variant, by) {
  let l = cart.find(x => x.id === id && x.variant === variant);
  if (!l) cart.push(l = { id, variant, qty: 0, note: '' });
  l.qty = Math.min(50, l.qty + by);
  cart = cart.filter(x => x.qty > 0);
  save();
}

function stepper(i, v) {
  const l = cart.find(x => x.id === i.id && x.variant === v.label);
  const name = esc(`${i.name} ${v.label}`.trim()), data = `data-id="${i.id}" data-v="${esc(v.label)}"`;
  if (!l) return `<button class="add" ${data} data-by="1" aria-label="Add ${name}">Add +</button>`;
  return `<span class="step"><button ${data} data-by="-1" aria-label="Remove one ${name}">−</button><b class="num">${l.qty}</b><button ${data} data-by="1" aria-label="Add one more ${name}">+</button></span>`;
}

const closedOnline = () => !staff && (shop.paused || !shop.upi || !shop.open);
const clock = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`; };
const notice = h => (h % 24 ? `${h} hour${h > 1 ? 's' : ''}` : `${h / 24} day${h > 24 ? 's' : ''}`);
const canOrder = i => i.available && !closedOnline();
// The shop's own photo if there is one, otherwise a drawing made from the item's name.
const pic = i => (i.photo ? `<img src="${esc(i.photo)}" alt="" loading="lazy">` : draw(i.name, i.category));
const FIELDS = ['#f7a9bd', '#ffc53d', '#c5dc8f', '#9fd3e0', '#ffab7d', '#a5dcc0'];
const fieldOf = c => FIELDS[Math.max(0, categories().indexOf(c)) % FIELDS.length];
// One item stands for each category: a real photo if there is one, else a drawing unlike the others.
let faces = {};
function pickFaces() {
  const used = new Set();
  faces = {};
  for (const c of categories()) {
    const list = menu.filter(i => i.category === c && draw(i.name, c)), bright = list.filter(i => !/dark|choc/i.test(i.name));
    faces[c] = menu.find(i => i.category === c && i.photo) || bright.find(i => !used.has(topping(i.name))) || bright[0] || list[0];
    if (faces[c]) used.add(topping(faces[c].name));
  }
}
const catPic = c => (faces[c] ? pic(faces[c]) : '');
const inCart = i => cart.filter(l => l.id === i.id).reduce((s, l) => s + l.qty, 0);

function itemCard(i, n0, list) {
  const low = Math.min(...i.variants.map(v => v.price)), many = i.variants.length > 1, n = inCart(i);
  const action = !i.available ? '<span class="tag">Sold out</span>' : !canOrder(i) ? ''
    : many ? `<button class="${n ? 'primary' : 'add'} full" data-open="${i.id}" aria-label="${n ? `${n} in cart. Change` : 'Choose size for'} ${esc(i.name)}">${n ? `${n} in cart` : 'Add +'}</button>` : stepper(i, i.variants[0]);
  const p = pic(i), wide = n0 === 0 && list.length % 2 && p;      // the first one fills the row, so an odd number leaves no hole
  return `<article class="tile ${i.available ? '' : 'out'} ${wide ? 'wide' : ''}" style="animation-delay:${Math.min(n0, 8) * 35}ms">
    ${p ? `<div class="pic">${p}</div>` : ''}<div class="txt">
    <h3>${esc(i.name)}</h3>
    ${i.diet ? `<p>${dietTag(i.diet)}</p>` : ''}
    ${i.description ? `<p class="soft clip">${esc(i.description)}</p>` : ''}
    ${i.leadHours ? `<p class="soft">Ready in ${notice(i.leadHours)}</p>` : ''}
    <p class="price num">${many ? '<span class="soft">from</span> ' : ''}<b>${money(low)}</b>${!many && i.variants[0].label ? ` <span class="soft">${esc(i.variants[0].label)}</span>` : ''}</p>
    </div><div class="act">${action}</div></article>`;
}

// One category at a time, or matches from the whole menu while searching.
let category = '', query = '', drawn = '';
const categories = () => [...new Set(menu.map(i => i.category))];
function drawItems() {
  const cats = categories(), q = query.trim().toLowerCase();
  if (!cats.includes(category)) category = cats[0] || '';
  const list = q ? menu.filter(i => `${i.name} ${i.category}`.toLowerCase().includes(q)) : menu.filter(i => i.category === category);
  const next = cats[cats.indexOf(category) + 1];
  const priceList = i => i.variants.map(v => `${v.label} ${money(v.price)}`.trim()).join(' · ');
  const same = !q && list.length > 1 && list[0].variants.length > 1 && list.every(i => priceList(i) === priceList(list[0]));
  document.querySelectorAll('[data-cat]').forEach(b => b.setAttribute('aria-current', !q && b.dataset.cat === category));
  const field = $('#items'), key = q || category, rates = same ? list[0].variants : [];
  field.style.setProperty('--f', fieldOf(q ? list[0]?.category : category));
  field.innerHTML = `<h2>${q ? `${list.length} result${list.length === 1 ? '' : 's'}` : esc(category)}</h2>
    ${rates.length ? `<dl class="rates num">${rates.map(v => `<div><dt>${esc(v.label)}</dt><dd>${money(v.price)}</dd></div>`).join('')}</dl>` : ''}
    ${list.length ? `<div class="tiles ${list.some(pic) ? '' : 'board'}">${list.map(itemCard).join('')}</div>` : '<p class="center">Nothing matches. Try another name.</p>'}`;
  // Animate only when the category changes, not on every tap of Add.
  if (key === drawn) field.querySelectorAll('.tile').forEach(t => { t.style.animation = 'none'; });
  drawn = key;
  $('#next').innerHTML = !q && next ? `<button class="next" style="--f:${fieldOf(next)}" data-cat="${esc(next)}">${catPic(next)}<span><small>Next</small>${esc(next)}</span></button>` : '';
}
function showCategory(name) {
  category = name;
  query = $('#search').value = '';
  drawItems();
  const bar = $('.cats'), tab = $(`.cats [data-cat="${CSS.escape(name)}"]`);
  bar.scrollTo({ left: tab.offsetLeft - (bar.clientWidth - tab.clientWidth) / 2, behavior: 'smooth' });
  // Go straight to the food, with the categories still on screen.
  scrollTo({ top: $('#items').offsetTop - bar.offsetHeight + 1 });
}

function drawCart() {
  const was = !!$('#checkout');
  const count = cart.reduce((s, l) => s + l.qty, 0);
  $('#cart').innerHTML = count && !closedOnline() ? `<div class="cartbar ${was ? '' : 'in'}"><button class="primary full" id="checkout"><span>${count} item${count > 1 ? 's' : ''}</span><span class="num">View cart · ${money(total())}</span></button></div>` : '';
}

function sheet(id) {
  const d = document.createElement('dialog');
  d.className = 'sheet';
  d.dataset.item = id;
  document.body.append(d);
  drawSheet();
  d.onclick = e => { if (e.target === d) d.close(); };      // tap outside to close
  d.onclose = () => d.remove();
  d.showModal();
}
function drawSheet() {
  const d = $('.sheet');
  if (!d) return;
  const i = menu.find(x => x.id === Number(d.dataset.item));
  const p = pic(i);
  d.innerHTML = `${p ? `<div class="show" style="--f:${fieldOf(i.category)}">${p}</div>` : ''}<div class="stack in"><div class="row between"><h2 class="grow">${esc(i.name)}</h2>${dietTag(i.diet)}</div>
    ${i.description ? `<p class="soft">${esc(i.description)}</p>` : ''}
    <div>${i.variants.map(v => `<div class="variant"><span class="grow">${esc(v.label)}</span><b class="num">${money(v.price)}</b>${stepper(i, v)}</div>`).join('')}</div>
    <button class="primary full" data-done>Done</button></div>`;
}

function render() {
  document.title = shop.name;
  pickFaces();
  const cats = categories(), anyPic = cats.some(catPic);
  // The counter shows this shop's own items, one from each category.
  const show = staff ? [] : cats.map(c => faces[c]).filter(i => i && draw(i.name, i.category)).slice(0, 5);
  $('#app').innerHTML = `<header class="front ${show.length < 3 ? 'plainfront' : ''}"><h1>${esc(shop.name)}</h1>${shop.address ? `<p>${esc(shop.address)}</p>` : ''}
      ${!staff && shop.open && !closedOnline() ? `<p class="open">Open till ${clock(shop.closes)}</p>` : ''}
      ${show.length < 3 ? '' : `<div class="counter" aria-hidden="true">${show.map(i => `<span>${draw(i.name, i.category)}</span>`).join('')}</div>`}</header>
    <div class="info stack">${staff ? '<div class="note">Counter order: take the payment first, then add it here. <a href="/">Back to orders</a></div>' : ''}
    <div id="mine"></div>
    ${staff ? '' : !shop.open ? `<div class="note warn"><b>The shop is closed right now.</b> You can order from ${clock(shop.opens)} to ${clock(shop.closes)}.</div>`
      : closedOnline() ? '<div class="note warn">The shop is not taking online orders right now. Please ask at the counter.</div>' : ''}
    ${menu.length ? `<input id="search" type="search" placeholder="Search the menu" aria-label="Search the menu" value="${esc(query)}">` : '<p class="card">The menu is being added. Please check again soon.</p>'}</div>
    ${menu.length ? `<nav class="cats ${anyPic ? '' : 'words'}" aria-label="Categories">${cats.map(c => `<button data-cat="${esc(c)}">${anyPic ? `<span class="dot" style="--f:${fieldOf(c)}">${catPic(c)}</span>` : ''}${esc(c)}</button>`).join('')}</nav>
    <section id="items" class="field"></section><div id="next"></div>` : ''}
    <div class="foot soft">${menu.some(i => !i.photo && draw(i.name, i.category)) ? '<p>Drawings show the flavour. The real item may look different.</p>' : ''}
      ${staff ? '' : '<button class="plain" id="report">Report a problem with this shop</button><p>Ordering by <img class="logo small" src="/logo.svg" alt="Billit"></p><p><a href="/privacy">Privacy</a></p>'}</div><div id="cart"></div>`;
  drawn = '';
  if (menu.length) {
    $('#search').oninput = e => { query = e.target.value; drawItems(); };
    drawItems();
  }
  drawCart();
  showMine();
}

let mine = '';
const showMine = () => { if ($('#mine')) $('#mine').innerHTML = mine; };
async function loadMine() {
  if (staff) return;
  const label = { new: 'waiting for payment', paid: 'payment confirmed', preparing: 'being prepared', ready: 'READY to collect' };
  const found = await Promise.all(store.get(ordersKey, []).map(pid => api('GET', `/api/o/${pid}`).catch(() => null)));
  mine = found.filter(o => o && label[o.order.status])
    .map(({ order: o }) => `<p class="note" style="margin-bottom:8px"><a href="/o/${o.pid}"><b>Order #${esc(o.token)}</b>: ${label[o.status]}. Open</a></p>`).join('');
  showMine();
}

// Draws the cart inside the order form, so quantities can be changed there too.
function drawLines() {
  const d = $('#order');
  if (!d) return;
  if (!cart.length) { d.close(); return; }
  const hours = lead();
  $('#lines', d).innerHTML = cart.map((l, n) => `<div class="line"><div class="row between" style="flex-wrap:nowrap">${pic(itemOf(l)) ? `<span class="thumb">${pic(itemOf(l))}</span>` : ''}<span class="grow"><b>${esc(itemOf(l).name)}</b>${l.variant ? ` <span class="soft">${esc(l.variant)}</span>` : ''}<br><span class="num">${money(priceOf(l) * l.qty)}</span></span>${stepper(itemOf(l), { label: l.variant })}</div>
      ${itemOf(l).allowNote ? `<label><small>Message on it (optional)</small><input name="note${n}" maxlength="150" value="${esc(l.note)}" placeholder="Happy Birthday…"></label>` : ''}</div>`).join('')
    + (hours ? `<p class="note">This order will be ready in about ${notice(hours)}. You will see the time after you order.</p>` : '');
  $('#sum', d).textContent = money(total());
}

const toInput = ms => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 16);      // India time
function checkout() {
  const last = store.get('me', {}), d = document.createElement('dialog');
  d.id = 'order';
  d.innerHTML = `<form class="stack">
    <div class="row between"><h2>Your order</h2><button type="button" class="plain" data-close>Add more</button></div>
    <div id="lines"></div>
    <div class="row between total"><b>Total</b><b class="num" id="sum"></b></div>
    <label>${staff ? 'Customer name' : 'Your name'}<input name="name" required maxlength="40" autocomplete="given-name" value="${staff ? '' : esc(last.name)}"></label>
    ${staff ? `<div><label>Paid by</label><div class="choice"><label><input type="radio" name="pay" value="upi" checked> UPI</label>
      <label><input type="radio" name="pay" value="cash"> Cash</label></div></div>
    <details><summary>For another day (optional)</summary><div class="stack" style="padding-top:10px">
      <label>Pickup date and time <small>(${clock(shop.opens)} to ${clock(shop.closes)})</small><input type="datetime-local" name="at" min="${toInput(Date.now())}" max="${toInput(Date.now() + 59 * 86400e3)}"></label>
      <label>Mobile number<input name="phone" type="tel" inputmode="numeric" autocomplete="off" maxlength="15"></label></div></details>` : ''}
    <p class="error" role="alert" hidden></p>
    <button class="primary full">${staff ? 'Add to queue' : 'Order and pay by UPI'}</button>
    ${staff ? '' : '<p class="soft center">The shop gets your order after you pay.</p>'}
  </form>`;
  document.body.append(d);
  const f = $('form', d), err = $('.error', d);
  drawLines();
  f.oninput = () => cart.forEach((l, n) => { if (f['note' + n]) l.note = f['note' + n].value; });
  $('[data-close]', d).onclick = () => d.close();
  d.onclose = () => { store.set(cartKey, cart); d.remove(); };
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = $('button.primary', f);
    btn.disabled = true;
    err.hidden = true;
    try {
      const r = await api('POST', `/api/s/${slug}/orders`, {
        clientKey: orderKey, device, staff, name: f.name.value, payMethod: staff ? f.pay.value : 'upi',
        ...(staff ? { phone: f.phone.value, pickupAt: f.at.value ? Date.parse(f.at.value + ':00+05:30') : null } : {}),
        items: cart, expectedTotal: total(),
      });
      cart = [];
      save();
      if (staff) { location.href = '/?added=' + r.token; return; }
      store.set('me', { name: f.name.value });
      store.set(ordersKey, [r.pid, ...store.get(ordersKey, [])].slice(0, 10));
      location.href = `/o/${r.pid}`;
    } catch (e2) {
      btn.disabled = false;
      if (e2.menuChanged) {
        await load().catch(() => {});
        d.close();
        render();
        toast(e2.message);
      } else { err.textContent = e2.message; err.hidden = false; }
    }
  };
  d.showModal();
}

function report() {
  const d = document.createElement('dialog');
  d.innerHTML = `<form class="stack"><h2>Report a problem</h2><p class="soft">This goes to the Billit team, not the shop.</p>
    <label>What happened?<textarea name="message" rows="4" required maxlength="1000"></textarea></label>
    <label>Your phone or email <small>(optional)</small><input name="contact" maxlength="60"></label>
    <div class="row"><button class="primary">Send</button><button type="button" data-close>Cancel</button></div></form>`;
  document.body.append(d);
  $('[data-close]', d).onclick = () => d.close();
  d.onclose = () => d.remove();
  $('form', d).onsubmit = async e => {
    e.preventDefault();
    try {
      await api('POST', `/api/s/${slug}/report`, { message: e.target.message.value, contact: e.target.contact.value });
      d.close();
      toast('Thank you. We have received your report.');
    } catch (e2) { toast(e2.message); }
  };
  d.showModal();
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.by) {
    const { id, v, by } = b.dataset;
    change(Number(id), v, Number(by));
    drawItems();
    drawCart();
    drawSheet();
    drawLines();
    const root = $('dialog[open]') || document, same = `[data-id="${id}"][data-v="${CSS.escape(v)}"]`;
    ($(`${same}[data-by="${by}"]`, root) || $(same, root))?.focus({ preventScroll: true });
  } else if (b.dataset.open) sheet(Number(b.dataset.open));
  else if (b.dataset.cat) showCategory(b.dataset.cat);
  else if ('done' in b.dataset) b.closest('dialog').close();
  else if (b.id === 'checkout') checkout();
  else if (b.id === 'report') report();
});
// Coming back with the browser's Back button should show the current cart and orders.
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

// While the shop is closed, check each minute so the page opens by itself.
setInterval(() => { if (shop && !shop.open && !staff && !document.hidden) load().then(() => shop.open && render()).catch(() => {}); }, 60000);

load().then(() => { render(); loadMine(); }).catch(e => { $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`; });
