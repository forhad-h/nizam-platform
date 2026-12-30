/* global self, caches */
// Nizam's service worker (Plan 13): keeps the app's own pages and files on the
// device so it starts with no network at all. Only same-origin GETs are
// handled; the API, Keycloak, the collab server and map tiles are other
// origins and go straight to the network (the app keeps its own copies of the
// maps and room details, and signing out deletes them).
const CACHE = "nizam-app-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith("nizam-app-") && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

// The page asks us to keep the files it already loaded before we were in charge.
self.addEventListener("message", (event) => {
  const urls = event.data && event.data.type === "keep" && Array.isArray(event.data.urls) ? event.data.urls : [];
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const url of urls) {
        const u = new URL(url, self.location.origin);
        if (u.origin !== self.location.origin || !keepable(u)) continue;
        try {
          const res = await fetch(u, { credentials: "same-origin" });
          if (res.ok) await cache.put(pageKey(u), res);
        } catch {
          // Offline already: keep what we have.
        }
      }
    })(),
  );
});

/** Pages are kept by path alone: the room is in the query, and the page reads it in the browser. */
const pageKey = (u) => (u.pathname.startsWith("/_next/") || u.pathname.startsWith("/vendor/") ? u.href : new URL(u.pathname, u.origin).href);
const keepable = (u) => !u.pathname.startsWith("/auth/") && !u.pathname.startsWith("/_next/data/") && !u.searchParams.has("_rsc");

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin || !keepable(u)) return;

  // Built files never change under the same name: the device's copy first.
  if (u.pathname.startsWith("/_next/static/") || u.pathname.startsWith("/vendor/")) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
        return res;
      })(),
    );
    return;
  }

  // Pages and everything else: the network first, the device's copy when it fails.
  event.respondWith(
    (async () => {
      try {
        const res = await fetch(req);
        if (res.ok && res.type === "basic") (await caches.open(CACHE)).put(pageKey(u), res.clone());
        return res;
      } catch (err) {
        const hit = await caches.match(pageKey(u));
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});
