// 홈 화면 앱용: 화면 파일을 기기에 저장해 두고, 인터넷이 없어도 열리게 함
const CACHE = 'fandom-log-v25';
const SHELL = ['./', './index.html', './style.css', './app.js', './recap.js', './local-server.js', './config.js', './manifest.webmanifest',
  './icons/icon-192.png', './vendor/pretendard/pretendard.css', './vendor/html2canvas.min.js'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // 새 버전이 있으면 받아오고, 인터넷이 없으면 저장해 둔 것 사용
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || caches.match('./'))));
});
