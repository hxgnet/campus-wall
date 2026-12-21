const VERSION = 'campus-wall-shell-v7';
const SHELL = [ '/', '/index.html' ];
const MEDIA_CACHE = 'campus-wall-media-v4';
const MAX_MEDIA_ITEMS = 300;
let mediaCacheEnabled = true;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  // 每次正式版本升级时清除所有旧 Cache Storage（包括媒体缓存），让所有用户只更新一次。
  // 不触碰 localStorage / IndexedDB / Cookie，保留登录态、设置和本地布局偏好。
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== VERSION && key !== MEDIA_CACHE).map((key) => caches.delete(key)));
    const shell = await caches.open(VERSION);
    await shell.addAll(SHELL).catch(() => {});
    await self.clients.claim();
  })());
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
  // API 响应不进入 Service Worker 缓存，避免账号数据串用。
  if (url.pathname.startsWith('/api/')) return;
  // JS/CSS/字体等构建资源一律走网络，不做 Cache-First，避免 APK WebView
  // 长期持有旧页面壳却加载不到对应懒加载模块。
  if (request.destination === 'script' || request.destination === 'style' ||
      request.destination === 'worker' || /\.(?:mjs|js|css)(?:$|\?)/i.test(url.pathname)) return;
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
    event.respondWith(fetch(request, { cache: 'no-store' }).then((response) => {
      if (response.ok) caches.open(VERSION).then((cache) => cache.put('/index.html', response.clone()));
      return response;
    }).catch(async () => (await caches.match('/index.html')) || (await caches.match('/')) || new Response('页面暂时离线，请稍后重试。', { status: 503 })));
  }
});
