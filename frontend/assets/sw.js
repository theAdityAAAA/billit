// Runs on the shop's phone even when Billit is closed, and shows new-order alerts. It does not touch anything else.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => e.waitUntil((async () => {
  let news = { title: 'New order', body: 'Open Billit to see it.' };      // if the details can't be fetched
  try {
    const res = await fetch('/api/alerts', { signal: AbortSignal.timeout(8000) });
    if (res.ok) news = await res.json();
  } catch {}
  const pages = await self.clients.matchAll({ type: 'window' });
  pages.forEach(p => p.postMessage('orders'));
  const watching = !news.test && pages.some(p => p.visibilityState === 'visible' && new URL(p.url).pathname === '/');      // that page makes its own sound
  await self.registration.showNotification(news.title, {
    body: news.body, icon: '/icon-192.png', tag: 'orders', renotify: !watching, requireInteraction: true,
    ...(watching ? { silent: true } : { vibrate: [300, 150, 300, 150, 300] }),
  });
})()));

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window' }), open = pages.find(p => new URL(p.url).pathname === '/');
    return open ? open.focus() : self.clients.openWindow('/');
  })());
});
