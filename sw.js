// Nudge Chapters service worker: makes the app installable and lets it open offline.
//
// What is cached:
//   - content-hashed build assets (/_next/static/…), fonts and icons: cache-first, kept until the next version;
//   - page shells (HTML with no personal data in it): network-first, cached copy only when offline.
// What is never cached: anything on another origin — Supabase auth and database traffic, so your
// financial data is never written to the cache — and any non-GET request.
//
// Works at the domain root or under a sub-path (e.g. GitHub Pages /nudge-chapters/): every URL is
// resolved against this worker's scope.
const VERSION = "nudge-v5";
const BASE = new URL(self.registration.scope).pathname; // always ends with "/"
const SHELL = [BASE, `${BASE}login/`, `${BASE}manifest.webmanifest`, `${BASE}icon.svg`, `${BASE}icon-192.png`];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).catch(() => undefined));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const cacheable = (res) => res && res.ok && res.type === "basic";

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;

  if (url.pathname.startsWith(`${BASE}_next/static/`) || /\.(?:woff2?|png|svg|ico|webmanifest)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (cacheable(res)) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Pages and page data are always checked with the server (cheap: unchanged files answer "304 not modified").
  // GitHub Pages lets browsers keep them for 10 minutes, which after a deploy would mean an old page asking
  // for files that are no longer online.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req.url, { cache: "no-cache", redirect: "manual", credentials: "same-origin" })
        .then((res) => {
          if (cacheable(res)) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(url.pathname, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(url.pathname).then((hit) => hit || caches.match(BASE)).then((hit) => hit || new Response("You're offline. Reconnect and try again.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } })),
        ),
    );
  }
});

// Page data the app fetches while you move between screens (Next.js ".txt" payloads): same rule — check first.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.mode === "navigate") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE) || url.pathname.startsWith(`${BASE}_next/static/`)) return;
  if (!(url.pathname.endsWith(".txt") || url.searchParams.has("_rsc") || req.headers.get("RSC") === "1")) return;
  event.respondWith(fetch(new Request(req, { cache: "no-cache" })).catch(() => fetch(req)));
});

// Tapping an alarm notification brings the app forward so you can turn the alarm off.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const url = (event.notification.data && event.notification.data.url) || BASE;
      return list[0] ? list[0].focus() : self.clients.openWindow(url);
    }),
  );
});

// Alarm pushes from the server: shown on the lock screen, even when the app is closed.
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: event.data ? event.data.text() : "Nudge Chapters" };
  }
  // A plain note (such as an IPO date) isn't an alarm: it doesn't ring on or need turning off.
  if (d.kind === "note") {
    event.waitUntil(
      self.registration.showNotification(d.title || "Nudge Chapters", {
        body: d.body || "",
        tag: d.tag || "note",
        icon: `${BASE}icon-192.png`,
        badge: `${BASE}icon-192.png`,
        data: { url: new URL(d.url || "./", self.registration.scope).href },
      }),
    );
    return;
  }
  event.waitUntil(
    self.registration.showNotification(d.title || "Nudge Chapters", {
      body: d.body ? `${d.body} · tap to turn off` : "Tap to turn off",
      tag: d.tag || "alarm",
      renotify: true,
      requireInteraction: true,
      vibrate: [500, 250, 500, 250, 500, 250, 800],
      icon: `${BASE}icon-192.png`,
      badge: `${BASE}icon-192.png`,
      data: { url: new URL(d.url || "./", self.registration.scope).href },
    }),
  );
});
