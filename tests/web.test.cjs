// Pruebas de la web (index.html) en Chromium con un Firebase simulado en memoria.
// Uso: npm test (desde la carpeta tests). Opcional: BACKUPS_DIR=<carpeta> con
// copias reales (*.json) para comprobar que pasan la validación de restauración.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');

const leerCopias = dir => fs.readdirSync(dir, { recursive: true })
  .filter(f => String(f).endsWith('.json'))
  .map(f => JSON.parse(fs.readFileSync(path.join(dir, String(f)), 'utf8')));

let telegramHtml = null;
let window_backupAuth = null; let backupCalls = 0; let backupFail = false;
const REPO = path.join(__dirname, '..');
const backup = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'backup.json'), 'utf8'));
const initial = { historial_ganadores: backup.historial_ganadores, hall_of_fame_juegos: backup.hall_of_fame_juegos, regalos: backup.regalos, mes_sorteo: 'Octubre' };
let failures = 0;
const workerUrls = [];
const conDiaDelCanal = t => /\d\d\/\d\d · \d\d:\d\d/.test(t) && !/anunciado/.test(t);
const check = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) failures++; };
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(`window.__INITIAL_DB__ = ${JSON.stringify(initial)};
    window.__alerts = []; window.alert = m => window.__alerts.push(m);
    window.__confirms = []; window.confirm = m => { window.__confirms.push(m); return true; };
    window.prompt = () => 'patrulla123';`);
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.includes('firebase-app-compat')) return route.fulfill({ body: fs.readFileSync(path.join(__dirname, 'fakefb.js'), 'utf8'), contentType: 'application/javascript' });
    if (u.includes('firebase-auth-compat')) return route.fulfill({ body: '', contentType: 'application/javascript' });
    if (u.includes('docs.google.com')) return route.fulfill({ status: 200, body: 'Chrono Trigger,Enero 2025\nMetal Slug,Marzo 2024\nMetal Gear Solid,Junio 2025', contentType: 'text/csv', headers: { 'Access-Control-Allow-Origin': '*' } });
    if (u.includes('workers.dev/backup')) { window_backupAuth = route.request().headers()['authorization']; backupCalls++;
      if (backupFail) return route.fulfill({ status: 500, body: JSON.stringify({ ok: false, error: 'GitHub caído' }), contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } });
      return route.fulfill({ status: 200, body: JSON.stringify({ ok: true, archivo: 'backups/x.json' }), contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } }); }
    if (u.includes('workers.dev') && !u.includes('/backup')) workerUrls.push({ u, auth: route.request().headers()['authorization'] || '' });
    if (u.includes('workers.dev') && !u.includes('/backup') && telegramHtml) return route.fulfill({ status: 200, body: telegramHtml, contentType: 'text/html', headers: { 'Access-Control-Allow-Origin': '*' } });
    if (u.includes('firebase-database-compat')) return route.fulfill({ body: '', contentType: 'application/javascript' });
    if (u.includes('canvas-confetti')) return route.fulfill({ body: 'window.confetti=function(){}', contentType: 'application/javascript' });
    if (u.startsWith('file://')) return route.continue();
    return route.fulfill({ status: 500, body: '' });
  });
  await page.goto('file://' + path.join(REPO, 'index.html'));
  await page.waitForTimeout(1500);
  const db = p => page.evaluate(p => window.__DB__.get(p), p);
  const ev = (f, a) => page.evaluate(f, a);
  const hofTotal = h => Object.values(h || {}).reduce((a, x) => a + x.total, 0);

  check(await page.$eval('#retroTimeDisplayValue', e => e.textContent) === '21:00', 'hora visible 21:00');
  check(await page.$eval('#drawTimeInput', e => e.value) === '21:00', 'valor real 21:00');

  check(!(await page.content()).includes('cGF0cnVsbGExMjM'), 'contraseña antigua eliminada del código');
  const clicks = () => ev(() => { contarClicksAdmin(); contarClicksAdmin(); contarClicksAdmin(); });
  await clicks(); await page.waitForTimeout(200);
  check(await page.isVisible('#loginModal'), 'sin sesión: 3 clics abren el login');
  await page.fill('#loginEmail', 'admin@test.es'); await page.fill('#loginPassword', 'mala'); await page.click('#loginSubmit');
  await page.waitForTimeout(200);
  check((await page.textContent('#loginError')).includes('incorrectos') && !(await ev(() => isAdminLoggedIn)), 'contraseña mala: error y sin panel');
  // Una cuenta que no es de administrador no abre el panel
  await page.fill('#loginEmail', 'otro@test.es'); await page.fill('#loginPassword', 'buena'); await page.click('#loginSubmit');
  await page.waitForTimeout(300);
  check((await page.textContent('#loginError')).includes('no tiene permisos') && !(await ev(() => isAdminLoggedIn)) && !(await page.isVisible('#adminPanel')) && !(await ev(() => usuarioAdmin)), 'cuenta sin permisos: no abre el panel y cierra su sesión');
  await page.fill('#loginEmail', 'admin@test.es');
  await page.fill('#loginPassword', 'buena'); await page.click('#loginSubmit');
  await page.waitForTimeout(500);
  check(await ev(() => isAdminLoggedIn) && await page.isVisible('#adminPanel') && !(await page.isVisible('#loginModal')), 'contraseña buena: panel abierto');
  check((await page.textContent('#adminUserEmail')) === 'admin@test.es', 'muestra el correo de la sesión');
  // El panel es una ventana encima de la web, con pestañas
  check(await ev(() => { const r = document.getElementById('adminPanel').getBoundingClientRect(); return getComputedStyle(document.getElementById('adminPanel')).position === 'fixed' && r.top <= 25 && r.bottom >= innerHeight - 25 && document.documentElement.classList.contains('admin-abierto'); }), 'panel: se abre como ventana encima de la web');
  check(!(await page.isVisible('#irAlPanelBtn')), 'panel: con la ventana abierta no hace falta el botón flotante');
  check(await page.isVisible('.admin-programar') && !(await page.isVisible('#backupSettingsWrapper')) && !(await page.isVisible('#advancedSettingsWrapper')), 'panel: empieza en la pestaña "Programar sorteo"');
  await page.click('.admin-tab[data-atab="copias"]'); await page.waitForTimeout(100);
  check(await page.isVisible('#backupSettingsWrapper') && !(await page.isVisible('.admin-programar')) && !(await page.isVisible('#advancedSettingsWrapper')) && await ev(() => document.querySelector('.admin-tab[data-atab="copias"]').getAttribute('aria-selected') === 'true'), 'panel: pestaña "Copias de seguridad"');
  await page.click('.admin-tab[data-atab="ajustes"]'); await page.waitForTimeout(100);
  check(await page.isVisible('#advancedSettingsWrapper') && !(await page.isVisible('#backupSettingsWrapper')) && !(await page.isVisible('.admin-programar')), 'panel: pestaña "Ajustes avanzados"');
  await page.click('.admin-tab[data-atab="programar"]'); await page.waitForTimeout(100);
  // Cerrar la ventana no cierra el modo admin; el botón flotante la vuelve a abrir
  await page.click('.admin-cerrar'); await page.waitForTimeout(100);
  check(!(await page.isVisible('#adminPanel')) && await ev(() => isAdminLoggedIn) && await page.isVisible('#irAlPanelBtn') && !(await ev(() => document.documentElement.classList.contains('admin-abierto'))), 'panel: "Cerrar panel" la quita de en medio y se sigue como admin');
  await page.click('#irAlPanelBtn'); await page.waitForTimeout(100);
  check(await page.isVisible('#adminPanel') && !(await page.isVisible('#irAlPanelBtn')), 'panel: el botón flotante la vuelve a abrir');
  await page.keyboard.press('Escape'); await page.waitForTimeout(100);
  check(!(await page.isVisible('#adminPanel')) && await ev(() => isAdminLoggedIn), 'panel: Escape la cierra');
  await ev(() => irAlPanelAdmin());
  check(await ev(() => window.__fbConfig && window.__fbConfig.apiKey && window.__fbConfig.authDomain), 'config con apiKey y authDomain');
  // ocultar y volver a abrir sin pedir contraseña
  await clicks(); await page.waitForTimeout(200);
  check(!(await page.isVisible('#adminPanel')) && !(await ev(() => isAdminLoggedIn)), '3 clics con panel abierto lo ocultan');
  check(!(await page.isVisible('#irAlPanelBtn')), 'al ocultar el panel desaparece el botón flotante');
  await clicks(); await page.waitForTimeout(300);
  check(await page.isVisible('#adminPanel') && !(await page.isVisible('#loginModal')), 'con sesión: 3 clics abren el panel sin login');
  // backup manual con token
  await ev(() => crearBackupGitHubManual()); await page.waitForTimeout(500);
  check(window_backupAuth === 'Bearer tok-admin', 'backup GitHub envía el token de la sesión');

  const hof0 = await db('hall_of_fame_juegos'); const hist0 = await db('historial_ganadores');
  const n0 = Object.keys(hist0).length;
  const lines = '1-@AlfaUser\n2-@BetaUser.\n3-@alfauser\nPUNTO EXTRA\n4-@GammaUser';
  await ev((l) => { document.getElementById('listInput').value = l; }, lines);
  await page.evaluate(l => { document.getElementById('listInput').value = l; }, lines);

  // Programar
  await ev(() => programarOEjecutarSorteo()); await page.waitForTimeout(300);
  let s = await db('sorteo_actual'); let hof1 = await db('hall_of_fame_juegos');
  check(s && s.status === 'programado', 'sorteo programado');
  const t = new Date(s.targetTime); check(t.getHours() === 21 && t.getMinutes() === 0, 'programado a las 21:00');
  check(hofTotal(hof1) === hofTotal(hof0) + 3, 'HoF +3 (alfa x2, beta x1, extra excluido)');
  check(hof1['@betauser'] && hof1['@alfauser'].total >= 2, 'usuario con punto final guardado sin punto');

  // Reprogramar: no duplica
  await ev(() => programarOEjecutarSorteo()); await page.waitForTimeout(300);
  check(hofTotal(await db('hall_of_fame_juegos')) === hofTotal(hof0) + 3, 'reprogramar no duplica HoF');
  check((await ev(() => __confirms.slice(-1)[0])).includes('Ya hay un sorteo programado'), 'pide confirmar sustitución');

  // Borrar programado: historial intacto, HoF revertido
  await ev(() => borrarUltimoSorteo()); await page.waitForTimeout(300);
  check(!(await db('sorteo_actual')), 'programación borrada');
  check(Object.keys(await db('historial_ganadores')).length === n0, 'historial intacto al borrar programación');
  check(JSON.stringify(await db('hall_of_fame_juegos')) === JSON.stringify(hof0), 'HoF revertido exactamente');

  // Manual entry added later (old timestamp) then immediate draw then delete
  await ev(() => { document.getElementById('manualUserAdmin').value = '@ManualViejo'; agregarGanadorManual(); });
  await page.waitForTimeout(200);
  await ev(() => document.getElementById('retroTimeCancel').click());
  check(await page.$eval('#drawTimeInput', e => e.value) === '', 'quitar hora deja valor vacío');
  await ev(() => programarOEjecutarSorteo()); await page.waitForTimeout(400);
  s = await db('sorteo_actual');
  check(s && s.ganador, 'sorteo inmediato con ganador');
  check(Object.keys(await db('historial_ganadores')).length === n0 + 2, 'historial +1 (manual) +1 (sorteo)');
  check(hofTotal(await db('hall_of_fame_juegos')) === hofTotal(hof0) + 3, 'HoF +3 tras sorteo inmediato');
  await ev(() => borrarUltimoSorteo()); await page.waitForTimeout(400);
  const hist2 = Object.values(await db('historial_ganadores'));
  check(hist2.length === n0 + 1 && hist2.some(h => h.user === '@ManualViejo'), 'borra el sorteo, no el manual');
  check(JSON.stringify(await db('hall_of_fame_juegos')) === JSON.stringify(hof0), 'HoF revertido tras borrar sorteo inmediato');

  // Inactivo: no borra nada
  await ev(() => borrarUltimoSorteo()); await page.waitForTimeout(300);
  check(Object.keys(await db('historial_ganadores')).length === n0 + 1, 'sin sorteo actual no borra historial');
  check((await ev(() => __alerts.slice(-1)[0])).includes('No hay ningún sorteo actual'), 'avisa que no hay sorteo');

  // Sorteo inmediato sin participantes válidos
  await ev(() => { document.getElementById('listInput').value = 'hola\nsin usuarios'; });
  const hofA = await db('hall_of_fame_juegos');
  await ev(() => programarOEjecutarSorteo()); await page.waitForTimeout(300);
  check(JSON.stringify(await db('hall_of_fame_juegos')) === JSON.stringify(hofA), 'sin participantes: HoF no cambia');
  check((await ev(() => __alerts.slice(-1)[0])).includes('No se ha realizado'), 'avisa de sorteo no realizado');

  // Fecha pasada
  await ev(() => { document.getElementById('listInput').value = '1-@AlfaUser'; document.getElementById('drawTimeInput').value='21:00'; document.getElementById('drawDateInput').value='2020-01-01'; programarOEjecutarSorteo(); });
  await page.waitForTimeout(300);
  check((await ev(() => __alerts.slice(-1)[0])).includes('ya han pasado'), 'rechaza fecha pasada');
  check(!(await db('sorteo_actual')), 'no programa en el pasado');
  await ev(() => { document.getElementById('drawDateInput').value=''; });

  // XSS
  await ev(() => window.__DB__.set('historial_ganadores/xss', { user: '<img src=x onerror="window.pwned=1">', fecha: 'Mes <b>x</b>', ticket: 't', timestamp: Date.now() - 1e9 }));
  await ev(() => { isHistoryExpanded = true; isWinnersExpanded = true; refrescarHistorialAntiSpoiler(); });
  await page.waitForTimeout(1500);
  check(!(await ev(() => window.pwned)), 'nombre con HTML no se ejecuta');
  check((await page.$eval('#historyList', e => e.textContent)).includes('<img src=x'), 'nombre se muestra como texto');

  // Botón borrar ganador concreto
  const btnOk = await ev(() => { const b = [...document.querySelectorAll('#historyList .delete-item-btn')]; b[b.length-1].click(); return b.length; });
  await page.waitForTimeout(300);
  check(btnOk > 0, 'botones de borrar presentes');

  // Selector estable
  await ev(() => { window.__opt = document.querySelector('#historyWinnerSelect option:nth-child(2)'); });
  await page.waitForTimeout(2200);
  check(await ev(() => window.__opt === document.querySelector('#historyWinnerSelect option:nth-child(2)')), 'selector no se reconstruye cada segundo');
  // Las listas no se redibujan cada segundo, solo cuando cambian los datos
  await ev(() => { window.__dib = { h: 0, w: 0, f: 0 };
    const envolver = (n, k) => { const o = window[n]; window[n] = function () { window.__dib[k]++; return o.apply(this, arguments); }; window['__orig_' + n] = o; };
    envolver('renderHistoryList', 'h'); envolver('renderWinnersList', 'w'); envolver('renderHoFList', 'f'); });
  await page.waitForTimeout(2300);
  check(await ev(() => window.__dib.h + window.__dib.w + window.__dib.f === 0), 'listas: no se redibujan cada segundo si nada cambia');
  await ev(() => window.__DB__.set('historial_ganadores/zz_prueba_redibujo', { user: '@Redibujo', ticket: '7-@Redibujo', fecha: 'Enero 2020', timestamp: 1000 }));
  await page.waitForTimeout(1300);
  check(await ev(() => window.__dib.h === 1 && window.__dib.w === 1 && document.getElementById('historyList').textContent.includes('@Redibujo')), 'listas: se redibujan una vez cuando cambia el historial');
  await ev(() => window.__DB__.set('hall_of_fame_juegos/zz_redibujo', { user: '@Redibujo', total: 1 }));
  await page.waitForTimeout(1300);
  check(await ev(() => window.__dib.f === 1), 'listas: el Hall of Fame se redibuja cuando cambia');
  await ev(() => { window.__DB__.set('historial_ganadores/zz_prueba_redibujo', null); window.__DB__.set('hall_of_fame_juegos/zz_redibujo', null);
    ['renderHistoryList', 'renderWinnersList', 'renderHoFList'].forEach(n => { window[n] = window['__orig_' + n]; }); });
  await page.waitForTimeout(300);
  // Los participantes y boletos siguen al momento cuando cambia la lista
  {
    const listaAntes = await db('sorteo_participantes_raw'), editAntes = await ev(() => isUserEditingList);
    await ev(() => { isUserEditingList = false; window.__DB__.set('sorteo_participantes_raw', '1-@Vivo\n2-@Vivo\n3-@Directo'); });
    await page.waitForTimeout(300);
    check(await ev(() => { const t = document.getElementById('participantsListModal').textContent; return t.includes('@Vivo') && t.includes('@Directo'); }), 'listas: los participantes se actualizan al momento');
    await ev(g => { window.__DB__.set('sorteo_participantes_raw', g.l); isUserEditingList = g.e; }, { l: listaAntes, e: editAntes });
    await page.waitForTimeout(300);
  }
  // Sin cambios en los datos, el ganador nuevo aparece solo al acabar la cuenta atrás
  {
    const actualAntes = await db('sorteo_actual');
    await ev(() => { const t = Date.now(); window.__DB__.set('sorteo_actual', { ganador: { user: '@Oculto', ticket: '5-@Oculto' }, timestamp: t, revealAt: t + 2000, mesPremio: 'Octubre 2026', rawLines: 'x' });
      window.__DB__.set('historial_ganadores/zz_oculto', { user: '@Oculto', ticket: '5-@Oculto', fecha: 'Octubre 2026', timestamp: t }); });
    await page.waitForTimeout(800);
    check(!(await page.$eval('#historyList', e => e.textContent)).includes('@Oculto'), 'listas: el ganador no sale antes de la cuenta atrás');
    await page.waitForTimeout(2500);
    check((await page.$eval('#historyList', e => e.textContent)).includes('@Oculto'), 'listas: el ganador sale solo al acabar la cuenta atrás');
    await ev(a => { window.__DB__.set('historial_ganadores/zz_oculto', null); window.__DB__.set('sorteo_actual', a); }, actualAntes);
    await page.waitForTimeout(300);
  }

  // Corregir mes
  const key = await ev(() => document.querySelector('#historyWinnerSelect option:nth-child(2)').value);
  await ev((k) => { const s = document.getElementById('historyWinnerSelect'); s.value = k; s.onchange(); document.getElementById('historyWinnerMonth').value = '2025-03'; guardarMesGanadorHistorico(); }, key);
  await page.waitForTimeout(300);
  const e = await db('historial_ganadores/' + key);
  check(e.fecha === 'Marzo 2025' && e.mesPremio === 'Marzo 2025', 'corrección actualiza fecha y mesPremio');

  // HoF manual con usuario inválido
  await ev(() => { document.getElementById('hofManualInput').value = '@uno = 3\n@dos. = 2'; guardarHoFManual(); });
  await page.waitForTimeout(300);
  const hm = await db('hall_of_fame_juegos');
  check(hm && hm['@uno'] && Object.keys(hm).length === 1, 'HoF manual ignora usuario inválido y guarda el resto');
  await ev(() => { window.__confirms = []; document.getElementById('hofManualInput').value = '@uno = 3\n@cero = 0\n@neg = -2\n@raro = 4x'; guardarHoFManual(); });
  await page.waitForTimeout(300);
  const hm2 = await db('hall_of_fame_juegos');
  check(hm2 && Object.keys(hm2).join() === '@uno' && (await ev(() => window.__confirms.join('|'))).includes('@neg = -2'), 'HoF manual: no acepta 0, negativos ni números con letras');

  // Si falla el Hall of Fame, un solo aviso que lo dice (sin "con éxito")
  {
    const hofAntes = await db('hall_of_fame_juegos'), saAntes = await db('sorteo_actual'), privAntes = await db('sorteo_privado');
    await ev(() => { window.__alerts = []; window.__failTransactions = true; window.__DB__.set('sorteo_actual', null);
      document.getElementById('listInput').value = '1-@HofFalla'; document.getElementById('drawDateInput').value = ''; document.getElementById('drawTimeInput').value = '21:00'; programarOEjecutarSorteo(); });
    await page.waitForTimeout(300);
    const avisos = await ev(() => window.__alerts.slice());
    check(avisos.length === 1 && /NO se pudo actualizar el Hall of Fame/.test(avisos[0]) && !/con éxito/.test(avisos[0]), 'aviso: programar con fallo del HoF da un único mensaje claro: ' + JSON.stringify(avisos));
    await ev(() => { window.__alerts = []; borrarUltimoSorteo(); }); await page.waitForTimeout(300);
    const avisos2 = await ev(() => window.__alerts.slice());
    check(avisos2.length === 1 && /Programación borrada\./.test(avisos2[0]) && /NO se pudo/.test(avisos2[0]), 'aviso: borrar con fallo del HoF lo dice: ' + JSON.stringify(avisos2));
    await ev(g => { window.__failTransactions = false; window.__DB__.set('hall_of_fame_juegos', g.h); window.__DB__.set('sorteo_actual', g.sa); window.__DB__.set('sorteo_privado', g.p); }, { h: hofAntes, sa: saAntes, p: privAntes });
  }

  // Estado error del Worker
  const hofE0 = await db('hall_of_fame_juegos');
  await ev(() => { document.getElementById('listInput').value = '1-@ErrUno\n2-@ErrDos'; document.getElementById('drawDateInput').value=''; document.getElementById('drawTimeInput').value='21:00'; programarOEjecutarSorteo(); });
  await page.waitForTimeout(300);
  const hofE1 = await db('hall_of_fame_juegos');
  check(hofTotal(hofE1) === hofTotal(hofE0) + 2, 'error: programación suma 2');
  await ev(() => { const s = window.__DB__.get('sorteo_actual'); s.status = 'error'; s.error = 'Todos los participantes están en la Lista Negra.'; window.__DB__.set('sorteo_actual', s); });
  await page.waitForTimeout(300);
  check(!(await page.$eval('#adminDrawError', e => e.classList.contains('hidden'))), 'error: aviso visible al admin');
  check((await page.$eval('#adminDrawErrorText', e => e.textContent)).includes('Lista Negra'), 'error: aviso muestra el motivo');
  const nConf = await ev(() => __confirms.length);
  await ev(() => { programarOEjecutarSorteo(); }); await page.waitForTimeout(300);
  check(hofTotal(await db('hall_of_fame_juegos')) === hofTotal(hofE0) + 2, 'error: reprogramar tras error no duplica HoF');
  check(!(await ev((n) => __confirms.slice(n).some(c => c.includes('Ya hay un sorteo programado')), nConf)), 'error: no pregunta por sustituir un sorteo fallido');
  check(await page.$eval('#adminDrawError', e => e.classList.contains('hidden')), 'error: aviso desaparece al reprogramar');
  await ev(() => { const s = window.__DB__.get('sorteo_actual'); s.status = 'error'; window.__DB__.set('sorteo_actual', s); });
  await page.waitForTimeout(200);
  const histE = Object.keys(await db('historial_ganadores')).length;
  await ev(() => borrarUltimoSorteo()); await page.waitForTimeout(300);
  check(!(await db('sorteo_actual')) && JSON.stringify(await db('hall_of_fame_juegos')) === JSON.stringify(hofE0), 'error: borrar sorteo fallido revierte HoF');
  check(Object.keys(await db('historial_ganadores')).length === histE, 'error: borrar sorteo fallido no toca historial');

  // Cerrar sesión
  await ev(() => { isHistoryExpanded = true; refrescarHistorialAntiSpoiler(); });
  await page.waitForTimeout(300);
  check((await page.$$('#historyList .delete-item-btn')).length > 0, 'con sesión: botones de borrar visibles');
  await ev(() => cerrarSesionAdmin()); await page.waitForTimeout(400);
  check(!(await page.isVisible('#adminPanel')) && !(await ev(() => isAdminLoggedIn)), 'cerrar sesión oculta el panel');
  check((await page.$$('#historyList .delete-item-btn')).length === 0, 'tras cerrar sesión no hay botones de borrar');
  await clicks(); await page.waitForTimeout(200);
  check(await page.isVisible('#loginModal'), 'tras cerrar sesión, 3 clics piden login otra vez');

  // Recargar la página cierra la sesión
  check(await ev(() => window.__persist) === 'none', 'sesión configurada solo en memoria');
  await page.fill('#loginEmail', 'admin@test.es'); await page.fill('#loginPassword', 'buena'); await page.click('#loginSubmit');
  await page.waitForTimeout(400);
  check(await page.isVisible('#adminPanel'), 'login de nuevo antes de recargar');
  await page.evaluate(() => localStorage.setItem('fakeAuthUser', JSON.stringify({ email: 'admin@test.es' })));
  await page.reload(); await page.waitForTimeout(1200);
  check(!(await page.isVisible('#adminPanel')), 'tras recargar el panel está cerrado');
  await clicks(); await page.waitForTimeout(300);
  check(await page.isVisible('#loginModal') && !(await ev(() => isAdminLoggedIn)), 'tras recargar (incluso con sesión antigua guardada) pide login');

  // ===== PR A: restaurar, borrar todo, errores =====
  check((await page.content()).includes('canvas-confetti@1.9.3/dist/confetti.browser.js" integrity="sha384-'), 'confeti con versión fija e integridad');
  await page.fill('#loginEmail', 'admin@test.es'); await page.fill('#loginPassword', 'buena'); await page.click('#loginSubmit');
  await page.waitForTimeout(400);
  check(await ev(() => isAdminLoggedIn), 'login para pruebas PR A');

  // Todas las copias reales del repo pasan la validación
  const reales = process.env.BACKUPS_DIR ? leerCopias(process.env.BACKUPS_DIR) : [backup];
  const errsReales = await ev((lista) => lista.map(d => analizarDatosBackup(d, {}).errores).filter(e => e.length), reales);
  check(reales.length > 0 && errsReales.length === 0, `las ${reales.length} copias reales de GitHub son válidas ${JSON.stringify(errsReales)}`);

  // Restaurar JSON válido
  const jsonValido = reales[0];
  const nReal = Object.keys(jsonValido.historial_ganadores).length;
  await ev(() => window.__DB__.set('historial_ganadores/extra_x', { user: '@Temporal', fecha: 'x', timestamp: 1 }));
  let bc0 = backupCalls; let nconf = await ev(() => __confirms.length);
  await page.setInputFiles('#jsonFileInput', { name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(jsonValido)) });
  await page.waitForTimeout(800);
  const confRest = await ev((n) => __confirms.slice(n).join('\n---\n'), nconf);
  check(confRest.includes('Ganadores en el historial') && confRest.includes('→'), 'restaurar JSON muestra resumen ahora → copia');
  check(backupCalls === bc0 + 1, 'restaurar JSON hace copia previa en GitHub');
  const histTrasRest = await db('historial_ganadores');
  check(Object.keys(histTrasRest).length === nReal && !histTrasRest.extra_x, 'restaurar JSON aplica los datos de la copia');

  // Restaurar JSON inválido
  bc0 = backupCalls; const antesInv = JSON.stringify(await db('historial_ganadores'));
  await page.setInputFiles('#jsonFileInput', { name: 'mala.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ historial_ganadores: { a: { fecha: 'sin usuario' } } })) });
  await page.waitForTimeout(600);
  check((await ev(() => __alerts.slice(-1)[0])).includes('No se puede restaurar'), 'JSON inválido: avisa y no restaura');
  check(backupCalls === bc0 && JSON.stringify(await db('historial_ganadores')) === antesInv, 'JSON inválido: no toca datos ni hace copia');
  await page.setInputFiles('#jsonFileInput', { name: 'rota.json', mimeType: 'application/json', buffer: Buffer.from('{ no es json') });
  await page.waitForTimeout(400);
  check((await ev(() => __alerts.slice(-1)[0])).includes('formato JSON válido'), 'JSON roto: avisa');

  // Restaurar copia de Firebase con nodos ausentes y sorteo programado vencido
  await ev(() => window.__DB__.set('backups/2026-01-01_1200', { etiqueta: 'Prueba', historial_ganadores: { k1: { user: '@SoloUno', fecha: 'Enero 2026', timestamp: 5 } }, sorteo_actual: { status: 'programado', targetTime: 1000, rawLines: '1-@a' } }));
  await page.waitForTimeout(300);
  nconf = await ev(() => __confirms.length);
  await ev(() => { const s = document.getElementById('backupSelect'); s.value = '2026-01-01_1200'; return restaurarBackupSeleccionado(); });
  await page.waitForTimeout(600);
  const confFb = await ev((n) => __confirms.slice(n).join('\n'), nconf);
  check(confFb.includes('cuya hora ya ha pasado') && confFb.includes('no guardan la Lista Negra') && confFb.includes('volver a programarlo'), 'avisa de que el sorteo programado de la copia habrá que volver a programarlo');
  check(Object.keys(await db('historial_ganadores')).length === 1 && !(await db('hall_of_fame_juegos')), 'copia de Firebase: nodos ausentes quedan vacíos');

  // Borrar todo
  await page.setInputFiles('#jsonFileInput', { name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(jsonValido)) });
  await page.waitForTimeout(800);
  await ev(() => { window.prompt = () => 'borrar'; }); bc0 = backupCalls;
  await ev(() => borrarTodo()); await page.waitForTimeout(400);
  check(Object.keys(await db('historial_ganadores') || {}).length === nReal && backupCalls === bc0, 'borrar todo: "borrar" en minúsculas no borra');
  await ev(() => { window.prompt = () => null; });
  await ev(() => borrarTodo()); await page.waitForTimeout(300);
  check(Object.keys(await db('historial_ganadores') || {}).length === nReal, 'borrar todo: cancelar no borra');
  backupFail = true;
  await ev(() => { window.prompt = () => 'BORRAR'; window.confirm = m => { window.__confirms.push(m); return !m.includes('SIN copia previa'); }; });
  await ev(() => borrarTodo()); await page.waitForTimeout(500);
  check(Object.keys(await db('historial_ganadores') || {}).length === nReal && (await ev(() => __confirms.slice(-1)[0])).includes('GitHub caído'), 'copia previa falla: pregunta y si dices no, no borra');
  backupFail = false; bc0 = backupCalls;
  await ev(() => { window.confirm = m => { window.__confirms.push(m); return true; }; });
  await ev(() => borrarTodo()); await page.waitForTimeout(500);
  check(backupCalls === bc0 + 1 && !(await db('historial_ganadores')) && !(await db('hall_of_fame_juegos')) && !(await db('regalos')), 'borrar todo con BORRAR: copia previa y borrado');
  check((await ev(() => __alerts.slice(-1)[0])).includes('borrado'), 'borrar todo: confirma tras borrar');

  // Errores de escritura
  await ev(() => { window.__failWrites = true; document.getElementById('manualUserAdmin').value = '@Nuevo'; agregarGanadorManual(); });
  await page.waitForTimeout(300);
  check((await ev(() => __alerts.slice(-1)[0])).includes('No se pudieron añadir'), 'si Firebase rechaza, avisa del error (no de éxito)');
  await ev(() => { document.getElementById('listInput').value = 'x'; guardarParticipantesFirebase(); });
  await page.waitForTimeout(200);
  check((await ev(() => __alerts.slice(-1)[0])).includes('lista de participantes'), 'error al guardar participantes: avisa');
  await ev(() => { window.__failWrites = false; document.getElementById('manualUserAdmin').value = '@bien, @mal.user'; agregarGanadorManual(); });
  await page.waitForTimeout(300);
  check((await ev(() => __alerts.slice(-1)[0])).includes('no son válidos') && !(await db('historial_ganadores')), 'usuario manual inválido: no añade ninguno');
  await ev(() => { document.getElementById('manualUserAdmin').value = '@bien, otro'; agregarGanadorManual(); });
  await page.waitForTimeout(300);
  check(Object.values(await db('historial_ganadores') || {}).map(x => x.user).sort().join() === '@bien,@otro', 'ganadores manuales válidos se añaden');

  // ===== PR B: lista negra privada y rodillos =====
  await ev(() => { window.__DB__.set('historial_ganadores', null); window.__DB__.set('sorteo_actual', null); });
  await ev(() => { document.getElementById('listInput').value = '1-@Uno\n2-@Dos\n3-@Tres'; document.getElementById('blacklistInput').value = '@uno'; document.getElementById('drawDateInput').value=''; document.getElementById('drawTimeInput').value='21:00'; programarOEjecutarSorteo(); });
  await page.waitForTimeout(400);
  let sa = await db('sorteo_actual'), sp = await db('sorteo_privado');
  check(sa.status === 'programado' && !('rawBlacklist' in sa), 'B: programado sin lista negra pública');
  check(sp && sp.rawBlacklist === '@uno' && sp.targetTime === sa.targetTime, 'B: lista negra en sorteo_privado con su targetTime');
  // procesando: los rodillos siguen activos
  await ev(() => { const s = window.__DB__.get('sorteo_actual'); s.targetTime = Date.now() - 5000; s.status = 'procesando'; window.__DB__.set('sorteo_actual', s); });
  await page.waitForTimeout(400);
  check(await page.$eval('#slotMachineCard', e => e.classList.contains('active')) && (await page.textContent('#slotStatus')).includes('PROCESANDO'), 'B: en "procesando" la recreativa sigue girando');
  // Resultado del Worker con revealAt
  await ev(() => {
    const ts = Date.now();
    window.__DB__.set('historial_ganadores/sorteo_x', { user: '@Tres', ticket: '357-@Tres', fecha: 'Octubre 2026', timestamp: ts });
    window.__DB__.set('sorteo_actual', { ganador: { user: '@Tres', ticket: '357-@Tres' }, arcadeGroup: [{ user: '@Tres', ticket: '357-@Tres' }], timestamp: ts, revealAt: ts + 3000, mesPremio: 'Octubre 2026', rawLines: 'x' });
  });
  await page.waitForTimeout(700);
  const reels = await page.$$eval('.slot-reel', els => els.map(e => e.textContent).join(''));
  check(reels === '357', 'B: rodillos paran en el número premiado (357)');
  check((await page.textContent('#slotStatus')).includes('MOSTRANDO GANADOR EN'), 'B: cuenta atrás visible');
  check(!(await page.isVisible('#winnerCard')), 'B: ganador oculto durante la cuenta atrás');
  check(!(await page.textContent('#historyList')).includes('@Tres'), 'B: historial no revela al ganador antes de tiempo');
  await page.waitForTimeout(3500);
  check(await page.isVisible('#winnerCard') && (await page.textContent('#winnerName')).includes('@Tres'), 'B: tras la cuenta atrás se muestra el ganador');
  check((await page.textContent('#historyList')).includes('@Tres'), 'B: tras la revelación aparece en el historial');
  // Sorteo inmediato: sin cuenta atrás y sin lista negra pública
  await ev(() => window.__DB__.set('sorteo_actual', null)); await page.waitForTimeout(200);
  await ev(() => { document.getElementById('drawTimeInput').value = ''; document.getElementById('listInput').value = '1-@Uno\n2-@Dos'; document.getElementById('blacklistInput').value = '@uno'; programarOEjecutarSorteo(); });
  await page.waitForTimeout(600);
  sa = await db('sorteo_actual'); sp = await db('sorteo_privado');
  check(sa.ganador.user === '@Dos' && !('rawBlacklist' in sa) && !('log' in sa) && !('revealAt' in sa), 'B: inmediato sin lista negra, sin registro y sin cuenta atrás');
  check(sp.rawBlacklist === '@uno' && Array.isArray(sp.log), 'B: inmediato guarda lista negra y registro en privado');
  check(await page.isVisible('#winnerCard'), 'B: inmediato muestra el ganador al momento');
  await ev(() => borrarUltimoSorteo()); await page.waitForTimeout(400);
  check(!(await db('sorteo_actual')) && !(await db('sorteo_privado')), 'B: borrar último sorteo limpia también el nodo privado');

  // Ganadores: @Pepe y @pepe cuentan como la misma persona
  await ev(() => {
    window.__DB__.set('historial_ganadores/may1', { user: '@PepeMay', fecha: 'Enero 2026', timestamp: 1000 });
    window.__DB__.set('historial_ganadores/may2', { user: '@pepemay', fecha: 'Febrero 2026', timestamp: 2000 });
    winnersSearchQuery = 'pepemay'; refrescarHistorialAntiSpoiler();
  });
  await page.waitForTimeout(400);
  const filasPepe = await page.$$eval('#winnersCountList li', els => els.map(e => e.textContent));
  check(filasPepe.length === 1 && filasPepe[0].includes('2 veces'), 'ganadores: mayúsculas distintas cuentan como una persona ' + JSON.stringify(filasPepe));
  check(filasPepe[0].includes('@pepemay'), 'ganadores: muestra el nombre de la victoria más reciente');
  await ev(() => { winnersSearchQuery = ''; });

  // ===== Tiradas de prueba =====
  await ev(() => { if (!isAdminLoggedIn) abrirPanelAdmin(); });
  await page.waitForTimeout(300);
  await ev(() => {
    window.__DB__.set('sorteo_actual', { ganador: { user: '@RealWin', ticket: '4-@RealWin' }, arcadeGroup: [{ user: '@RealWin', ticket: '4-@RealWin' }], timestamp: 1000, mesPremio: 'Septiembre 2026', rawLines: 'x' });
    window.__DB__.set('historial_ganadores', { r1: { user: '@RealWin', fecha: 'Septiembre 2026', timestamp: 1000 } });
  });
  await page.waitForTimeout(400);
  const histP0 = JSON.stringify(await db('historial_ganadores')), hofP0 = JSON.stringify(await db('hall_of_fame_juegos')), realP0 = JSON.stringify(await db('sorteo_actual')), privP0 = JSON.stringify(await db('sorteo_privado'));
  check(!(await page.isVisible('#pruebaBanner')) && (await page.textContent('#winnerName')).includes('@RealWin'), 'prueba: sin prueba se ve el sorteo real');
  // Prueba inmediata
  await ev(() => { document.getElementById('pruebaCheckbox').checked = true; document.getElementById('drawTimeInput').value = ''; document.getElementById('listInput').value = '1-@Uno\n2-@Dos\n3-@Tres'; document.getElementById('blacklistInput').value = '@uno\n@dos'; programarOEjecutarSorteo(); });
  await page.waitForTimeout(700);
  const pr = await db('sorteo_prueba');
  check(pr && pr.prueba === true && pr.ganador.user === '@Tres' && Array.isArray(pr.log) && pr.rawBlacklist === '@uno\n@dos', 'prueba: inmediata guardada en sorteo_prueba, respetando la lista negra');
  check(JSON.stringify(await db('historial_ganadores')) === histP0 && JSON.stringify(await db('hall_of_fame_juegos')) === hofP0, 'prueba: no toca historial ni Hall of Fame');
  check(JSON.stringify(await db('sorteo_actual')) === realP0 && JSON.stringify(await db('sorteo_privado')) === privP0, 'prueba: no toca el sorteo real ni su lista negra');
  check(await page.isVisible('#pruebaBanner') && (await page.textContent('#winnerName')).includes('@Tres'), 'prueba: el admin la ve con la banda de prueba');
  check((await page.textContent('#winnerTitle')).includes('tirada de prueba'), 'prueba: el título dice que es de prueba');
  check(!(await page.isVisible('#adminPanel')) && await page.isVisible('#irAlPanelBtn'), 'prueba: el panel se aparta para ver la recreativa');
  await ev(() => irAlPanelAdmin());
  check(await page.isVisible('#borrarPruebaBtn'), 'prueba: aparece el botón de borrar la prueba');
  check((await ev(() => __alerts.slice(-1)[0])).includes('Tirada de prueba realizada'), 'prueba: avisa de que no se ha guardado nada');
  // Ocultar el panel: se vuelve a ver el sorteo real
  await clicks(); await page.waitForTimeout(400);
  check(!(await page.isVisible('#pruebaBanner')) && (await page.textContent('#winnerName')).includes('@RealWin'), 'prueba: con el panel oculto se ve el sorteo real');
  check((await page.textContent('#winnerTitle')).includes('Ganador Oficial'), 'prueba: el sorteo real mantiene su título');
  await clicks(); await page.waitForTimeout(400);
  check(await page.isVisible('#pruebaBanner'), 'prueba: al reabrir el panel se vuelve a ver la prueba');
  // Prueba programada con cuenta atrás (resultado como lo deja el Worker)
  const nConfP = await ev(() => __confirms.length);
  await ev(() => { document.getElementById('drawDateInput').value = ''; document.getElementById('drawTimeInput').value = '21:00'; programarOEjecutarSorteo(); });
  await page.waitForTimeout(500);
  const prog = await db('sorteo_prueba');
  check(prog.status === 'programado' && prog.prueba === true && prog.rawBlacklist === '@uno\n@dos' && JSON.stringify(await db('sorteo_actual')) === realP0, 'prueba: programada en sorteo_prueba sin tocar el real');
  check(!(await ev((n) => __confirms.slice(n).some(c => c.includes('Ya hay un sorteo programado')), nConfP)), 'prueba: no pregunta por sustituir el sorteo real');
  await ev(() => { const t = Date.now(); window.__DB__.set('sorteo_prueba', { ganador: { user: '@Tres', ticket: '853-@Tres' }, arcadeGroup: [{ user: '@Tres', ticket: '853-@Tres' }], timestamp: t, revealAt: t + 2000, prueba: true, mesPremio: 'Octubre 2026', rawLines: 'x' }); });
  await page.waitForTimeout(600);
  check((await page.$$eval('.slot-reel', els => els.map(e => e.textContent).join(''))) === '853' && !(await page.isVisible('#winnerCard')), 'prueba: rodillos con cuenta atrás para el admin');
  await page.waitForTimeout(2200);
  check(await page.isVisible('#winnerCard') && (await page.textContent('#winnerName')).includes('@Tres'), 'prueba: tras la cuenta atrás se muestra el ganador de prueba');
  check(!(await page.isVisible('#compartirGanadorBtn')), 'compartir: la tirada de prueba no tiene botón de compartir');
  // Error en la prueba
  await ev(() => window.__DB__.set('sorteo_prueba', { status: 'error', error: 'Sin participantes', prueba: true, targetTime: 1 }));
  await page.waitForTimeout(400);
  check((await page.textContent('#adminDrawErrorText')).includes('Tirada de prueba: Sin participantes') && await page.isVisible('#adminDrawError'), 'prueba: un error de la prueba se avisa en el panel');
  // Borrar la prueba
  await ev(() => borrarTiradaPrueba()); await page.waitForTimeout(400);
  check(!(await db('sorteo_prueba')) && !(await page.isVisible('#pruebaBanner')) && (await page.textContent('#winnerName')).includes('@RealWin') && !(await page.isVisible('#borrarPruebaBtn')), 'prueba: borrarla vuelve a mostrar el sorteo real');
  check(!(await page.isVisible('#adminDrawError')), 'prueba: al borrarla desaparece su aviso de error');
  await ev(() => { document.getElementById('pruebaCheckbox').checked = false; });
  // Al cerrar sesión no se ve la prueba
  await ev(() => window.__DB__.set('sorteo_prueba', { ganador: { user: '@Oculto', ticket: '1-@Oculto' }, timestamp: 5, prueba: true }));
  await page.waitForTimeout(300);
  await ev(() => cerrarSesionAdmin()); await page.waitForTimeout(400);
  check(!(await page.isVisible('#pruebaBanner')) && !(await page.textContent('#winnerName')).includes('@Oculto'), 'prueba: sin sesión no se ve la prueba');
  await page.fill('#loginEmail', 'admin@test.es').catch(() => {});
  await ev(() => window.__DB__.set('sorteo_prueba', null));

  // ===== Diseño adaptable =====
  for (const ancho of [320, 360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width: ancho, height: 900 });
    await page.waitForTimeout(150);
    const desborde = await ev(() => document.documentElement.scrollWidth - window.innerWidth);
    check(desborde <= 0, `sin desplazamiento horizontal a ${ancho}px (sobran ${desborde}px)`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const visibles = () => ev(() => ['winnersCountCard', 'hallOfFameCard', 'historyCard'].filter(id => getComputedStyle(document.getElementById(id)).display !== 'none'));
  check(await page.isVisible('.tabs-listas') && JSON.stringify(await visibles()) === '["winnersCountCard"]', 'móvil: pestañas visibles y solo la lista de Ganadores');
  await page.click('.tab-lista[data-tab="hof"]'); await page.waitForTimeout(150);
  check(JSON.stringify(await visibles()) === '["hallOfFameCard"]' && await ev(() => document.querySelector('.tab-lista[data-tab="hof"]').getAttribute('aria-selected') === 'true'), 'móvil: pestaña Hall of Fame');
  await page.click('.tab-lista[data-tab="historial"]'); await page.waitForTimeout(150);
  check(JSON.stringify(await visibles()) === '["historyCard"]', 'móvil: pestaña Historial');
  check(await ev(() => { const h = document.getElementById('mainTitle'); return h.textContent === 'Hall of Fame Patrulla Retro' && h.getBoundingClientRect().height < 60 && h.scrollWidth <= h.clientWidth; }), 'móvil: título "Hall of Fame Patrulla Retro" en dos líneas como mucho');
  check(await ev(async () => { await document.fonts.ready; return getComputedStyle(document.getElementById('mainTitle')).fontFamily.includes('Press Start 2P') && document.fonts.check("16px 'Press Start 2P'"); }), 'título con la fuente pixel art cargada');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(200);
  check(await page.isVisible('.tabs-listas') && JSON.stringify(await visibles()) === '["historyCard"]', 'PC: las listas también van en pestañas');
  check(await ev(() => { const c = document.getElementById('colListas'), r = c.getBoundingClientRect(); return getComputedStyle(c).position === 'sticky' && r.height <= innerHeight - 76 + 2; }), 'PC: las listas van en un panel que cabe en la pantalla');
  check(await ev(async () => { window.scrollTo(0, 1e5); await new Promise(r => setTimeout(r, 200)); const a = document.querySelector('.col-principal').getBoundingClientRect(), b = document.getElementById('colListas').getBoundingClientRect(); window.scrollTo(0, 0); return Math.abs(a.bottom - b.bottom) <= 2; }), 'PC: el panel de listas acaba a la misma altura que la columna del sorteo');
  check(await ev(() => { const l = getComputedStyle(document.body, '::after'); return l.pointerEvents === 'none' && l.position === 'fixed' && l.backgroundImage.includes('repeating-linear-gradient') && getComputedStyle(document.querySelector('.tab-lista')).fontFamily.includes('Press Start 2P'); }), 'estilo neón: líneas de barrido que no bloquean los clics y pestañas con letra pixel');
  check(await page.isVisible('#botonCRT') && await ev(() => { const r = document.getElementById('botonCRT').getBoundingClientRect(); return innerWidth - r.right <= 14 && r.top <= 14; }), 'CRT: botón arriba a la derecha');
  await page.click('#botonCRT'); await page.waitForTimeout(100);
  check(await ev(() => document.documentElement.classList.contains('sin-crt') && getComputedStyle(document.body, '::after').display === 'none' && localStorage.getItem('efectoCRT') === 'no' && document.getElementById('botonCRT').getAttribute('aria-pressed') === 'false'), 'CRT: el botón quita las líneas y lo recuerda');
  await page.click('#botonCRT'); await page.waitForTimeout(100);
  check(await ev(() => !document.documentElement.classList.contains('sin-crt') && getComputedStyle(document.body, '::after').display !== 'none' && localStorage.getItem('efectoCRT') === 'si'), 'CRT: y las vuelve a poner');
  const columnas = await ev(() => { const a = document.querySelector('.col-principal').getBoundingClientRect(), b = document.querySelector('.col-listas').getBoundingClientRect(); return b.left >= a.right && Math.abs(a.top - b.top) < 5; });
  check(columnas, 'PC: dos columnas lado a lado');
  // Panel de admin: pestañas de siempre; en Programar, primero el sorteo y el resto en desplegables cerrados
  await ev(() => { if (!isAdminLoggedIn) abrirPanelAdmin(); else irAlPanelAdmin(); seleccionarPestanaAdmin('programar'); });
  await page.waitForTimeout(300);
  check(await ev(() => [...document.querySelectorAll('#adminPanel .admin-tab')].map(b => b.dataset.atab).join(',') === 'programar,copias,ajustes'), 'panel: pestañas Programar, Copias y Ajustes');
  const ordenPasos = await ev(() => [...document.querySelectorAll('#adminPanel .admin-programar > .paso')].map(e => (e.tagName === 'DETAILS' ? 'D:' + (e.open ? 'abierto' : 'cerrado') + ':' : 'fijo:') + e.querySelector('.paso-titulo').textContent.replace(/\s+/g, ' ').trim()).join('|'));
  check(ordenPasos === 'fijo:1 🎰 Programar sorteo|D:cerrado:2 🎯 Tipo de sorteo|D:cerrado:3 👥 Participantes|D:cerrado:4 📅 Mes del sorteo', 'panel: Programar sorteo a la vista y Tipo, Participantes y Mes cerrados (' + ordenPasos + ')');
  check(await ev(() => document.getElementById('resumenLista').textContent.includes('participante') && document.getElementById('resumenTipo').textContent.length > 0), 'panel: resumen a la derecha de los desplegables');
  await ev(() => seleccionarPestanaAdmin('copias')); await page.waitForTimeout(200);
  check(await ev(() => { const d = [...document.querySelectorAll('#backupSettingsWrapper > details')]; return d.length === 3 && d.every(x => !x.open && x.offsetParent); }), 'panel: en Copias, sus 3 secciones en desplegables cerrados');
  check(await ev(() => !document.getElementById('adminPanel').textContent.includes('Estadísticas antiguas') && typeof completarEstadisticasAntiguas === 'undefined'), 'panel: ya no está «Estadísticas antiguas»');
  await ev(() => seleccionarPestanaAdmin('ajustes')); await page.waitForTimeout(200);
  check(await ev(() => { const d = [...document.querySelectorAll('#advancedSettingsWrapper > details')]; return d.map(x => x.querySelector('summary').textContent.trim()).join('|') === '📜 Historial de ganadores|🎁 Regalos|👾 Hall of Fame|⚠️ Zona peligrosa' && d.every(x => !x.open && x.offsetParent); }), 'panel: en Ajustes, sus 4 secciones en desplegables cerrados');
  await ev(() => seleccionarPestanaAdmin('programar'));
  await ev(() => minimizarPanelAdmin());
  check(await ev(() => { const h = document.getElementById('mainTitle'); return h.textContent === 'Hall of Fame Patrulla Retro' && h.getBoundingClientRect().height < 40; }), 'PC: título sin mes ni emojis, en una línea');
  await ev(() => seleccionarPestanaListas('ganadores'));
  // Grupo del Arcade sin repetir el nombre
  await ev(() => { window.__DB__.set('sorteo_actual', { ganador: { user: '@Arc', ticket: '12-@Arc' }, arcadeGroup: [{ user: '@Arc', ticket: '12-@Arc' }, { user: '@Otro', ticket: '13-@Otro' }], timestamp: Date.now() - 1000, mesPremio: 'Octubre 2026', rawLines: 'x' }); });
  await page.waitForTimeout(500);
  const arcadeTxt = await page.textContent('#arcadeList');
  check(arcadeTxt.includes('@Arc · Nº 12') && arcadeTxt.includes('@Otro · Nº 13') && !arcadeTxt.includes('12-@Arc'), 'Arcade: "@usuario · Nº" sin repetir el nombre');
  check(await ev(() => document.getElementById('instruccionesElegidos').open), 'instrucciones abiertas con un ganador reciente');
  const tamPC = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await ev(() => window.__DB__.set('sorteo_actual', { ganador: { user: '@Viejo', ticket: '1-@Viejo' }, arcadeGroup: [], timestamp: Date.now() - 5 * 86400000, mesPremio: 'Septiembre 2026', rawLines: 'x' }));
  await page.waitForTimeout(500);
  check(!(await ev(() => document.getElementById('instruccionesElegidos').open)), 'móvil: instrucciones plegadas con un ganador antiguo');
  await page.setViewportSize(tamPC);
  await page.waitForTimeout(200);
  check(await ev(() => document.getElementById('instruccionesElegidos').open), 'PC: al volver a pantalla ancha las instrucciones se abren');

  // ===== Parte 1: buscador global, ficha de usuario y "¿Estoy en el sorteo?" =====
  await page.setViewportSize({ width: 390, height: 844 });
  await ev(() => {
    window.__DB__.set('historial_ganadores', {
      f1: { user: '@Fichado', fecha: 'Enero 2026', timestamp: 1000 },
      f2: { user: '@fichado', fecha: 'Marzo 2026', timestamp: 2000 },
      f3: { user: '@Fichado', fecha: 'Abril 2026', timestamp: 3000, especial: true, premioEspecial: 'Mando' },
      f4: { user: '@Otra', fecha: 'Mayo 2026', timestamp: 4000 }
    });
    window.__DB__.set('hall_of_fame_juegos', { '@fichado': { user: '@Fichado', total: 50 }, '@otra': { user: '@Otra', total: 90 } });
    window.__DB__.set('sorteo_actual', null);
    document.getElementById('listInput').value = '1-@Fichado\n2-@Otra\n3-@Fichado\n4-@Tercero';
  });
  await page.waitForTimeout(500);
  await page.fill('#buscadorGlobal', 'fich');
  await page.waitForTimeout(300);
  const res1 = await page.textContent('#resultadosGlobal');
  check(await page.isVisible('#resultadosGlobal') && res1.includes('@Fichado') && res1.includes('🏆 2') && res1.includes('👾 50') && res1.includes('🎟️ 2'), 'buscador: encuentra al usuario con sus datos ' + JSON.stringify(res1));
  await page.waitForTimeout(600);
  check(!(await page.textContent('#resultadosGlobal')).includes('Ningún juego'), 'buscador: si encuentra usuarios no dice "ningún juego"');
  await page.click('.resultado-usuario[data-user="@Fichado"]');
  await page.waitForTimeout(300);
  const ficha = await page.textContent('#fichaUsuarioModal');
  check(await page.isVisible('#fichaUsuarioModal') && !(await page.isVisible('#resultadosGlobal')), 'buscador: al pulsar se abre la ficha');
  check(ficha.includes('@Fichado') && ficha.includes('2victorias') && ficha.includes('#2 del HoF') && ficha.includes('Enero 2026') && ficha.includes('Marzo 2026') && ficha.includes('Mando'), 'ficha: victorias (sin distinguir mayúsculas), HoF y especiales ' + JSON.stringify(ficha));
  check(ficha.includes('2boletos este mes · 50.00%'), 'ficha: boletos y probabilidad de este mes');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  check(!(await page.isVisible('#fichaUsuarioModal')), 'ficha: se cierra con Escape');
  // Juegos
  await page.fill('#buscadorGlobal', 'metal');
  await page.waitForTimeout(800);
  const res2 = await page.textContent('#resultadosGlobal');
  check(res2.includes('Metal Slug') && res2.includes('Metal Gear Solid') && res2.includes('ya se ha elegido'), 'buscador: encuentra juegos ya elegidos ' + JSON.stringify(res2));
  await page.fill('#buscadorGlobal', 'zelda');
  await page.waitForTimeout(800);
  check((await page.textContent('#resultadosGlobal')).includes('Ningún juego con ese nombre'), 'buscador: avisa si el juego no se ha elegido');
  await page.fill('#buscadorGlobal', '@meta');
  await page.waitForTimeout(500);
  check(!(await page.textContent('#resultadosGlobal')).includes('Juegos'), 'buscador: con @ solo busca usuarios');
  await page.fill('#buscadorGlobal', '');
  await page.waitForTimeout(200);
  // Nombres pulsables en las listas
  await ev(() => seleccionarPestanaListas('hof'));
  await page.waitForTimeout(300);
  await page.click('#hallOfFameList .enlace-usuario[data-user="@Otra"]');
  await page.waitForTimeout(300);
  check(await page.isVisible('#fichaUsuarioModal') && (await page.textContent('#fichaUsuarioNombre')).includes('@Otra'), 'ficha: se abre al pulsar un nombre del Hall of Fame');
  await ev(() => cerrarFichaUsuario());
  await ev(() => seleccionarPestanaListas('ganadores'));
  // ¿Estoy en el sorteo?
  await ev(() => abrirProbabilidadesModal());
  await page.fill('#buscarmeInput', 'fichado');
  await page.waitForTimeout(200);
  const yo = await page.textContent('#buscarmeResultado');
  check(yo.includes('@Fichado') && yo.includes('2 boletos') && yo.includes('Nº 1, 3') && yo.includes('50.00%'), '¿Estoy?: encuentra al usuario sin @ ni mayúsculas ' + JSON.stringify(yo));
  await page.fill('#buscarmeInput', '@nadie');
  await page.waitForTimeout(200);
  check((await page.textContent('#buscarmeResultado')).includes('no aparece'), '¿Estoy?: avisa si no está');
  await ev(() => cerrarProbabilidadesModal());
  // Sin desplazamiento horizontal con los resultados abiertos
  await page.fill('#buscadorGlobal', 'fich'); await page.waitForTimeout(300);
  check(await ev(() => document.documentElement.scrollWidth <= window.innerWidth), 'buscador: sin desplazamiento horizontal en móvil');
  await page.fill('#buscadorGlobal', '');

  // ===== Parte 2: franja de estado y barra de accesos =====
  await page.setViewportSize({ width: 390, height: 844 });
  if (await ev(() => isAdminLoggedIn)) await ev(() => ocultarPanelAdmin());
  await ev(() => window.__DB__.set('sorteo_actual', { status: 'programado', targetTime: Date.now() + 2 * 86400000 + 5 * 3600000 + 1800000, rawLines: 'x' }));
  await page.waitForTimeout(1200);
  const mesPrevio = await db('mes_sorteo');
  await ev(() => window.__DB__.set('mes_sorteo', 'Noviembre'));
  await page.waitForTimeout(1200);
  let estado = await page.textContent('#estadoSorteo');
  check(await page.isVisible('#estadoSorteo') && estado.includes('Sorteo de Noviembre:') && estado.includes('faltan 2d 5h'), 'franja: sorteo del mes con cuenta atrás ' + JSON.stringify(estado));
  check(await ev(() => { const e = document.getElementById('estadoSorteo'); return e.innerText.includes('Noviembre:') && !e.innerText.includes('Sorteo de') && e.getBoundingClientRect().height < 40; }), 'móvil: franja con el mes en una línea');
  check(!(await page.textContent('#mainTitle')).includes('Noviembre'), 'el título no repite el mes');
  await ev(() => window.__DB__.set('mes_sorteo', null));
  await page.waitForTimeout(300);
  estado = await page.textContent('#estadoSorteo');
  check(estado.includes('Próximo sorteo') && estado.includes('faltan 2d 5h'), 'franja: sin mes guardado, "Próximo sorteo" ' + JSON.stringify(estado));
  await ev((m) => window.__DB__.set('mes_sorteo', m), mesPrevio);
  await page.waitForTimeout(300);
  await ev(() => window.__DB__.set('sorteo_actual', { status: 'programado', targetTime: Date.now() + 90000, rawLines: 'x' }));
  await page.waitForTimeout(1200);
  estado = await page.textContent('#estadoSorteo');
  check(/faltan 01:\d\d/.test(estado), 'franja: en la última hora cuenta en minutos y segundos ' + JSON.stringify(estado));
  await ev(() => window.__DB__.set('sorteo_actual', { status: 'procesando', targetTime: Date.now() - 1000, rawLines: 'x' }));
  await page.waitForTimeout(1200);
  check((await page.textContent('#estadoSorteo')).includes('en directo'), 'franja: "en directo" mientras se procesa');
  await ev(() => { const t = Date.now(); window.__DB__.set('sorteo_actual', { ganador: { user: '@Franja', ticket: '9-@Franja' }, timestamp: t, revealAt: t + 2500, mesPremio: 'Octubre 2026', rawLines: 'x' }); });
  await page.waitForTimeout(800);
  estado = await page.textContent('#estadoSorteo');
  check(estado.includes('en directo') && !estado.includes('@Franja'), 'franja: no revela al ganador durante la cuenta atrás');
  // La franja se refresca cada segundo: esperar a que cambie en vez de un tiempo fijo
  await page.waitForFunction(() => document.getElementById('estadoSorteo').textContent.includes('@Franja'), null, { timeout: 4000 }).catch(() => {});
  estado = await page.textContent('#estadoSorteo');
  check(estado.includes('Ganador de Octubre 2026') && estado.includes('@Franja'), 'franja: muestra al ganador tras la revelación');
  await page.click('#estadoSorteo .enlace-usuario'); await page.waitForTimeout(300);
  check(await page.isVisible('#fichaUsuarioModal'), 'franja: el ganador abre su ficha');
  await ev(() => cerrarFichaUsuario());
  await ev(() => window.__DB__.set('sorteo_actual', null)); await page.waitForTimeout(1200);
  check((await page.textContent('#estadoSorteo')).includes('pendiente de programar'), 'franja: sin sorteo, pendiente de programar');
  // Barra de accesos en móvil
  const barra = await ev(() => { const b = document.querySelector('.barra-accesos').getBoundingClientRect(); return { abajo: Math.abs(b.bottom - innerHeight) < 2, ancho: Math.abs(b.width - innerWidth) < 2, alto: b.height, relleno: parseFloat(getComputedStyle(document.body).paddingBottom) }; });
  check(barra.abajo && barra.ancho && barra.relleno >= barra.alto, 'barra: fija abajo en móvil sin tapar el contenido ' + JSON.stringify(barra));
  await page.click('.barra-accesos button:nth-child(3)'); await page.waitForTimeout(700);
  check(await ev(() => document.getElementById('colListas').dataset.tab === 'hof') && await ev(() => { const r = document.getElementById('colListas').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight - 150; }), 'barra: HoF abre su pestaña y la muestra en pantalla');
  await page.click('.barra-accesos button:nth-child(5)'); await page.waitForTimeout(800);
  check(await ev(() => document.activeElement && document.activeElement.id === 'buscadorGlobal' && scrollY < 5), 'barra: Buscar sube y pone el cursor en el buscador');
  await ev(() => seleccionarPestanaListas('ganadores'));
  // Barra en PC
  // Ventana baja para que la página tenga que desplazarse
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.waitForTimeout(300);
  await ev(() => window.scrollTo(0, 800)); await page.waitForTimeout(300);
  check(await ev(() => { const b = document.querySelector('.barra-accesos').getBoundingClientRect(); return b.top >= 0 && b.top < 20 && b.width <= 562; }), 'barra: en PC queda fija arriba al bajar');
  await page.click('.barra-accesos button:nth-child(4)'); await page.waitForTimeout(800);
  check(await ev(() => { const r = document.getElementById('historyCard').getBoundingClientRect(), b = document.querySelector('.barra-accesos').getBoundingClientRect(); return document.getElementById('colListas').dataset.tab === 'historial' && r.top >= b.bottom - 1 && r.top < innerHeight - 100; }), 'barra: en PC Historial abre su pestaña sin quedar tapada');
  await ev(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1440, height: 900 });

  // ===== Parte 3: podio, barras, contadores, esqueletos y destello =====
  await page.setViewportSize({ width: 1440, height: 900 });
  check(await ev(() => document.querySelectorAll('.esqueleto').length === 0), 'esqueletos: desaparecen al llegar los datos');
  await ev(() => {
    window.__DB__.set('hall_of_fame_juegos', {
      '@a1': { user: '@Primero', total: 200 }, '@a2': { user: '@Segundo', total: 150 }, '@a3': { user: '@Tercero', total: 100 },
      '@a4': { user: '@Cuarto', total: 50 }, '@a5': { user: '@Quinto', total: 20 }
    });
    isHoFExpanded = false; hofSearchQuery = ''; refrescarHistorialAntiSpoiler();
  });
  await page.waitForTimeout(1400);
  const podio = await ev(() => [...document.querySelectorAll('#hallOfFameList .podio .podio-puesto')].map(p => [p.className.replace('podio-puesto ', ''), p.querySelector('.podio-nombre').textContent, p.querySelector('.contador').textContent]));
  check(JSON.stringify(podio) === JSON.stringify([['puesto-2', '@Segundo', '150'], ['puesto-1', '@Primero', '200'], ['puesto-3', '@Tercero', '100']]), 'podio: 2º, 1º y 3º con sus juegos ' + JSON.stringify(podio));
  check(await ev(() => document.querySelectorAll('#hallOfFameList > li.custom-item').length === 2), 'podio: en PC se ve el podio y el resto sin desplegar');
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  check(await ev(() => document.querySelectorAll('#hallOfFameList > li.custom-item').length === 0), 'podio: en el móvil, plegado solo se ve el podio');
  await ev(() => { seleccionarPestanaListas('hof'); toggleHoFView(); }); await page.waitForTimeout(300);
  const filas = await ev(() => [...document.querySelectorAll('#hallOfFameList > li.custom-item')].map(li => [li.textContent.includes('#4') || li.textContent.includes('#5'), li.style.background]));
  check(filas.length === 2 && filas.every(f => f[0]) && / 25(\.0)?%,/.test(filas[0][1]) && / 10(\.0)?%,/.test(filas[1][1]), 'podio: al desplegar, el resto con barras proporcionales ' + JSON.stringify(filas));
  await page.click('#hallOfFameList .podio .puesto-1 .podio-nombre'); await page.waitForTimeout(300);
  check((await page.textContent('#fichaUsuarioNombre')).includes('@Primero'), 'podio: el nombre abre la ficha');
  await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300);
  await ev(() => { cerrarFichaUsuario(); toggleHoFView(); seleccionarPestanaListas('ganadores'); });
  await ev(() => hofSearchQuery = 'cuar'); await ev(() => refrescarHistorialAntiSpoiler()); await page.waitForTimeout(300);
  check(await ev(() => !document.querySelector('#hallOfFameList .podio') && document.querySelector('#hallOfFameList').textContent.includes('@Cuarto')), 'podio: al buscar se ve la lista normal');
  await ev(() => { hofSearchQuery = ''; refrescarHistorialAntiSpoiler(); });
  // Destello del ganador
  await ev(() => window.__DB__.set('sorteo_actual', { ganador: { user: '@Brillo', ticket: '3-@Brillo' }, arcadeGroup: [], timestamp: Date.now(), mesPremio: 'Octubre 2026', rawLines: 'x' }));
  await page.waitForTimeout(400);
  check(await ev(() => document.getElementById('winnerCard').classList.contains('destello')), 'destello: el ganador aparece con destello');
  // Barras en Ganadores
  check(await ev(() => [...document.querySelectorAll('#winnersCountList li.custom-item')].every(li => li.style.background.includes('linear-gradient'))), 'ganadores: filas con barra de progreso');

  // ===== Parte 4: instalable como app =====
  const manifiesto = JSON.parse(fs.readFileSync(path.join(REPO, 'manifest.webmanifest'), 'utf8'));
  check(manifiesto.display === 'standalone' && manifiesto.start_url === './' && manifiesto.icons.length === 3, 'app: manifiesto con modo app, inicio y tres iconos');
  check(manifiesto.orientation === 'any', 'app: instalada se puede girar (vertical u horizontal, p. ej. en consolas portátiles)');
  check(manifiesto.icons.every(i => fs.existsSync(path.join(REPO, i.src))), 'app: los iconos del manifiesto existen');
  check(await ev(() => !!document.querySelector('link[rel="manifest"][href="manifest.webmanifest"]') && !!document.querySelector('meta[name="theme-color"]')), 'app: la página enlaza el manifiesto');
  check(!(await page.isVisible('#instalarAppBtn')), 'app: el botón de instalar está oculto si el navegador no lo ofrece');
  await ev(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__instalado = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); });
  await page.waitForTimeout(200);
  check(await page.isVisible('#instalarAppBtn'), 'app: aparece "Instalar app" cuando el navegador lo ofrece');
  await page.click('#instalarAppBtn'); await page.waitForTimeout(200);
  check(await ev(() => window.__instalado === true) && !(await page.isVisible('#instalarAppBtn')), 'app: al pulsarlo se abre la instalación y el botón desaparece');

  // ===== PC: las listas se ven enteras en su panel y se desplazan dentro, sin "Ver todo" =====
  await page.setViewportSize({ width: 1440, height: 900 });
  await ev(() => { isWinnersExpanded = false; isHoFExpanded = false; isHistoryExpanded = false; seleccionarPestanaListas('hof'); refrescarHistorialAntiSpoiler(); window.scrollTo(0, 0); });
  const altoPagina = () => ev(() => document.documentElement.scrollHeight);
  const antes = await altoPagina();
  await ev(() => window.__DB__.set('hall_of_fame_juegos', Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['@u' + i, { user: '@Jugador' + i, total: 200 - i }]))));
  await page.waitForTimeout(600);
  const lista = await ev(() => { const c = document.getElementById('hallOfFameCard'); return { alto: c.clientHeight, contenido: c.scrollHeight, filas: document.querySelectorAll('#hallOfFameList > li.custom-item').length }; });
  check(lista.filas === 57 && lista.contenido > lista.alto + 200 && Math.abs((await altoPagina()) - antes) <= 2, 'PC: sin desplegar, el Hall of Fame se ve entero y se desplaza dentro de su panel sin estirar la página ' + JSON.stringify({ antes, despues: await altoPagina(), lista }));
  check(!(await page.isVisible('#btnToggleHoF')) && !(await page.isVisible('#btnToggleWinners')) && !(await page.isVisible('#btnToggleHistory')), 'PC: sin botones de "Ver todo"');
  check(await ev(() => { const c = document.getElementById('hallOfFameCard'); c.scrollTop = 600; const b = document.querySelector('#hallOfFameCard .buscador-lista').getBoundingClientRect(); const ok = Math.abs(b.top - c.getBoundingClientRect().top) <= 3; c.scrollTop = 0; return ok; }), 'PC: al desplazar la lista, su buscador se queda arriba');
  await ev(() => seleccionarPestanaListas('ganadores'));
  // Horizontal en una consola (Odin 2): dos columnas y el panel de listas también
  await page.setViewportSize({ width: 731, height: 411 }); await ev(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
  check(await ev(() => { const a = document.querySelector('.col-principal').getBoundingClientRect(), b = document.getElementById('colListas').getBoundingClientRect(); return b.left >= a.right && Math.abs(a.top - b.top) < 5 && b.height <= innerHeight && getComputedStyle(document.getElementById('colListas')).position === 'sticky'; }), 'horizontal: el sorteo y las listas en dos columnas');
  check(await ev(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal: sin desplazamiento lateral');
  await ev(() => seleccionarPestanaListas('hof')); await page.waitForTimeout(200);
  check(await ev(() => document.querySelectorAll('#hallOfFameList > li.custom-item').length === 57 && !isHoFExpanded), 'horizontal: Hall of Fame entero sin desplegar');
  await ev(() => seleccionarPestanaListas('ganadores'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  check(await ev(() => { const t = document.querySelector('.tarjeta-instrucciones').getBoundingClientRect(); return t.height < 600; }), 'móvil: la tarjeta del buscador no se estira');
  check(await ev(() => getComputedStyle(document.getElementById('colListas')).position !== 'sticky'), 'móvil en vertical: las listas siguen en la página, como antes');
  await ev(() => { seleccionarPestanaListas('hof'); toggleHoFView(); }); await page.waitForTimeout(400);
  await ev(() => window.scrollTo(0, document.getElementById('hallOfFameCard').offsetTop + 900)); await page.waitForTimeout(300);
  check(await ev(() => { const b = document.getElementById('btnToggleHoF').getBoundingClientRect(), barra = document.querySelector('.barra-accesos').getBoundingClientRect(); return document.getElementById('btnToggleHoF').textContent.includes('Mostrar') && b.bottom <= barra.top && barra.top - b.bottom < 20; }), 'móvil: a mitad de una lista desplegada, el botón de recogerla está encima de la barra');
  await ev(() => { toggleHoFView(); seleccionarPestanaListas('ganadores'); window.scrollTo(0, 0); });

  // ===== PC: la recreativa en marcha ocupa el hueco de la tarjeta del ganador =====
  const sorteoAntes = await db('sorteo_actual');
  await page.setViewportSize({ width: 1440, height: 900 });
  await ev(() => window.__DB__.set('sorteo_actual', { ganador: { user: '@Hueco', ticket: '1-@Hueco' }, arcadeGroup: ['@a', '@b', '@c', '@d', '@e'].map((u, i) => ({ user: u, ticket: (i + 2) + '-' + u })), timestamp: Date.now(), mesPremio: 'Octubre 2026', rawLines: 'x' }));
  await page.waitForTimeout(600);
  const caja = id => ev((sel) => { const e = document.querySelector(sel).getBoundingClientRect(); const c = document.querySelector('.col-principal').getBoundingClientRect(); return { ancho: Math.round(e.width), alto: Math.round(e.height), col: Math.round(c.width), reel: Math.round(document.getElementById('slotReel1').getBoundingClientRect().height) }; }, id);
  const ganadorPC = await caja('#winnerCard');
  await ev(() => window.__DB__.set('sorteo_actual', { status: 'programado', targetTime: Date.now() + 86400000, rawLines: 'x' }));
  await page.waitForTimeout(600);
  const slotPC = await caja('#slotMachineCard');
  check(slotPC.ancho === slotPC.col && slotPC.ancho === ganadorPC.ancho, 'PC: la recreativa ocupa todo el ancho, como el ganador ' + JSON.stringify({ slotPC, ganadorPC }));
  check(Math.abs(slotPC.alto - ganadorPC.alto) <= 20 && slotPC.reel >= 150, 'PC: la recreativa tiene la altura del ganador y rodillos grandes ' + JSON.stringify({ slotPC, ganadorPC }));
  check(await ev(() => document.documentElement.scrollWidth <= window.innerWidth), 'PC: la recreativa grande no desborda');
  // Instrucciones siempre abiertas en PC, aunque el ganador sea antiguo
  await ev(() => window.__DB__.set('sorteo_actual', { ganador: { user: '@Viejo', ticket: '1-@Viejo' }, arcadeGroup: [], timestamp: Date.now() - 40 * 86400000, mesPremio: 'Agosto 2026', rawLines: 'x' }));
  await page.waitForTimeout(400);
  check(await ev(() => document.getElementById('instruccionesElegidos').open), 'PC: instrucciones abiertas aunque el ganador sea antiguo');
  await page.click('#instruccionesElegidos summary'); await page.waitForTimeout(150);
  check(await ev(() => document.getElementById('instruccionesElegidos').open && getComputedStyle(document.querySelector('#instruccionesElegidos summary strong'), '::after').content === 'none'), 'PC: las instrucciones no se pueden plegar y no muestran flecha');
  await ev(() => window.__DB__.set('sorteo_actual', { status: 'programado', targetTime: Date.now() + 86400000, rawLines: 'x' }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  const slotMovil = await caja('#slotMachineCard');
  check(slotMovil.alto > 200 && slotMovil.alto < 400 && slotMovil.reel > 50 && slotMovil.reel < 90, 'móvil: la recreativa mantiene su tamaño ' + JSON.stringify(slotMovil));
  await page.click('#instruccionesElegidos summary'); await page.waitForTimeout(150);
  check(!(await ev(() => document.getElementById('instruccionesElegidos').open)), 'móvil: las instrucciones se siguen pudiendo plegar');
  await ev((s) => window.__DB__.set('sorteo_actual', s), sorteoAntes);
  await page.waitForTimeout(400);

  // ===== Revisión: cambio de mes, Hall of Fame, año del premio, hora del servidor... =====
  const guardadoRev = { sa: await db('sorteo_actual'), mes: await db('mes_sorteo'), hof: await db('hall_of_fame_juegos'), hist: await db('historial_ganadores'), sp: await db('sorteo_privado') };
  // 1. No se cambia el mes con un sorteo activo
  for (const estadoRev of ['programado', 'procesando', 'error']) {
    await ev((st) => window.__DB__.set('sorteo_actual', { status: st, targetTime: Date.now() + 86400000, processingAt: Date.now(), rawLines: '1-@a' }), estadoRev);
    await ev(() => { document.getElementById('monthSelect').value = 'Diciembre'; return guardarMesSorteo(); });
    check((await db('mes_sorteo')) === guardadoRev.mes && (await db('sorteo_actual')).status === estadoRev && /Bórralo|Espera/.test(await ev(() => __alerts.slice(-1)[0])), 'mes: con un sorteo ' + estadoRev + ' no se cambia el mes');
  }
  await ev(() => window.__DB__.set('sorteo_actual', { ganador: { user: '@Ya', ticket: '1-@Ya' }, arcadeGroup: [], timestamp: Date.now() - 86400000, mesPremio: 'Octubre 2026', rawLines: 'x' }));
  await ev(() => { document.getElementById('monthSelect').value = 'Diciembre'; return guardarMesSorteo(); });
  check((await db('mes_sorteo')) === 'Diciembre' && (await db('sorteo_actual')).status === 'inactivo', 'mes: sin sorteo activo el mes se cambia como antes');
  // 2. "EXTRA" dentro del nombre no quita el juego
  const cuentaRev = await ev(() => contarJuegosHoF('1-@ExtraLife\n2-@Bob\n3-@Bob PUNTO EXTRA\nEXTRA\n4-@Carl'));
  check(cuentaRev['@extralife'] && cuentaRev['@extralife'].count === 1 && cuentaRev['@bob'].count === 1 && !cuentaRev['@carl'], 'HoF: @ExtraLife suma su juego y las líneas EXTRA siguen sin contar ' + JSON.stringify(cuentaRev));
  // 4. Año del premio
  const mesesRev = await ev(() => [obtenerMesPremioCompleto('Noviembre', new Date(2026, 9, 31)), obtenerMesPremioCompleto('Diciembre', new Date(2027, 0, 2)), obtenerMesPremioCompleto('Enero', new Date(2026, 11, 30)), obtenerMesPremioCompleto('Octubre', new Date(2026, 9, 2)), obtenerMesPremioCompleto('Septiembre', new Date(2026, 9, 2))]);
  check(JSON.stringify(mesesRev) === JSON.stringify(['Noviembre 2026', 'Diciembre 2026', 'Enero 2027', 'Octubre 2026', 'Septiembre 2026']), 'año del premio: el más cercano a la fecha del sorteo ' + JSON.stringify(mesesRev));
  // 8. Sorteo inmediato encima de uno programado: lo avisa
  await ev(() => window.__DB__.set('sorteo_actual', { status: 'programado', targetTime: Date.now() + 86400000, rawLines: '1-@Viejo1\n2-@Viejo2' }));
  await ev(() => { document.getElementById('pruebaCheckbox').checked = false; document.getElementById('drawTimeInput').value = ''; document.getElementById('listInput').value = '1-@Nuevo1\n2-@Nuevo2'; document.getElementById('blacklistInput').value = ''; programarOEjecutarSorteo(); });
  await page.waitForTimeout(600);
  check((await ev(() => __confirms.slice(-1)[0])).includes('se sustituirá por este sorteo inmediato') && (await db('sorteo_actual')).ganador, 'inmediato: avisa de que sustituye al sorteo programado');
  await ev(() => { document.getElementById('drawTimeInput').value = '21:00'; });
  // 5. La cuenta atrás usa la hora del servidor
  await ev(() => window.__DB__.set('.info/serverTimeOffset', 3600000));
  await ev(() => window.__DB__.set('sorteo_actual', { status: 'programado', targetTime: Date.now() + 3600000 + 30 * 60000, rawLines: 'x' }));
  await page.waitForTimeout(1300);
  const estadoRev = await page.textContent('#estadoSorteo');
  check(/faltan (29:|30:00)/.test(estadoRev), 'hora del servidor: con el reloj 1 h atrasado faltan 30 min, no 1 h 30 min ' + JSON.stringify(estadoRev));
  await ev(() => window.__DB__.set('.info/serverTimeOffset', 0));
  // 9. El texto de Telegram no ejecuta su HTML
  const textoRev = await ev(() => { const d = new DOMParser().parseFromString('<div class="m">1-@a<br>2-@b<img src="x" onerror="window.__xssRev=1"></div>', 'text/html'); return textoTelegram(d.querySelector('.m')); });
  await page.waitForTimeout(300);
  check(textoRev === '1-@a\n2-@b' && !(await ev(() => window.__xssRev)), 'Telegram: se lee solo el texto, sin ejecutar su HTML');
  // 7. La lista se guarda al dejar de escribir
  await ev(() => { const l = document.getElementById('listInput'); l.value = '1-@Tecla'; l.dispatchEvent(new Event('input')); });
  const listaAntes = await db('sorteo_participantes_raw');
  await page.waitForTimeout(800);
  check(listaAntes !== '1-@Tecla' && (await db('sorteo_participantes_raw')) === '1-@Tecla', 'lista: se guarda medio segundo después de dejar de escribir');
  // 6. El admin pide la lista de Telegram sin la copia de 1 minuto
  workerUrls.length = 0;
  await ev(() => { window.__adminOrig = usuarioAdmin; usuarioAdmin = null; });
  await ev(() => importarDesdeTelegram(true));
  await ev(() => { usuarioAdmin = { uid: 'mowI2ZkiPTQoz7Kx4P43rfZjxpi1', getIdToken: () => Promise.resolve('tok-admin') }; return importarDesdeTelegram(true); });
  await ev(() => importarDesdeTelegram(false));
  await ev(() => importarDesdeTelegram(false, true));
  const [visRev, admRev, autoRev, panelRev] = workerUrls;
  check(workerUrls.length === 4 && !visRev.u.includes('fresco=1') && !visRev.auth, 'Telegram: sin sesión de admin no se piden datos frescos');
  check(admRev.u.includes('fresco=1') && admRev.auth === 'Bearer tok-admin', 'Telegram: el botón del admin pide datos frescos con su sesión');
  check(!autoRev.u.includes('fresco=1') && !autoRev.auth && panelRev.u.includes('fresco=1') && panelRev.auth === 'Bearer tok-admin', 'Telegram: la carga normal usa la copia; al entrar al panel, datos frescos');
  await ev(() => { usuarioAdmin = window.__adminOrig; });
  // Copias manuales con segundos en el nombre
  await ev(() => { const antes = isAdminLoggedIn; isAdminLoggedIn = true; crearBackupManual(); isAdminLoggedIn = antes; }); await page.waitForTimeout(400);
  const clavesRev = Object.keys(await db('backups') || {});
  check(clavesRev.some(k => /^\d{4}-\d{2}-\d{2}_\d{6}$/.test(k)), 'copias: el nombre lleva hora, minutos y segundos ' + JSON.stringify(clavesRev));
  // Dos líneas idénticas: el grupo Arcade sale alrededor de la premiada
  await ev(() => { window.__cryptoOrig = window.crypto.getRandomValues.bind(window.crypto); window.crypto.getRandomValues = a => { a[0] = 6; return a; }; });
  await ev(() => calcularYEjecutarTirada('1-@A\n2-@B\n3-@C\n4-@D\n5-@E\n6-@F\n3-@C\n7-@G\n8-@H', '', false, 'Octubre 2026', false, '', true));
  await ev(() => { window.crypto.getRandomValues = window.__cryptoOrig; });
  const grupoRev = ((await db('sorteo_prueba')).arcadeGroup || []).map(p => p.user).join(',');
  check(grupoRev === '@E,@F,@C,@G,@H', 'web: grupo Arcade alrededor de la línea repetida premiada ' + grupoRev);
  await ev(() => window.__DB__.set('sorteo_prueba', null));
  await ev((g) => { for (const [k, v] of [['sorteo_actual', g.sa], ['mes_sorteo', g.mes], ['hall_of_fame_juegos', g.hof], ['historial_ganadores', g.hist], ['sorteo_privado', g.sp]]) window.__DB__.set(k, v); }, guardadoRev);
  await page.waitForTimeout(400);

  // ===== Revisión 3: Escape, @Pepe/@pepe en participantes, buscador de juegos =====
  await ev(() => { abrirProbabilidadesModal(); abrirCreditos(); });
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  check(await ev(() => document.getElementById('probabilitiesModal').classList.contains('hidden') && document.getElementById('creditsModal').classList.contains('hidden')), 'Escape: cierra la lista de participantes y los créditos');
  const boletosRev = await ev(() => contarBoletos('1-@Pepe\n2-@pepe\n3-@Ana'));
  check(JSON.stringify(boletosRev.boletosPorUsuario) === JSON.stringify({ '@Pepe': ['1', '2'], '@Ana': ['3'] }) && boletosRev.totalBoletosValidos === 3, 'participantes: @Pepe y @pepe cuentan como la misma persona ' + JSON.stringify(boletosRev));
  check(JSON.stringify(await ev(() => parseCSVLine('"The ""Best"" Game",Enero 2025\r'))) === JSON.stringify(['The "Best" Game', 'Enero 2025']), 'CSV: las comillas dentro de un título se conservan');
  // Una búsqueda lenta no pisa a la más reciente
  const juegosOrig = await ev(() => { window.__juegosOrig = obtenerJuegosDesdeSheets; let n = 0;
    obtenerJuegosDesdeSheets = () => new Promise(r => setTimeout(() => r([{ titulo: 'Metal Slug', fecha: 'Marzo 2024' }]), ++n === 1 ? 600 : 10)); return true; });
  await ev(() => { const i = document.getElementById('gameSearchInput'); i.value = 'Metal Slug'; comprobarJuegoEnSheets(); i.value = 'Zelda'; comprobarJuegoEnSheets(); });
  await page.waitForTimeout(900);
  check((await page.textContent('#searchResult')).includes('Zelda'), 'buscador de juegos: la respuesta lenta no pisa la búsqueda más reciente');
  await ev(() => { obtenerJuegosDesdeSheets = window.__juegosOrig; document.getElementById('gameSearchInput').value = ''; comprobarJuegoEnSheets(); });
  // Al escribir rápido, la hoja de Google se descarga una sola vez
  {
    let descargas = 0;
    const contar = r => { if (r.url().includes('docs.google.com')) descargas++; };
    page.on('request', contar);
    await ev(() => { cacheJuegosSheets = null; ultimaCargaSheets = 0; const i = document.getElementById('gameSearchInput');
      ['Meta', 'Metal', 'Metal ', 'Metal S', 'Metal Sl'].forEach(v => { i.value = v; comprobarJuegoEnSheets(); }); });
    await page.waitForTimeout(800);
    page.off('request', contar);
    check(descargas === 1, 'buscador de juegos: al escribir rápido se descarga la hoja una sola vez (' + descargas + ')');
    await ev(() => { document.getElementById('gameSearchInput').value = ''; comprobarJuegoEnSheets(); });
  }

  // ===== Buscador del Historial =====
  const buscarHist = async q => { await page.fill('#historySearchInput', q); await page.waitForTimeout(250); return ev(() => [...document.querySelectorAll('#historyList li.custom-item')].map(li => li.innerText.replace(/\s+/g, ' '))); };
  await ev(() => seleccionarPestanaListas('historial'));
  // Usuario y mes de una entrada que existe ahora mismo en el historial
  const muestraHist = await ev(() => { const it = obtenerHistorialVisible().find(i => i.user && i.fecha); return it ? { user: it.user, fecha: it.fecha } : null; });
  let filasHist = await buscarHist(muestraHist.user.slice(0, 5).toUpperCase());
  check(filasHist.length >= 1 && filasHist.every(f => f.toLowerCase().includes(muestraHist.user.slice(0, 5).toLowerCase())), 'historial: busca por usuario sin distinguir mayúsculas ' + JSON.stringify(filasHist.slice(0, 3)));
  filasHist = await buscarHist(muestraHist.fecha.toLowerCase());
  check(filasHist.length >= 1 && filasHist.every(f => f.includes(muestraHist.fecha)), 'historial: busca por mes y año ' + JSON.stringify(muestraHist.fecha));
  check(!(await page.isVisible('#btnToggleHistory')), 'historial: buscando se oculta el botón "Ver todo"');
  filasHist = await buscarHist('zzzz');
  check(filasHist.length === 0 && (await page.textContent('#historyList')).includes('No se encontró ningún sorteo'), 'historial: sin resultados lo avisa');
  filasHist = await buscarHist('');
  check(filasHist.length === 3 && await page.isVisible('#btnToggleHistory'), 'historial: al borrar la búsqueda vuelven los 3 últimos');
  check(await ev(() => { const a = document.getElementById('historySearchInput').getBoundingClientRect(), b = document.getElementById('hofSearchInput'); return a.height > 0 && getComputedStyle(b).fontSize === getComputedStyle(document.getElementById('historySearchInput')).fontSize; }), 'historial: buscador con el mismo estilo que el del Hall of Fame');

  // ===== Cambio de mes automático: la web busca los juegos del mes nuevo =====
  const guardadoJuegos = { mes: await db('mes_sorteo'), jp: await db('juegos_proximo_sorteo'), sa: await db('sorteo_actual') };
  await ev(() => { window.__juegosMesOrig = obtenerJuegosMesYArcade; window.__pedidosJuegos = [];
    obtenerJuegosMesYArcade = mes => { window.__pedidosJuegos.push(mes); return Promise.resolve({ juegosMes: [{ titulo: 'Juego de ' + mes, plataformas: '' }], juegosArcade: ['Arcade de ' + mes] }); }; });
  await ev(() => { window.__DB__.set('juegos_proximo_sorteo', { mes: 'Octubre', juegosMes: [{ titulo: 'Juego viejo' }], juegosArcade: [], timestamp: 1 }); window.__DB__.set('sorteo_actual', { status: 'inactivo' }); window.__DB__.set('mes_sorteo', 'Noviembre'); });
  await page.waitForTimeout(500);
  const listaJuegosTxt = await page.textContent('#juegosMesLista');
  check(listaJuegosTxt.includes('Juego de Noviembre') && !listaJuegosTxt.includes('Juego viejo') && (await page.textContent('#juegosArcadeLista')).includes('Arcade de Noviembre'), 'mes nuevo: se muestran los juegos del mes nuevo buscados en Telegram');
  const guardadosAdmin = await db('juegos_proximo_sorteo');
  const esAdminAhora = await ev(() => !!usuarioAdmin);
  check(esAdminAhora ? guardadosAdmin.mes === 'Noviembre' : guardadosAdmin.mes === 'Octubre', 'mes nuevo: solo un admin guarda los juegos en Firebase (admin: ' + esAdminAhora + ')');
  await ev(() => window.__DB__.set('juegos_proximo_sorteo', { mes: 'Noviembre', juegosMes: [{ titulo: 'Guardado de Noviembre' }], juegosArcade: [], timestamp: 2 }));
  await page.waitForTimeout(300);
  check((await page.textContent('#juegosMesLista')).includes('Guardado de Noviembre') && (await ev(() => window.__pedidosJuegos.length)) === 1, 'mes nuevo: con los juegos guardados no se vuelve a pedir a Telegram');
  await ev(() => { window.__adminJuegos = usuarioAdmin; usuarioAdmin = { uid: 'mowI2ZkiPTQoz7Kx4P43rfZjxpi1', getIdToken: () => Promise.resolve('tok-admin') }; window.__DB__.set('mes_sorteo', 'Diciembre'); });
  await page.waitForTimeout(500);
  check((await db('juegos_proximo_sorteo')).mes === 'Diciembre' && (await db('juegos_proximo_sorteo')).juegosMes[0].titulo === 'Juego de Diciembre', 'mes nuevo: con sesión de admin los juegos se guardan para todos');
  await ev(() => { usuarioAdmin = window.__adminJuegos; });
  await ev((g) => { obtenerJuegosMesYArcade = window.__juegosMesOrig; window.__DB__.set('juegos_proximo_sorteo', g.jp); window.__DB__.set('mes_sorteo', g.mes); window.__DB__.set('sorteo_actual', g.sa); }, guardadoJuegos);
  await page.waitForTimeout(400);

  // ===== Imágenes ligeras =====
  const logoInfo = await ev(() => { const i = document.querySelector('.header-logo'); return { src: i.getAttribute('src'), w: i.naturalWidth }; });
  check(logoInfo.src === 'logo.webp' && logoInfo.w === 320, 'imágenes: el logo usa la versión ligera WebP y carga ' + JSON.stringify(logoInfo));
  check(await ev(() => [...document.querySelectorAll('link[rel="icon"]')].every(l => !l.href.includes('logo.png'))), 'imágenes: el icono de la pestaña no descarga el logo grande');
  check(await ev(() => getComputedStyle(document.body, '::before').backgroundImage.includes('fondo.webp')), 'imágenes: el fondo usa la versión ligera WebP');
  check(fs.statSync(path.join(REPO, 'logo.webp')).size < 60000 && fs.statSync(path.join(REPO, 'fondo.webp')).size < 150000, 'imágenes: logo.webp y fondo.webp pesan poco');
  check(!(await page.content()).includes('logo.jpg'), 'imágenes: ya no se intenta cargar logo.jpg (no existe)');

  // ===== Copias más completas =====
  const datosCopia = await ev(() => leerDatosParaBackup());
  check(['config_sorteo_especial', 'juegos_proximo_sorteo', 'sorteo_participantes_raw'].every(n => n in datosCopia), 'copias: incluyen casilla especial, juegos del mes y lista de participantes');
  const anaVieja = await ev(b => analizarDatosBackup(b, { sorteo_participantes_raw: '1-@a\n2-@b' }), backup);
  check(!anaVieja.errores.length && !anaVieja.incluidos.includes('sorteo_participantes_raw') && anaVieja.resumen.includes('Lista de participantes: 2 líneas (no viene en la copia, se mantiene)'), 'copias: una copia antigua mantiene los datos nuevos que no lleva');
  const anaNueva = await ev(() => analizarDatosBackup({ config_sorteo_especial: { activo: true, premio: 'Mando' }, juegos_proximo_sorteo: { mes: 'Mayo', juegosMes: [{ titulo: 'X' }], juegosArcade: ['Y'] }, sorteo_participantes_raw: '1-@a' }, {}));
  check(!anaNueva.errores.length && anaNueva.incluidos.length === 3 && anaNueva.resumen.includes('marcada (Mando)') && anaNueva.resumen.includes('Mayo (2 juegos)') && anaNueva.resumen.includes('→ 1 líneas'), 'copias: una copia nueva restaura los tres datos y los resume');
  const anaMala = await ev(() => analizarDatosBackup({ config_sorteo_especial: 'si', juegos_proximo_sorteo: [], sorteo_participantes_raw: 5 }, {}));
  check(anaMala.errores.length === 3, 'copias: rechaza esos datos con formato incorrecto ' + JSON.stringify(anaMala.errores));

  // ===== Aviso de Sorteo Especial al programar =====
  {
    const saAntes = await db('sorteo_actual'); const privAntes = await db('sorteo_privado'); const hofAntes = await db('hall_of_fame_juegos');
    const intentar = (o) => ev(async (o) => {
      window.__confirms = []; const okOrig = window.confirm; window.confirm = m => { window.__confirms.push(m); return !!o.aceptar; };
      document.getElementById('pruebaCheckbox').checked = false;
      document.getElementById('specialDrawCheckbox').checked = o.especial;
      document.getElementById('specialPrizeInput').value = o.especial ? 'Mando retro' : '';
      document.getElementById('listInput').value = '1-@Esp1\n2-@Esp2';
      document.getElementById('drawDateInput').value = '';
      document.getElementById('drawTimeInput').value = o.hora;
      programarOEjecutarSorteo();
      await new Promise(r => setTimeout(r, 300));
      window.confirm = okOrig;
      document.getElementById('specialDrawCheckbox').checked = false;
      document.getElementById('specialPrizeInput').value = '';
      return window.__confirms;
    }, o);
    await ev(() => window.__DB__.set('sorteo_actual', { status: 'inactivo' }));
    let conf = await intentar({ especial: true, hora: '21:00' });
    check(conf.length === 1 && conf[0].includes('SORTEO ESPECIAL') && conf[0].includes('Mando retro') && conf[0].includes('desmarca'), 'especial: al programar un Sorteo Especial se pide confirmación con el premio ' + JSON.stringify(conf));
    check((await db('sorteo_actual')).status === 'inactivo', 'especial: si se cancela, no se programa nada');
    conf = await intentar({ especial: false, hora: '21:00', aceptar: true });
    check(conf.length === 1 && conf[0].includes('RESUMEN') && conf[0].includes('Sorteo normal') && !conf[0].includes('ESPECIAL') && (await db('sorteo_actual')).status === 'programado', 'especial: un sorteo normal solo pide confirmar el resumen, sin aviso de Especial');
    conf = await intentar({ especial: true, hora: '22:00' });
    check(conf.length === 1 && conf[0].includes('Ya hay un sorteo programado') && conf[0].includes('SORTEO ESPECIAL'), 'especial: al sustituir un sorteo también avisa de que será Especial');
    conf = await intentar({ especial: true, hora: '' });
    check(conf.length === 1 && conf[0].includes('de inmediato') && conf[0].includes('SORTEO ESPECIAL'), 'especial: el sorteo inmediato también avisa de que será Especial');
    // Resumen antes de programar: participantes, boletos y Lista Negra
    const res = await ev(() => resumenAntesDeSortear('1-@Ana\n2-@Beto\n3-@ana\n4-@Caro', '@beto\n@nadie', false));
    check(res.includes('3 participantes') && res.includes('4 boletos') && res.includes('Lista Negra (no pueden ganar): @Beto') && res.includes('Sorteo normal'), 'resumen: cuenta participantes, boletos y avisa de quién está en la Lista Negra: ' + res);
    check((await ev(() => resumenAntesDeSortear('1-@Ana', '', true))).includes('Nadie de la lista está en la Lista Negra'), 'resumen: sin nadie de la Lista Negra lo dice');
    await ev(g => { window.__DB__.set('sorteo_actual', g.sa); window.__DB__.set('sorteo_privado', g.priv); window.__DB__.set('hall_of_fame_juegos', g.hof); }, { sa: saAntes, priv: privAntes, hof: hofAntes });
    await page.waitForTimeout(300);
  }

  // ===== Compartir el resultado =====
  {
    const saAntes = await db('sorteo_actual');
    await ev(() => window.__DB__.set('sorteo_actual', { ganador: { user: '@Afortunado', ticket: '42-@Afortunado' }, arcadeGroup: [{ user: '@Uno', ticket: '40-@Uno' }, { user: '@Dos', ticket: '41-@Dos' }, { user: '@Afortunado', ticket: '42-@Afortunado' }], timestamp: Date.now() - 5000, revealAt: Date.now() - 4000, mesPremio: 'Noviembre 2026', especial: true, premioEspecial: 'Mando retro', rawLines: 'x' }));
    await page.waitForTimeout(400);
    check(await page.isVisible('#compartirGanadorBtn'), 'compartir: la tarjeta del ganador tiene botón "Compartir resultado"');
    const compartido = await ev(async () => { let d = null; navigator.share = async x => { d = x; }; await compartirGanador(); delete navigator.share; return d; });
    check(compartido && compartido.text.includes('Sorteo Especial de Noviembre 2026: @Afortunado (boleto Nº 42)') && compartido.text.includes('Premio: Mando retro') && compartido.text.includes('@Uno, @Dos, @Afortunado') && /index\.html$/.test(compartido.url), 'compartir: en el móvil abre el menú de compartir con ganador, premio y Arcade ' + JSON.stringify(compartido));
    const copiado = await ev(async () => { const orig = navigator.share; navigator.share = undefined; let t = null;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async x => { t = x; } } });
      await compartirGanador(); navigator.share = orig; return { t, boton: document.getElementById('compartirGanadorBtn').textContent }; });
    check(copiado.t && copiado.t.includes('@Afortunado') && copiado.t.includes('🌐 ') && copiado.boton.includes('Copiado'), 'compartir: sin menú de compartir, copia el texto con el enlace y lo indica ' + JSON.stringify(copiado));
    const cerrado = await ev(async () => { let copias = 0; navigator.share = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { copias++; } } });
      await compartirGanador(); delete navigator.share; return copias; });
    check(cerrado === 0, 'compartir: si se cierra el menú, no copia nada');
    await ev(g => window.__DB__.set('sorteo_actual', g), saAntes);
    await page.waitForTimeout(300);
  }

  // ===== Ficha: estadísticas de participación =====
  {
    const g = { hist: await db('historial_ganadores'), sa: await db('sorteo_actual'), hof: await db('hall_of_fame_juegos'), priv: await db('sorteo_privado') };
    await ev(() => window.__DB__.set('historial_ganadores', {
      v1: { user: '@Viejo', fecha: 'Agosto 2026', timestamp: 1000 },
      n1: { user: '@Ana', fecha: 'Noviembre 2026', timestamp: 2000, arcade: ['@x', '@STATS', '@Ana', '@y', '@z'], participantes: [{ user: '@Stats', boletos: 3 }, { user: '@Ana', boletos: 1 }] },
      n2: { user: '@Stats', fecha: 'Diciembre 2026', timestamp: 3000, especial: true, premioEspecial: 'Mando', arcade: ['@Stats'], participantes: [{ user: '@stats', boletos: 2 }] },
      n3: { user: '@Ana', fecha: 'Enero 2027', timestamp: 4000, arcade: ['@Ana'], participantes: [{ user: '@Ana', boletos: 5 }] }
    }));
    await page.waitForTimeout(300);
    const fichaStats = await ev(() => { abrirFichaUsuario('@stats'); const t = document.getElementById('fichaUsuarioContenido').textContent; cerrarFichaUsuario(); return t; });
    check(fichaStats.includes('Desde Noviembre 2026') && fichaStats.includes('Ha participado en 2 de 3 sorteos') && fichaStats.includes('5 boletos en total') && fichaStats.includes('2 veces en el grupo Arcade'), 'ficha: estadísticas de participación sin distinguir mayúsculas ' + JSON.stringify(fichaStats));
    const fichaViejo = await ev(() => { abrirFichaUsuario('@Viejo'); const t = document.getElementById('fichaUsuarioContenido').textContent; cerrarFichaUsuario(); return t; });
    check(!fichaViejo.includes('Ha participado'), 'ficha: quien no aparece en los sorteos con datos no muestra estadísticas');
    // El sorteo inmediato guarda los datos para las estadísticas
    await ev(() => { window.__DB__.set('historial_ganadores', {}); window.__DB__.set('sorteo_actual', { status: 'inactivo' });
      document.getElementById('pruebaCheckbox').checked = false; document.getElementById('specialDrawCheckbox').checked = false;
      document.getElementById('drawTimeInput').value = ''; document.getElementById('blacklistInput').value = '';
      document.getElementById('listInput').value = '1-@Pepe\n2-@pepe\n3-@Luis'; programarOEjecutarSorteo(); });
    await page.waitForTimeout(1500);
    const entrada = Object.values(await db('historial_ganadores') || {})[0] || {};
    check(JSON.stringify(entrada.participantes) === '[{"user":"@Pepe","boletos":2},{"user":"@Luis","boletos":1}]' && Array.isArray(entrada.arcade) && entrada.arcade.length === 2, 'ficha: el sorteo inmediato guarda participantes y grupo Arcade en el historial ' + JSON.stringify(entrada));
    await ev(g => { window.__DB__.set('historial_ganadores', g.hist); window.__DB__.set('sorteo_actual', g.sa); window.__DB__.set('hall_of_fame_juegos', g.hof); window.__DB__.set('sorteo_privado', g.priv); }, g);
    await page.waitForTimeout(400);
  }

  // Lista de participantes: la de Telegram no la pisa una lectura vieja de Firebase
  {
    const adminAntes = await ev(() => isAdminLoggedIn);
    await ev(() => { isAdminLoggedIn = false; isUserEditingList = false; listaDesdeTelegram = false; });
    telegramHtml = '<div class="tgme_widget_message_text">Lista<br>1-@Nuevo1<br>2-@Nuevo2</div>';
    await ev(() => importarDesdeTelegram(false)); await page.waitForTimeout(300);
    check((await page.$eval('#listInput', e => e.value)) === '1-@Nuevo1\n2-@Nuevo2' && await ev(() => listaDesdeTelegram), 'lista: se carga la de Telegram');
    await ev(() => { listaFirebaseLeida = false; window.__DB__.set('sorteo_participantes_raw', '1-@Viejo'); }); await page.waitForTimeout(100);
    check((await page.$eval('#listInput', e => e.value)) === '1-@Nuevo1\n2-@Nuevo2', 'lista: la primera lectura de Firebase (vieja) no pisa la de Telegram');
    await ev(() => window.__DB__.set('sorteo_participantes_raw', '1-@Editado')); await page.waitForTimeout(100);
    check((await page.$eval('#listInput', e => e.value)) === '1-@Editado', 'lista: los cambios posteriores de Firebase sí se muestran');
    // Al volver a la web tras un rato en segundo plano se vuelve a leer Telegram
    telegramHtml = '<div class="tgme_widget_message_text">Lista<br>1-@Nuevo1<br>2-@Nuevo2<br>3-@Nuevo3</div>';
    const antes = workerUrls.length;
    const visibilidad = oculta => ev(o => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => o }); document.dispatchEvent(new Event('visibilitychange')); }, oculta);
    await visibilidad(true); await visibilidad(false); await page.waitForTimeout(300);
    check(workerUrls.length === antes, 'volver enseguida: no vuelve a descargar la lista');
    await visibilidad(true); await ev(() => { ocultaDesde = Date.now() - 31000; }); await visibilidad(false); await page.waitForTimeout(300);
    check(workerUrls.length === antes + 1 && (await page.$eval('#listInput', e => e.value)).includes('3-@Nuevo3'), 'volver tras 30 s: recarga la lista de Telegram con los boletos nuevos');
    await ev(() => { isUserEditingList = true; }); telegramHtml = '<div class="tgme_widget_message_text">1-@Otro</div>';
    await ev(() => importarDesdeTelegram(false)); await page.waitForTimeout(300);
    check(!(await page.$eval('#listInput', e => e.value)).includes('@Otro'), 'lista: Telegram no pisa lo que el admin está escribiendo');
    await ev(a => { isUserEditingList = false; isAdminLoggedIn = a; }, adminAntes); telegramHtml = null;
  }
  // Corrección manual de la lista: manda mientras Telegram no cambie
  {
    const adminAntes = await ev(() => isAdminLoggedIn);
    const rawAntes = await db('sorteo_participantes_raw');
    const lista = () => page.$eval('#listInput', e => e.value);
    const tg = t => '<div class="tgme_widget_message_text">' + t.split('\n').join('<br>') + '</div>';
    await ev(() => { isAdminLoggedIn = false; isUserEditingList = false; });
    telegramHtml = tg('1-@Tg1\n2-@Tg2');
    await ev(() => importarDesdeTelegram(false)); await page.waitForTimeout(200);
    await ev(() => { window.__DB__.set('sorteo_participantes_correccion', { base: '1-@Tg1\n2-@Tg2', at: 1 }); window.__DB__.set('sorteo_participantes_raw', '1-@Tg1\n2-@Corregido'); });
    await page.waitForTimeout(150);
    check(await lista() === '1-@Tg1\n2-@Corregido', 'corrección: los visitantes ven la lista corregida a mano');
    await ev(() => importarDesdeTelegram(false)); await page.waitForTimeout(200);
    check(await lista() === '1-@Tg1\n2-@Corregido', 'corrección: si Telegram no ha cambiado, se mantiene la corrección');
    // El admin entra: no pisa la corrección en Firebase
    await ev(() => { isAdminLoggedIn = true; }); await ev(() => importarDesdeTelegram(false, true)); await page.waitForTimeout(200);
    check(await lista() === '1-@Tg1\n2-@Corregido' && await db('sorteo_participantes_raw') === '1-@Tg1\n2-@Corregido' && (await db('sorteo_participantes_correccion')), 'corrección: el admin al entrar no la borra de Firebase');
    // Sale una lista nueva en Telegram: vuelve a mandar Telegram
    telegramHtml = tg('1-@Tg1\n2-@Tg2\n3-@Tg3');
    await ev(() => importarDesdeTelegram(false, true)); await page.waitForTimeout(200);
    check(await lista() === '1-@Tg1\n2-@Tg2\n3-@Tg3' && await db('sorteo_participantes_raw') === '1-@Tg1\n2-@Tg2\n3-@Tg3' && await db('sorteo_participantes_correccion') === null, 'corrección: con una lista nueva en Telegram manda Telegram y se anula la corrección');
    // El admin corrige a mano: se guarda la corrección con la lista de Telegram en que se basa
    await ev(() => { const t = document.getElementById('listInput'); t.dispatchEvent(new Event('focus')); t.value = '1-@Tg1\n3-@Tg3'; t.dispatchEvent(new Event('input')); t.dispatchEvent(new Event('blur')); }); await page.waitForTimeout(200);
    const corr = await db('sorteo_participantes_correccion');
    check(await db('sorteo_participantes_raw') === '1-@Tg1\n3-@Tg3' && corr && corr.base === '1-@Tg1\n2-@Tg2\n3-@Tg3', 'corrección: al corregir a mano se guarda en qué lista de Telegram se basa');
    // Pasar por la lista sin cambiar nada no cuenta como corrección
    await ev(() => window.__DB__.set('sorteo_participantes_correccion', null));
    await ev(() => { const t = document.getElementById('listInput'); t.dispatchEvent(new Event('focus')); t.dispatchEvent(new Event('blur')); }); await page.waitForTimeout(200);
    check(await db('sorteo_participantes_correccion') === null, 'corrección: entrar y salir de la lista sin cambiarla no guarda nada');
    // El botón de importar de Telegram manda sobre la corrección
    await ev(() => window.__DB__.set('sorteo_participantes_correccion', { base: '1-@Tg1\n2-@Tg2\n3-@Tg3', at: 2 }));
    await ev(() => importarDesdeTelegram(true)); await page.waitForTimeout(200);
    check(await lista() === '1-@Tg1\n2-@Tg2\n3-@Tg3' && await db('sorteo_participantes_correccion') === null, 'corrección: el botón "Importar de Telegram" carga la de Telegram y anula la corrección');
    await ev(a => { isAdminLoggedIn = a; window.__alerts = []; }, adminAntes); telegramHtml = null;
    await ev(r => { window.__DB__.set('sorteo_participantes_correccion', null); window.__DB__.set('sorteo_participantes_raw', r); }, rawAntes);
  }
  // Plataformas de los juegos del mes: sin "los sistemas" ni la recomendación
  {
    const mensaje = (orden, titulo, disponible, nota) => `La ${orden} opción de juego del mes de Diciembre es :\n\n${titulo}\n\nJuego disponible en ${disponible}\n\n${nota}\n\nDuración del juego según HOW LONG TO BEAT : 5 Horas.`;
    const casos = await ev(m => [
      extraerMensual(m[0]), extraerMensual(m[1]), extraerMensual(m[2]), extraerMensual(m[3]),
      normalizarPlataformas('los sistemas Nintendo Switch, Android y PC Steam. Se Recomienda la version Android que esta en el canal TOP Ports'),
      normalizarPlataformas('Super Nintendo, Game Boy Advance, Android, PC. Se Recomienda la version que esta en el canal STEAM OS')
    ], [
      mensaje('segunda', 'Not a Hero', 'los sistemas Nintendo Switch, Android y PC Steam.', 'Se Recomienda la version Android que esta en el canal TOP Ports Android'),
      mensaje('primera', 'Legend of Zelda, The : A Link to the Past', 'Super Nintendo, Game Boy Advance, Android, PC.', 'Se Recomienda la version que esta en el canal STEAM OS GAME PARADISE'),
      mensaje('tercera', 'Metal Slug', 'el sistema neo geo.', ''),
      mensaje('cuarta', 'Sonic', 'los sistemas switch, ps4 Se Recomienda la de PS4', '')
    ]);
    check(casos[0].titulo === 'Not a Hero' && casos[0].plataformas === 'Nintendo Switch, Android y PC Steam', 'plataformas: quita "los sistemas" y la recomendación: ' + casos[0].plataformas);
    check(casos[1].plataformas === 'Super Nintendo, Game Boy Advance, Android, PC', 'plataformas: sin la recomendación de debajo: ' + casos[1].plataformas);
    check(casos[2].plataformas === 'Neo Geo', 'plataformas: sigue quitando "el sistema": ' + casos[2].plataformas);
    check(casos[3].plataformas === 'Nintendo Switch, PS4', 'plataformas: corta "Se recomienda" aunque no haya punto: ' + casos[3].plataformas);
    const bonitos = await ev(() => ['gameboy, gba, n64, 3ds, ds', 'playstation 2, psx, ps5, ps vita', 'neogeo, mega-drive, pc engine', 'Switch 2 y Nintendo Switch 2', 'las consolas: Wii U, wii, gamecube'].map(normalizarPlataformas));
    check(JSON.stringify(bonitos) === JSON.stringify(['Game Boy, Game Boy Advance, Nintendo 64, Nintendo 3DS, Nintendo DS', 'PlayStation 2, PlayStation, PS5, PS Vita', 'Neo Geo, Mega Drive, PC Engine', 'Nintendo Switch 2 y Nintendo Switch 2', 'Wii U, Wii, GameCube']), 'plataformas: nombres bien escritos y sin duplicar "Nintendo": ' + JSON.stringify(bonitos));
    check(casos[4] === 'Nintendo Switch, Android y PC Steam' && casos[5] === 'Super Nintendo, Game Boy Advance, Android, PC', 'plataformas: también se limpian las ya guardadas en Firebase');
    await ev(() => mostrarJuegosMesYArcade({ juegosMes: [{ titulo: 'Not a Hero', plataformas: 'los sistemas Nintendo Switch, Android y PC Steam. Se Recomienda la version Android' }], juegosArcade: [] }, 'Diciembre'));
    const texto = await page.$eval('#juegosMesLista', e => e.textContent);
    check(texto.includes('Nintendo Switch, Android y PC Steam') && !/sistemas|Recomienda/i.test(texto), 'plataformas: en pantalla solo salen los nombres');
    // Duración de HowLongToBeat
    check(casos[0].duracion === '5 h' && casos[1].duracion === '5 h', 'duración: "5 Horas." pasa a "5 h"');
    check(JSON.stringify(await ev(() => ['20 - 25 Horas', '45 minutos.', '1 hora'].map(normalizarDuracion))) === JSON.stringify(['20 - 25 h', '45 min', '1 h']), 'duración: rangos, minutos y singular');
    await ev(() => mostrarJuegosMesYArcade({ juegosMes: [{ titulo: 'Not a Hero', plataformas: 'PC', duracion: '5 h' }, { titulo: 'Sin datos', plataformas: '' }], juegosArcade: [] }, 'Diciembre'));
    const filas = await page.$$eval('#juegosMesLista .custom-item', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
    check(filas[0].includes('PC · ⏱️ 5 h') && !filas[1].includes('⏱️'), 'duración: se muestra junto a las plataformas (y nada si no la hay): ' + JSON.stringify(filas));
    // Juegos pasados: cada visitante los marca en su dispositivo (sin Worker ni Firebase)
    await ev(() => { localStorage.removeItem('juegosPasados'); window.__fetchPasados = 0; window.__fetchOrigP = window.fetch; window.fetch = function () { window.__fetchPasados++; return window.__fetchOrigP.apply(this, arguments); };
      window.__dbAntesPasados = JSON.stringify(window.__DB__.get(''));
      window.__cajaOculta = document.getElementById('juegosProximoSorteo').classList.contains('hidden'); document.getElementById('juegosProximoSorteo').classList.remove('hidden'); });
    const datosPasados = { juegosMes: [{ titulo: 'Sonic', plataformas: 'PC' }, { titulo: 'Zelda', plataformas: '' }], juegosArcade: ['Metal Slug', 'Pang'] };
    await ev(d => mostrarJuegosMesYArcade(d, 'Diciembre'), datosPasados);
    check((await page.$$('#juegosMesLista .check-juego')).length === 2 && (await page.$$('#juegosArcadeLista .check-juego')).length === 2, 'juegos pasados: cada juego y arcade tiene su casilla');
    check((await page.textContent('#progresoJuegosMes')).includes('0/2') && (await page.textContent('#progresoJuegosArcade')).includes('0/2'), 'juegos pasados: contador a cero al empezar');
    await page.$eval('#juegosMesLista .custom-item:nth-child(2) .check-juego', e => e.click());
    await page.$eval('#juegosArcadeLista .custom-item:nth-child(1) .check-juego', e => e.click());
    check((await page.textContent('#progresoJuegosMes')).includes('1/2') && (await page.textContent('#progresoJuegosArcade')).includes('1/2'), 'juegos pasados: el contador sube al marcar');
    check(await ev(() => document.querySelector('#juegosMesLista .custom-item:nth-child(2)').classList.contains('juego-pasado')), 'juegos pasados: el juego marcado se resalta');
    const guardadoPasados = await ev(() => JSON.parse(localStorage.getItem('juegosPasados')));
    check(guardadoPasados.mes === 'Diciembre' && guardadoPasados.juegos['mes:zelda'] && guardadoPasados.juegos['arcade:metal slug'] && Object.keys(guardadoPasados.juegos).length === 2, 'juegos pasados: se guarda en el navegador: ' + JSON.stringify(guardadoPasados));
    // Al volver a pintar (como al recargar) siguen marcados
    await ev(d => mostrarJuegosMesYArcade(d, 'Diciembre'), datosPasados);
    check(await ev(() => document.querySelector('#juegosMesLista .custom-item:nth-child(2) .check-juego').checked && !document.querySelector('#juegosMesLista .custom-item:nth-child(1) .check-juego').checked && document.querySelector('#juegosArcadeLista .custom-item:nth-child(1) .check-juego').checked), 'juegos pasados: se recuerdan al volver a entrar');
    check(await ev(() => !!document.querySelector('#juegosMesLista .custom-item:nth-child(1) a[href*="mobygames"]')), 'juegos pasados: el enlace a MobyGames sigue ahí');
    // Desmarcar
    await page.$eval('#juegosArcadeLista .custom-item:nth-child(1) .check-juego', e => e.click());
    check((await page.textContent('#progresoJuegosArcade')).includes('0/2') && !(await ev(() => JSON.parse(localStorage.getItem('juegosPasados')).juegos['arcade:metal slug'])), 'juegos pasados: se puede desmarcar');
    check(await ev(() => window.__fetchPasados === 0 && JSON.stringify(window.__DB__.get('')) === window.__dbAntesPasados), 'juegos pasados: no gasta nada del Worker ni de Firebase');
    // Mes nuevo: se empieza de cero
    await ev(d => mostrarJuegosMesYArcade(d, 'Enero'), datosPasados);
    check((await page.$$('.check-juego:checked')).length === 0 && (await page.textContent('#progresoJuegosMes')).includes('0/2'), 'juegos pasados: al cambiar de mes se empieza de cero');
    await page.$eval('#juegosArcadeLista .custom-item:nth-child(2) .check-juego', e => e.click());
    const trasCambio = await ev(() => JSON.parse(localStorage.getItem('juegosPasados')));
    check(trasCambio.mes === 'Enero' && JSON.stringify(Object.keys(trasCambio.juegos)) === '["arcade:pang"]', 'juegos pasados: lo del mes anterior se sustituye al marcar en el nuevo: ' + JSON.stringify(trasCambio));
    // Al cargar, los juegos pueden pintarse antes de saber el mes: no se pierde nada
    await ev(d => mostrarJuegosMesYArcade(d, ''), datosPasados);
    await ev(d => mostrarJuegosMesYArcade(d, 'enero'), datosPasados);
    check(await ev(() => document.querySelector('#juegosArcadeLista .custom-item:nth-child(2) .check-juego').checked && JSON.parse(localStorage.getItem('juegosPasados')).juegos['arcade:pang']), 'juegos pasados: no se borran si al cargar aún no se sabe el mes');
    // Del mismo mes pero de hace más de 45 días (el año anterior): también se borra
    await ev(() => localStorage.setItem('juegosPasados', JSON.stringify({ mes: 'Enero', desde: Date.now() - 50 * 86400000, juegos: { 'mes:sonic': 1 } })));
    await ev(d => mostrarJuegosMesYArcade(d, 'Enero'), datosPasados);
    check((await page.$$('.check-juego:checked')).length === 0, 'juegos pasados: lo de hace más de 45 días no cuenta');
    // Si el navegador no deja guardar, la web sigue funcionando
    await ev(() => { window.__lsSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('bloqueado'); }; });
    await page.$eval('#juegosMesLista .custom-item:nth-child(1) .check-juego', e => e.click());
    check((await page.textContent('#progresoJuegosMes')).includes('1/2'), 'juegos pasados: sin almacenamiento se puede marcar igual');
    await ev(() => { Storage.prototype.setItem = window.__lsSet; window.fetch = window.__fetchOrigP; localStorage.removeItem('juegosPasados'); if (window.__cajaOculta) document.getElementById('juegosProximoSorteo').classList.add('hidden'); });
    // Los juegos guardados sin duración (formato antiguo) se vuelven a leer de Telegram una vez
    const guardado = { mes: await db('mes_sorteo'), jp: await db('juegos_proximo_sorteo') };
    await ev(() => { window.__orig2 = obtenerJuegosMesYArcade; window.__pedidos2 = 0; juegosBuscadosMes = '';
      obtenerJuegosMesYArcade = () => { window.__pedidos2++; return Promise.resolve({ juegosMes: [{ titulo: 'Nuevo', plataformas: 'PC', duracion: '3 h' }], juegosArcade: [] }); };
      window.__DB__.set('mes_sorteo', 'Enero'); window.__DB__.set('juegos_proximo_sorteo', { mes: 'Enero', juegosMes: [{ titulo: 'Viejo', plataformas: 'PC' }], juegosArcade: [], timestamp: 1 }); });
    await page.waitForTimeout(200);
    check(await ev(() => window.__pedidos2) === 1 && (await page.textContent('#juegosMesLista')).includes('⏱️ 3 h'), 'duración: los juegos guardados con el formato antiguo se actualizan desde Telegram');
    await ev(() => { juegosBuscadosMes = ''; window.__DB__.set('juegos_proximo_sorteo', { mes: 'Enero', juegosMes: [{ titulo: 'Actual', plataformas: 'PC', duracion: '2 h' }], juegosArcade: [], fechaSorteo: Date.now() + 86400000, timestamp: 2, version: VERSION_JUEGOS }); });
    await page.waitForTimeout(200);
    check(await ev(() => window.__pedidos2) === 1, 'duración: con el formato nuevo no se vuelve a pedir a Telegram');
    await ev(g => { obtenerJuegosMesYArcade = window.__orig2; window.__DB__.set('juegos_proximo_sorteo', g.jp); window.__DB__.set('mes_sorteo', g.mes); }, guardado);
  }
  // Cabecera más pequeña (y centrada) en horizontal en pantallas bajas
  {
    const tam = await page.viewportSize();
    const medir = () => page.evaluate(() => { const c = document.querySelector('.cabecera').getBoundingClientRect(), l = document.querySelector('.header-logo').getBoundingClientRect();
      return { alto: c.height, logo: l.width, centro: Math.abs((l.left + l.width / 2) - (c.left + c.width / 2)) }; });
    await page.setViewportSize({ width: 915, height: 412 }); await page.waitForTimeout(200);
    const h = await medir();
    check(h.alto < 240 && h.logo <= 78 && h.centro < 2, 'horizontal: cabecera más baja y el logo sigue centrado (' + Math.round(h.alto) + ' px)');
    await page.setViewportSize({ width: 412, height: 915 }); await page.waitForTimeout(200);
    check((await medir()).logo > 78, 'vertical: la cabecera no cambia');
    await page.setViewportSize(tam);
  }
  // Vista previa al compartir: imagen ligera y con su tamaño real
  {
    const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
    const img = fs.readFileSync(path.join(REPO, 'vista-previa.jpg'));
    const ancho = img.readUInt16BE(img.indexOf(Buffer.from([0xFF, 0xC2])) + 7) || img.readUInt16BE(img.indexOf(Buffer.from([0xFF, 0xC0])) + 7);
    const alto = img.readUInt16BE(img.indexOf(Buffer.from([0xFF, 0xC2])) + 5) || img.readUInt16BE(img.indexOf(Buffer.from([0xFF, 0xC0])) + 5);
    check(/og:image" content="[^"]*vista-previa\.jpg/.test(html) && /twitter:image" content="[^"]*vista-previa\.jpg/.test(html) && html.includes('og:image:width" content="1200"') && html.includes('og:image:height" content="630"') && ancho === 1200 && alto === 630 && img.length < 200000,
      'vista previa: imagen de 1200×630 y menos de 200 KB (' + ancho + '×' + alto + ', ' + Math.round(img.length / 1024) + ' KB)');
    // Carga: Firebase y el confeti se cargan después del contenido, justo antes del script principal
    const posFirebase = html.indexOf('firebase-app-compat.js'), posConfeti = html.indexOf('confetti.browser.js');
    check(posFirebase > html.indexOf('id="estadoSorteo"') && posConfeti > html.indexOf('id="estadoSorteo"') && html.indexOf('</head>') < posConfeti && html.indexOf('firebase.initializeApp') > posFirebase, 'carga: los scripts de Firebase no bloquean el pintado de la página');
  }
  // Accesibilidad: los buscadores tienen nombre para los lectores de pantalla
  check(await ev(() => ['gameSearchInput', 'winnersSearchInput', 'hofSearchInput', 'historySearchInput', 'buscarmeInput', 'giftUserInput', 'manualUserAdmin', 'hofManualInput'].every(id => (document.getElementById(id).getAttribute('aria-label') || '').length > 5)), 'accesibilidad: los buscadores y campos tienen etiqueta');
  // Añadir al calendario
  {
    const actualAntes = await db('sorteo_actual'), mesAntes = await db('mes_sorteo');
    const t0 = Date.UTC(2030, 0, 18, 20, 0, 0);
    await ev(t => { window.__DB__.set('mes_sorteo', 'Enero'); window.__DB__.set('sorteo_actual', { status: 'programado', targetTime: t, rawLines: '1-@A' }); }, t0);
    await page.waitForTimeout(1200);
    check(await page.isVisible('#botonCalendario'), 'calendario: botón visible con un sorteo programado');
    const ics = await ev(() => textoCalendarioICS(datosEventoSorteo(), Date.UTC(2029, 0, 1)));
    const icsJunto = ics.replace(/\r\n /g, '');
    check(icsJunto.includes('DTSTART:20300118T200000Z') && icsJunto.includes('DTEND:20300118T201500Z') && icsJunto.includes('TRIGGER:-PT1H') && icsJunto.includes('TRIGGER:-PT10M') && icsJunto.includes('(Enero)') && icsJunto.includes('kb-retro.github.io') && ics.split('\r\n').length > 15, 'calendario: el archivo tiene la hora del sorteo y los avisos');
    const lineasICS = await ev(() => textoCalendarioICS(datosEventoSorteo(), Date.UTC(2029, 0, 1)).split('\r\n'));
    const desplegado = lineasICS.join('\r\n').replace(/\r\n /g, '');
    check(lineasICS.every(l => new TextEncoder().encode(l).length <= 75) && desplegado.includes('DESCRIPTION:Cuenta atrás y resultado en directo: https://kb-retro.github.io/Sorteo-HoF-Patrulla-Retro/'),
      'calendario: líneas de 75 bytes como mucho y el texto completo al juntarlas');
    check((await ev(() => enlaceGoogleCalendar(datosEventoSorteo()))).includes('dates=20300118T200000Z/20300118T201500Z'), 'calendario: enlace de Google Calendar con la hora del sorteo');
    const [descarga] = await Promise.all([page.waitForEvent('download', { timeout: 3000 }).catch(() => null), page.click('#botonCalendario')]);
    check(descarga && descarga.suggestedFilename() === 'sorteo-patrulla-retro.ics', 'calendario: el botón descarga el .ics');
    // Sin sorteo programado: se usa el día anunciado en Telegram
    await ev(t => { window.__DB__.set('sorteo_actual', { status: 'inactivo' }); fechaSorteoTelegram = { inicio: t, mes: 'Enero' }; }, t0);
    await page.waitForTimeout(1200);
    const franja = await page.textContent('#estadoSorteo');
    check(franja.includes('Sorteo de Enero') && conDiaDelCanal(franja) && await page.isVisible('#botonCalendario'), 'calendario: sin programar, usa el día anunciado en el canal ' + JSON.stringify(franja));
    await ev(() => { fechaSorteoTelegram = { inicio: Date.now() - 1000, mes: 'Enero' }; });
    await page.waitForTimeout(1200);
    check(!(await page.isVisible('#botonCalendario')), 'calendario: sin botón si el día anunciado ya ha pasado');
    await ev(g => { fechaSorteoTelegram = null; window.__DB__.set('sorteo_actual', g.a); window.__DB__.set('mes_sorteo', g.m); }, { a: actualAntes, m: mesAntes });
    await page.waitForTimeout(300);
  }
  // Día del sorteo leído del canal de Telegram
  {
    const msg = 'Ya podéis empezar a jugar.<br><br>El numero saldrá del Sorteo de un numero Aleatorio entre los que participan el día 31 de Diciembre del 2026 a las 21:00.<br>El numero que salga de entre los numeros de los participantes en finalizar todos los juegos del MES CORRESPONDIENTES, sera el ganador';
    const fechas = await ev(m => {
      const d = document.createElement('div'); d.innerHTML = m;
      return [extraerFechaSorteo(textoTelegram(d)),
        extraerFechaSorteo('El sorteo será el día 15 de julio del 2027 a las 21:30'),
        extraerFechaSorteo('Sorteo: el dia 3 de marzo de 2027 a las 9'),
        extraerFechaSorteo('Nos vemos el día 31 de Diciembre del 2026 a las 21:00'),
        extraerFechaSorteo('El sorteo es el día 40 de Diciembre del 2026 a las 21:00')];
    }, msg);
    check(fechas[0] === Date.UTC(2026, 11, 31, 20, 0), 'Telegram: lee "el día 31 de Diciembre del 2026 a las 21:00" en hora de España (invierno) ' + fechas[0]);
    check(fechas[1] === Date.UTC(2027, 6, 15, 19, 30) && fechas[2] === Date.UTC(2027, 2, 3, 8, 0), 'Telegram: horario de verano, sin tildes y sin minutos');
    check(fechas[3] === null && fechas[4] === null, 'Telegram: no lee fechas que no son del sorteo ni días imposibles');
    const imposibles = await ev(() => [extraerFechaSorteo('El sorteo será el día 31 de abril del 2027 a las 21:00'),
      extraerFechaSorteo('El sorteo será el día 29 de febrero del 2027 a las 21:00'), extraerFechaSorteo('El sorteo será el día 29 de febrero del 2028 a las 21:00')]);
    check(imposibles[0] === null && imposibles[1] === null && imposibles[2] === Date.UTC(2028, 1, 29, 20, 0), 'Telegram: un día que no existe (31 de abril, 29 de febrero sin bisiesto) no se convierte en otro');
    // Se lee con los juegos del mes; si un mensaje posterior habla de un sorteo ya pasado, se salta
    const guardado = { mes: await db('mes_sorteo'), jp: await db('juegos_proximo_sorteo'), sa: await db('sorteo_actual') };
    const anio = new Date().getFullYear() + 1;
    const mensaje = t => '<div class="tgme_widget_message_text">' + t + '</div>';
    telegramHtml = mensaje('El numero saldrá del Sorteo de un numero Aleatorio entre los que participan el día 31 de Diciembre del ' + anio + ' a las 21:00.') +
      mensaje('¡Enhorabuena! El sorteo del día 30 de Noviembre del 2020 a las 21:00 lo ganó @Alguien');
    const datos = await ev(() => obtenerJuegosMesYArcade('Diciembre'));
    check(datos.fechaSorteo === Date.UTC(anio, 11, 31, 20, 0), 'Telegram: la fecha se lee junto a los juegos del mes y se salta una fecha ya pasada');
    // Juegos al día pero sin fecha: se mira el canal una vez y solo se añade la fecha
    await ev(() => { window.__pedidosF = 0; window.__origF = obtenerJuegosMesYArcade; obtenerJuegosMesYArcade = m => { window.__pedidosF++; return window.__origF(m); };
      window.__DB__.set('sorteo_actual', { status: 'inactivo' });
      window.__DB__.set('juegos_proximo_sorteo', { mes: 'Diciembre', juegosMes: [{ titulo: 'Guardado', plataformas: 'PC' }], juegosArcade: ['Arcade guardado'], timestamp: 1, version: VERSION_JUEGOS });
      window.__DB__.set('mes_sorteo', 'Diciembre'); });
    await page.waitForTimeout(300);
    await ev(() => { window.__pedidosF = 0; fechaBuscadaEnEstaVisita = false; actualizarJuegosDelMes(); });
    await page.waitForTimeout(1500);
    const jp = await db('juegos_proximo_sorteo');
    const franjaF = await page.textContent('#estadoSorteo');
    check(await ev(() => window.__pedidosF) === 1 && franjaF.includes('31/12') && conDiaDelCanal(franjaF) && jp.juegosMes[0].titulo === 'Guardado' && jp.juegosArcade[0] === 'Arcade guardado' && (await page.textContent('#juegosMesLista')).includes('Guardado') && !('fechaSorteo' in jp),
      'Telegram: sin fecha, se busca en el canal una vez y se muestra sin tocar los juegos guardados (un visitante no guarda nada) ' + JSON.stringify(franjaF));
    await ev(() => window.__DB__.set('juegos_proximo_sorteo/fechaSorteo', null)); await page.waitForTimeout(300);
    check(await ev(() => window.__pedidosF) === 1, 'Telegram: el canal se mira solo una vez por visita');
    await page.waitForTimeout(1200);
    check(conDiaDelCanal(await page.textContent('#estadoSorteo')) && await page.isVisible('#botonCalendario'), 'Telegram: la fecha encontrada en la visita no se pierde al cambiar los datos guardados');
    await ev(() => { obtenerJuegosMesYArcade = window.__origF; });
    telegramHtml = null;
    await ev(f => { window.__DB__.set('sorteo_actual', { status: 'inactivo' }); window.__DB__.set('mes_sorteo', 'Diciembre');
      window.__DB__.set('juegos_proximo_sorteo', { mes: 'Diciembre', juegosMes: [{ titulo: 'X', plataformas: 'PC' }], juegosArcade: [], fechaSorteo: f, timestamp: 1, version: VERSION_JUEGOS }); }, Date.now() + 5 * 86400000);
    await page.waitForTimeout(1300);
    const franja = await page.textContent('#estadoSorteo');
    check(conDiaDelCanal(franja) && await page.isVisible('#botonCalendario'), 'Telegram: la franja muestra el día anunciado y el botón del calendario ' + JSON.stringify(franja));
    await ev(g => { window.__DB__.set('juegos_proximo_sorteo', g.jp); window.__DB__.set('mes_sorteo', g.mes); window.__DB__.set('sorteo_actual', g.sa); fechaSorteoTelegram = null; }, guardado);
    await page.waitForTimeout(300);
  }
  // Visitor doesn't write Telegram list
  check(!errors.some(x => !/Telegram|Sheets|Cloudflare|Failed to load|500|Error iniciando sesión|integrity|Error en la copia previa|Error añadiendo ganadores manuales|Error guardando la lista de participantes|Error actualizando el Hall of Fame/.test(x)), 'sin errores JS inesperados: ' + JSON.stringify(errors.filter(x => !/Telegram|Sheets|Cloudflare|Failed to load|500|Error iniciando sesión|integrity|Error en la copia previa|Error añadiendo ganadores manuales|Error guardando la lista de participantes|Error actualizando el Hall of Fame/.test(x))));
  await browser.close();
  console.log(failures ? `${failures} FALLOS` : 'TODO OK');
  process.exit(failures ? 1 : 0);
})();
