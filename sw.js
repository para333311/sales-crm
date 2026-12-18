// 영업노트 서비스워커: 앱 화면 캐시 + 푸시 알림
const CACHE = 'yn-v30';
const SHELL = ['./', 'index.html', 'app.js', 'journal.js', 'export.js', 'daily.js', 'prompt.js', 'scripts/cp_parse.mjs', 'scripts/cp_match.mjs', 'style.css', 'config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'vendor/supabase.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// 같은 사이트 파일은 네트워크 우선(브라우저 HTTP 캐시도 건너뛰고 항상 최신), 오프라인이면 캐시
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch { d = { title: '영업노트', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '영업노트', {
    body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', tag: d.tag || 'yn', renotify: true, data: { url: d.url || './#/today' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#/today', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if (c.url.startsWith(self.registration.scope)) { c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
