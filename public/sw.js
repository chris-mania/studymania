// Study Mania service worker: offline app shell + daily reminder notifications.
const CACHE = "sm-v180";
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/prompt.js", "/shared.mjs", "/talk.mjs", "/local.mjs", "/pet.mjs", "/boss.mjs", "/bunker.mjs", "/img/bunker-alien.webp", "/img/bunker-die.webp", "/img/bunker-jump.webp", "/img/bunker-titan.webp", "/img/bunker-crawl.webp", "/img/bunker-crawl-side.webp", "/social.mjs", "/manifest.webmanifest", "/icons/sm-icon-192.png?v=3", "/logo-light.png", "/logo-dark.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // Network first so updates show up right away; fall back to the cached copy when offline.
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }) // skip the browser's own saved copy so updates always show
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("/index.html")))
  );
});

self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let msg = { title: "📚 Time for today's study", body: "One quick lesson keeps your streak alive." };
    try { if (e.data) msg = { ...msg, ...e.data.json() }; } // the message comes inside the notification
    catch {
      try { const r = await fetch("/api/nudge", { credentials: "same-origin" }); if (r.ok) msg = await r.json(); } catch {}
    }
    await self.registration.showNotification(msg.title, {
      body: msg.body, icon: "/icons/sm-icon-192.png", badge: "/icons/badge-96.png", tag: msg.tag || "daily", renotify: true, data: { url: msg.url || "/#/" },
    });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const go = (e.notification.data && e.notification.data.url) || "/#/";
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) { if ("focus" in w) { w.navigate(go); return w.focus(); } }
    return self.clients.openWindow(go);
  })());
});
