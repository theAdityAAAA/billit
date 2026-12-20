// Turns new-order alerts on and off for this phone or computer.
import { api } from './common.js';

const works = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const current = async () => (await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()) || null;

// 'on', 'off', 'blocked' (the person said no), 'iphone' (must be added to the Home Screen first) or 'none'
export let state = 'none';
export async function look() {
  if (!works) state = iphone ? 'iphone' : 'none';
  else if (Notification.permission === 'denied') state = 'blocked';
  else {
    const sub = await current().catch(() => null);
    state = sub && Notification.permission === 'granted' ? 'on' : 'off';
    // After a new login, this phone has to be linked to the shop again.
    if (state === 'on') await api('POST', '/api/alerts', { endpoint: sub.endpoint }).catch(() => {});
  }
  return state;
}

export async function turnOn(key) {
  if (await Notification.requestPermission() !== 'granted') {
    await look();
    throw new Error(state === 'blocked' ? 'Notifications are blocked for Billit. Allow them in your browser settings.' : 'Alerts are still off. Tap Allow when your phone asks.');
  }
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  let sub;
  try {
    const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    // The browser asks Google or Apple for an address. On a bad connection that can hang, so give up after a while.
    sub = await Promise.race([reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }), new Promise((_, no) => setTimeout(no, 25_000))]);
  } catch { throw new Error('This browser could not turn on alerts. Check your internet and try again, or use Chrome.'); }
  try { await api('POST', '/api/alerts', { endpoint: sub.endpoint }); }
  catch (e) { await sub.unsubscribe(); throw e; }
  state = 'on';
}

export async function turnOff() {
  const sub = await current();
  if (sub) { await api('DELETE', '/api/alerts', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
  state = 'off';
}

// Once staff have seen the orders, the alert on the phone can go.
export async function clear() {
  if (state !== 'on') return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  for (const n of await reg?.getNotifications({ tag: 'orders' }) || []) n.close();
}
