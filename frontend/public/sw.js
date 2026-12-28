// ブラウザへの通知 (Web Push: D-086) を表示する Service Worker。
// 画面のキャッシュやオフライン対応はしない（D-076 でキャッシュ表示を廃止したため）。
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "クエーさん";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/apple-icon.png",
      badge: "/icon.png",
      data: { url: data.url || "/" },
    }),
  );
});

// 通知をタップしたら、開いている画面があればそれを前に出し、なければホームを開く
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (open) {
        return open.focus().then((w) => (w && "navigate" in w ? w.navigate(url) : w));
      }
      return self.clients.openWindow(url);
    }),
  );
});
