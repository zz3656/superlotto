/* SuperLotto 选号台 Service Worker
   代码类资源（HTML/JS/CSS）用 network-first：升级后不会拿旧脚本跑。
   /api 同样 network-first，失败时用最近一次缓存兜底（离线也能看上次的开奖）。
   图片/清单用 cache-first。 */

const VERSION = 'sl-v8';
const SHELL = [
  '/',
  '/index.html',
  '/css/app.css',
  '/js/app.js',
  '/js/api.js',
  '/js/util.js',
  '/js/ui.js',
  '/js/pages/home.js',
  '/js/pages/pick.js',
  '/js/pages/stats.js',
  '/js/pages/predict.js',
  '/js/pages/mine.js',
  '/js/rules-content.js',
  '/js/pages/draw.js',
  '/manifest.webmanifest',
  '/icons/favicon.svg',
  '/icons/icon-192.png',
];

const CACHE_FIRST = [/\.png$/, /\.svg$/, /\.ico$/, /\.woff2$/, /manifest\.webmanifest$/];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function putInCache(request, response) {
  if (!response || !response.ok) return;
  const clone = response.clone();
  caches.open(VERSION).then((cache) => cache.put(request, clone)).catch(() => {});
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;

  const offlineJson = () =>
    new Response('{"ok":false,"error":"离线，且没有缓存数据"}', {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });

  // 接口：网络优先，离线用缓存
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          putInCache(request, res);
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit || offlineJson()))
    );
    return;
  }

  // 图片等静态资源：缓存优先
  if (CACHE_FIRST.some((re) => re.test(url.pathname))) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request)
            .then((res) => {
              putInCache(request, res);
              return res;
            })
            .catch(() => hit)
      )
    );
    return;
  }

  // 代码与页面：网络优先（保证升级后立刻生效），失败回退缓存
  event.respondWith(
    fetch(request)
      .then((res) => {
        putInCache(request, res);
        return res;
      })
      .catch(() =>
        caches.match(request).then((hit) => {
          if (hit) return hit;
          if (request.mode === 'navigate') return caches.match('/index.html');
          return new Response('', { status: 504 });
        })
      )
  );
});
