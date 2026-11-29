/* TOKOKU — service worker.
 * Hanya menyimpan berkas tampilan (index, css, js, ikon) agar aplikasi cepat terbuka dan bisa dipasang.
 * Data (panggilan ke Google Apps Script) TIDAK PERNAH disimpan: selalu langsung ke server.
 * Strategi: jaringan dulu, cadangan dari simpanan — jadi pembaruan di GitHub langsung terpakai. */
const VERSI = 'tokoku-v4';
const INTI = ['./', 'index.html', 'css/style.css', 'js/config.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSI).then(c => c.addAll(INTI)).then(() => self.skipWaiting()).catch(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSI).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== self.location.origin) return;   // GAS, font, dan CDN lewat langsung
  e.respondWith(
    fetch(r).then(res => {
      if (res && res.ok) { const salin = res.clone(); caches.open(VERSI).then(c => c.put(r, salin)); }
      return res;
    }).catch(() => caches.match(r).then(m => m || (r.mode === 'navigate' ? caches.match('index.html') : undefined)))
  );
});
