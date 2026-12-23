// The installed app's helper. It does one thing: when a page can't be reached because the phone is offline, it shows
// /offline.html instead of the browser's error. It never keeps a copy of any page or number, so nothing it shows can be
// out of date.
const KEEP = "offline-1";
const FILES = ["/offline.html", "/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(KEEP).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== KEEP).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.mode === "navigate") e.respondWith(fetch(e.request).catch(() => caches.match("/offline.html")));
  else if (url.origin === self.location.origin && url.pathname === "/icon-192.png") e.respondWith(fetch(e.request).catch(() => caches.match("/icon-192.png")));
});
