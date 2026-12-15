const CACHE_NAME = "yao-workspace-20261215-2";

const FILES_TO_CACHE = [
    "./",
    "./index.html",
    "./style.css",
    "./app.js?v=20261215-2",
    "./workspace.js?v=20261215-2",
    "./workspace.css",
    "./workspace-refresh.css?v=20261215-2",
    "./capture-date.js",
    "./capture-plan.js",
    "./capture-store.js",
    "./capture-view.js",
    "./swipe.js",
    "./item-form.js",
    "./yao-theme.css?v=20261215-2",
    "./yao-mobile.css?v=20261215-2",
    "./yao-home.css?v=20261215-2",
    "./work-camera.js?v=20261215-2",
    "./field-views.js",
    "./smart-entry.js",
    "./admin.js?v=20261215-2",
    "./admin-status.js",
    "./admin-dom.js",
    "./admin-core.js",
    "./reminder-core.js",
    "./admin-store.js",
    "./admin.css",
    "./manifest.json",
    "./icon.svg",
    "./icon-512.png",
    "./apple-touch-icon.png"
];

/* =========================================
   安裝新版 Service Worker
========================================= */

self.addEventListener("install", event => {

    event.waitUntil(

        caches.open(CACHE_NAME)
            .then(cache => {

                return cache.addAll(
                    FILES_TO_CACHE
                );

            })
            .then(() => {

                return self.skipWaiting();

            })

    );

});


/* =========================================
   啟用新版
   清除舊快取
========================================= */

self.addEventListener("activate", event => {

    event.waitUntil(

        caches.keys()
            .then(cacheNames => {

                return Promise.all(

                    cacheNames
                        .filter(
                            name =>
                                name.startsWith("yao-") && name !== CACHE_NAME
                        )
                        .map(
                            name =>
                                caches.delete(name)
                        )

                );

            })
            .then(() => {

                return self.clients.claim();

            })

    );

});


/* =========================================
   靜態檔案：先用快取立刻開啟，背景更新
   頁面導覽：網路優先，沒網路才用快取
   （舊版全部網路優先，快取等於沒加速到啟動）
========================================= */

self.addEventListener("fetch", event => {
    if (event.request.method !== "GET") return;
    if (new URL(event.request.url).origin !== self.location.origin) return;

    const updateCache = response => {
        if (response && response.status === 200 && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
    };

    if (event.request.mode === "navigate") {
        event.respondWith(
            fetch(event.request)
                .then(updateCache)
                .catch(() => caches.match("./index.html"))
        );
        return;
    }

    event.respondWith(
        caches.match(event.request).then(cached => {
            const network = fetch(event.request).then(updateCache).catch(() => cached);
            return cached || network;
        })
    );
});
