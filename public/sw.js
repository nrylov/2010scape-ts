/* Service worker of the 2010scape web client: keeps the client itself on the device, like the game cache (src/cache/store.ts) keeps the game data.
 * - /assets/<name>-<hash>.js|css|...  immutable: cache first, never revalidated (a new build has new names)
 * - /mobile-assets/*                  cache first, refreshed in the background once a day
 * - the page, manifest and /config.json  network first (3 s), the cached copy when offline or slow
 * Never touches /socket (JS5 and game traffic), /__diag or non-GET requests. Caches are named rs623-*; the page clears them with the game cache. */
const ASSETS = 'rs623-assets-v1', SHELL = 'rs623-shell-v2', MAX_ASSETS = 80, DAY = 86400000;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (/^rs623-/.test(k) && k !== ASSETS && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
const trim = async cache => { const keys = await cache.keys(); for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(k); };
async function cacheFirst(req, cacheName, maxAge) {
  const cache = await caches.open(cacheName), hit = await cache.match(req);
  const refresh = () => fetch(req).then(async res => { if (res.ok && res.status === 200) { await cache.put(req, res.clone()); if (cacheName === ASSETS) await trim(cache); } return res; });
  if (hit) {
    if (maxAge) { const d = Date.parse(hit.headers.get('date') || '') || 0; if (Date.now() - d > maxAge) refresh().catch(() => {}); }
    return hit;
  }
  return refresh();
}
// Stored by path, so every start address (?mobile=1, ?debug...) shares one copy of the page. A slow answer still replaces the stored
// copy when it arrives, so a new build is picked up even on a link that always takes longer than the 3 s.
async function networkFirst(e) {
  const req = e.request, key = new URL(req.url).pathname, cache = await caches.open(SHELL);
  const net = fetch(req).then(async res => { if (res.ok && res.status === 200) await cache.put(key, res.clone()); return res; });
  e.waitUntil(net.catch(() => {}));
  try {
    return await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 3000))]);
  } catch {
    return (await cache.match(key)) || net;
  }
}
// The page lists the hashed files it has loaded so far (they were fetched before this worker controlled it): keep them too, so the
// very next visit already starts from the device.
self.addEventListener('message', e => {
  if (!e.data || e.data.t !== 'precache' || !Array.isArray(e.data.urls)) return;
  e.waitUntil((async () => {
    // the first visit's page and config were loaded before this worker controlled it: store them for a slow or offline next start
    const shell = await caches.open(SHELL);
    for (const p of ['/', '/config.json']) { try { if (!await shell.match(p)) { const res = await fetch(p); if (res.ok) await shell.put(p, res); } } catch { /* next visit */ } }
    const cache = await caches.open(ASSETS);
    for (const u of e.data.urls.slice(0, 40)) {
      try { const url = new URL(u, self.location.origin); if (url.origin !== self.location.origin || !/^\/assets\/.*-[A-Za-z0-9_-]{6,}\.\w+$/.test(url.pathname) || await cache.match(url.pathname)) continue; const res = await fetch(url.pathname, { cache: 'force-cache' }); if (res.ok) await cache.put(url.pathname, res); } catch { /* next visit */ }
    }
    await trim(cache);
  })());
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (p.startsWith('/assets/') && /-[A-Za-z0-9_-]{6,}\.\w+$/.test(p)) e.respondWith(cacheFirst(req, ASSETS, 0));
  else if (p.startsWith('/mobile-assets/')) e.respondWith(cacheFirst(req, SHELL, DAY));
  else if (req.mode === 'navigate' || p === '/config.json' || p === '/manifest.webmanifest') e.respondWith(networkFirst(e));
});
