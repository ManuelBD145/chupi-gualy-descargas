// Chupi Gualy se actualiza solo.
// · App de Android (APK): al abrirla, al volver a ella y cada media hora mira en la web de descargas si hay una versión nueva del juego.
//   Si la hay, se baja a una carpeta de la app (cada archivo se comprueba con su huella SHA-256) y se estrena sin tocar la partida:
//   en la portada, al momento; jugando, sale un aviso con «Actualizar ahora» cuando el juego está en pausa (nunca de noche ni en plena acción);
//   y si no, la próxima vez que se abra la app. Si la versión nueva no arranca bien, la app vuelve sola a la última buena (o a la que trae el APK).
//   Si la versión nueva necesita un APK nuevo (cambios de la propia app de Android), avisa y enseña dónde bajarlo.
// · Web instalada (PWA) y navegador: sw.js guarda la versión nueva en segundo plano; aquí se vuelve a mirar al volver a la app y cada
//   media hora, y se recarga al momento si estás en la portada o con un aviso si estás jugando.
// Lo único que sale a internet es la lectura de update.json y de los archivos del juego, sin ningún dato personal. Sin conexión no pasa nada.
// tools/web-release.mjs genera update.json (la lista de archivos con su huella) y build.json (qué versión es esta) en cada publicación.
// Del juego solo usa window.__cgHost (guardar y contar fotogramas, ver index.html: NO borrar ni renombrar) y el estado de pausa/noche de window.__chupi.
(() => {
  'use strict';
  const SITE = 'https://manuelbd145.github.io/chupi-gualy-descargas/';
  const FEED = SITE + 'jugar/';
  const KEY = 'cg-update-v1';
  const EVERY = 30 * 60 * 1000, RESUME_GAP = 10 * 60 * 1000;
  const ROOT = 'ota', DIR = 'DATA';
  const APK_FLOOR = 14; // el primer APK con actualizador: si la app no sabe decir cuál es, no puede ser más vieja que este
  const MAX_FILE = 12 * 1048576, MAX_TOTAL = 40 * 1048576; // tope de lo que se baja por el móvil
  const cap = window.Capacitor;
  const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const web = !native && /^https?:$/.test(location.protocol) && 'serviceWorker' in navigator;
  if (!native && !web) return; // archivo suelto (chupi-gualy.html): no hay de dónde actualizarse

  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const onReady = fn => { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); };
  const atTitle = () => { const s = $('start'); return !!s && !s.classList.contains('hidden'); }; // la portada está a la vista: no hay partida en marcha
  const host = () => window.__cgHost || window.__chupi;
  const saveGame = () => { try { const h = host(); h && h.save && h.save(); } catch (e) {} };
  const calm = () => { const h = window.__chupi; return !h || !h.fn || (!!h.fn.paused && !h.night); }; // el juego está en pausa y no es de noche: buen momento para un aviso o una recarga
  const loadSt = () => { try { const o = JSON.parse(localStorage.getItem(KEY)); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } };
  let st = loadSt();
  st.fails = st.fails && typeof st.fails === 'object' && !Array.isArray(st.fails) ? st.fails : {};
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); return localStorage.getItem(KEY) !== null; } catch (e) { return false; } };
  const fk = b => 'b:' + b;
  const isBad = b => (st.fails[fk(b)] || 0) >= 2; // una versión que ha fallado dos veces al arrancar no se vuelve a probar
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  const det = msg => Object.assign(new Error(msg), { det: true }); // fallo que no se arregla reintentando (huella, tamaño, disco…)

  // ---------- lo que se ve: el texto de la portada y el aviso ----------
  let tag = null;
  function status(txt) {
    const v = $('verTxt'); if (!v) return;
    if (!tag) { tag = document.createElement('span'); tag.id = 'updTxt'; v.appendChild(tag); }
    tag.textContent = txt ? ' · ' + txt : '';
  }
  function hideBanner() { const el = $('cgUpd'); if (el) el.remove(); }
  function banner(msg, actions) {
    hideBanner();
    if (!document.body) return;
    const el = document.createElement('div'); el.id = 'cgUpd'; el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;z-index:2147483000;left:50%;top:calc(env(safe-area-inset-top,0px) + 10px);transform:translateX(-50%);max-width:min(92vw,520px);display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;background:#fff8e8;color:#2a2140;border:3px solid #2a2140;border-radius:16px;box-shadow:0 4px 0 #2a2140;padding:8px 14px;font:600 16px/1.2 Fredoka,system-ui,sans-serif;text-align:center';
    const t = document.createElement('span'); t.textContent = msg; el.appendChild(t);
    actions.forEach(([label, fn, main]) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.style.cssText = 'font:700 16px/1.1 Fredoka,system-ui,sans-serif;min-height:44px;border:3px solid #2a2140;border-radius:12px;padding:6px 14px;cursor:pointer;color:#2a2140;background:' + (main ? '#ffd23f' : '#fff');
      b.addEventListener('click', e => { e.stopPropagation(); fn(); });
      el.appendChild(b);
    });
    document.body.appendChild(el);
    setTimeout(() => { if (el.isConnected) el.remove(); }, 25000); // no se queda tapando los botones: vuelve a salir en la próxima comprobación
  }
  // el aviso solo sale cuando el juego está en pausa (o en la portada); mientras tanto se mira cada 2 s durante un cuarto de hora
  let calmTimer = null;
  function whenCalm(show) {
    clearInterval(calmTimer);
    let n = 0;
    calmTimer = setInterval(() => { if (++n > 450) clearInterval(calmTimer); else if (atTitle() || calm()) { clearInterval(calmTimer); show(); } }, 2000);
  }
  // el texto de la versión de la portada es el botón de «buscar ahora»
  function wireVersion(fn) {
    onReady(() => {
      const v = $('verTxt'); if (!v) return;
      v.style.cursor = 'pointer'; v.setAttribute('role', 'button'); v.tabIndex = 0;
      v.addEventListener('click', fn);
      v.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    });
  }
  function openSite() { try { location.assign(SITE); } catch (e) { window.open(SITE, '_blank'); } } // Capacitor abre las direcciones de fuera de la app en el navegador del sistema
  const asVersion = v => (v ? ' ' + v : '');

  // ---------- web instalada / navegador ----------
  function webMode() {
    const sw = navigator.serviceWorker;
    let had = !!sw.controller, shown = false, pending = false;
    const reload = () => { if (!atTitle()) saveGame(); location.reload(); }; // en la portada no hay partida en marcha: guardar ahí pisaría lo que haya guardado otra pestaña
    sw.addEventListener('controllerchange', () => {
      if (!had) { had = true; return; } // la primera instalación del service worker no es una versión nueva
      pending = true; // hay una versión nueva ya activa y esta página aún enseña la vieja
      if (shown) return;
      shown = true;
      status('versión nueva lista');
      const offer = () => {
        if (atTitle()) { reload(); return; }
        banner('🎉 Hay una versión nueva del juego', [['Actualizar ahora', reload, true], ['Más tarde', () => { shown = false; hideBanner(); }]]);
      };
      if (atTitle()) offer(); else whenCalm(offer);
    });
    const look = () => sw.getRegistration().then(r => r && r.update()).catch(() => {});
    setTimeout(look, 3000);
    setInterval(look, EVERY);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
    wireVersion(() => {
      if (pending) { reload(); return; }
      status('buscando…'); look();
      setTimeout(() => { if (tag && tag.textContent.indexOf('buscando') >= 0) status('al día ✓'); }, 4000);
    });
  }

  // ---------- app de Android ----------
  async function nativeMode() {
    const P = cap.Plugins || {};
    const FS = P.Filesystem, WV = P.WebView, APP = P.App;
    if (!FS || !WV) return; // un APK sin esas piezas no puede actualizarse solo
    if (!(window.crypto && crypto.subtle)) return; // sin WebCrypto no se pueden comprobar las huellas
    let busy = false, last = 0;

    async function getJSON(url, ms) {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 20000);
      try { const r = await fetch(url, { cache: 'no-store', signal: ctl.signal }); if (!r.ok) throw new Error('http ' + r.status); return await r.json(); } finally { clearTimeout(t); }
    }
    const okStamp = o => o && typeof o.build === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(o.build) && Number.isFinite(o.seq);
    const safePath = p => typeof p === 'string' && /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(p) && !p.split('/').some(s => s === '.' || s === '..');
    function okFeed(o) {
      if (!okStamp(o) || !Array.isArray(o.files) || !o.files.length || o.files.length > 400) return false;
      if (!o.files.every(f => f && safePath(f.path) && Number.isInteger(f.size) && f.size >= 0 && f.size <= MAX_FILE && /^[0-9a-f]{64}$/.test(f.sha256))) return false;
      if (o.files.reduce((a, f) => a + f.size, 0) > MAX_TOTAL) return false;
      const names = o.files.map(f => f.path);
      return names.includes('index.html') && names.includes('build.json') && new Set(names).size === names.length;
    }
    const uriToPath = u => decodeURIComponent(String((u && u.uri) || '').replace(/^file:\/\//, '')).replace(/\/+$/, ''); // el plugin añade «/» al final de las carpetas
    const dirPath = async build => { const p = uriToPath(await FS.getUri({ path: ROOT + '/' + build, directory: DIR })); if (p.charAt(0) !== '/') throw new Error('ruta'); return p; };
    async function stagedOk(build) { try { await FS.stat({ path: ROOT + '/' + build + '/ready.json', directory: DIR }); return true; } catch (e) { return false; } }
    // borrar una carpeta de versiones: primero ready.json, así una carpeta a medias nunca parece completa (MainActivity la descarta al arrancar)
    async function wipe(build) {
      try { await FS.deleteFile({ path: ROOT + '/' + build + '/ready.json', directory: DIR }); } catch (e) {}
      try { await FS.rmdir({ path: ROOT + '/' + build, directory: DIR, recursive: true }); } catch (e) {}
    }

    // qué versión se está usando ahora mismo (la de dentro del APK o una ya bajada) y qué APK es este
    const cur = await getJSON('build.json', 8000).then(o => (okStamp(o) ? o : null), () => null) || { build: '?', seq: 0, version: '' };
    let apkCode = APK_FLOOR;
    try { const i = APP && APP.getInfo && await APP.getInfo(); const n = parseInt(i && i.build, 10); if (n > 0) apkCode = n; } catch (e) {}

    // 1) ¿cómo acabó la última vez que se estrenó una versión?
    if (st.tried && st.tried.build !== cur.build) { // no llegó a confirmarse (la app se cerró antes o volvió sola a la anterior)
      st.fails[fk(st.tried.build)] = (st.fails[fk(st.tried.build)] || 0) + 1; st.tried = null; keep();
    } else if (st.tried) confirmNew(); // esta es la versión recién estrenada: se comprueba que arranca bien

    async function confirmNew() {
      for (let i = 0; i < 60; i++) { // hasta 30 s para que arranque; cuanto antes se confirma, menos riesgo de que la app se cierre sin confirmar
        await sleep(500);
        if (busy) continue;
        const h = window.__cgHost;
        const alive = document.readyState === 'complete' && (h ? h.frames > 3 : !!(window.__chupi && window.__chupi.fn)); // el juego pinta fotogramas
        if (alive) {
          try { await WV.persistServerBasePath(); } catch (e) {} // desde ahora la app abre directamente esta versión
          st.tried = null; st.good = { build: cur.build, seq: cur.seq }; keep(); tidy(); return;
        }
      }
      // no arranca: se vuelve a la última versión buena que se había bajado o, si no hay, a la de dentro del APK; esta no se vuelve a probar
      saveGame(); // por si el juego sí estaba en marcha (arranque lento)
      st.fails[fk(cur.build)] = 2; st.tried = null; keep();
      try {
        if (st.good && st.good.build !== cur.build && await stagedOk(st.good.build)) { await WV.setServerBasePath({ path: await dirPath(st.good.build) }); return; }
      } catch (e) {}
      try { await WV.setServerAssetPath({ path: 'public' }); } catch (e) {}
    }

    // 2) limpieza: solo se guardan la versión en uso, la última buena (por si hay que volver a ella) y la que está lista para estrenar
    let staging = null; // carpeta que se está bajando ahora mismo (tidy no la toca)
    async function tidy() {
      if (busy) return; // no se limpia mientras se baja o se estrena algo; se hará en el próximo arranque
      try { await WV.persistServerBasePath(); } catch (e) {} // antes de borrar nada, la app recuerda la carpeta que se está usando de verdad (así nunca recuerda una que se borra)
      const staged = st.staged && st.staged.build !== cur.build && st.staged.seq > cur.seq && !isBad(st.staged.build) ? st.staged.build : null;
      if (st.staged && !staged) { st.staged = null; keep(); }
      const good = st.good && st.good.build !== cur.build && st.good.seq > cur.seq && !isBad(st.good.build) ? st.good.build : null;
      let names = [];
      try { const r = await FS.readdir({ path: ROOT, directory: DIR }); names = (r.files || []).map(f => (typeof f === 'string' ? f : f.name)); } catch (e) { return; }
      for (const n of names) if (n && n !== cur.build && n !== staged && n !== good && n !== staging) await wipe(n);
    }

    // 3) bajar la versión nueva a una carpeta de la app
    function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
    async function writeBin(path, u8) {
      const CH = 3 * 32 * 1024; // trozos de 96 KB (múltiplo de 3, para que cada trozo sea base64 completo) para no atascar el juego
      for (let i = 0; i === 0 || i < u8.length; i += CH) {
        const data = b64(u8.subarray(i, i + CH));
        if (i === 0) await FS.writeFile({ path, directory: DIR, data, recursive: true }); else await FS.appendFile({ path, directory: DIR, data });
        await sleep(0);
      }
    }
    async function download(f, build) {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 120000);
      try {
        const r = await fetch(FEED + f.path + '?v=' + encodeURIComponent(build), { cache: 'no-store', signal: ctl.signal });
        if (!r.ok) { const e = new Error('http ' + r.status + ' ' + f.path); e.det = r.status >= 400 && r.status < 500; throw e; }
        const buf = await r.arrayBuffer();
        if (buf.byteLength !== f.size) throw det('tamaño ' + f.path);
        if (hex(await crypto.subtle.digest('SHA-256', buf)) !== f.sha256) throw det('huella ' + f.path);
        return new Uint8Array(buf);
      } finally { clearTimeout(t); }
    }
    async function stage(remote) {
      const dir = ROOT + '/' + remote.build, t0 = Date.now();
      staging = remote.build;
      await wipe(remote.build);
      for (const f of remote.files) {
        if (Date.now() - t0 > 5 * 60 * 1000) throw new Error('demasiado lento');
        await writeBin(dir + '/' + f.path, await download(f, remote.build));
      }
      for (const f of remote.files) { const s = await FS.stat({ path: dir + '/' + f.path, directory: DIR }); if (Number(s.size) !== f.size) throw det('en disco ' + f.path); }
      await FS.writeFile({ path: dir + '/ready.json', directory: DIR, data: JSON.stringify({ build: remote.build, seq: remote.seq, files: remote.files.length }), encoding: 'utf8' });
      st.staged = { build: remote.build, seq: remote.seq, version: remote.version || '' }; keep();
    }
    async function stageSafe(remote) { try { await stage(remote); } finally { staging = null; } }

    // 4) estrenarla: se le dice a la app que abra la carpeta nueva en vez de la de dentro del APK (la partida está en el almacenamiento y no se toca)
    async function apply() {
      const s = st.staged; if (!s) return;
      if (busy) { status('un momento…'); setTimeout(apply, 2000); return; }
      busy = true;
      try {
        if (!(await stagedOk(s.build))) { st.staged = null; keep(); throw new Error('carpeta incompleta'); }
        saveGame();
        st.tried = { build: s.build, t: Date.now() };
        if (!keep()) throw new Error('sin almacenamiento: no se podría volver atrás');
        await WV.setServerBasePath({ path: await dirPath(s.build) }); // recarga la página con la versión nueva
      } catch (e) { st.tried = null; keep(); busy = false; status('no se ha podido actualizar'); setTimeout(() => { if (tag && tag.textContent.indexOf('no se ha podido') >= 0) status(''); }, 8000); }
    }
    function ready() {
      const s = st.staged; if (!s) return;
      if (atTitle()) { status('estrenando la versión' + asVersion(s.version) + '…'); setTimeout(() => (atTitle() ? apply() : ready()), 700); return; } // si en ese momento el jugador ya ha pulsado ¡Jugar!, no se recarga
      status('versión nueva lista');
      whenCalm(() => (atTitle() ? ready() : banner('🎉 Hay una versión nueva del juego', [['Actualizar ahora', apply, true], ['Más tarde', hideBanner]])));
    }
    function needApk(r) {
      status('hay una app nueva: descárgala');
      if (st.dismissed === r.build) return;
      whenCalm(() => banner('📲 Hay una app nueva con cosas que esta versión no puede recibir sola', [['Descargar', openSite, true], ['Más tarde', () => { st.dismissed = r.build; keep(); hideBanner(); }]]));
    }

    async function check(manual) {
      if (busy) return;
      busy = true; last = Date.now();
      let said = ''; // lo que ha puesto esta comprobación en la portada (si es una comprobación silenciosa, al acabar lo quita; no toca lo que haya puesto otra)
      const say = t => { said = t; status(t); };
      const done = t => { if (manual) say(t); else if (said && tag && tag.textContent === ' · ' + said) status(''); };
      if (manual) say('buscando…');
      try {
        const remote = await getJSON(FEED + 'update.json?t=' + Date.now());
        if (!okFeed(remote)) throw new Error('lista no válida');
        if (!(remote.seq > cur.seq) || remote.build === cur.build || isBad(remote.build)) { done('al día ✓'); return; }
        if (Number.isFinite(remote.minApk) && remote.minApk > apkCode) { needApk(remote); return; }
        if (!(st.staged && st.staged.build === remote.build && await stagedOk(remote.build))) {
          if (manual) st.dl = null;
          if (st.dl && st.dl.build === remote.build && st.dl.n >= 4) { done('al día ✓'); return; } // ya ha fallado varias veces con esta versión: se espera a que salga otra
          say('bajando la versión nueva…');
          try { await stageSafe(remote); st.dl = null; keep(); }
          catch (e) { if (e && e.det) { st.dl = { build: remote.build, n: (st.dl && st.dl.build === remote.build ? st.dl.n : 0) + 1 }; keep(); } if (e) e.stage = true; throw e; } // solo cuentan los fallos que no se arreglan reintentando (no las caídas de red)
        }
        busy = false; ready();
      } catch (e) { done(e && e.stage ? 'no se ha podido bajar' : 'sin conexión'); last = e && e.stage ? Date.now() : 0; } finally { busy = false; }
    }

    if (!st.tried) await tidy(); // mientras se comprueba la versión recién estrenada no se borra la anterior (por si hay que volver a ella)
    if (st.staged && st.staged.build !== cur.build && st.staged.seq > cur.seq && !isBad(st.staged.build) && !st.tried && await stagedOk(st.staged.build)) ready(); // ya estaba bajada de antes: se estrena al abrir la app
    setTimeout(() => { if (!last) check(false); }, 3500); // si ya se ha mirado (a mano) no se repite
    setInterval(() => { if (!document.hidden) check(false); }, EVERY);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > RESUME_GAP) check(false); });
    wireVersion(() => check(true));
  }

  try { if (native) nativeMode().catch(() => {}); else webMode(); } catch (e) {}
})();
