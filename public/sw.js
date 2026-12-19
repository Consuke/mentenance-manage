/*
 * 最小限の Service Worker：画面（静的ファイル）を端末に保存して、オフラインでも開けるようにする。
 * /api/* は扱わない（同期はアプリ側で行う）。
 */
const CACHE = "sumai-mente-v1";
const PAGES = ["/", "/task/", "/edit/", "/history/", "/members/", "/settings/", "/login/", "/invite/"];

// 各画面のHTMLと、そこから読み込むJS・CSSをまとめて保存する（初回からオフラインで開けるように）
async function precache() {
  const cache = await caches.open(CACHE);
  const assets = new Set();
  await Promise.all(
    PAGES.map(async (path) => {
      const res = await fetch(path, { cache: "no-cache" });
      if (!res.ok) return;
      const html = await res.clone().text();
      await cache.put(path, res);
      for (const m of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) assets.add(m[1]);
    }),
  );
  await cache.addAll([...assets, "/manifest.webmanifest", "/icon.svg"]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  // ビルドごとに名前が変わるファイルは、保存済みがあればそれを使う
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // 画面はネットワーク優先。つながらなければ保存済みを返す（?id= などは無視して同じ画面）
  if (req.mode === "navigate") {
    const key = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(key, copy));
          }
          return res;
        })
        .catch(() => caches.match(key).then((hit) => hit || caches.match("/"))),
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});
