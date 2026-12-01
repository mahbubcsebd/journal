/* Journal service worker: push alerts and app install. No offline caching. */
// App paths ("/trades/1") resolve under this worker's scope, so the app's base path (/journal) is kept.
const appUrl = (path, fallback) => new URL(String(path || fallback).replace(/^\/+/, ""), self.registration.scope).href;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Journal", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Journal", {
      body: data.body || "",
      icon: appUrl("/icons/icon-192.png"),
      badge: appUrl("/icons/icon-192.png"),
      tag: data.tag,
      renotify: true,
      data: { url: data.url || "/dashboard" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = appUrl(event.notification.data && event.notification.data.url, "/dashboard");
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && "focus" in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});

// A fetch handler keeps the app installable in every browser; requests go to the network as usual.
self.addEventListener("fetch", () => {});
