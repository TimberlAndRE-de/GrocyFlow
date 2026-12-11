/// <reference lib="webworker" />
import { version } from '$app/env';
const sw = self as unknown as ServiceWorkerGlobalScope;
const cacheName = `grocyflow-public-${version}`;
const publicAssets = [
  '/offline.html',
  '/icon-192.png',
  '/icon-512.png',
  '/icon.svg',
  '/manifest.webmanifest',
];
sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(cacheName).then((cache) => cache.addAll(publicAssets)),
  );
});
sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('grocyflow-public-') && k !== cacheName)
            .map((k) => caches.delete(k)),
        ),
      ),
  );
});
sw.addEventListener('fetch', (event) => {
  if (
    event.request.method !== 'GET' ||
    new URL(event.request.url).origin !== sw.location.origin
  )
    return;
  if (publicAssets.includes(new URL(event.request.url).pathname))
    event.respondWith(
      caches
        .match(event.request)
        .then((cached) => cached || fetch(event.request)),
    );
  else if (event.request.mode === 'navigate')
    event.respondWith(
      fetch(event.request).catch(
        async () => (await caches.match('/offline.html'))!,
      ),
    );
  // Never cache private HTML, API responses, images, or mutation requests.
});
