const CACHE = 'daymark-shell-v13';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/modules/expenses.js', '/modules/habits.js', '/modules/todos.js', '/modules/calendar.js', '/modules/today-overview.js', '/styles/tokens.css', '/styles/layout.css', '/styles/responsive.css', '/styles/features/expenses.css', '/styles/features/habits.css', '/styles/features/today.css', '/styles/features/todos.css', '/styles/features/calendar.css', '/styles/features/history.css', '/styles/features/settings.css', '/styles/features/security.css', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(event.request, copy)); }
    return response;
  })));
});
