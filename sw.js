// SW v8 — one-time self-unregister + clear caches, then re-register fresh via page
self.addEventListener("install", (e) => {
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: "window" });
    clients.forEach(c => c.navigate(c.url));
  })());
});
self.addEventListener("fetch", (e) => {
  // No caching — network only
  e.respondWith(fetch(e.request).catch(() => new Response("Offline", { status: 503 })));
});
