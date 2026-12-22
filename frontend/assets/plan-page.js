import { $, esc, money, api, toast } from './common.js';
import { loadRazorpay, openRazorpay } from './razorpay.js';

const day = ms => new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });
const span = n => (n === 12 ? '1 year' : `${n} month${n > 1 ? 's' : ''}`);
let plan, chosen = 1;

function draw(thanks) {
  const p = plan, pick = p.choices.find(c => c.months === chosen);
  $('#app').innerHTML = `<header class="brandbar"><img class="logo" src="/logo-on-pink.svg" alt="Billit"><b>${esc(p.shop)}</b></header><div class="wrap stack" style="max-width:480px">
    ${thanks ? `<div class="note ok" role="status"><h2>Payment received. Thank you!</h2><p>Your shop is open on Billit until <b>${day(p.until)}</b>.</p></div>`
      : p.locked ? `<div class="note warn"><h2>Your shop is locked</h2><p>Your ${p.free ? 'free months' : 'Billit plan'} ended on ${day(p.until)}. Customers cannot order until you pay. Your menu, orders and reports are safe.</p></div>`
      : `<div class="card"><h1>Your Billit plan</h1><p>${p.free ? 'Free' : 'Paid'} until <b>${day(p.until)}</b>${p.left <= 30 ? ` (${p.left} day${p.left === 1 ? '' : 's'} left)` : ''}.</p></div>`}
    ${p.test ? '<p class="note warn"><b>Test mode.</b> No real money is taken.</p>' : ''}
    ${p.ready ? `<form class="card stack"><h2>${p.free ? `Continue for ${money(p.price)} a month` : 'Add more months'}</h2>
      <div class="plans" role="radiogroup" aria-label="How long">${p.choices.map(c => `<label><input type="radio" name="months" value="${c.months}" ${c.months === chosen ? 'checked' : ''}><span>${span(c.months)}</span><b class="num">${money(c.amount)}</b></label>`).join('')}</div>
      <p class="soft">${p.locked ? 'Your shop opens again as soon as you pay.' : 'Paying early loses nothing. New months are added after your current date.'} It does not renew by itself. See <a href="/terms">terms</a> and <a href="/refunds">refunds</a>.</p>
      <p class="note" id="checking" role="status" hidden>Checking your payment. Keep this page open.</p>
      <button class="primary full">Pay ${money(pick.amount)}</button></form>`
      : '<p class="card">There is nothing to pay yet. Billit will tell you here when payments start.</p>'}
    ${p.past.length ? `<div class="card"><h2>Payments</h2><table>${p.past.map(x => `<tr><td>${day(x.paid_at)}<br><span class="soft pre">${esc(x.ref)}</span></td><td>${span(x.months)}</td><td class="r num">${money(x.amount)}</td></tr>`).join('')}</table></div>` : ''}
    <a class="btn full" href="/">Back to my shop</a></div>`;
  const f = $('form');
  if (!f) return;
  f.onchange = () => { chosen = Number(f.months.value); $('button.primary', f).textContent = `Pay ${money(p.choices.find(c => c.months === chosen).amount)}`; };
  f.onsubmit = async e => {
    e.preventDefault();
    const b = $('button.primary', f);
    b.disabled = true;
    try {
      const o = await api('POST', '/api/plan/pay', { months: chosen });
      await openRazorpay(o, { name: 'Billit', description: `Billit for ${span(o.months)}`, prefill: { name: o.name, contact: '+91' + o.phone }, done: () => confirmPaid(12), closed: () => confirmPaid(2) });
    } catch (e2) { toast(e2.message); }
    b.disabled = false;
  };
}

async function confirmPaid(tries) {
  const before = plan.until;
  if ($('#checking')) $('#checking').hidden = false;
  for (let n = 0; n < tries; n++) {
    await new Promise(ok => setTimeout(ok, n ? 2500 : 300));
    if ((await api('POST', '/api/plan/check', {}).catch(() => null))?.paid) break;
  }
  await load();
  draw(plan.until > before);
}
const load = async () => { plan = await api('GET', '/api/plan'); };

try { await load(); draw(); if (plan.ready) loadRazorpay().catch(() => {}); }
catch (e) {
  if (e.status === 401) location.replace('/');
  else if (e.status === 403) $('#app').innerHTML = '<div class="wrap"><div class="card stack"><p>Only the shop owner can pay for Billit. Ask them to pay.</p><a class="btn" href="/">Back to orders</a></div></div>';
  else $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`;
}
