/* Training: works offline (same approach as Finances and Rutas de Estancos).
   The app always opens from the copy saved on the phone (instantly, with or without signal)
   and, when online, refreshes that copy in the background. It tells the open app
   which version it got; if it is another one, the app reloads itself as soon as you are not typing ("Updating the app…").
   Calls to Google (Apps Script) never go through this cache. */
const C = 'training-2026.12.23-22';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon.png', 'icon-192.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(C)
      .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

const versionOf = t => { const m = String(t).match(/APP_VERSION = '([^']+)'/); return m ? m[1] : null; };
async function tell(version, waits = [0, 1500, 4000]) {
  // the page may still be starting up: tell it a few times (it ignores repeats)
  for (const wait of waits) {
    await new Promise(r => setTimeout(r, wait));
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    cs.forEach(c => c.postMessage({ type: 'update', version }));
  }
}

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter(k => k.startsWith('training-') && k !== C).map(k => caches.delete(k)));
    await self.clients.claim();
    // a new worker brings the new page in its own cache: tell open pages which version that is
    const hit = await (await caches.open(C)).match(new URL('index.html', self.registration.scope).href);
    if (hit) tell(versionOf(await hit.text()));
  })());
});

async function refresh(req, cache) {
  try {
    const res = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
    if (!res || !res.ok) return res;
    const isPage = req.mode === 'navigate' || /(\/|index\.html)$/.test(new URL(req.url).pathname);
    const version = isPage ? versionOf(await res.clone().text()) : null;
    if (isPage) {
      // the page is stored under both names ('./' and 'index.html') so an old copy is never opened
      const scope = self.registration.scope;
      await cache.put(new URL('./', scope).href, res.clone());
      await cache.put(new URL('index.html', scope).href, res.clone());
    } else {
      const key = new URL(req.url); key.search = '';
      await cache.put(key.href, res.clone());
    }
    if (version) tell(version);   // every time: an open page may have missed it, and it ignores its own version. Not awaited: never holds up a new worker
    return res;
  } catch (err) {
    return null;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) return;   // Google: straight to the network
  e.respondWith((async () => {
    const cache = await caches.open(C);
    const isPage = req.mode === 'navigate' || /(\/|index\.html)$/.test(u.pathname);
    const key = isPage ? new URL('index.html', self.registration.scope).href : (() => { const k = new URL(req.url); k.search = ''; return k.href; })();
    const cached = await cache.match(key);
    const fresh = refresh(req, cache);
    e.waitUntil(fresh);
    if (cached) return cached;
    const res = await fresh;
    return res || new Response('Offline', { status: 503 });
  })());
});

/* the evening notice (apps-script/Push.gs sends it, empty). A tap opens the journal of that day. */
self.addEventListener('push', e => {
  const d = new Date(Date.now() - 4 * 36e5);                        // until 4 in the morning it is still about the day before
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  e.waitUntil(self.registration.showNotification('How was your day?', { body: 'Write it in the journal: feel, pain and habits.', icon: 'icon-192.png', tag: 'journal', data: { day } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const day = (e.notification.data || {}).day || '';
  e.waitUntil((async () => {
    const [c] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!c) return self.clients.openWindow(new URL('./#journal=' + day, self.registration.scope).href);
    c.postMessage({ type: 'journal', day }); return c.focus();
  })());
});
