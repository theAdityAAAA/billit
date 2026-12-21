import { $, esc, api, poll, beep, lastPath } from './common.js';

const slug = lastPath();
let ready = null;
const column = (title, list, color) => `<section style="flex:1;min-width:0"><h2 style="font-size:clamp(1.4rem,4vw,3rem);color:${color};padding-bottom:1vw;border-bottom:4px solid ${color}">${title}</h2>
  <div style="display:flex;flex-wrap:wrap;gap:1vw 3vw;padding-top:2vw;font-size:clamp(2.6rem,8vw,7rem);font-weight:800;line-height:1.1" class="num">${list.map(t => `<span>${esc(t)}</span>`).join('') || '<span class="soft" style="font-size:1.2rem;font-weight:400">None right now</span>'}</div></section>`;

poll(async () => {
  try {
    const b = await api('GET', `/api/board/${slug}`);
    if (ready && b.ready.some(t => !ready.includes(t))) beep();
    ready = b.ready;
    document.title = `${b.name} tokens`;
    $('#app').innerHTML = `<main style="min-height:100dvh;background:#fff">
      <header class="brandbar tv"><h1>${esc(b.name)}</h1><span>Ordering by <img class="logo" src="/logo-on-pink.svg" alt="Billit"></span></header>
      <div style="display:flex;gap:5vw;padding:3vw">${column('Being made', b.preparing, '#8a4b00')}${column('Ready to collect', b.ready, '#166b3a')}</div></main>`;
  } catch (e) {
    if (ready === null) $('#app').innerHTML = `<div class="wrap"><p class="card">${esc(e.message)}</p></div>`;
    else if (!$('#off')) $('main').insertAdjacentHTML('afterbegin', '<p id="off" class="note warn">No internet. These numbers may be out of date.</p>');
  }
}, 5000);

// Keep the TV or tablet awake.
const wake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
document.addEventListener('visibilitychange', wake);
wake();
