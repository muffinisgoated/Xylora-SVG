'use strict';
const PREFIX = '/svg-37b05d01f530/';
const CACHE = 'xylora-svg-3e3fd341f01fc463f0d2d4538da54ccf62963e19d55d17b4516e906041c9912d';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname.startsWith(PREFIX) ? '/' + url.pathname.slice(PREFIX.length) : url.pathname;
  if (path === '/boot.html' || path === '/boot.js' || path === '/sw.js') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(PREFIX + path.slice(1), { ignoreSearch: true });
    if (cached) return cached;
    if (url.pathname.startsWith(PREFIX)) {
      const upstream = new URL(path + url.search, self.location.origin);
      return fetch(new Request(upstream, event.request));
    }
    return fetch(event.request);
  })());
});
