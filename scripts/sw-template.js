// Service worker for offline use. Generated into dist/sw.js by the build (vite.config.ts),
// which fills in VERSION and SHELL. Same-origin only; nothing is ever sent anywhere.
//
// - The app shell (HTML, JS, CSS) is cached at install: small, a few hundred KB.
// - Other same-origin files are cached the first time they are used.
// - Models and the runtime wasm are not handled here: the app downloads them in parts,
//   checks them, and keeps them in its own cache, so a device only stores what it uses.

const VERSION = '__VERSION__';
const SHELL = __SHELL__;
const CACHE = `removebg-app-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('removebg-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function put(request, response) {
  if (response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE).then((c) => c.put(request, copy));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Models and the runtime binary are cached and checked by the app itself.
  if (url.pathname.includes('/models/') || url.pathname.includes('/ort/')) return;

  if (req.mode === 'navigate') {
    // Network first so updates show up, the cached page when offline.
    event.respondWith(
      fetch(req)
        .then((r) => put(req, r))
        .catch(async () => {
          const hit = await caches.match(req, { ignoreSearch: true, ignoreVary: true });
          if (hit) return hit;
          const page = url.pathname.replace(/\/[^/]*$/, '/');
          return (await caches.match(page, { ignoreVary: true })) || caches.match(SHELL[0], { ignoreVary: true });
        }),
    );
    return;
  }

  // Hashed assets never change: cache first, then network (and keep a copy). ignoreVary
  // because module scripts loaded by workers are CORS requests with different headers than
  // the precache request, and a Vary header would otherwise make the lookup miss.
  event.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((r) => put(req, r))));
});
