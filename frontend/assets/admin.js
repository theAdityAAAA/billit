import { $, esc, money, api, toast, when } from './common.js';

let data, q = '', stage = '';
const day = ms => new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

function login() {
  $('#app').innerHTML = `<div class="wrap stack" style="max-width:400px"><img class="logo" src="/logo.svg" alt="Billit"><h1>Team login</h1><form class="card stack">
    <label>Password<input type="password" name="password" required autocomplete="current-password"></label><p class="error" role="alert" hidden></p><button class="primary full">Log in</button></form></div>`;
  $('form').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/admin/login', { password: e.target.password.value }); await load(); }
    catch (e2) { $('.error').textContent = e2.message; $('.error').hidden = false; }
  };
}

async function load() {
  try { data = await api('GET', '/api/admin'); } catch (e) { if (e.status === 401) return login(); throw e; }
  draw();
}

const shopRows = () => {
  const list = data.shops.filter(s => (!stage || (stage === 'Blocked' ? s.blocked : stage === 'Plan ended' ? s.locked : stage === 'Paying' ? !s.free : s.stage === stage)) && `${s.name} ${s.ownerName} ${s.phone} ${s.address}`.toLowerCase().includes(q.toLowerCase()));
  return list.map(s => `<tr><td><b>${esc(s.name)}</b> ${s.kind ? `<span class="tag">${esc(s.kind)}</span>` : ''} ${s.blocked ? '<span class="tag bad">Blocked</span>' : ''}<br><span class="soft">${esc(s.address)}</span></td>
    <td>${esc(s.ownerName)}<br><a href="tel:${esc(s.phone)}">${esc(s.phone)}</a></td>
    <td><span class="tag ${s.stage === 'Taking orders' ? 'ok' : 'warn'}">${s.stage}</span><br><span class="soft">${s.items} items${s.auto ? `, Razorpay${s.auto === 'test' ? ' (test)' : ''}` : s.upiId ? '' : ', no UPI ID'}</span></td>
    <td class="num">${s.today} today<br><span class="soft">${s.orders} in total</span></td><td class="num">${money(s.sales)}<br><span class="soft">${s.unpaid} never paid</span></td>
    <td>${day(s.createdAt)}</td>
    <td><span class="tag ${s.locked ? 'bad' : s.free ? '' : 'ok'}">${s.locked ? 'Locked' : s.free ? 'Free' : 'Active'}</span><br><span class="soft">till ${day(s.until)}</span><br><button class="plain" data-extend="${s.id}">Add months</button></td>
    <td><a class="btn plain" href="/s/${esc(s.slug)}" target="_blank">View</a><button class="plain" data-reset="${s.id}">Reset password</button><button class="plain" data-extras="${s.id}" title="Table names, own payments, kitchen and counter tickets">${s.extras ? 'Extras: on' : 'Extras: off'}</button><button class="plain danger" data-block="${s.id}">${s.blocked ? 'Unblock' : 'Block'}</button></td></tr>`).join('')
    || '<tr><td colspan="8" class="soft">No shops match.</td></tr>';
};

const ACTION = { sale_undone: 'Sale undone', removed_from_bill: 'Removed from a bill', staff_added: 'Staff added', staff_removed: 'Staff removed', staff_password_reset: 'Staff password reset by owner', bill_cancelled: 'Bill cancelled', bill_reopened: 'Bill opened again', registered: 'Shop registered', upi_changed: 'UPI ID changed', gateway_connected: 'Razorpay connected', gateway_removed: 'Razorpay disconnected', refunded: 'Order refunded', plan_paid: 'Plan paid', plan_extended: 'Months added by the team', phone_changed: 'Mobile number changed', extras_on: 'Extras turned on', extras_off: 'Extras turned off', tickets_reprinted: 'Tickets printed again', blocked: 'Shop blocked', unblocked: 'Shop unblocked', password_reset: 'Password reset', logged_in: 'Admin logged in', login_failed: 'Wrong admin password tried', report_resolved: 'Report resolved', data_downloaded: 'All data downloaded' };
function draw() {
  const s = data.shops, sum = k => s.reduce((a, x) => a + x[k], 0), open = data.reports.filter(r => !r.resolved).length;
  $('#app').innerHTML = `<div class="wrap wide stack"><div class="row between"><h1>Billit team</h1><div class="row"><a class="btn" href="/api/admin/export" download>Download all data</a><button data-act="refresh">Refresh</button><button data-act="logout">Log out</button></div></div>
    <div class="stats">${[['Shops', s.length], ['New today', data.newToday], ['Active today', s.filter(x => x.today).length], ['Orders today', sum('today')], ['Sales today', money(sum('sales'))], ['Open reports', open], ['Paying shops', s.filter(x => !x.free && !x.locked).length], ['Plan income this month', money(data.plans.month)]]
      .map(([k, v]) => `<div class="card"><span class="soft">${k}</span><b class="num">${v}</b></div>`).join('')}</div>
    ${!data.plans.ready ? `<p class="note warn"><b>Shops cannot pay Billit yet, so none of them will lock.</b> Add BILLIT_RAZORPAY_KEY_ID and BILLIT_RAZORPAY_KEY_SECRET on Vercel and redeploy.</p>`
      : data.plans.test ? '<p class="note warn"><b>Billit\'s Razorpay is in test mode.</b> Shops can unlock without real money. Change to the live keys before real use.</p>' : ''}
    <div class="card"><h2>Shops</h2><div class="row" style="margin:8px 0"><input class="grow" id="q" type="search" aria-label="Search shops" placeholder="Search name, owner or phone" value="${esc(q)}">
      <select id="stage" aria-label="Filter by stage" style="width:auto"><option value="">All stages</option>${['No menu yet', 'No UPI ID', 'QR not opened', 'Waiting for first order', 'Taking orders', 'Paying', 'Plan ended', 'Blocked'].map(x => `<option ${x === stage ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="scroll"><table style="min-width:1040px"><thead><tr><th>Shop</th><th>Owner</th><th>Setup</th><th>Orders</th><th>Sales today</th><th>Joined</th><th>Plan</th><th></th></tr></thead><tbody id="shops">${shopRows()}</tbody></table></div></div>
    <div class="card"><h2>Customer reports</h2>${data.reports.length ? `<table>${data.reports.map(r => `<tr><td><b>${esc(r.shop)}</b> <span class="soft">${when(r.created_at)}</span><br><span class="pre">${esc(r.message)}</span>${r.contact ? `<br><span class="soft">${esc(r.contact)}</span>` : ''}</td>
      <td class="r">${r.resolved ? '<span class="tag ok">Resolved</span>' : `<button data-resolve="${r.id}">Mark resolved</button>`}</td></tr>`).join('')}</table>` : '<p class="soft">No reports.</p>'}</div>
    <div class="card"><h2>Activity</h2><table>${data.log.map(l => `<tr><td class="soft">${when(l.at)}</td><td><span class="${['upi_changed', 'login_failed'].includes(l.action) ? 'tag warn' : ''}">${ACTION[l.action] || esc(l.action)}</span> ${esc(l.shop || '')}<br><span class="soft pre">${esc(l.detail)}</span></td><td class="r soft">${esc(l.actor)}</td></tr>`).join('')}</table></div>
    <p class="soft">Sales are what shops marked as paid. The money goes straight to them, so Billit cannot verify it.</p></div>`;
  $('#q').oninput = e => { q = e.target.value; $('#shops').innerHTML = shopRows(); };
  $('#stage').onchange = e => { stage = e.target.value; $('#shops').innerHTML = shopRows(); };
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || !data) return;
  const d = b.dataset, shop = data.shops.find(s => s.id === Number(d.block || d.reset || d.extend || d.extras));
  try {
    if (d.act === 'refresh') await load();
    else if (d.act === 'logout') { await api('POST', '/api/admin/logout', {}); location.reload(); }
    else if (d.block) {
      if (!confirm(`${shop.blocked ? 'Unblock' : 'Block'} ${shop.name}?${shop.blocked ? '' : ' Customers will not be able to order.'}`)) return;
      await api('POST', `/api/admin/shops/${shop.id}/block`, { blocked: !shop.blocked });
      await load();
    } else if (d.reset) {
      if (!confirm(`Reset the password for ${shop.name}? Call ${shop.phone} first to check it is really the owner asking.`)) return;
      const { password } = await api('POST', `/api/admin/shops/${shop.id}/reset-password`, {});
      prompt('New password. Share it with the owner and ask them to change it:', password);
      await load();
    } else if (d.extend) {
      const n = prompt(`Add how many months to ${shop.name}, without a payment through Razorpay? (1 to 24)`, '1');
      if (!n) return;
      await api('POST', `/api/admin/shops/${shop.id}/extend`, { months: Number(n) });
      await load();
      toast(`Added to ${shop.name}`);
    } else if (d.extras) {
      if (!confirm(`${shop.extras ? 'Turn off' : 'Turn on'} extras for ${shop.name}? Extras are table names, "we take payment ourselves", and kitchen and counter tickets.`)) return;
      await api('POST', `/api/admin/shops/${shop.id}/extras`, { on: !shop.extras });
      await load();
      toast(`Extras ${shop.extras ? 'off' : 'on'} for ${shop.name}`);
    } else if (d.resolve) { await api('POST', `/api/admin/reports/${d.resolve}/resolve`, {}); await load(); }
  } catch (e2) { toast(e2.message); }
});

load().catch(e => { $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`; });
