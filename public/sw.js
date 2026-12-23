// Lets the app open without signal. It stores only the app's own files, never orders or patient data.
const CACHE = 'medicine-tracker-1';
const FILES = ['/', '/styles.css', '/app.js', '/core.js', '/shared.js', '/order-form.js', '/orders.js', '/calls.js', '/dashboard.js', '/settings.js',
  '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return;
  const key = event.request.mode === 'navigate' ? '/' : url.pathname;
  if (event.request.mode === 'navigate' && url.pathname !== '/') return;
  // Newest version first. If there is no signal (or it is very slow), use the stored copy.
  const fromNetwork = fetch(event.request).then((response) => {
    if (response.ok && !response.redirected && FILES.includes(key)) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(key, copy));
    }
    return response;
  });
  const stored = () => caches.match(key);
  const slow = new Promise((resolve) => setTimeout(resolve, 6000)).then(stored).then((hit) => hit || fromNetwork);
  event.respondWith(Promise.race([fromNetwork, slow]).catch(async (error) => {
    const hit = await stored();
    if (hit) return hit;
    throw error;
  }));
});
