const V = 'nightwatch-40', SHELL = ['./', 'style.css', 'app.js', 'dome.js', 'sky.json', 'sites.js', 'targets.js', 'gear.js', 'photo.js', 'names.js', 'login.js', 'library.js', 'gear.json', 'leaflet.js', 'leaflet.css', 'font.woff2', 'icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
/* Answers marked no-store, like the page for visitors from outside, never replace the saved full app. */
/* Network first, so the NAS is always the source of truth. The last good copy covers a dead signal. */
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(V), img = u.pathname.includes('/api/img/');
    if (img) { const hit = await c.match(e.request); if (hit) return hit; }
    try { const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), img ? 45000 : 12000); const r = await fetch(e.request.mode === 'navigate' ? e.request.url : e.request, { signal: ctl.signal }); clearTimeout(t); if (r.ok && !r.redirected && !/no-store/.test(r.headers.get('cache-control'))) c.put(e.request, r.clone()); return r; }
    catch (x) { const hit = await c.match(e.request, { ignoreSearch: e.request.mode === 'navigate' }); if (hit) return hit; throw x; }
  })());
});
