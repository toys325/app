const CACHE_NAME = "katalog-master-v5";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./config.js",
  "./db.js",
  "./app.js",
  "./barcode-scan.js",
  "./count.js",
  "./manifest.json",
  "./icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Jangan cache request ke GitHub raw data atau Cloudflare Worker agar data selalu segar
  if (
    event.request.method !== "GET" ||
    url.hostname.includes("raw.githubusercontent.com") ||
    url.hostname.includes("workers.dev")
  ) {
    return;
  }

  // Strategi Stale-While-Revalidate untuk file app & library CDN
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
