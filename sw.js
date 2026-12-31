// Lets the app open without a signal. The network always wins, so updates show on the next
// load; the saved copy is only used when the network fails. Lists are kept by Firestore itself.
const CACHE = 'wishlist';
const SDK = 'https://www.gstatic.com/firebasejs/';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));

self.addEventListener('fetch', function(e) {
  const url = new URL(e.request.url);
  const ours = url.origin === location.origin || url.href.startsWith(SDK);
  if (e.request.method === 'GET' && ours) e.respondWith(answer(e.request, url));
});

async function answer(request, url) {
  const cache = await caches.open(CACHE);
  const key = url.origin + url.pathname;   // no query, so invite links share the one saved page
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(key, res.clone()).catch(() => {});   // a full device still gets the page
    return res;
  } catch (e) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw e;
  }
}
