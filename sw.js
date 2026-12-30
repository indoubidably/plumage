/* PlumAge service worker — makes the whole app work offline.
 *
 * Strategy: precache the app shell on install, serve same-origin GETs
 * cache-first, and fall back to index.html for navigations.
 * BUMP `VERSION` WHENEVER ANY FILE IN `SHELL` CHANGES, or users keep the old copy.
 *
 * Updates: a new version installs in the background and then WAITS. The app shows "A new version of
 * PlumAge is ready." with Refresh, which saves anything pending and sends SKIP_WAITING; the page reloads
 * when the new version takes over. If the person never taps it, the new version starts the next time
 * PlumAge is fully closed and reopened. (The very first install has nothing to replace and starts at once.)
 */
const VERSION = 'plumage-v40';

const SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/db.js',
  './js/config.js',
  './js/settings-screen.js',
  './js/support.js',
  './js/entry.js',
  './js/today-screen.js',
  './js/rating-bar.js',
  './js/cycles.js',
  './js/cycle-review.js',
  './js/calendar-screen.js',
  './js/trends-screen.js',
  './js/patterns.js',
  './js/summary-screen.js',
  './js/summary-data.js',
  './js/summary-draw.js',
  './js/summary-pdf.js',
  './js/pdf.js',
  './js/pdf-fonts.js',
  './js/backup.js',
  './js/data-screen.js',
  './js/notes-screen.js',
  './js/today-banners.js',
  './js/install.js',
  './js/qr.js',
  './js/meds.js',
  './js/feedback.js',
  './js/support-link.js',
  './js/install-counter.js',
  './js/welcome.js',
  './manifest.webmanifest',
  './img/logo-800.png',
  './icons/favicon-32.png',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
  );
});

// "Refresh" on the update banner: take over now.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // the app makes no cross-origin requests

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match(request, { ignoreSearch: true })
        .then((hit) => hit || fetch(request).catch(() => caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((res) => {
        // Runtime-cache other same-origin files (e.g. style.html) for next time.
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy));
        }
        return res;
      });
    })
  );
});
