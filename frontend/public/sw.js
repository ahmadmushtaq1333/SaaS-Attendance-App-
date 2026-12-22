const CACHE_NAME = "quorum-v2";
const STATIC_ASSETS = [
  "/manifest.json",
  "/favicon.svg",
  "/quorum.svg",
  "/icons.svg",
];

// Install service worker and cache lightweight static assets only
self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

// Activate service worker and purge legacy caches (including quorum-v1)
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key !== CACHE_NAME) {
              return caches.delete(key);
            }
            return Promise.resolve();
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const { request } = e;

  // Only handle same-origin GET requests; never intercept API calls or well-known verification manifests
  if (request.method !== "GET") return;
  if (!request.url.startsWith(self.location.origin)) return;
  if (request.url.includes("/api/")) return;
  if (request.url.includes("/.well-known/")) return;

  // Network-first for HTML / SPA navigations so Vercel deployments always load fresh index.html
  const accept = request.headers.get("accept") || "";
  if (request.mode === "navigate" || accept.includes("text/html")) {
    e.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy)).catch(() => {});
          }
          return networkResponse;
        })
        .catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Cache-first for versioned static assets (/assets/*, icons, manifest)
  e.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) return cachedResponse;
      return fetch(request);
    })
  );
});
