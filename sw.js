// Kill-switch Service Worker — unregisters itself + clears all caches
self.addEventListener("install", e => {
  self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    } catch(_){}
    await self.registration.unregister();
    const clients = await self.clients.matchAll({type: "window"});
    clients.forEach(c => c.navigate(c.url));
  })());
});
self.addEventListener("fetch", e => {
  // Always go straight to network — no caching
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
