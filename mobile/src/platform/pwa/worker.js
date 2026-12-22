/* SHELL is generated from the exact exported bytes. */
const cacheName = SHELL.prefix + SHELL.version;
const routes = new Set(SHELL.routes);
const assets = new Set(SHELL.assets);

self.addEventListener('install', (event) => {
  // addAll commits the complete batch or none of it. Integrity rejects an
  // incomplete rollout even if the host serves fallback HTML with status 200.
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(Object.entries(SHELL.integrity).map(([url, integrity]) => new Request(url, {
      cache: 'reload', credentials: 'omit', redirect: 'error', integrity,
    })));
  })());
});

self.addEventListener('activate', (event) => {
  // No skipWaiting or clients.claim: the browser waits for the old controlled
  // clients to leave. Never force a reload or touch the user database.
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(SHELL.prefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
  })());
});

// Push endpoints live beyond an authentication session. Never show the server's
// account-specific title, body or deep link on a shared/locked device.
self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification('DopaFit', {
    body: 'Откройте приложение, чтобы проверить уведомления.', icon: '/icons/icon-192.png', tag: 'dopafit-notification',
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/'));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('authorization') || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const navigation = request.mode === 'navigate';
  let cacheKey = url.pathname;
  if (navigation && SHELL.entry) {
    const path = url.pathname.replace(/\/$/, '') || '/';
    if (!routes.has(path) && !/^\/invite\/[A-Za-z0-9_-]{1,64}$/.test(path)) return;
    cacheKey = SHELL.entry; // Navigation keeps its original path and query for Expo Router.
  } else {
    if (url.search && !(navigation && (url.pathname === '/' || url.pathname.startsWith('/workout/')))) return;
    if (!(navigation ? routes : assets).has(url.pathname)) return;
  }

  // Pin both HTML and static files to the controlling release, even online.
  // Never repair a missing entry with potentially incompatible network bytes.
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(cacheKey) ?? new Response('Offline shell resource unavailable', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  })());
});
