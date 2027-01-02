// Keeps the app and every opened book available offline.
const SHELL = "shell-v1", BOOKS = "books-v1";
self.addEventListener("install", e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(["./", "sync.js", "bricolage.woff2", "manifest.webmanifest", "icon-192.png"])));
  self.skipWaiting();
});
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

async function bookFile(request) {
  const store = await caches.open(BOOKS);
  const saved = await store.match(request);
  if (saved) return saved;
  const r = await fetch(request);
  if (r.ok) await store.put(request, r.clone());
  return r;
}
async function appFile(request) {
  const store = await caches.open(SHELL);
  try {
    const r = await fetch(request);
    if (r.ok) await store.put(request, r.clone());
    return r;
  } catch (e) {
    const saved = await store.match(request, { ignoreSearch: true });
    if (saved) return saved;
    throw e;
  }
}
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(url.pathname.includes("/pg/") ? bookFile(e.request) : appFile(e.request));
});
