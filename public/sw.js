/* זולמטר – Service Worker: מעטפת אופליין, מטמון תוצאות ותמונות */
const VERSION = 'zm-v1';
const SHELL = `${VERSION}-shell`;
const API = `${VERSION}-api`;
const IMG = `${VERSION}-img`;
const SHELL_FILES = ['/', '/index.html', '/styles.css', '/app.js', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cacheName, max) {
  const c = await caches.open(cacheName);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // API: network first, cached copy when offline
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(API).then((c) => c.put(req, copy)).then(() => trim(API, 40)); }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } })))
    );
    return;
  }

  // Page navigations: network first, fall back to cached app shell
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }

  // Same-origin static: stale-while-revalidate
  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req).then((res) => { if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone())); return res; }).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // Product images & fonts from other sites: cache first (opaque responses are fine for <img>)
  if (req.destination === 'image' || req.destination === 'font' || req.destination === 'style') {
    e.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(IMG).then((c) => c.put(req, copy)).then(() => trim(IMG, 250));
        return res;
      }).catch(() => cached || Response.error()))
    );
  }
});
