// Service worker: guarda o aplicativo e o mapa de fundo para funcionar sem internet.
// Ao alterar algum arquivo do app, aumente a VERSAO para os aparelhos baixarem a nova versão.
const VERSAO = 'v12';
const APP = `desenhar-app-${VERSAO}`;
const TILES = 'desenhar-tiles';
const FONTES = 'desenhar-fontes';
const ARQUIVOS = [
  './', 'index.html', 'style.css', 'app.js', 'utm.js', 'crs.js', 'shapefile.js',
  'vendor/ol.js', 'vendor/proj4.js', 'vendor/ol.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' busca no servidor, sem usar o cache de 10 min do GitHub Pages (senão guardaria arquivos antigos)
  e.waitUntil(caches.open(APP).then((c) => c.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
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

  // Arquivos do próprio app: com internet, sempre a versão mais nova do servidor (e guarda a cópia);
  // sem internet, ou se a rede demorar mais de 4 s, abre pela cópia guardada.
  if (url.origin === self.location.origin) {
    e.respondWith(caches.open(APP).then(async (cache) => {
      const key = req.mode === 'navigate' ? 'index.html' : req;
      const net = fetch(url.href, { cache: 'no-cache' }).then((r) => {
        if (r.ok) cache.put(key, r.clone());
        return r;
      });
      net.catch(() => {}); // a falha é tratada abaixo
      const hit = () => cache.match(key, { ignoreSearch: true });
      const timeout = new Promise((ok) => setTimeout(ok, 4000)).then(hit);
      try {
        const first = await Promise.race([net, timeout]);
        if (first) return first;
        return await net; // demorou e não havia cópia: espera a rede
      } catch {
        return (await hit()) || new Response('Sem internet e sem cópia guardada.', { status: 503 });
      }
    }));
  }
});
