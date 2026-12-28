// Offline support for the paid copy only (index.html registers this file only when SELL.on is true).
// Network first: when online you always get the newest version; the cache is only used when offline.
// It never touches trades, which stay in the browser's localStorage.
const CACHE = 'tradeleak-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(r).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(r, copy)); }
      return res;
    }).catch(() => caches.match(r).then((m) => m || caches.match('./')))
  );
});
