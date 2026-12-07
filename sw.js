// Offline-First PWA Service Worker (v12)
const CACHE_NAME = 'parking-asistent-v12';

const MANIFEST_PAYLOAD = {
  "id": "/",
  "name": "Parking Asistent",
  "short_name": "Parking",
  "description": "Brzo i jednostavno SMS plaćanje parkinga po zonama u Srbiji i regionu.",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#0f172a",
  "theme_color": "#0f172a",
  "lang": "sr",
  "icons": [
    {
      "src": "/icon-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/icon-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "maskable"
    },
    {
      "src": "/icon-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/icon-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "maskable"
    }
  ]
};

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon.svg',
  '/favicon-32x32.png',
  '/favicon-16x16.png'
  /*__PRECACHE_ASSETS__*/
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.allSettled(
        STATIC_ASSETS.map((url) =>
          fetch(url, { cache: 'no-cache', credentials: 'same-origin' }).then((res) => {
            if (res && res.ok && res.status === 200 && !res.redirected) {
              return cache.put(url, res);
            }
          })
        )
      );
    })
  );
});

self.addEventListener('activate', (event) => {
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

// Cache-First Offline-First fetch strategy with silent background updates
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }

  const url = new URL(event.request.url);
  if (!url.protocol.startsWith('http') || url.origin !== self.location.origin) {
    return;
  }

  // Never intercept Vite dev server internal source modules
  if (url.pathname.startsWith('/@') || url.pathname.startsWith('/src') || url.pathname.startsWith('/node_modules')) {
    return;
  }

  // 1. Navigation / App Shell ('/' or '/index.html') -> Cache-First for instant standalone launch
  if (event.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cachedShell = (await cache.match('/index.html')) || (await cache.match('/'));

        const revalidateShellInBackground = () => {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return Promise.resolve();
          }
          return fetch('/index.html', { cache: 'no-cache', credentials: 'same-origin' })
            .then((networkRes) => {
              const contentType = networkRes.headers.get('content-type') || '';
              if (networkRes.ok && networkRes.status === 200 && !networkRes.redirected && contentType.includes('text/html')) {
                return Promise.all([
                  cache.put('/index.html', networkRes.clone()),
                  cache.put('/', networkRes),
                ]);
              }
            })
            .catch(() => {});
        };

        if (cachedShell) {
          // Serve local cached app shell instantaneously; check updates silently in background
          event.waitUntil(revalidateShellInBackground());
          return cachedShell;
        }

        // First-ever visit when cache is empty: fetch and store shell
        try {
          const networkRes = await fetch(event.request, { credentials: 'same-origin' });
          const contentType = networkRes.headers.get('content-type') || '';
          if (networkRes.ok && networkRes.status === 200 && contentType.includes('text/html')) {
            await Promise.all([
              cache.put('/index.html', networkRes.clone()),
              cache.put('/', networkRes.clone()),
            ]);
          }
          return networkRes;
        } catch {
          return new Response(
            '<!doctype html><html lang="sr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Parking asistent</title></head><body style="background:#07111e;color:#f1f5f9;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:24px;"><div><h2>Parking asistent</h2><p>Povežite se na internet pri prvom pokretanju radi čuvanja lokalne verzije.</p></div></body></html>',
            { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        }
      })()
    );
    return;
  }

  // 2. Web App Manifest -> Cache-First with embedded pristine JSON fallback
  if (url.pathname === '/manifest.json' || url.pathname.endsWith('manifest.json')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cachedManifest = await cache.match('/manifest.json');

        const refreshManifest = () => {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return Promise.resolve();
          }
          return fetch('/manifest.json', { cache: 'no-cache', credentials: 'include' })
            .then((networkRes) => {
              const contentType = networkRes.headers.get('content-type') || '';
              if (networkRes.ok && networkRes.status === 200 && contentType.includes('application/json')) {
                return cache.put('/manifest.json', networkRes);
              }
            })
            .catch(() => {});
        };

        if (cachedManifest) {
          event.waitUntil(refreshManifest());
          return cachedManifest;
        }

        event.waitUntil(refreshManifest());
        return new Response(JSON.stringify(MANIFEST_PAYLOAD), {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-cache',
          },
        });
      })()
    );
    return;
  }

  // 3. Fallback for legacy icon requests
  if (url.pathname.includes('pwa-144') || url.pathname.includes('pwa-96')) {
    event.respondWith(
      caches.match('/icon-192.png').then((res) => res || fetch('/icon-192.png'))
    );
    return;
  }

  // 4. Cache-First for all core application assets (JS, CSS, icons, fonts, local data)
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = (await cache.match(event.request)) || (await cache.match(url.pathname));
      const isImmutableHashedAsset = url.pathname.startsWith('/assets/');

      const revalidateAssetInBackground = () => {
        if (isImmutableHashedAsset) return Promise.resolve();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return Promise.resolve();
        }
        return fetch(event.request, { credentials: 'same-origin' })
          .then((networkRes) => {
            if (!networkRes || !networkRes.ok || networkRes.status !== 200 || networkRes.redirected) {
              return;
            }
            const ct = networkRes.headers.get('content-type') || '';
            const expectsNonHtml = /\.(js|mjs|css|png|jpg|jpeg|svg|ico|webp|woff2?|json)$/i.test(url.pathname);
            if (expectsNonHtml && ct.includes('text/html')) {
              return;
            }
            return cache.put(event.request, networkRes);
          })
          .catch(() => {});
      };

      if (cached) {
        if (!isImmutableHashedAsset) {
          event.waitUntil(revalidateAssetInBackground());
        }
        return cached;
      }

      try {
        const networkRes = await fetch(event.request, { credentials: 'same-origin' });
        if (networkRes && networkRes.ok && networkRes.status === 200 && !networkRes.redirected) {
          const ct = networkRes.headers.get('content-type') || '';
          const expectsNonHtml = /\.(js|mjs|css|png|jpg|jpeg|svg|ico|webp|woff2?|json)$/i.test(url.pathname);
          if (!(expectsNonHtml && ct.includes('text/html'))) {
            await cache.put(event.request, networkRes.clone());
          }
        }
        return networkRes;
      } catch {
        return new Response('', { status: 504, statusText: 'Offline' });
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const action = event.action;
  const sessionData = event.notification.data || {};

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          if (action === 'extend') {
            client.postMessage({ type: 'PARKING_ACTION', action: 'extend', sessionData });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        const urlToOpen = action === 'extend' ? '/?action=extend' : '/';
        return self.clients.openWindow(urlToOpen);
      }
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SCHEDULE_SESSION_ALERT') {
    console.log('Session alert received in ServiceWorker:', event.data.session?.id);
  }
});
