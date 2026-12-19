import { $, esc, money, api, toast, newId, lastPath, dietTag } from './common.js';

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

const closedOnline = () => !staff && (shop.paused || !shop.upi);
const canOrder = i => i.available && !closedOnline();
const inCart = i => cart.filter(l => l.id === i.id).reduce((s, l) => s + l.qty, 0);

function itemCard(i) {
  const low = Math.min(...i.variants.map(v => v.price)), many = i.variants.length > 1, n = inCart(i);
  const action = !i.available ? '<span class="tag">Sold out</span>' : !canOrder(i) ? ''
    : many ? `<button class="${n ? 'primary' : 'add'} full" data-open="${i.id}" aria-label="${n ? `${n} in cart. Change` : 'Choose size for'} ${esc(i.name)}">${n ? `${n} in cart` : 'Add +'}</button>` : stepper(i, i.variants[0]);
  return `<article class="card tile ${i.available ? '' : 'out'}">
    ${i.photo ? `<img src="${esc(i.photo)}" alt="" loading="lazy">` : ''}
    <h3>${esc(i.name)}</h3>
    ${i.diet ? `<p>${dietTag(i.diet)}</p>` : ''}
    ${i.description ? `<p class="soft clip">${esc(i.description)}</p>` : ''}
    ${i.leadHours ? `<p class="soft">${i.leadHours} hours notice</p>` : ''}
    <p class="price num">${many ? '<span class="soft">from</span> ' : ''}<b>${money(low)}</b>${!many && i.variants[0].label ? ` <span class="soft">${esc(i.variants[0].label)}</span>` : ''}</p>
    ${action}</article>`;
}

// One category at a time, or matches from the whole menu while searching.
let category = '', query = '';
const categories = () => [...new Set(menu.map(i => i.category))];
function drawItems() {
  const cats = categories(), q = query.trim().toLowerCase();
  if (!cats.includes(category)) category = cats[0] || '';
  const list = q ? menu.filter(i => `${i.name} ${i.category}`.toLowerCase().includes(q)) : menu.filter(i => i.category === category);
  const next = cats[cats.indexOf(category) + 1];
  const priceList = i => i.variants.map(v => `${v.label} ${money(v.price)}`.trim()).join(' · ');
  const same = !q && list.length > 1 && list[0].variants.length > 1 && list.every(i => priceList(i) === priceList(list[0]));
  document.querySelectorAll('[data-cat]').forEach(b => b.setAttribute('aria-current', !q && b.dataset.cat === category));
  $('#items').innerHTML = `<div><h2>${q ? `${list.length} result${list.length === 1 ? '' : 's'}` : esc(category)}</h2>${same ? `<p class="soft num">${esc(priceList(list[0]))}</p>` : ''}</div>
    <div class="tiles">${list.map(itemCard).join('')}</div>
    ${!list.length ? '<p class="soft">Nothing matches. Try another name.</p>' : ''}
    ${!q && next ? `<button class="full" data-cat="${esc(next)}" data-top="1">Next: ${esc(next)}</button>` : ''}`;
}
function showCategory(name, toTop) {
  category = name;
  query = $('#search').value = '';
  drawItems();
  const bar = $('.cats'), tab = $(`.cats [data-cat="${CSS.escape(name)}"]`);
  bar.scrollTo({ left: tab.offsetLeft - (bar.clientWidth - tab.clientWidth) / 2, behavior: 'smooth' });
  // Bring the start of the new category under the bar if it is above the screen.
  if (toTop || $('#items').getBoundingClientRect().top < 0) scrollTo({ top: $('#items').offsetTop - bar.offsetHeight - 8 });
}

function drawCart() {
  const count = cart.reduce((s, l) => s + l.qty, 0);
  $('#cart').innerHTML = count ? `<div class="cartbar"><button class="primary full" id="checkout"><span>${count} item${count > 1 ? 's' : ''}</span><span class="num">View cart · ${money(total())}</span></button></div>` : '';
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
  d.innerHTML = `<div class="stack"><div class="row between"><h2 class="grow">${esc(i.name)}</h2>${dietTag(i.diet)}</div>
    ${i.description ? `<p class="soft">${esc(i.description)}</p>` : ''}
    <div>${i.variants.map(v => `<div class="variant"><span class="grow">${esc(v.label)}</span><b class="num">${money(v.price)}</b>${stepper(i, v)}</div>`).join('')}</div>
    <button class="primary full" data-done>Done</button></div>`;
}

function render() {
  document.title = shop.name;
  $('#app').innerHTML = `<div class="wrap menu stack">
    ${staff ? '<div class="note">Counter order: take the payment first, then add it here. <a href="/">Back to orders</a></div>' : ''}
    <header><h1>${esc(shop.name)}</h1>${shop.address ? `<p class="soft">${esc(shop.address)}</p>` : ''}</header>
    <div id="mine"></div>
    ${closedOnline() ? '<div class="note warn">The shop is not taking online orders right now. Please ask at the counter.</div>'
      : !shop.open && !staff ? `<div class="note warn">Closed right now. Open ${shop.opens} to ${shop.closes}. You can still order for a later pickup time.</div>` : ''}
    ${menu.length ? `<input id="search" type="search" placeholder="Search the menu" aria-label="Search the menu" value="${esc(query)}">
    <nav class="cats" aria-label="Categories">${categories().map(c => `<button data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</nav>
    <section id="items" class="stack"></section>` : '<p class="card">The menu is being added. Please check again soon.</p>'}
    ${staff ? '' : '<p class="center"><button class="plain" id="report">Report a problem with this shop</button></p>'}
  </div><div id="cart"></div>`;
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

const toInput = ms => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 16);      // India time
function checkout() {
  const hours = lead(), canNow = staff || (!hours && shop.open);
  const last = store.get('me', {});
  const d = document.createElement('dialog');
  d.innerHTML = `<form class="stack">
    <div class="row between"><h2>Your order</h2><button type="button" class="plain" data-close>Close</button></div>
    ${cart.map((l, n) => `<div><div class="row between"><span class="grow">${l.qty} × ${esc(itemOf(l).name)} ${l.variant ? `(${esc(l.variant)})` : ''}</span><b class="num">${money(priceOf(l) * l.qty)}</b></div>
      ${itemOf(l).allowNote ? `<label><small>Message on cake or special request</small><input name="note${n}" maxlength="150" value="${esc(l.note)}" placeholder="Happy Birthday…"></label>` : ''}</div>`).join('')}
    <div class="row between" style="border-top:1px solid var(--line);padding-top:10px"><b>Total</b><b class="num">${money(total())}</b></div>
    <label>Name <small>(we call this with your order number)</small><input name="name" required maxlength="40" autocomplete="given-name" value="${staff ? '' : esc(last.name)}"></label>
    <div><label>Pickup</label><div class="choice">
      <label><input type="radio" name="pickup" value="now" ${canNow ? 'checked' : 'disabled'}> As soon as ready</label>
      <label><input type="radio" name="pickup" value="later" ${canNow ? '' : 'checked'}> Choose time</label></div>
      ${canNow ? '' : `<p class="soft">${hours ? `This order needs at least ${hours} hours.` : 'The shop is closed right now.'}</p>`}</div>
    <label id="later">Pickup date and time <small>(${shop.opens} to ${shop.closes})</small><input type="datetime-local" name="at" min="${toInput(Date.now() + hours * 3600e3)}" max="${toInput(Date.now() + 59 * 86400e3)}"></label>
    <label>Mobile number <small id="phoneHint"></small><input name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="15" value="${staff ? '' : esc(last.phone)}"></label>
    ${staff ? `<div><label>Paid by</label><div class="choice"><label><input type="radio" name="pay" value="upi" checked> UPI</label>
      <label><input type="radio" name="pay" value="cash"> Cash</label></div></div>` : '<p class="note">You pay by UPI on the next screen. The shop gets your order after you pay.</p>'}
    <p class="error" role="alert" hidden></p>
    <button class="primary full">${staff ? 'Add to queue' : 'Continue to payment'} · ${money(total())}</button>
  </form>`;
  document.body.append(d);
  const f = $('form', d), err = $('.error', d);
  const sync = () => {
    const later = f.pickup.value === 'later';
    $('#later', d).hidden = !later;
    f.at.required = later;
    f.phone.required = later && !staff;
    $('#phoneHint', d).textContent = later && !staff ? '(so the shop can reach you)' : '(optional)';
  };
  sync();
  f.onchange = sync;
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
        clientKey: orderKey, device, staff, name: f.name.value, phone: f.phone.value, payMethod: staff ? f.pay.value : 'upi',
        pickupAt: f.pickup.value === 'later' ? Date.parse(f.at.value + ':00+05:30') : null,
        items: cart, expectedTotal: total(),
      });
      cart = [];
      save();
      if (staff) { location.href = '/?added=' + r.token; return; }
      store.set('me', { name: f.name.value, phone: f.phone.value });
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
    const root = $('.sheet') || document, same = `[data-id="${id}"][data-v="${CSS.escape(v)}"]`;
    ($(`${same}[data-by="${by}"]`, root) || $(same, root))?.focus({ preventScroll: true });
  } else if (b.dataset.open) sheet(Number(b.dataset.open));
  else if (b.dataset.cat) showCategory(b.dataset.cat, b.dataset.top);
  else if ('done' in b.dataset) b.closest('dialog').close();
  else if (b.id === 'checkout') checkout();
  else if (b.id === 'report') report();
});
// Coming back with the browser's Back button should show the current cart and orders.
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

load().then(() => { render(); loadMine(); }).catch(e => { $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`; });
