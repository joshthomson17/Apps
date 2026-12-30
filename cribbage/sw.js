/* Offline shell for one app. build.py writes a copy into each app's folder.
   Every app on this site shares one origin, so only ever touch this app's own cache. */
const APP = 'cribbage';
const CACHE = APP + '-v1';
const ASSETS = ['./', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(APP + '-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Network first, revalidating with the server so a new version shows up straight away. */
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  const refresh = req.headers.has('x-app-refresh'); // the Refresh button wants the network or an honest failure
  const key = refresh || req.mode === 'navigate' ? './' : req;
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}));
      }
      return res;
    } catch (err) {
      const hit = refresh ? null : await (await caches.open(CACHE)).match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});
