const CACHE_NAME = "hamster-cache-v8";
// Core app shell — install MUST fail if any of these are missing (app can't run without them).
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./manifest.json"
];
// Non-essential assets — cached best-effort so one missing icon doesn't brick the install.
const OPTIONAL_ASSETS = [
  "./icon.svg",
  "./icon-maskable.svg",
  "./icon-192.png",
  "./icon-512.png"
];
const STATIC_ASSETS = [...CORE_ASSETS, ...OPTIONAL_ASSETS];

const CDN_ASSETS = [
  "https://unpkg.com/dexie@4.0.1/dist/dexie.js",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.2/dist/chart.umd.js",
  "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap"
];

// Install Event
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Core shell is atomic (must all succeed); optional + CDN assets are best-effort.
      return cache.addAll(CORE_ASSETS).then(() => {
        return Promise.allSettled([
          ...OPTIONAL_ASSETS.map(url => cache.add(url)),
          ...CDN_ASSETS.map(url => cache.add(url))
        ]);
      });
    })
  );
});

// Activate Event
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// A response is cacheable if it's a normal 200 OR an opaque cross-origin response
// (status 0, type "opaque") — the latter is how no-cors CDN/font responses arrive.
function isCacheable(res) {
  return res && (res.status === 200 || res.status === 0);
}

// Fetch Event
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // 1. Bypass Caching for Sync API calls n Google APIs (Sync Expert recommendation)
  const isSyncOrGoogleApi = url.pathname.includes("/api/") ||
                            (url.hostname.includes("googleapis.com") && !url.hostname.includes("fonts"));
  if (isSyncOrGoogleApi) return;

  // 2. Local Static Asset caching (Cache-First strategy)
  const isLocalAsset = STATIC_ASSETS.some(asset => {
    const assetUrl = new URL(asset, self.location.href);
    return assetUrl.pathname === url.pathname;
  }) || url.pathname === "/" || url.pathname.endsWith("index.html");

  if (isLocalAsset) {
    const cacheKey = url.pathname.endsWith("index.html") || url.pathname === "/" ? "./index.html" : "." + url.pathname;
    event.respondWith(
      caches.match(cacheKey).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            return caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, networkResponse.clone());
              return networkResponse;
            });
          }
          return networkResponse;
        }).catch(() => {});
      })
    );
    return;
  }

  // 3. Cache-First with Network Fallback for version-locked CDNs and Fonts
  const isCDN = CDN_ASSETS.includes(event.request.url) || 
                url.hostname.includes("fonts.gstatic.com") || 
                url.hostname.includes("fonts.googleapis.com") ||
                url.hostname.includes("unpkg.com") ||
                url.hostname.includes("cdn.jsdelivr.net");

  if (isCDN) {
    event.respondWith(
      caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(event.request).then((networkResponse) => {
          if (isCacheable(networkResponse)) {
            return caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, networkResponse.clone());
              return networkResponse;
            });
          }
          return networkResponse;
        }).catch(() => {});
      })
    );
    return;
  }

  // 4. Stale-While-Revalidate fallback for general assets
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(event.request).then((cachedResponse) => {
        if (cachedResponse) {
          // Only wake up the mobile radio for background update if online
          if (self.navigator && self.navigator.onLine) {
            const revalidatePromise = fetch(event.request).then((networkResponse) => {
              if (isCacheable(networkResponse)) {
                return caches.open(CACHE_NAME).then((cache) => {
                  return cache.put(event.request, networkResponse.clone());
                });
              }
            }).catch(() => {});
            event.waitUntil(revalidatePromise);
          }
          return cachedResponse;
        }
        return fetch(event.request).then((networkResponse) => {
          if (isCacheable(networkResponse)) {
            cache.put(event.request, networkResponse.clone());
          }
          return networkResponse;
        }).catch(() => {});
      });
    })
  );
});

// Listener for manual skipWaiting prompter
self.addEventListener("message", (event) => {
  if (event.data && event.data.action === "skipWaiting") {
    self.skipWaiting();
  }
});
