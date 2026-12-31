// アプリの部品だけをキャッシュする（ネット優先）。本文・目録は IndexedDB にあり、ここには入れない。
const CACHE = 'slib-v1116';
const ASSETS = ['./', 'index.html', 'style.css', 'js/app.js', 'js/db.js', 'js/audio.js', 'js/de.js', 'js/notes.js', 'js/dict.js', 'manifest.webmanifest', 'icon.svg', 'icon.png', 'candidates.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('slib-') && k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // HTTPキャッシュに古い版が残らないよう、毎回サーバーに確かめる
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
