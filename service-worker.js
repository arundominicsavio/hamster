const CACHE_NAME = "hamster-cache-v4";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./manifest.json",
  "./icon.svg",
  "./icon-maskable.svg",
  "./icon-192.png",
  "./icon-512.png"
];

const CDN_ASSETS = [
  "https://unpkg.com/dexie@4.0.1/dist/dexie.js",
  "https://cdn.jsdelivr.net/npm/chart.js",
  "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap"
];

// Install Event
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Warm up cache with local assets
      return cache.addAll(STATIC_ASSETS).then(() => {
        // Cache CDN assets gracefully so one failure doesn't brick the install
        return Promise.allSettled(CDN_ASSETS.map(url => cache.add(url)));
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

// Fetch Event
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // 1. Bypass Caching for Sync API calls n Google APIs (Sync Expert recommendation)
  const isApiCall = url.pathname.includes("/api/") || 
                    url.hostname.includes("sheets.googleapis.com") ||
                    (url.hostname.includes("googleapis.com") && !url.hostname.includes("fonts.googleapis.com"));
  
  if (isApiCall) return; // Fetch directly from live network!

  // 2. Cache-First for Local Static Assets (Battery n cellular optimization)
  const isLocalAsset = STATIC_ASSETS.some(asset => {
    const assetUrl = new URL(asset, self.location.href);
    return url.pathname === assetUrl.pathname;
  }) || url.pathname === "/" || event.request.mode === "navigate";

  if (isLocalAsset) {
    const cacheKey = (event.request.mode === "navigate" || url.pathname === "/") ? "./index.html" : event.request;
    
    event.respondWith(
      caches.match(cacheKey, { ignoreSearch: true }).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            return caches.open(CACHE_NAME).then((cache) => {
              cache.put(cacheKey, networkResponse.clone());
              return networkResponse;
            });
          }
          return networkResponse;
        }).catch(() => {
          // Nav fallback
          if (event.request.mode === "navigate") {
            return caches.match("./index.html", { ignoreSearch: true });
          }
        });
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
      caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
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

  // 4. Stale-While-Revalidate fallback for general assets
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(event.request).then((cachedResponse) => {
        if (cachedResponse) {
          // Only wake up the mobile radio for background update if online
          if (self.navigator && self.navigator.onLine) {
            fetch(event.request).then((networkResponse) => {
              if (networkResponse && networkResponse.status === 200) {
                cache.put(event.request, networkResponse.clone());
              }
            }).catch(() => {});
          }
          return cachedResponse;
        }
        return fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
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
