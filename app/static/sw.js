// Service Worker : rend l'application disponible hors ligne.
const CACHE = 'flow-v1';
const ASSETS = [
  '/',
  '/static/css/style.css',
  '/static/js/main.js',
  '/static/js/api.js',
  '/static/js/auth.js',
  '/static/js/db-local.js',
  '/static/js/sync.js',
  '/static/js/crypto-client.js',
  '/static/js/session-key.js',
  '/static/js/fec.js',
  '/static/js/traitements.js',
  '/static/js/documents.js',
  '/static/js/documents-store.js',
  '/static/js/pdf.js',
  '/static/js/autocomplete.js',
  '/static/js/bus.js',
  '/static/js/grid.js',
  '/static/js/merge.js',
  '/static/js/theme.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  // La version du soft doit toujours venir du réseau (notification de maj dynamique).
  if (new URL(event.request.url).pathname === '/api/version') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetched = fetch(event.request)
        .then((res) => {
          if (res.ok && event.request.url.startsWith(self.location.origin)) {
            const clone = res.clone();
            caches.open(CACHE).then((c) => c.put(event.request, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetched;
    })
  );
});
