// Keeps the app opening without a network. Always tries the network first, so updates show at once.
const CACHE = 'pms-v1';
const MODEL = '/reader/model-1/'; // big and never changed: a new version gets a new folder name
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Sign-in pages (/__/) and the API are never cached.
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/__/')) return;
  if (url.pathname.startsWith(MODEL)) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const kept = await c.match(e.request);
      if (kept) return kept;
      const res = await fetch(e.request);
      if (res.ok) e.waitUntil(c.put(e.request, res.clone()));
      return res;
    }));
    return;
  }
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)));
    }
    return res;
  }).catch(async () => (await caches.match(e.request)) ||
    (e.request.mode === 'navigate' && await caches.match('/')) || Response.error()));
});
