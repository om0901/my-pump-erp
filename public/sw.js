// Self-cleanup Service Worker for pure-cloud Vercel deployment:
// Purges any legacy offline caches (mypump-erp-v1/v2) so stale JS bundles never load.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => {
        clients.forEach((client) => {
          if (client && typeof client.navigate === 'function') {
            client.navigate(client.url).catch(() => {});
          }
        });
      })
      .catch(() => {})
  );
});
