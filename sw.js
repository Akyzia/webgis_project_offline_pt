// Service worker: guarda o aplicativo e o mapa de fundo para funcionar sem internet.
// Ao alterar algum arquivo do app, aumente a VERSAO para os aparelhos baixarem a nova versão.
const VERSAO = 'v5';
const APP = `desenhar-app-${VERSAO}`;
const TILES = 'desenhar-tiles';
const FONTES = 'desenhar-fontes';
const ARQUIVOS = [
  './', 'index.html', 'style.css', 'app.js', 'utm.js', 'crs.js', 'shapefile.js',
  'vendor/ol.js', 'vendor/proj4.js', 'vendor/ol.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('desenhar-app-') && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Mapa de fundo: usa a imagem guardada; se não houver, baixa e guarda
  if (url.hostname === 'server.arcgisonline.com') {
    e.respondWith(caches.open(TILES).then(async (cache) => {
      const hit = await cache.match(req.url);
      if (hit) return hit;
      try {
        const resp = await fetch(req);
        if (resp.ok) cache.put(req.url, resp.clone());
        return resp;
      } catch {
        return new Response('', { status: 504 });
      }
    }));
    return;
  }

  // Fontes do Google: usa a guardada e atualiza quando houver internet
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTES).then(async (cache) => {
      const hit = await cache.match(req);
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') cache.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }

  // Arquivos do próprio app: abre na hora pelo que está guardado e atualiza em segundo plano
  if (url.origin === self.location.origin) {
    e.respondWith(caches.open(APP).then(async (cache) => {
      const key = req.mode === 'navigate' ? 'index.html' : req;
      const hit = await cache.match(key, { ignoreSearch: true });
      const net = fetch(req).then((r) => {
        if (r.ok && req.mode !== 'navigate') cache.put(req, r.clone());
        if (r.ok && req.mode === 'navigate') cache.put('index.html', r.clone());
        return r;
      }).catch(() => hit || new Response('Sem internet e sem cópia guardada.', { status: 503 }));
      return hit || net;
    }));
  }
});
