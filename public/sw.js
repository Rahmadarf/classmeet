/*
 * Service worker alarm timer pos (docs/25-pos-rounds.md §7). Hanya menangani push dan ketukan notifikasi; TANPA cache/offline.
 *  - push: tampilkan notifikasi (getar, tetap tampil sampai disentuh, `tag` per ronde supaya pengulangan menggantikan yang lama). Bila halaman guard sedang
 *    terbuka dan terlihat, halaman sendiri yang berdering, jadi notifikasi dilewati (kecuali iOS: Safari mewajibkan setiap push menampilkan notifikasi).
 *  - notificationclick: fokuskan/buka halaman pos dan beri tahu halaman (`alarm-ack`) supaya push berulang berhenti.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const IS_IOS = /iPhone|iPad|iPod/i.test(self.navigator && self.navigator.userAgent ? self.navigator.userAgent : "");

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "Alarm timer", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Alarm timer";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const visible = windows.some((w) => w.visibilityState === "visible");
      if (visible && !IS_IOS && data.kind !== "test") {
        windows.forEach((w) => w.postMessage({ type: "push", kind: data.kind, n: data.n }));
        return;
      }
      await self.registration.showNotification(title, {
        body: data.body || "",
        tag: data.tag || "pos-alarm",
        renotify: true,
        requireInteraction: true,
        vibrate: [400, 150, 400, 150, 800],
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        data: { url: data.url || "/guard/scan", kind: data.kind },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/guard/scan";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const target = windows.find((w) => "focus" in w);
      if (target) {
        await target.focus();
        target.postMessage({ type: "alarm-ack" });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
