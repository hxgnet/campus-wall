const VERSION = 'campus-wall-shell-v3';
const SHELL = [ '/', '/index.html' ];
const MEDIA_CACHE = 'campus-wall-media-v3';
const MAX_MEDIA_ITEMS = 300;
let mediaCacheEnabled = true;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('campus-wall-') && key !== VERSION && key !== MEDIA_CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SET_CACHE_PREFS') { mediaCacheEnabled = event.data.media !== false; return; }
  if (event.data?.type !== 'PREFETCH_MEDIA' || !Array.isArray(event.data.urls) || !mediaCacheEnabled) return;
  event.waitUntil((async () => {
    const cache = await caches.open(MEDIA_CACHE);
    for (const url of event.data.urls.slice(0, MAX_MEDIA_ITEMS)) {
      try {
        const request = new Request(url, { mode: 'no-cors', credentials: 'same-origin' });
        const response = await fetch(request);
        if (response.ok || response.type === 'opaque') await cache.put(request, response);
      } catch { /* offline / inaccessible asset: skip and continue */ }
    }
    const keys = await cache.keys();
    while (keys.length > MAX_MEDIA_ITEMS) await cache.delete(keys.shift());
  })());
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // API 使用带账号隔离的应用数据缓存，避免跨账号泄露
  if (request.destination === 'image' || url.pathname.startsWith('/uploads/')) {
    if (!mediaCacheEnabled) { event.respondWith(fetch(request)); return; }
    event.respondWith((async () => {
      const cache = await caches.open(MEDIA_CACHE);
      const cached = await cache.match(request);
      const network = fetch(request).then(async (response) => {
        if (response.ok || response.type === 'opaque') {
          await cache.put(request, response.clone());
          const keys = await cache.keys();
          while (keys.length > MAX_MEDIA_ITEMS) await cache.delete(keys.shift());
        }
        return response;
      }).catch(() => null);
      return cached || await network || new Response('', { status: 504 });
    })());
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) caches.open(VERSION).then((cache) => cache.put('/index.html', response.clone()));
      return response;
    }).catch(async () => (await caches.match('/index.html')) || (await caches.match('/')) || new Response('页面暂时离线，请稍后重试。', { status: 503 })));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) caches.open(VERSION).then((cache) => cache.put(request, response.clone()));
      return response;
    })));
  }
});
