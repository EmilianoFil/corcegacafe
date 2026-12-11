'use strict';

/**
 * servicio.js — Comandera de Córcega Café (CorcegaImpresora.exe).
 *
 * Escucha Firestore e imprime en la comandera:
 *   - Tienda online (colección "ordenes"): reglas en ticket.js
 *   - Pedí y retirá (colección "pedidos_retiro"): reglas en ticket-retiro.js
 *
 * Cómo se usa en la PC del local (Windows):
 *   Doble clic en CorcegaImpresora.exe →
 *     1. se agrega solo al Inicio de Windows (arranca cada vez que se prende la PC),
 *     2. apaga y desinstala las versiones viejas (corcega-print*.exe / node index.js),
 *     3. queda corriendo escondido (sin ventana) y
 *     4. abre el panel http://localhost:3737 (cola, reimprimir, ticket de prueba).
 *   Si ya estaba corriendo, el doble clic solo abre el panel.
 *   Si no logra arrancar escondido, sigue funcionando EN ESA VENTANA (plan B).
 *   Al prender la PC: Startup\CorcegaImpresora.cmd → CorcegaImpresora.exe --inicio
 *   (lanza la copia escondida y se cierra). Sin wscript/VBS: en algunas PCs está bloqueado.
 *   Desinstalar: CorcegaImpresora.exe --desinstalar  (o Desinstalar.bat)
 *
 * En la Mac, para probar sin imprimir ni tocar Firestore:
 *   node servicio.js --seco   → muestra los tickets en la consola y en el panel
 */

const fs    = require('fs');
const os    = require('os');
const path  = require('path');
const http  = require('http');
const { exec, execFile, spawn } = require('child_process');

const { fechaHoraAR, horaAR, pesos } = require('./formato.js');

const VERSION = '3.0.1';
const NOMBRE_EXE = 'CorcegaImpresora';
const PUERTO_PANEL = 3737;
const URL_PANEL = `http://localhost:${PUERTO_PANEL}`;

const ARGS        = process.argv.slice(2);
const SECO        = ARGS.includes('--seco');
const OCULTO      = ARGS.includes('--oculto');
const DESINSTALAR = ARGS.includes('--desinstalar');
const INICIO      = ARGS.includes('--inicio');     // lo usa el .cmd del Inicio de Windows
// Para probar el lanzador en la Mac (se saltean los pasos propios de Windows)
const FORZAR_LANZADOR = process.env.CORCEGA_FORZAR_LANZADOR === '1';
const ES_WIN      = process.platform === 'win32';
const ES_EXE      = !!process.pkg;

const BASE_DIR = ES_EXE ? path.dirname(process.execPath) : __dirname;
const CFG_PATH = path.join(BASE_DIR, 'config.json');
const KEY_PATH = path.join(BASE_DIR, 'serviceAccountKey.json');
const LOG_FILE = path.join(BASE_DIR, SECO ? 'imprimir-seco.log' : 'imprimir.log');
// Lo que la copia escondida escriba en pantalla (incluye errores antes de poder loguear)
const ARRANQUE_LOG = path.join(BASE_DIR, 'arranque.log');

const STARTUP_DIR = ES_WIN && process.env.APPDATA
    ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
    : null;
const CMD_INICIO = STARTUP_DIR ? path.join(STARTUP_DIR, `${NOMBRE_EXE}.cmd`) : null;
const VBS_VIEJO  = STARTUP_DIR ? path.join(STARTUP_DIR, `${NOMBRE_EXE}.vbs`) : null; // v3.0.0

// ─── LOG ─────────────────────────────────────────────────────────────────────
function log(msg) {
    const ts   = fechaHoraAR(Date.now(), { segundos: true });
    const line = `[${ts}] ${msg}`;
    console.log(line);
    try {
        if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024)
            fs.renameSync(LOG_FILE, LOG_FILE + '.old');
        fs.appendFileSync(LOG_FILE, line + '\n');
    } catch (_) {}
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ─── INSTANCIA YA CORRIENDO ──────────────────────────────────────────────────
/** Pregunta al panel local si ya hay un servicio corriendo. null = no hay. */
function consultarInstancia() {
    return new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${PUERTO_PANEL}/api/estado`, { timeout: 1500 }, (res) => {
            let body = '';
            res.on('data', c => body += c);
            res.on('end', () => { try { resolve(JSON.parse(body)); } catch (_) { resolve({ version: '?' }); } });
        });
        req.on('timeout', () => { req.destroy(); resolve(null); });
        req.on('error', () => resolve(null));
    });
}

function pedirQueSeCierre() {
    return new Promise((resolve) => {
        const req = http.request(`http://127.0.0.1:${PUERTO_PANEL}/api/salir`,
            { method: 'POST', timeout: 3000, headers: { 'X-Corcega': '1' } },
            (res) => { res.resume(); res.on('end', resolve); });
        req.on('timeout', () => { req.destroy(); resolve(); });
        req.on('error', () => resolve());
        req.end();
    });
}

async function esperarCierre(maxMs = 10000) {
    const fin = Date.now() + maxMs;
    while (Date.now() < fin) {
        if (!(await consultarInstancia())) return true;
        await sleep(500);
    }
    return false;
}

function abrirPanel() {
    if (FORZAR_LANZADOR && !ES_WIN) return;   // pruebas en la Mac: no abrir el navegador
    if (ES_WIN) exec(`start "" "${URL_PANEL}"`);
    else if (process.platform === 'darwin') exec(`open "${URL_PANEL}"`);
}

function esperarEnter(codigo = 0) {
    console.log('\nPresiona ENTER para cerrar esta ventana...');
    process.stdin.resume();
    process.stdin.once('data', () => process.exit(codigo));
}

// ─── INICIO DE WINDOWS ───────────────────────────────────────────────────────
/**
 * Crea Startup\CorcegaImpresora.cmd: al prender la PC abre el .exe minimizado con
 * --inicio, que lanza la copia escondida y se cierra (la ventanita dura 1-2 segundos).
 */
function instalarInicio() {
    if (!CMD_INICIO) throw new Error('No se encontro la carpeta de Inicio de Windows');
    const exe = process.execPath.replace(/"/g, '');
    const dir = path.dirname(exe);
    const cmd = [
        '@echo off',
        'chcp 65001 >nul',
        'rem Corcega Cafe - comandera. Lo crea CorcegaImpresora.exe; para sacarlo usar Desinstalar.bat',
        `cd /d "${dir}"`,
        `start "" /min "${exe}" --inicio`,
        '',
    ].join('\r\n');
    fs.mkdirSync(STARTUP_DIR, { recursive: true });
    fs.writeFileSync(CMD_INICIO, cmd, 'utf8');
    if (VBS_VIEJO && fs.existsSync(VBS_VIEJO)) { try { fs.unlinkSync(VBS_VIEJO); } catch (_) {} }
}

/** Saca del Inicio de Windows los arranques de las versiones viejas */
function quitarArranquesViejos() {
    const quitados = [];
    if (!STARTUP_DIR || !fs.existsSync(STARTUP_DIR)) return quitados;
    for (const f of fs.readdirSync(STARTUP_DIR)) {
        if (/^CorcegaPrintService\.vbs$/i.test(f) || /corcega[-_ ]?print/i.test(f)) {
            try { fs.unlinkSync(path.join(STARTUP_DIR, f)); quitados.push(f); } catch (_) {}
        }
    }
    return quitados;
}

/** Cierra las versiones viejas que estén corriendo (para que no salgan tickets dobles) */
function cerrarVersionesViejas() {
    const ps = "Get-CimInstance Win32_Process | Where-Object { ($_.Name -like 'corcega-print*.exe') -or " +
        "($_.Name -eq 'node.exe' -and $_.CommandLine -match 'index(-ui|-pdf)?\\.js') } | " +
        "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.Name }";
    return new Promise((resolve) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
            { windowsHide: true, timeout: 30000 },
            (err, stdout) => resolve(err ? [] : String(stdout).split(/\r?\n/).map(s => s.trim()).filter(Boolean)));
    });
}

/** Lanza una copia del .exe sin ventana, que sigue viva aunque se cierre esta */
function lanzarOculto() {
    let salida = 'ignore';
    try {
        if (fs.existsSync(ARRANQUE_LOG) && fs.statSync(ARRANQUE_LOG).size > 1024 * 1024) fs.unlinkSync(ARRANQUE_LOG);
        salida = fs.openSync(ARRANQUE_LOG, 'a');
    } catch (_) {}
    // El .exe (pkg) le pone PKG_EXECPATH a TODO proceso hijo, y con eso el hijo arranca
    // como "node" pelado y toma el 1er argumento como script. Por eso se le pasa la
    // ruta de este mismo archivo (dentro del .exe) y después --oculto. (En la 3.0.0
    // el wscript heredaba esa variable y la copia escondida moría sin dejar log.)
    const args = [__filename, '--oculto'];
    if (SECO) args.push('--seco');
    const hijo = spawn(process.execPath, args, {
        cwd: BASE_DIR, detached: true, windowsHide: true, stdio: ['ignore', salida, salida],
    });
    hijo.on('error', (e) => log(`ERR  no se pudo lanzar la copia escondida: ${e.message}`));
    hijo.unref();
    if (typeof salida === 'number') { try { fs.closeSync(salida); } catch (_) {} }
    return hijo;
}

function ultimasLineas(archivo, n) {
    try { return fs.readFileSync(archivo, 'utf8').trim().split(/\r?\n/).filter(Boolean).slice(-n); }
    catch (_) { return []; }
}

/** Al prender la PC (desde el .cmd del Inicio): lanza la copia escondida y se cierra */
async function arranqueInicio() {
    log(`Inicio de Windows: arrancando la comandera v${VERSION}...`);
    const corriendo = await consultarInstancia();
    if (corriendo && corriendo.version === VERSION) { log('     ya estaba funcionando'); return process.exit(0); }
    if (corriendo) { await pedirQueSeCierre(); await esperarCierre(); }
    lanzarOculto();
    await sleep(1500);
    process.exit(0);
}

function validarArchivos() {
    const errores = [];
    if (!fs.existsSync(CFG_PATH)) errores.push(`Falta config.json en ${BASE_DIR}`);
    if (!fs.existsSync(KEY_PATH)) errores.push(`Falta serviceAccountKey.json en ${BASE_DIR}`);
    if (!errores.length) {
        try { JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')); } catch (e) { errores.push(`config.json tiene un error: ${e.message}`); }
        try { JSON.parse(fs.readFileSync(KEY_PATH, 'utf8')); } catch (e) { errores.push(`serviceAccountKey.json tiene un error: ${e.message}`); }
    }
    return errores;
}

/** Doble clic en el .exe: instala, arranca escondido y abre el panel */
async function lanzador() {
    console.log('');
    console.log('================================================');
    console.log(`  Corcega Cafe - Comandera  (version ${VERSION})`);
    console.log('================================================');
    console.log('');

    const errores = validarArchivos();
    if (errores.length) {
        errores.forEach(e => console.log('  ERROR: ' + e));
        console.log('\n  Los 3 archivos tienen que estar en la misma carpeta:');
        console.log('    CorcegaImpresora.exe, config.json y serviceAccountKey.json');
        return esperarEnter(1);
    }

    const corriendo = await consultarInstancia();
    if (corriendo && corriendo.version === VERSION) {
        try { instalarInicio(); } catch (_) {}
        console.log('  Ya estaba funcionando. Abro el panel...');
        abrirPanel();
        await sleep(4000);
        return process.exit(0);
    }
    if (corriendo) {
        console.log(`  Hay otra version funcionando (${corriendo.version}). La cierro...`);
        await pedirQueSeCierre();
        await esperarCierre();
    }

    let inicioOk = true;
    if (ES_WIN) {
        console.log('  Cerrando versiones viejas de la impresora...');
        const cerrados = await cerrarVersionesViejas();
        if (cerrados.length) console.log('    Cerradas: ' + cerrados.join(', '));
        const quitados = quitarArranquesViejos();
        if (quitados.length) console.log('    Quitadas del inicio: ' + quitados.join(', '));

        try {
            instalarInicio();
            console.log('  OK  Arranca solo cada vez que se prende la PC.');
        } catch (e) {
            inicioOk = false;
            console.log('  OJO: no se pudo agregar al inicio de Windows: ' + e.message);
        }
    }

    console.log('  Iniciando el servicio (puede tardar unos segundos)...');
    log(`Lanzador v${VERSION}: iniciando la copia escondida`);
    const hijo = lanzarOculto();
    let murio = null;
    hijo.on('exit', (code) => { murio = code; });
    const fin = Date.now() + 45000;
    let estado = null;
    while (Date.now() < fin && estado?.version !== VERSION && murio === null) { await sleep(700); estado = await consultarInstancia(); }

    if (estado?.version !== VERSION) {
        console.log(`\n  No pude dejarlo funcionando escondido${murio !== null ? ` (se cerro con codigo ${murio})` : ''}.`);
        const lineas = [...ultimasLineas(ARRANQUE_LOG, 8), ...ultimasLineas(LOG_FILE, 8)];
        if (lineas.length) { console.log('  Ultimas lineas del registro:'); lineas.forEach(l => console.log('    ' + l)); }
        log(`ERR  la copia escondida no arranco${murio !== null ? ` (codigo ${murio})` : ''}; sigue en la ventana`);
        console.log('');
        console.log('  ************************************************************');
        console.log('  *  PLAN B: la comandera funciona EN ESTA VENTANA.           *');
        console.log('  *  NO LA CIERRES (minimizala). Si la cerras, no se imprime. *');
        console.log('  *  Mandale una foto de esta pantalla a Emiliano.            *');
        console.log('  ************************************************************');
        console.log('');
        return arrancarServicio({ enVentana: true });
    }

    console.log('');
    console.log('  LISTO! La comandera quedo funcionando en segundo plano.');
    if (!inicioOk) console.log('  OJO: NO quedo en el inicio de Windows; al reiniciar la PC hay que abrirla a mano.');
    console.log('  Ya podes cerrar esta ventana: el servicio sigue andando.');
    console.log(`  Para ver la cola o reimprimir: doble clic de nuevo en ${NOMBRE_EXE}.exe`);
    console.log('');
    abrirPanel();
    await sleep(10000);
    process.exit(0);
}

async function desinstalar() {
    console.log('\n  Desinstalando la comandera de Corcega...');
    const arranques = [CMD_INICIO, VBS_VIEJO].filter(f => f && fs.existsSync(f));
    arranques.forEach(f => fs.unlinkSync(f));
    console.log(arranques.length ? '  OK  Ya no arranca con la PC.' : '  No estaba en el inicio de Windows.');
    if (await consultarInstancia()) { await pedirQueSeCierre(); await esperarCierre(); console.log('  OK  Servicio detenido.'); }
    console.log('\n  OJO: mientras este desinstalado, los pedidos NO se imprimen.');
    esperarEnter(0);
}

// ═════════════════════════════════════════════════════════════════════════════
// SERVICIO
// ═════════════════════════════════════════════════════════════════════════════
function arrancarServicio({ enVentana = false } = {}) {
    log(`Arrancando servicio v${VERSION} (pid ${process.pid}${ARGS.length ? ', ' + ARGS.join(' ') : ''})`);
    const admin = require('firebase-admin');
    const { EscposBuilder, ConsoleBuilder } = require('./escpos.js');
    const { generarTicket, motivoNoImprimir, msDe, ESTADOS_ESCUCHADOS } = require('./ticket.js');
    const { generarTicketRetiro, motivoNoImprimirRetiro, ESTADOS_RETIRO } = require('./ticket-retiro.js');
    const { crearImpresora, listarImpresorasWindows } = require('./impresora.js');
    const { panelHTML } = require('./panel.js');

    const errores = validarArchivos();
    if (errores.length) { errores.forEach(e => log('ERR  ' + e)); process.exit(1); }

    const config    = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    const ANCHO     = config.anchoCaracteres || 48;
    const MAX_REINT = config.reintentos       || 5;
    const DELAY     = config.delayReintentoMs || 15000;
    const DELAY_LARGO = 60000;                  // después de los primeros reintentos, cada 1 minuto…
    const MAX_REINTENTANDO_MS = 2 * 60 * 60 * 1000; // …durante hasta 2 horas
    const IMPRIMIR_TIENDA  = config.imprimirTienda  !== false;
    const IMPRIMIR_RETIROS = config.imprimirRetiros !== false;
    const impresora = crearImpresora(config);

    try {
        admin.initializeApp({
            credential: admin.credential.cert(JSON.parse(fs.readFileSync(KEY_PATH, 'utf8'))),
            projectId:  config.projectId,
        });
    } catch (e) {
        log(`ERR  Firebase no inicializa: ${e.message}`);
        process.exit(1);
    }
    const db = admin.firestore();
    const FieldValue = admin.firestore.FieldValue;

    const TIPOS = {
        tienda: { coleccion: 'ordenes',        etiqueta: 'TIENDA' },
        retiro: { coleccion: 'pedidos_retiro', etiqueta: 'RETIRO' },
    };

    // ── Estado en memoria ──
    const estado = {
        inicio: new Date().toISOString(),
        conectado: { tienda: false, retiro: false },
        imprimirSimulados: false,
        ultimoError: '',
    };
    const MAX_COLA = 150;
    const cola = [];                    // lo que muestra el panel
    const enProceso = new Set();        // claves tipo:id que se están imprimiendo
    const impresosLocal = new Set();    // impresos en esta sesión (aunque falle marcarlos)
    const avisadosViejos = new Set();
    const sseClients = new Set();

    const clave = (tipo, id) => `${tipo}:${id}`;

    function broadcast(data) {
        const msg = `data: ${JSON.stringify(data)}\n\n`;
        for (const res of sseClients) { try { res.write(msg); } catch (_) {} }
    }
    const estadoPublico = () => ({
        version: VERSION, seco: SECO, impresora: impresora.descripcion, ...estado,
        tienda: IMPRIMIR_TIENDA, retiros: IMPRIMIR_RETIROS,
    });

    function resumen(tipo, id, p) {
        if (tipo === 'retiro') {
            return {
                numero: p.numero || id.slice(-6).toUpperCase(),
                nombre: p.cliente?.nombre || '?', total: p.total || 0,
                ts: new Date(msDe(p.creado) || Date.now()).toISOString(),
                detalleTipo: `Retira ${p.retiro?.fecha || ''} ${p.retiro?.hora || ''}`.trim() + (p.simulado ? ' · SIMULADO' : p.prueba ? ' · PRUEBA' : ''),
            };
        }
        return {
            numero: '#' + (p.orderNumber || id.slice(-8).toUpperCase()),
            nombre: p.cliente?.nombre || '?', total: p.total || 0,
            ts: new Date(msDe(p.timestamp) || Date.now()).toISOString(),
            detalleTipo: [p.metodoPago, p.metodoEntrega === 'delivery' ? 'delivery' : 'retira'].filter(Boolean).join(' · '),
        };
    }

    function colaUpsert(tipo, id, patch) {
        const k = clave(tipo, id);
        let item = cola.find(i => i.clave === k);
        if (!item) {
            item = { clave: k, tipo, id, numero: '', nombre: '—', total: 0, ts: new Date().toISOString(), estado: 'procesando', detalle: '', detalleTipo: '' };
            cola.unshift(item);
            if (cola.length > MAX_COLA) cola.pop();
        }
        Object.assign(item, patch);
        broadcast({ tipo: 'cola', cola });
    }

    // ── Impresión ──
    function armarTicket(tipo, id, p, builder) {
        if (tipo === 'retiro') generarTicketRetiro(p, id, builder);
        else generarTicket(p, id, builder);
        return builder;
    }

    // Un ticket por vez, en orden de llegada
    let filaImpresion = Promise.resolve();
    function enFila(fn) {
        const r = filaImpresion.then(fn, fn);
        filaImpresion = r.catch(() => {});
        return r;
    }

    async function mandarAImpresora(tipo, id, p) {
        if (SECO) {
            const b = armarTicket(tipo, id, p, ConsoleBuilder(ANCHO));
            console.log('\n' + '·'.repeat(ANCHO) + '\n' + b.render() + '\n' + '·'.repeat(ANCHO));
            return;
        }
        const b = armarTicket(tipo, id, p, EscposBuilder(ANCHO));
        await enFila(() => impresora.imprimir(b.build()));
    }

    async function marcarImpreso(tipo, id) {
        if (SECO) return;
        for (let i = 1; i <= 6; i++) {
            try {
                await db.collection(TIPOS[tipo].coleccion).doc(id).update({
                    impreso: true, impresoEn: FieldValue.serverTimestamp(), reimprimir: FieldValue.delete(),
                });
                return;
            } catch (e) {
                log(`WARN no se pudo marcar como impreso ${tipo}/${id} [${i}/6]: ${e.message}`);
                await sleep(10000);
            }
        }
        log(`ERR  ${tipo}/${id} quedo impreso pero sin marcar en Firestore (no se vuelve a imprimir mientras siga abierto)`);
    }

    function motivo(tipo, p) {
        const ahoraMs = Date.now();
        return tipo === 'retiro'
            ? motivoNoImprimirRetiro(p, { ahoraMs, imprimirSimulados: estado.imprimirSimulados })
            : motivoNoImprimir(p, { ahoraMs });
    }

    /**
     * Imprime un pedido con reintentos. La impresión y el "marcar impreso" van
     * separados: si se imprimió bien pero falla marcarlo, NO se vuelve a imprimir.
     * @param {boolean} forzado — reimpresión pedida desde el panel (no mira las reglas)
     */
    async function procesar(tipo, id, p, forzado = false) {
        const k = clave(tipo, id);
        if (enProceso.has(k)) return;
        if (!forzado && p.reimprimir !== true && impresosLocal.has(k)) return;
        enProceso.add(k);
        const etiqueta = `${TIPOS[tipo].etiqueta} ${resumen(tipo, id, p).numero}`;
        try {
            colaUpsert(tipo, id, { ...resumen(tipo, id, p), estado: 'procesando', detalle: forzado ? 'reimprimiendo...' : '' });
            log(`NUEVO ${etiqueta} — ${p.cliente?.nombre || '?'}${forzado ? ' (reimpresion)' : ''}`);
            const desde = Date.now();
            for (let intento = 1; ; intento++) {
                try {
                    await mandarAImpresora(tipo, id, p);
                    break;
                } catch (err) {
                    estado.ultimoError = err.message;
                    log(`WARN [${intento}] ${etiqueta}: ${err.message}`);
                    colaUpsert(tipo, id, { estado: 'error', detalle: `${err.message} — reintentando...` });
                    if (Date.now() - desde > MAX_REINTENTANDO_MS) {
                        log(`ERR  ${etiqueta} no se pudo imprimir en 2 horas. Queda pendiente (Reimprimir desde el panel).`);
                        colaUpsert(tipo, id, { estado: 'error', detalle: err.message });
                        return;
                    }
                    await sleep(intento < MAX_REINT ? DELAY : DELAY_LARGO);
                    if (!forzado) {
                        // ¿Sigue haciendo falta? (lo pudieron cancelar o imprimir en otro lado)
                        const snap = await db.collection(TIPOS[tipo].coleccion).doc(id).get().catch(() => null);
                        if (snap && (!snap.exists || motivo(tipo, snap.data()) !== null)) {
                            log(`     ${etiqueta}: ya no hace falta imprimirlo`);
                            colaUpsert(tipo, id, { estado: 'descartado', detalle: 'ya no hacia falta' });
                            return;
                        }
                        if (snap && snap.exists) p = snap.data();
                    }
                }
            }
            impresosLocal.add(k);
            estado.ultimoError = '';
            log(`OK   ${etiqueta} — ${p.cliente?.nombre || '?'} — ${pesos(p.total)}`);
            colaUpsert(tipo, id, { estado: 'impreso', detalle: horaAR(Date.now()) });
            await marcarImpreso(tipo, id);
        } finally {
            enProceso.delete(k);
        }
    }

    // ── Listeners ──
    function escuchar(tipo) {
        const { coleccion, etiqueta } = TIPOS[tipo];
        const estados = tipo === 'retiro' ? ESTADOS_RETIRO : ESTADOS_ESCUCHADOS;
        log(`Escuchando ${etiqueta} (${coleccion}: ${estados.join(', ')})...`);
        const cancelar = db.collection(coleccion).where('estado', 'in', estados).onSnapshot(
            (snap) => {
                if (!estado.conectado[tipo]) { estado.conectado[tipo] = true; broadcast({ tipo: 'estado', estado: estadoPublico() }); }
                snap.docChanges().forEach((change) => {
                    if (change.type === 'removed') return;
                    const id = change.doc.id, p = change.doc.data();
                    const m = motivo(tipo, p);
                    if (m === null) { procesar(tipo, id, p); return; }
                    if (change.type !== 'added') return;
                    if (m === 'ya impreso') {
                        colaUpsert(tipo, id, { ...resumen(tipo, id, p), estado: 'impreso', detalle: 'ya estaba impreso' });
                    } else if (m === 'viejo' && !avisadosViejos.has(clave(tipo, id))) {
                        avisadosViejos.add(clave(tipo, id));
                        log(`     ${etiqueta} ${resumen(tipo, id, p).numero}: es viejo, no se imprime solo`);
                    }
                });
            },
            (err) => {
                estado.conectado[tipo] = false;
                estado.ultimoError = err.message;
                broadcast({ tipo: 'estado', estado: estadoPublico() });
                log(`ERR  Se corto la escucha de ${etiqueta}: ${err.message}. Reconecto en 30s...`);
                try { cancelar(); } catch (_) {}
                setTimeout(() => escuchar(tipo), 30000);
            }
        );
    }

    // config/retiro.imprimirSimulados (interruptor del admin)
    function escucharConfigRetiro() {
        db.doc('config/retiro').onSnapshot(
            (snap) => {
                const v = snap.exists && snap.data().imprimirSimulados === true;
                if (v !== estado.imprimirSimulados) {
                    estado.imprimirSimulados = v;
                    log(`Pedidos simulados de retiro: ${v ? 'SE IMPRIMEN (modo prueba)' : 'no se imprimen'}`);
                    broadcast({ tipo: 'estado', estado: estadoPublico() });
                    // Al prenderlo, imprimir los simulados que estén esperando
                    if (v) db.collection('pedidos_retiro').where('estado', 'in', ESTADOS_RETIRO).get()
                        .then(s => s.docs.forEach(d => { if (motivo('retiro', d.data()) === null) procesar('retiro', d.id, d.data()); }))
                        .catch(e => log(`WARN ${e.message}`));
                }
            },
            (err) => { log(`WARN config/retiro: ${err.message}. Reintento en 60s`); setTimeout(escucharConfigRetiro, 60000); }
        );
    }

    async function ticketPrueba() {
        const { EscposBuilder: E, ConsoleBuilder: C } = require('./escpos.js');
        const b = SECO ? C(ANCHO) : E(ANCHO);
        b.espacio();
        b.grande('PRUEBA OK');
        b.espacio();
        b.centro('Corcega Cafe - Comandera');
        b.centro(fechaHoraAR(Date.now()));
        b.centro(`Version ${VERSION} - ${impresora.descripcion}`);
        b.espacio();
        b.fila('Tienda online', IMPRIMIR_TIENDA ? 'SI' : 'NO');
        b.fila('Pedi y retira', IMPRIMIR_RETIROS ? 'SI' : 'NO');
        b.fila('Simulados de retiro', estado.imprimirSimulados ? 'SI' : 'NO');
        b.linea();
        b.filaLarga('Si lees esto bien, la impresora funciona.', '');
        b.espacio();
        b.cortar();
        if (SECO) { console.log('\n' + b.render()); return; }
        await enFila(() => impresora.imprimir(b.build()));
    }

    // ── Panel HTTP (solo desde esta PC) ──
    const server = http.createServer(async (req, res) => {
        const host = String(req.headers.host || '').replace(/:\d+$/, '');
        if (!['localhost', '127.0.0.1'].includes(host)) { res.writeHead(403); return res.end(); }
        const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
        const url = req.url.split('?')[0];

        if (req.method === 'GET' && url === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            return res.end(panelHTML);
        }
        if (req.method === 'GET' && url === '/api/estado') return json(200, estadoPublico());
        if (req.method === 'GET' && url === '/api/cola') return json(200, { cola });
        if (req.method === 'GET' && url === '/events') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
            res.write(`data: ${JSON.stringify({ tipo: 'estado', estado: estadoPublico() })}\n\n`);
            res.write(`data: ${JSON.stringify({ tipo: 'cola', cola })}\n\n`);
            sseClients.add(res);
            req.on('close', () => sseClients.delete(res));
            return;
        }
        if (req.method === 'GET' && url === '/api/log') {
            let lineas = [];
            try { lineas = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').slice(-80); } catch (_) {}
            return json(200, { lineas });
        }
        if (req.method === 'GET' && url === '/api/impresoras') return json(200, { impresoras: await listarImpresorasWindows() });

        // Las acciones exigen un header propio: una página web cualquiera no puede mandarlo
        if (req.method === 'POST' && req.headers['x-corcega'] !== '1') return json(403, { ok: false, error: 'no permitido' });

        if (req.method === 'POST' && url === '/api/prueba') {
            try { await ticketPrueba(); log('OK   Ticket de prueba'); return json(200, { ok: true }); }
            catch (e) { log(`ERR  Ticket de prueba: ${e.message}`); return json(500, { ok: false, error: e.message }); }
        }
        const m = url.match(/^\/api\/reimprimir\/(tienda|retiro)\/([A-Za-z0-9_-]{1,128})$/);
        if (req.method === 'POST' && m) {
            const [, tipo, id] = m;
            try {
                const snap = await db.collection(TIPOS[tipo].coleccion).doc(id).get();
                if (!snap.exists) return json(404, { ok: false, error: 'No se encontro el pedido' });
                procesar(tipo, id, snap.data(), true).catch(e => log(`ERR  reimpresion ${tipo}/${id}: ${e.message}`));
                return json(200, { ok: true });
            } catch (e) {
                return json(500, { ok: false, error: e.message });
            }
        }
        if (req.method === 'POST' && url === '/api/salir') {
            log('Servicio detenido desde el panel / por una version nueva');
            json(200, { ok: true });
            setTimeout(() => process.exit(0), 300);
            return;
        }
        res.writeHead(404); res.end();
    });

    server.on('error', (e) => {
        if (e.code === 'EADDRINUSE') { log('Ya hay otra comandera funcionando en esta PC. Esta se cierra.'); process.exit(0); }
        log(`ERR  panel: ${e.message}`);
        process.exit(1);
    });

    server.listen(PUERTO_PANEL, '127.0.0.1', () => {
        log(`=== Comandera Corcega v${VERSION} ${SECO ? '(SECO: no imprime ni marca nada) ' : ''}— impresora ${impresora.descripcion} — panel ${URL_PANEL}`);
        if (IMPRIMIR_TIENDA) escuchar('tienda');
        if (IMPRIMIR_RETIROS) { escucharConfigRetiro(); escuchar('retiro'); }
        if (enVentana || (!OCULTO && !ES_WIN && !SECO)) abrirPanel();
    });

    // Latido: cada 10 minutos deja una línea en el log para saber que estaba vivo
    setInterval(() => log(`.    vivo (tienda ${estado.conectado.tienda ? 'ok' : 'SIN CONEXION'}, retiros ${estado.conectado.retiro ? 'ok' : 'SIN CONEXION'})`), 10 * 60 * 1000);
}

process.on('uncaughtException',  err => log(`ERR  ${err.stack || err.message}`));
process.on('unhandledRejection', r   => log(`ERR  ${r && r.stack ? r.stack : r}`));

// ─── ARRANQUE ────────────────────────────────────────────────────────────────
if (DESINSTALAR)                                         desinstalar();
else if (INICIO)                                         arranqueInicio();
else if (!OCULTO && ((ES_EXE && ES_WIN) || FORZAR_LANZADOR)) lanzador();
else                                                     arrancarServicio();
