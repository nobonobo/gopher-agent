const CACHE = 'gopher-agent-shell-v1';
const SHELL = ['./', 'index.html', 'app.js', 'capture-worklet.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png',
  'assets/gopher/base-faceless.png', 'assets/gopher/eyes-open.png',
  'assets/gopher/eyes-closed.png', 'assets/gopher/mouth-closed.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // API/CDN/model: network only
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
