// Prueba del modo sin conexión: la web se sirve por HTTP (el service worker no
// funciona con file://), se visita con conexión y luego se recarga sin ella.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
let failures = 0;
const check = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) failures++; };
const TIPOS = { '.html': 'text/html', '.js': 'application/javascript', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

(async () => {
  const servidor = http.createServer((req, res) => {
    let ruta = decodeURIComponent(req.url.split('?')[0]);
    if (ruta.endsWith('/')) ruta += 'index.html';
    const archivo = path.join(REPO, ruta);
    if (!archivo.startsWith(REPO) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream' });
    fs.createReadStream(archivo).pipe(res);
  });
  await new Promise(r => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/`;

  let sinRed = false, portal = false;
  const desconectar = async apagar => { sinRed = apagar; await context.setOffline(apagar); };
  const browser = await chromium.launch();
  const context = await browser.newContext();
  // Los scripts externos y los datos en directo no hacen falta para esta prueba
  await context.addInitScript(`window.__INITIAL_DB__ = {}; window.alert = () => {}; window.confirm = () => true;`);
  await context.route(u => !u.href.startsWith(base), route => {
    const u = route.request().url();
    if (sinRed) return route.abort('internetdisconnected');
    if (portal && /\.js(\?|$)/.test(u)) return route.fulfill({ status: 200, body: '<html>Inicia sesión en el wifi</html>', contentType: 'text/html', headers: { 'Access-Control-Allow-Origin': '*' } });   // las respuestas simuladas tampoco llegan sin conexión
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (u.includes('firebase-app-compat')) return route.fulfill({ body: fs.readFileSync(path.join(__dirname, 'fakefb.js'), 'utf8'), contentType: 'application/javascript', headers: cors });
    if (u.includes('canvas-confetti')) return route.fulfill({ body: 'window.confetti=function(){}', contentType: 'application/javascript', headers: cors });
    if (/\.js(\?|$)/.test(u)) return route.fulfill({ status: 200, body: '', contentType: 'application/javascript', headers: cors });
    return route.fulfill({ status: 500, body: '' });
  });
  const page = await context.newPage();

  await page.goto(base);
  await page.evaluate(() => Promise.race([navigator.serviceWorker.ready, new Promise((_, n) => setTimeout(() => n(new Error('el service worker no se activa')), 10000))]));
  await page.waitForTimeout(500);
  // Primera visita y sin conexión: la web guardada tiene que funcionar (Firebase incluido)
  await desconectar(true);
  await page.reload(); await page.waitForTimeout(800);
  check(await page.evaluate(() => typeof firebase !== 'undefined' && typeof alternarEfectoCRT === 'function' && window.__webLista === true), 'sin conexión tras una sola visita: la web arranca con Firebase guardado');
  await page.click('#botonCRT'); await page.waitForTimeout(100);
  check(await page.evaluate(() => document.documentElement.classList.contains('sin-crt')), 'sin conexión: los botones funcionan');
  await page.click('#botonCRT');
  const crt = await page.evaluate(() => { const b = document.getElementById('botonCRT').getBoundingClientRect(), a = document.getElementById('avisoSinConexion').getBoundingClientRect(); return b.top >= a.bottom; });
  check(crt, 'sin conexión: el aviso no tapa el botón CRT');
  await desconectar(false);
  await page.reload(); await page.waitForTimeout(500);
  check(await page.evaluate(() => !!navigator.serviceWorker.controller), 'sin conexión: el service worker controla la web');
  check(!(await page.isVisible('#avisoSinConexion')), 'con conexión: no sale el aviso');

  await desconectar(true);
  await page.reload(); await page.waitForTimeout(500);
  check((await page.title()).includes('Sorteo HoF') && await page.isVisible('.header-logo'), 'sin conexión: la web se abre con la copia guardada');
  check(await page.isVisible('#avisoSinConexion'), 'sin conexión: sale el aviso de que los datos pueden no estar al día');

  await desconectar(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(200);
  check(!(await page.isVisible('#avisoSinConexion')), 'al volver la conexión: se quita el aviso');

  // Un wifi con página de inicio de sesión no sustituye los scripts guardados
  portal = true;
  await page.reload(); await page.waitForTimeout(800);
  portal = false;
  await desconectar(true);
  await page.reload(); await page.waitForTimeout(800);
  check(await page.evaluate(() => typeof firebase !== 'undefined' && window.__webLista === true), 'sin conexión: una página de wifi no sustituye a Firebase guardado');
  await desconectar(false);

  // Con conexión siempre se sirve la versión nueva (primero la red)
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(REPO, 'sw.js'), 'utf8');
  check(/await fetch\(peticion\)[\s\S]*cache\.match/.test(sw) && !/firebaseio|firebasedatabase|workers\.dev|docs\.google/.test(sw.replace(/\/\/.*$/gm, '')), 'service worker: primero la red y nada de datos en directo');
  check(html.includes("register('sw.js')"), 'la web registra el service worker');

  // Con una conexión lenta: lo que se pulsa o escribe antes de que cargue todo no se pierde
  {
    const lento = await browser.newContext({ serviceWorkers: 'block' });
    await lento.addInitScript(`window.__INITIAL_DB__ = {}; window.alert = () => {}; window.confirm = () => true;`);
    await lento.route(u => !u.href.startsWith(base), async route => {
      const u = route.request().url();
      if (u.includes('firebase-app-compat')) { await new Promise(r => setTimeout(r, 2500)); return route.fulfill({ body: fs.readFileSync(path.join(__dirname, 'fakefb.js'), 'utf8'), contentType: 'application/javascript' }); }
      if (/\.js(\?|$)/.test(u)) return route.fulfill({ status: 200, body: '', contentType: 'application/javascript' });
      return route.fulfill({ status: 500, body: '' });
    });
    const p = await lento.newPage();
    const errores = [];
    p.on('pageerror', e => errores.push(e.message));
    await p.goto(base, { waitUntil: 'commit' });
    await p.waitForSelector('#botonCRT', { state: 'visible' });
    const antesDeCargar = await p.evaluate(() => typeof alternarEfectoCRT === 'undefined');
    await p.click('#botonCRT');
    await p.fill('#buscadorGlobal', '@Pepe');
    await p.waitForFunction(() => window.__webLista === true, null, { timeout: 8000 });
    await p.waitForTimeout(300);
    check(antesDeCargar && await p.evaluate(() => document.documentElement.classList.contains('sin-crt')), 'conexión lenta: el clic en CRT antes de cargar se aplica al terminar');
    check(!errores.some(e => /is not defined/.test(e)), 'conexión lenta: sin errores por pulsar antes de tiempo ' + JSON.stringify(errores));
    await lento.close();
  }

  await browser.close();
  servidor.close();
  console.log(failures ? `${failures} FALLOS` : 'TODO OK');
  process.exit(failures ? 1 : 0);
})();
