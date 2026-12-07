// Service worker de la web del sorteo: permite abrir la web (y la app
// instalada) sin conexión, con la última versión guardada.
//
// Siempre se intenta primero la red, así nunca se sirve una web antigua si
// hay conexión. Solo si la red falla se usa la copia guardada. Los datos en
// directo (Firebase, Telegram, la hoja de juegos) no pasan por aquí.

const CACHE = 'sorteo-hof-v1';

// Lo mínimo para que la web se vea sin conexión.
const PRECARGA = [
  './',
  'index.html',
  'manifest.webmanifest',
  'logo.webp',
  'fondo.webp',
  'favicon-32.png',
  'icono-192.png',
  'fuentes/press-start-2p.woff2'
];

// Scripts de otros sitios que la web necesita para arrancar.
const SCRIPTS_EXTERNOS = [
  'https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/',
  'https://www.gstatic.com/firebasejs/9.22.0/'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(PRECARGA.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(claves => Promise.all(claves.filter(c => c !== CACHE).map(c => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

function seGuarda(url) {
  if (url.origin === self.location.origin) return true;
  return SCRIPTS_EXTERNOS.some(prefijo => url.href.startsWith(prefijo));
}

self.addEventListener('fetch', event => {
  const peticion = event.request;
  if (peticion.method !== 'GET') return;
  const url = new URL(peticion.url);
  if (!seGuarda(url)) return;   // Firebase, Worker, Google Sheets...: directo a la red

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const respuesta = await fetch(peticion);
      if (respuesta && (respuesta.ok || respuesta.type === 'opaque')) {
        cache.put(peticion, respuesta.clone()).catch(() => {});
      }
      return respuesta;
    } catch (error) {
      const guardada = await cache.match(peticion, { ignoreSearch: url.origin === self.location.origin });
      if (guardada) return guardada;
      // Al abrir la web sin conexión: la página principal guardada
      if (peticion.mode === 'navigate') {
        const portada = await cache.match('./') || await cache.match('index.html');
        if (portada) return portada;
      }
      throw error;
    }
  })());
});
