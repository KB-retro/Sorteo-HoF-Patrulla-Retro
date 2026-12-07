// Service worker de la web del sorteo: permite abrir la web (y la app
// instalada) sin conexión, con la última versión guardada.
//
// Siempre se intenta primero la red, así nunca se sirve una web antigua si
// hay conexión. Solo si la red falla se usa la copia guardada. Los datos en
// directo (Firebase, Telegram, la hoja de juegos) no pasan por aquí.
//
// Al cambiar las listas de abajo, subir la versión de CACHE.

const CACHE = 'sorteo-hof-v2';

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

// Scripts de otros sitios que la web necesita para arrancar. Se guardan ya
// en la primera visita: sin ellos, la web guardada no funcionaría.
const SCRIPTS_EXTERNOS = [
  'https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/dist/confetti.browser.js',
  'https://www.gstatic.com/firebasejs/9.22.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/9.22.0/firebase-database-compat.js',
  'https://www.gstatic.com/firebasejs/9.22.0/firebase-auth-compat.js'
];

// Solo se guarda una respuesta buena. Un script tiene que ser JavaScript: así
// no se guarda la página de un wifi con inicio de sesión en su lugar.
function sePuedeGuardar(peticion, respuesta) {
  if (!respuesta || !respuesta.ok) return false;
  const esScript = peticion.destination === 'script' || /\.js(\?|$)/.test(new URL(peticion.url).pathname);
  return !esScript || /javascript|ecmascript/i.test(respuesta.headers.get('Content-Type') || '');
}

async function guardarExterno(cache, url) {
  const peticion = new Request(url, { mode: 'cors', credentials: 'omit', cache: 'reload' });
  const respuesta = await fetch(peticion);
  if (!sePuedeGuardar(peticion, respuesta)) throw new Error('No se pudo guardar ' + url);
  await cache.put(url, respuesta);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECARGA.map(u => new Request(u, { cache: 'reload' })));
    // Si alguno falla ahora, se guardará la próxima vez que la web lo pida.
    await Promise.allSettled(SCRIPTS_EXTERNOS.map(u => guardarExterno(cache, u)));
    await self.skipWaiting();
  })());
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
  return SCRIPTS_EXTERNOS.includes(url.origin + url.pathname);
}

self.addEventListener('fetch', event => {
  const peticion = event.request;
  if (peticion.method !== 'GET') return;
  const url = new URL(peticion.url);
  if (!seGuarda(url)) return;   // Firebase, Worker, Google Sheets...: directo a la red

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const propia = url.origin === self.location.origin;
    try {
      const respuesta = await fetch(peticion);
      if (sePuedeGuardar(peticion, respuesta)) {
        // Lo de otros sitios se guarda con su dirección limpia, igual que al instalar.
        cache.put(propia ? peticion : url.origin + url.pathname, respuesta.clone()).catch(() => {});
      }
      return respuesta;
    } catch (error) {
      const guardada = await cache.match(propia ? peticion : url.origin + url.pathname, { ignoreSearch: propia, ignoreVary: true });
      if (guardada) return guardada;
      // Al abrir la web sin conexión: la página principal guardada
      if (peticion.mode === 'navigate') {
        const portada = await cache.match('./', { ignoreVary: true }) || await cache.match('index.html', { ignoreVary: true });
        if (portada) return portada;
      }
      throw error;
    }
  })());
});
