// PWA Service Worker — caches shell for offline + enables install prompt
const CACHE_NAME = "car-sim-v7";
const ASSETS = [
  "./",
  "./index.html",
  "./style/style.css",
  "./js/main.js",
  "./js/engine.js",
  "./js/terrain.js",
  "./js/traffic.js",
  "./js/maps.js",
  "./js/garage3d.js",
  "./js/store.js",
  "./js/cars.js",
  "./js/version.js",
  "./js/diagnose.js",
  "./manifest.json",
  "./icons/icon-192.jpg",
  "./icons/icon-512.jpg"
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS).catch(() => {})));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  // network-first for HTML (so updates propagate), cache-first for assets
  const url = new URL(e.request.url);
  const isHtml = e.request.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname === "/";
  if (isHtml) {
    e.respondWith(
      fetch(e.request).then(r => {
        const copy = r.clone();
        caches.open(CACHE_NAME).then(c => c.put(e.request, copy));
        return r;
      }).catch(() => caches.match(e.request))
    );
  } else {
    e.respondWith(
      caches.match(e.request).then(cached => cached || fetch(e.request).then(r => {
        const copy = r.clone();
        caches.open(CACHE_NAME).then(c => c.put(e.request, copy));
        return r;
      }))
    );
  }
});

// Handle install prompt from page
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});
