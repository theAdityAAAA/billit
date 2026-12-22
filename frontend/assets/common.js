export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const money = p => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
const IST = { timeZone: 'Asia/Kolkata' };
export const time = ms => new Date(ms).toLocaleTimeString('en-IN', { ...IST, hour: 'numeric', minute: '2-digit' });
export const when = ms => new Date(ms).toLocaleString('en-IN', { ...IST, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
// A shop's own look on its customer pages: its logo in place of its name, and the classic cream-and-gold style if it chose that.
export const shopTitle = s => (s.logo ? `<img class="brandlogo" src="${esc(s.logo)}" alt="${esc(s.name)}">` : esc(s.name));
export const applyLook = s => document.body.classList.toggle('look-classic', s.look === 'classic');
export const lastPath = () => location.pathname.split('/').pop();
// crypto.randomUUID needs https, so this also works on a shop's local network.
export const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

export async function api(method, url, body, timeout = 20000) {
  let res;
  try {
    res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  } catch {
    throw Object.assign(new Error('No connection. Check your internet and try again.'), { offline: true });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error(data?.error || 'Something went wrong. Please try again.'), { status: res.status, offline: !data }, data);
  return data;
}

let toastTimer;
export function toast(msg, action, fn) {
  $('#toast')?.remove();
  const t = document.createElement('div');
  t.id = 'toast';
  t.setAttribute('role', 'status');
  t.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action;
    b.onclick = () => { t.remove(); fn(); };
    t.append(b);
  }
  // A modal dialog covers the page, so show the message inside it.
  ($('dialog[open]') || document.body).append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), action ? 8000 : 4000);
}

// Runs fn now and then every few seconds, never two at once. Checks less often while the page is hidden.
export function poll(fn, every) {
  let timer;
  const tick = async () => { clearTimeout(timer); try { await fn(); } finally { timer = setTimeout(tick, (typeof every === 'function' ? every() : every) * (document.hidden ? 4 : 1)); } };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  tick();
}

// Browsers only allow sound after the person has touched the page once.
const audio = window.AudioContext ? new AudioContext() : null;
export const soundOn = () => audio?.state === 'running';
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => audio?.resume());
export function beep() {
  if (!soundOn()) return;
  [0, 0.22, 0.44].forEach((at, i) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
    o.frequency.value = [880, 1100, 1320][i];
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.2);
  });
}

export const lineText = l => `${l.qty} × ${esc(l.name)}${l.variant ? ` (${esc(l.variant)})` : ''}`;
export const dietTag = d => (d === 'eggless' ? '<span class="tag ok">Eggless</span>' : d === 'egg' ? '<span class="tag warn">Contains egg</span>' : '');

// A table's name as the shop calls it: G1, U3… or just its number when the shop hasn't named its tables.
export const tableName = (shop, n) => (n ? String(shop?.tableNames?.[n - 1] || n) : '');
// The table choices for a form: named tables in the shop's order, else 1 to the number of tables.
export const tableOptions = (shop, chosen) => Array.from({ length: shop.tables }, (_, i) => `<option value="${i + 1}" ${chosen === i + 1 ? 'selected' : ''}>${esc(tableName(shop, i + 1))}</option>`).join('');
