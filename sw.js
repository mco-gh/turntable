// Offline support: precache the app shell, fetch fresh when online, fall back to the cache offline.
// Spotify, its player and the lyrics library are other origins and never cached here.
// Bump VERSION whenever any file below changes.
const VERSION = 'v21';
const CACHE = `turntable-${VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './i18n.js',
  './languages/en.js',
  './languages/fr.js',
  './languages/es.js',
  './languages/de.js',
  './deck.js',
  './demo.js',
  './lyrics.js',
  './labels.js',
  './sound.js',
  './spotify.js',
  './store.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('turntable-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Coming back from Spotify's sign-in (?code=...) must always reach the page fresh.
  if (url.searchParams.has('code') || url.searchParams.has('error')) return;
  // The demo records' audio streams in pieces (range requests): leave it to the browser.
  if (url.pathname.includes('/music/')) return;

  // Network first, so a new version shows up on the very next load; the cache is the
  // fallback for when you're offline.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(request, { cache: 'no-cache' });
      if (fresh.ok) event.waitUntil(cache.put(request, fresh.clone()));
      return fresh;
    } catch {
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;
      if (request.mode === 'navigate') return (await cache.match('./index.html')) ?? Response.error();
      return Response.error();
    }
  })());
});
