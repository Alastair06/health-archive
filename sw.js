const CACHE_NAME = "health-vault-20261219193106";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.json",
  "./icons/health-emblem.webp",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./vendor/echarts.min.js",
  "./data/vault.enc.json",
  "./js/main.js",
  "./js/state.js",
  "./js/utils.js",
  "./js/vault.js",
  "./js/views/body3d.js",
  "./js/views/compare.js",
  "./js/views/imaging.js",
  "./js/views/ingest.js",
  "./js/views/insights.js",
  "./js/views/matrix.js",
  "./js/views/overview.js",
  "./js/views/trends.js",
  "./vendor/body3d/three/addons/controls/OrbitControls.js",
  "./vendor/body3d/three/addons/environments/RoomEnvironment.js",
  "./vendor/body3d/three/addons/loaders/DRACOLoader.js",
  "./vendor/body3d/three/addons/loaders/GLTFLoader.js",
  "./vendor/body3d/three/addons/utils/BufferGeometryUtils.js",
  "./vendor/body3d/three/three.core.min.js",
  "./vendor/body3d/three/three.module.min.js",
  "./vendor/body3d/draco/draco_decoder.js",
  "./vendor/body3d/draco/draco_decoder.wasm",
  "./vendor/body3d/draco/draco_wasm_wrapper.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // 入口页、脚本、样式与密文优先拉取最新网络版本，断网时降级本地缓存
  const isStaticVendor = url.pathname.includes("/vendor/") || url.pathname.includes("/icons/");
  if (!isStaticVendor) {
    event.respondWith(
      fetch(event.request)
        .then((resp) => {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
          return resp;
        })
        .catch(() =>
          caches.match(event.request, { ignoreSearch: true }).then((hit) => {
            if (hit) return hit;
            if (event.request.mode === "navigate") {
              return caches.match("./index.html", { ignoreSearch: true });
            }
            return undefined;
          })
        )
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) =>
      cached ||
      fetch(event.request).then((resp) => {
        const copy = resp.clone();
        caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
        return resp;
      })
    )
  );
});
