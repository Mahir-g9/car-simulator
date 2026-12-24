// SW v9 — pass-through, no aggressive caching
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (e) => {
  // Network-first, fallback to cache only if offline
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
