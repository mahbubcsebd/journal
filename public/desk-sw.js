// App paths ("/trades/1") resolve under this worker's scope, so the app's base path (/journal) is kept.
const appUrl = (path, fallback) => new URL(String(path || fallback).replace(/^\/+/, ""), self.registration.scope).href;

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload = { title: "SMC Desk", body: "", tag: "smc-alert", url: "/desk" };
  try {
    payload = { ...payload, ...event.data.json() };
  } catch {
    payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "SMC Desk", {
      body: payload.body || "",
      icon: appUrl("/icons/icon-192.png"),
      badge: appUrl("/icons/icon-192.png"),
      tag: payload.tag || "smc-alert",
      data: { url: payload.url || "/desk" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = appUrl(event.notification.data && event.notification.data.url, "/desk");
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});

