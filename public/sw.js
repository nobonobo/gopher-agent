const CACHE = 'gopher-agent-shell-v4';
const SHELL = ['./', 'index.html', 'app.js', 'capture-worklet.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png',
  'assets/gopher/body.png', 'assets/gopher/head.png',
  'assets/gopher/ear-left.png', 'assets/gopher/ear-right.png', 'assets/gopher/eyes-open.png',
  'assets/gopher/eyes-closed.png', 'assets/gopher/eyes-half.png',
  'assets/gopher/mouth-closed.png', 'assets/gopher/mouth-a.png',
  'assets/gopher/mouth-i.png', 'assets/gopher/mouth-u.png',
  'assets/gopher/mouth-e.png', 'assets/gopher/mouth-o.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // API/CDN/model: network only
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
