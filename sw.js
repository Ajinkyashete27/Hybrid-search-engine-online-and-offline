/**
 * NexSearch — Network-First Offline Service Worker (v4)
 *
 * Strategy:
 * - Same-origin app shell (index.html, manifest.json, icons):
 *     Network-first so online visits always get fresh updates,
 *     with automatic Cache Storage fallback when offline!
 * - Google Fonts:
 *     Stale-while-revalidate so cached fonts keep working offline.
 * - External Search / Proxy APIs:
 *     Network-only (app handles offline search & cached queries in IndexedDB).
 */

const CACHE_NAME = 'nexsearch-shell-v5';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './data/offline-dataset.js',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(
        SHELL_ASSETS.map(function (asset) {
          return cache.add(new Request(asset, { cache: 'reload' })).catch(function (err) {
            console.warn('[SW] Failed to precache:', asset, err);
          });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) {
          return caches.delete(k);
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // External APIs & favicons -> network only, graceful JSON fallback when offline
  if (url.origin !== self.location.origin) {
    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
      event.respondWith(
        caches.open(CACHE_NAME).then(function (cache) {
          return cache.match(req).then(function (cached) {
            var net = fetch(req).then(function (resp) {
              if (resp && resp.ok) cache.put(req, resp.clone());
              return resp;
            }).catch(function () { return cached; });
            return cached || net;
          });
        })
      );
      return;
    }

    event.respondWith(
      fetch(req).catch(function () {
        return new Response(JSON.stringify({ offline: true }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });
      })
    );
    return;
  }

  // Live backend API endpoints -> always network-only, never cache
  if (url.pathname.indexOf('/api/') === 0) {
    event.respondWith(
      fetch(req).catch(function () {
        return new Response(JSON.stringify({ ok: false, offline: true }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });
      })
    );
    return;
  }

  // Don't intercept clear.html cache-buster
  if (url.pathname.endsWith('/clear.html')) return;

  // Same-origin app shell -> Network-first with Cache fallback
  event.respondWith(
    fetch(req).then(function (resp) {
      if (resp && resp.status === 200 && resp.type === 'basic') {
        var copy1 = resp.clone();
        var copy2 = req.mode === 'navigate' ? resp.clone() : null;
        caches.open(CACHE_NAME).then(function (cache) {
          cache.put(req, copy1);
          if (copy2) cache.put(new Request('./index.html'), copy2);
        }).catch(function () {});
      }
      return resp;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (cached) {
        if (cached) return cached;
        if (req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') !== -1) {
          return caches.match('./index.html');
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
