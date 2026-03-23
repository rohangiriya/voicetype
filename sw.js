// Minimal service worker for PWA installability + offline shell caching
const CACHE_NAME = 'voicetype-v2';
const SHELL_FILES = ['./', 'index.html', 'style.css', 'app.js', 'icon.svg'];

self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES))
    );
    self.skipWaiting();
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        )
    );
    self.clients.claim();
});

self.addEventListener('fetch', (e) => {
    // Network-first for API calls, cache-first for app shell
    if (e.request.url.includes('generativelanguage.googleapis.com') ||
        e.request.url.includes('api.openai.com')) {
        return; // Let network handle API calls
    }

    e.respondWith(
        caches.match(e.request).then((cached) => cached || fetch(e.request))
    );
});
