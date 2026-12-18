const CACHE_NAME = 'vk-ledger-shell-v13';
const CORE_SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];
const BUILD_ASSETS = /* __SW_BUILD_ASSETS__ */ [];
const APP_SHELL = Array.from(new Set([...CORE_SHELL, ...BUILD_ASSETS]));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL.map(async (assetUrl) => {
            const res = await fetch(assetUrl, { cache: 'reload' });
            if (!res.ok) {
              throw new Error(`Failed to precache ${assetUrl}: ${res.status}`);
            }
            await cache.put(assetUrl, res);
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache API responses or private receipts in SW
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const cloneA = res.clone();
            const cloneB = res.clone();
            caches.open(CACHE_NAME).then((c) => Promise.all([c.put('/', cloneA), c.put('/index.html', cloneB)]));
          }
          return res;
        })
        .catch(async () => (await caches.match('/')) || (await caches.match('/index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok && (url.pathname.startsWith('/assets/') || APP_SHELL.includes(url.pathname))) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return res;
      });
    })
  );
});
