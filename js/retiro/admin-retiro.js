// Admin · Pedí y retirá
// Tres secciones nativas del admin: #retiros (pedidos del día por horario),
// #retiros-platos (qué platos se pueden pedir, aunque no se vean en la carta) y
// #retiros-config (modo, acceso, pagos, horarios y clientes de confianza).
// Los avisos usan alert(), que el admin convierte en avisos flotantes.
import { db, auth } from '../firebase-config.js';
import {
    collection, getDocs, getDoc, setDoc, updateDoc, deleteDoc, doc, serverTimestamp,
    query, where, onSnapshot, arrayUnion, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { textoComanda, etiquetaDia } from './comanda.js?v=2';

// Debe coincidir con CONFIG_DEFAULT de pediyretira.html y functions/retiro.js
const CONFIG_DEFAULT = {
    activo: true,
    modo: 'simulacion',
    acceso: 'admins',
    mensajePausa: 'Por ahora no estamos tomando pedidos para retirar. ¡Volvé a intentar más tarde!',
    pagos: { mercadopago: true, alRetirar: 'confianza' },
    horario: { dias: [1, 2, 3, 4, 5, 6], desde: '09:00', hasta: '19:00' },
    anticipacionMin: 30,
    ventanaMaxHoras: 3,
    intervaloMin: 15,
    diasAdelante: 1,
    avisoDemora: 'Lo vamos a tener listo para ese horario, pero si hay mucho movimiento puede demorar unos minutitos más. ¡Gracias por la paciencia!',
    // Destacado arriba de todo en /pediyretira. hasta: 'YYYY-MM-DD' (solo ese día) o '' (hasta que se cambie)
    sugerencia: { platoId: '', texto: '', hasta: '' },
    // La comandera del local (print-service) imprime también los simulados, con cartel "NO PREPARAR"
    imprimirSimulados: false,
};
const DIAS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [0, 'Dom']];
const ESTADO_TXT = { recibido: 'Recibido', listo: 'Listo para retirar', retirado: 'Retirado', cancelado: 'Cancelado', no_vino: 'No vino' };
const CERRADOS = ['retirado', 'cancelado', 'no_vino'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pesos = (n) => '$' + Number(n || 0).toLocaleString('es-AR');
const fotoThumb = f => typeof f === 'string' ? f : (f?.thumb ?? '');
const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const isoDe = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const switchHTML = (id, label, attrs = '') =>
    `<label class="switch"><input type="checkbox" ${id ? `id="${id}"` : ''} aria-label="${esc(label)}" ${attrs}><span class="slider round"></span></label>`;

let cfg = structuredClone(CONFIG_DEFAULT);
let cfgGuardada = '';
let secciones = [], platos = [];
let confianza = new Map();
let usuarios = null;
let pedidos = [];
let idsVistos = null;
let desuscribir = null;
let fechaPedidos = isoDe(new Date());
// Qué pedidos se ven: abiertos (para preparar/entregar), retirados o cancelados (incluye "no vino")
let vistaPedidos = 'abiertos';
const VISTAS = {
    abiertos: { txt: 'Abiertos', filtro: (p) => !CERRADOS.includes(p.estado), vacio: 'No hay pedidos abiertos.' },
    retirados: { txt: 'Retirados', filtro: (p) => p.estado === 'retirado', vacio: 'Todavía no se retiró ningún pedido.' },
    cancelados: { txt: 'Cancelados', filtro: (p) => ['cancelado', 'no_vino'].includes(p.estado), vacio: 'No hay pedidos cancelados.' },
};
let hoyVisto = fechaPedidos;   // para notar el cambio de día con el panel abierto
let iniciadoPedidos = false, iniciadoConfig = false, iniciadoPlatos = false, cfgCargada = null;

// ═══ Config (se usa en las dos secciones) ═══════════════════════════════════
function cargarConfig() {
    cfgCargada ??= getDoc(doc(db, 'config', 'retiro')).then(snap => {
        if (snap.exists()) {
            const d = snap.data();
            cfg = { ...CONFIG_DEFAULT, ...d,
                pagos: { ...CONFIG_DEFAULT.pagos, ...(d.pagos || {}) },
                horario: { ...CONFIG_DEFAULT.horario, ...(d.horario || {}) },
                sugerencia: { ...CONFIG_DEFAULT.sugerencia, ...(d.sugerencia || {}) } };
        }
        cfgGuardada = JSON.stringify(cfg);
        return snap.exists();
    });
    return cfgCargada;
}

function renderTagModo() {
    const el = $('rt-tag-modo');
    if (!el) return;
    const real = cfgGuardada ? JSON.parse(cfgGuardada) : cfg;
    el.textContent = real.modo === 'real' ? (real.acceso === 'todos' ? 'En vivo' : 'Prueba real · solo admins') : 'Simulación';
    el.className = `rt-badge ${real.modo === 'real' && real.acceso === 'todos' ? 'rt-b-listo' : 'rt-b-prueba'}`;
}

// ═══ PEDIDOS ════════════════════════════════════════════════════════════════
function montarPedidos() {
    $('rt-pedidos-app').innerHTML = `
    <div class="card rt-card">
        <div class="rt-barra">
            <div class="rt-seg" id="rt-sel-dia" role="group" aria-label="Día">
                <button type="button" data-dia="-1">Ayer</button>
                <button type="button" data-dia="0">Hoy</button>
                <button type="button" data-dia="1">Mañana</button>
            </div>
            <input type="date" id="rt-fecha" aria-label="Elegir fecha" class="rt-input-chico">
        </div>
    </div>
    <div class="stats-grid rt-stats" id="rt-resumen"></div>
    <div class="rt-seg rt-vistas" id="rt-vista" role="tablist" aria-label="Qué pedidos ver">
        ${Object.entries(VISTAS).map(([k, v]) => `<button type="button" role="tab" data-vista="${k}">${v.txt} <span class="rt-vista-n"></span></button>`).join('')}
    </div>
    <div id="rt-franjas"><p class="rt-vacio">Cargando pedidos…</p></div>`;

    $('rt-sel-dia').onclick = (ev) => {
        const b = ev.target.closest('button'); if (!b) return;
        const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.dia));
        fechaPedidos = isoDe(d); renderSelectorDia(); escucharPedidos();
    };
    $('rt-fecha').onchange = (ev) => { if (ev.target.value) { fechaPedidos = ev.target.value; renderSelectorDia(); escucharPedidos(); } };
    $('rt-vista').onclick = (ev) => {
        const b = ev.target.closest('button[data-vista]'); if (!b) return;
        vistaPedidos = b.dataset.vista; renderPedidos();
    };
    $('rt-franjas').onclick = (ev) => {
        const b = ev.target.closest('button'); if (!b) return;
        if (b.dataset.estado) return cambiarEstado(b.dataset.id, b.dataset.estado, b);
        if (b.dataset.comanda) verComanda(b.dataset.comanda);
        if (b.dataset.reimprimir) reimprimir(b.dataset.reimprimir, b);
    };
    // Las franjas que ya pasaron se atenúan: refresco cada minuto
    setInterval(() => { if (!revisarCambioDeDia() && desuscribir && pedidos.length) renderPedidos(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) revisarCambioDeDia(); });
}

// Si el panel quedó abierto de un día para el otro mirando "Hoy", pasa solo al
// día nuevo (si no, los pedidos de hoy no aparecían hasta recargar).
function revisarCambioDeDia() {
    const hoy = isoDe(new Date());
    if (hoy === hoyVisto) return false;
    if (fechaPedidos === hoyVisto) fechaPedidos = hoy;
    hoyVisto = hoy;
    renderSelectorDia();
    if (desuscribir) escucharPedidos();
    return true;
}

function renderSelectorDia() {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    document.querySelectorAll('#rt-sel-dia button').forEach(b => {
        const d = new Date(hoy); d.setDate(d.getDate() + Number(b.dataset.dia));
        b.setAttribute('aria-pressed', isoDe(d) === fechaPedidos);
    });
    $('rt-fecha').value = fechaPedidos;
}

function escucharPedidos() {
    desuscribir?.();
    idsVistos = null;
    $('rt-franjas').innerHTML = '<p class="rt-vacio">Cargando pedidos…</p>';
    // Solo filtro por fecha (índice simple); el orden se hace acá
    desuscribir = onSnapshot(
        query(collection(db, 'pedidos_retiro'), where('retiro.fecha', '==', fechaPedidos)),
        (snap) => {
            const nuevos = idsVistos ? snap.docs.filter(d => !idsVistos.has(d.id)).map(d => d.id) : [];
            idsVistos = new Set(snap.docs.map(d => d.id));
            pedidos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            renderPedidos(new Set(nuevos));
            nuevos.forEach(id => {
                const p = pedidos.find(x => x.id === id);
                alert(`🛍️ Nuevo pedido ${p?.numero || ''} para las ${p?.retiro?.hora || ''}`);
            });
        },
        (err) => { console.error(err); $('rt-franjas').innerHTML = '<p class="rt-vacio">No se pudieron cargar los pedidos. Recargá la página.</p>'; }
    );
}

function renderPedidos(nuevos = new Set()) {
    const activos = pedidos.filter(p => !['cancelado', 'no_vino'].includes(p.estado));
    const cuenta = (e) => pedidos.filter(p => p.estado === e).length;
    const stat = (label, valor) => `<div class="card stat-card"><span class="label">${label}</span><span class="value">${valor}</span></div>`;
    $('rt-resumen').innerHTML =
        stat('Pedidos', activos.length) + stat('Por preparar', cuenta('recibido')) +
        stat('Listos', cuenta('listo')) + stat('Retirados', cuenta('retirado')) +
        stat('Total', pesos(activos.reduce((t, p) => t + (p.total || 0), 0)));

    document.querySelectorAll('#rt-vista button').forEach(b => {
        const n = pedidos.filter(VISTAS[b.dataset.vista].filtro).length;
        b.setAttribute('aria-selected', b.dataset.vista === vistaPedidos);
        b.querySelector('.rt-vista-n').textContent = n ? `(${n})` : '';
    });
    const vista = VISTAS[vistaPedidos];
    const visibles = pedidos.filter(vista.filtro);
    if (!visibles.length) {
        $('rt-franjas').innerHTML = `<div class="card rt-card"><p class="rt-vacio" style="padding:0">${pedidos.length ? vista.vacio : `No hay pedidos para ${esc(etiquetaDia(fechaPedidos).toLowerCase())}.`}</p></div>`;
        return;
    }
    // Abiertos: el próximo a entregar arriba. Retirados/cancelados: lo más reciente arriba.
    const dir = vistaPedidos === 'abiertos' ? 1 : -1;
    const ahora = new Date();
    const esHoy = fechaPedidos === isoDe(ahora);
    const hhmm = `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
    const horas = [...new Set(visibles.map(p => p.retiro?.hora))].sort((a, b) => dir * String(a).localeCompare(String(b)));

    $('rt-franjas').innerHTML = horas.map(hora => {
        const lista = visibles.filter(p => p.retiro?.hora === hora).sort((a, b) => dir * ((a.numeroInt || 0) - (b.numeroInt || 0)));
        const aPreparar = new Map();
        lista.filter(p => p.estado === 'recibido').forEach(p => (p.items || []).forEach(i => aPreparar.set(i.nombre, (aPreparar.get(i.nombre) || 0) + i.qty)));
        return `
        <div class="card rt-card rt-franja">
            <div class="rt-franja-cab${esHoy && hora < hhmm ? ' rt-pasada' : ''}">
                <span class="rt-hora">${esc(hora)}</span>
                <span class="rt-cnt">${lista.length} pedido${lista.length === 1 ? '' : 's'}</span>
            </div>
            ${aPreparar.size ? `<div class="rt-preparar"><strong>Preparar:</strong> ${[...aPreparar].map(([n, q]) => `${q}× ${esc(n)}`).join(' · ')}</div>` : ''}
            ${lista.map(p => cardPedido(p, nuevos.has(p.id))).join('')}
        </div>`;
    }).join('');
}

function cardPedido(p, nuevo) {
    const wa = (p.cliente?.whatsapp || '').replace(/\D/g, '');
    const pago = p.metodoPago === 'alRetirar'
        ? (p.estado === 'retirado'
            ? `<div class="rt-pago rt-ok">💵 Cobrado al retirar · ${pesos(p.total)}</div>`
            : `<div class="rt-pago rt-cobrar">💵 Cobrar ${pesos(p.total)} al retirar</div>`)
        : p.mp_payment_id && p.estado === 'cancelado'
            ? `<div class="rt-pago rt-cobrar">💳 Pagó ${pesos(p.total)} con Mercado Pago · devolvérselo desde Mercado Pago (pago #${esc(p.mp_payment_id)})</div>`
        : `<div class="rt-pago rt-ok">💳 ${p.pagoSimulado ? 'Mercado Pago (simulado)' : 'Pagado con Mercado Pago'} · ${pesos(p.total)}</div>`;
    const btn = (estado, texto, clase = 'rt-btn') => `<button type="button" class="${clase}" data-estado="${estado}" data-id="${p.id}">${texto}</button>`;
    const acciones = {
        recibido: btn('listo', 'Listo para retirar', 'rt-btn rt-btn-ok') + btn('cancelado', 'Cancelar', 'rt-btn rt-btn-peligro'),
        listo: btn('retirado', 'Retirado', 'rt-btn rt-btn-ok') + btn('no_vino', 'No vino') + btn('cancelado', 'Cancelar', 'rt-btn rt-btn-peligro'),
    }[p.estado] || btn('recibido', 'Reabrir');
    return `
    <article class="rt-pedido${CERRADOS.includes(p.estado) ? ' rt-cerrado' : ''}${nuevo ? ' rt-nuevo' : ''}">
        <div class="rt-p-cab">
            <span class="rt-num">${esc(p.numero)}</span>
            <span class="rt-badge rt-b-${esc(p.estado)}">${esc(ESTADO_TXT[p.estado] || p.estado)}</span>
            ${p.simulado ? '<span class="rt-badge rt-b-prueba">Simulado</span>' : p.prueba ? '<span class="rt-badge rt-b-prueba">Prueba</span>' : ''}
        </div>
        <div class="rt-cliente">${esc(p.cliente?.nombre || 'Sin nombre')}${wa ? ` · <a href="https://wa.me/549${esc(wa)}" target="_blank" rel="noopener">WhatsApp ${esc(wa)}</a>` : ''}</div>
        <ul class="rt-items">${(p.items || []).map(i => `<li>${i.qty}× ${esc(i.nombre)}</li>`).join('')}</ul>
        ${p.nota ? `<div class="rt-nota">📝 ${esc(p.nota)}</div>` : ''}
        ${p.motivoCancelacion ? `<div class="rt-nota">Motivo: ${esc(p.motivoCancelacion)}</div>` : ''}
        ${pago}
        <div class="rt-acciones">${acciones}<button type="button" class="rt-btn" data-comanda="${p.id}">Ver comanda</button>${['recibido', 'listo'].includes(p.estado) ? `<button type="button" class="rt-btn" data-reimprimir="${p.id}" title="${p.impreso ? 'Ya salió en la comandera' : 'Todavía no salió en la comandera'}">${p.reimprimir ? 'Reimprimiendo…' : p.impreso ? '🖨 Reimprimir' : '🖨 Imprimir'}</button>` : ''}</div>
    </article>`;
}

// La comandera del local (print-service) escucha "reimprimir" y lo vuelve a imprimir
async function reimprimir(id, boton) {
    const p = pedidos.find(x => x.id === id);
    if (!p) return;
    await cargarConfig().catch(() => {});
    const guardada = cfgGuardada ? JSON.parse(cfgGuardada) : cfg;
    if (p.simulado && !guardada.imprimirSimulados && !confirm('Es un pedido simulado: solo sale si en Ajustes → Retiros está prendido "Imprimir los simulados". ¿Lo mando igual?')) return;
    boton.disabled = true;
    try {
        await updateDoc(doc(db, 'pedidos_retiro', id), { reimprimir: true });
        alert(`🖨 ${p.numero}: enviado a la comandera`);
    } catch (e) {
        console.error(e);
        boton.disabled = false;
        alert('❌ No se pudo mandar a imprimir. Probá de nuevo.');
    }
}

async function cambiarEstado(id, estado, boton) {
    const p = pedidos.find(x => x.id === id);
    if (!p) return;
    const extra = {};
    if (estado === 'cancelado') {
        const avisoPago = p.mp_payment_id
            ? `\n\n⚠️ Ya pagó ${pesos(p.total)} con Mercado Pago (pago #${p.mp_payment_id}). La devolución NO es automática: hacela desde Mercado Pago.` : '';
        const motivo = prompt(`¿Cancelar el pedido ${p.numero}? Le avisamos por mail.${avisoPago}\n\nMotivo (opcional):`, '');
        if (motivo === null) return;
        if (motivo.trim()) extra.motivoCancelacion = motivo.trim().slice(0, 200);
    }
    if (estado === 'recibido' && !confirm(`¿Reabrir el pedido ${p.numero}?`)) return;
    boton.disabled = true;
    try {
        await updateDoc(doc(db, 'pedidos_retiro', id), {
            estado, ...extra,
            historial: arrayUnion({ estado, en: new Date(), por: auth?.currentUser?.email || 'admin' }),
        });
        alert(`${p.numero}: ${ESTADO_TXT[estado]}${estado === 'listo' ? ' (le avisamos por mail)' : ''}`);
        if (estado === 'no_vino') {
            if (!iniciadoConfig) await cargarConfianza();
            if (confianza.has(p.cliente?.uid) &&
                confirm(`${p.cliente?.nombre || 'Este cliente'} está en la lista de confianza. ¿Lo quitamos para que no pueda pagar al retirar?`)) {
                await deleteDoc(doc(db, 'retiro_confianza', p.cliente.uid));
                confianza.delete(p.cliente.uid);
                if (iniciadoConfig) renderConfianza();
                alert('Quitado de clientes de confianza');
            }
        }
    } catch (e) {
        console.error(e);
        boton.disabled = false;
        alert('❌ No se pudo cambiar el estado. Probá de nuevo.');
    }
}

function verComanda(id) {
    const p = pedidos.find(x => x.id === id);
    if (!p) return;
    let dlg = $('rt-dlg-comanda');
    if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'rt-dlg-comanda';
        dlg.className = 'rt-dialog';
        dlg.setAttribute('aria-labelledby', 'rt-dlg-tit');
        dlg.innerHTML = `
            <h4 id="rt-dlg-tit" style="margin:0 0 4px">Comanda</h4>
            <p class="rt-desc" style="margin:0 0 12px">Así sale en la comandera del local (el ticket impreso tiene el mismo contenido, en letra más grande).</p>
            <pre class="rt-comanda" id="rt-dlg-txt"></pre>
            <div style="text-align:right;margin-top:14px"><button type="button" class="rt-btn rt-btn-oscuro" id="rt-dlg-cerrar">Cerrar</button></div>`;
        document.body.appendChild(dlg);
        $('rt-dlg-cerrar').onclick = () => dlg.close();
        dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    }
    $('rt-dlg-txt').textContent = textoComanda(p, etiquetaDia(p.retiro.fecha));
    dlg.showModal();
}

// ═══ CONFIGURACIÓN ══════════════════════════════════════════════════════════
function montarConfig() {
    const opciones = (pares, actual) => pares.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    $('rt-config-app').innerHTML = `
    <div class="card rt-card">
        <h4>Modo de prueba</h4>
        <p class="rt-desc">Elegí si los pedidos se guardan de verdad y quién puede entrar a la carta para retirar.</p>
        <div class="rt-fila rt-apilable">
            <div class="rt-txt"><div class="rt-tit">Pedidos</div><div class="rt-sub" id="rt-sub-modo"></div></div>
            <div class="rt-seg" id="rt-cfg-modo" role="group" aria-label="Modo">
                <button type="button" data-v="simulacion">Simulación</button><button type="button" data-v="real">Real</button>
            </div>
        </div>
        <div class="rt-fila rt-apilable">
            <div class="rt-txt"><div class="rt-tit">Quién puede entrar</div><div class="rt-sub" id="rt-sub-acceso"></div></div>
            <div class="rt-seg" id="rt-cfg-acceso" role="group" aria-label="Acceso">
                <button type="button" data-v="admins">Solo admins</button><button type="button" data-v="todos">Todos los clientes</button>
            </div>
        </div>
        <div class="rt-fila" id="rt-fila-imprimir-sim">
            <div class="rt-txt"><div class="rt-tit">Imprimir los simulados</div><div class="rt-sub" id="rt-sub-imprimir-sim"></div></div>
            ${switchHTML('rt-cfg-imprimir-sim', 'Imprimir los pedidos simulados en la comandera')}
        </div>
        <div class="rt-aviso rt-aviso-warn" id="rt-aviso-acceso" hidden>Ojo: con "Todos los clientes" cualquier persona con cuenta puede entrar a /pediyretira y hacer pedidos.</div>
    </div>

    <div class="card rt-card">
        <h4>Estado</h4>
        <p class="rt-desc">Pausá los pedidos cuando la cocina esté a full o cerrada. Los clientes ven el mensaje de pausa.</p>
        <div class="rt-fila">
            <div class="rt-txt"><div class="rt-tit">Recibir pedidos</div><div class="rt-sub" id="rt-sub-activo"></div></div>
            ${switchHTML('rt-cfg-activo', 'Recibir pedidos')}
        </div>
        <div class="input-group" id="rt-bloque-pausa" style="margin-top:8px">
            <label for="rt-cfg-mensaje">Mensaje cuando está en pausa</label>
            <textarea id="rt-cfg-mensaje" rows="2" maxlength="200"></textarea>
        </div>
    </div>

    <div class="card rt-card">
        <h4>Sugerencia del día</h4>
        <p class="rt-desc">Un plato destacado arriba de todo, con foto grande y un texto tuyo. Solo se pueden elegir platos habilitados para retirar.</p>
        <div class="rt-grid">
            <div class="input-group"><label for="rt-cfg-sug-plato">Plato</label>
                <select id="rt-cfg-sug-plato"></select></div>
            <div class="input-group"><label for="rt-cfg-sug-dura">Mostrar</label>
                <select id="rt-cfg-sug-dura"><option value="hoy">Solo hoy (mañana se saca sola)</option><option value="siempre">Hasta que la cambie</option></select></div>
        </div>
        <div class="input-group">
            <label for="rt-cfg-sug-texto">Texto (opcional; si lo dejás vacío se usa la descripción del plato)</label>
            <textarea id="rt-cfg-sug-texto" rows="2" maxlength="160" placeholder="Ej: Recién salido del horno, con frutillas de estación 🍓"></textarea>
        </div>
        <div class="rt-sub" id="rt-sub-sug"></div>
    </div>

    <div class="card rt-card">
        <h4>Medios de pago</h4>
        <p class="rt-desc">Encendé los que quieras. Cada cliente ve solo los que tiene habilitados.</p>
        <div class="rt-fila">
            <div class="rt-txt"><div class="rt-tit">Mercado Pago</div><div class="rt-sub">Pago online por adelantado. En modo Real se cobra de verdad (misma cuenta que la tienda); en Simulación no se cobra.</div></div>
            ${switchHTML('rt-cfg-mp', 'Mercado Pago')}
        </div>
        <div class="rt-fila rt-apilable">
            <div class="rt-txt"><div class="rt-tit">Pago al retirar</div><div class="rt-sub" id="rt-sub-alretirar"></div></div>
            <div class="rt-seg" id="rt-cfg-alretirar" role="group" aria-label="Pago al retirar">
                <button type="button" data-v="off">Apagado</button><button type="button" data-v="confianza">Solo de confianza</button><button type="button" data-v="todos">Todos</button>
            </div>
        </div>
        <div class="rt-aviso rt-aviso-error" id="rt-aviso-pagos" hidden>Tiene que quedar al menos un medio de pago encendido.</div>
        <div class="rt-aviso rt-aviso-warn" id="rt-aviso-confianza" hidden></div>
    </div>

    <div class="card rt-card">
        <h4>Horarios de retiro</h4>
        <p class="rt-desc">Los clientes eligen un horario dentro de esta franja, con el margen mínimo de preparación.</p>
        <div class="rt-dias" id="rt-cfg-dias" role="group" aria-label="Días que se toman pedidos"></div>
        <div class="rt-grid">
            <div class="input-group"><label for="rt-cfg-desde">Desde</label><input type="time" id="rt-cfg-desde" step="300"></div>
            <div class="input-group"><label for="rt-cfg-hasta">Hasta</label><input type="time" id="rt-cfg-hasta" step="300"></div>
            <div class="input-group"><label for="rt-cfg-anticipacion">Margen de preparación</label>
                <select id="rt-cfg-anticipacion">${opciones([[15, '15 minutos'], [20, '20 minutos'], [30, '30 minutos'], [45, '45 minutos'], [60, '1 hora'], [90, '1 hora y media']])}</select></div>
            <div class="input-group"><label for="rt-cfg-ventana">Pedir hasta dentro de</label>
                <select id="rt-cfg-ventana">${opciones([[1, '1 hora'], [2, '2 horas'], [3, '3 horas'], [4, '4 horas'], [6, '6 horas'], [0, 'Sin límite']])}</select></div>
            <div class="input-group"><label for="rt-cfg-intervalo">Horarios cada</label>
                <select id="rt-cfg-intervalo">${opciones([[10, '10 minutos'], [15, '15 minutos'], [30, '30 minutos']])}</select></div>
            <div class="input-group"><label for="rt-cfg-adelante">Días</label>
                <select id="rt-cfg-adelante">${opciones([[0, 'Solo hoy'], [1, 'Hoy y mañana']])}</select></div>
        </div>
        <div class="input-group">
            <label for="rt-cfg-aviso">Aviso debajo de los horarios (lo ven al elegir la hora y al confirmar)</label>
            <textarea id="rt-cfg-aviso" rows="2" maxlength="220"></textarea>
        </div>
        <div class="rt-aviso rt-aviso-error" id="rt-aviso-horario" hidden></div>
    </div>

    <div class="rt-guardar" id="rt-barra-guardar">
        <span class="rt-sub" id="rt-estado-guardado"></span>
        <button type="button" class="rt-btn" id="rt-btn-descartar" hidden>Descartar</button>
        <button type="button" class="btn-primary" id="rt-btn-guardar" disabled style="margin:0; width:auto; padding:12px 24px; height:auto;">Guardar cambios</button>
    </div>

    <div class="card rt-card">
        <h4>Clientes de confianza</h4>
        <p class="rt-desc">Pueden elegir <strong>pago al retirar</strong> cuando está en "Solo de confianza". Si alguien no pasa a buscar un pedido, se lo sacás.</p>
        <div id="rt-lista-confianza"><p class="rt-vacio">Cargando…</p></div>
        <div class="rt-herramientas" style="margin-top:16px">
            <input type="search" id="rt-buscar-cliente" placeholder="Buscar cliente por nombre, email o DNI para agregar…" aria-label="Buscar cliente">
        </div>
        <div id="rt-resultados-clientes"></div>
    </div>`;
    bindConfig(); bindConfianza();
}

function renderConfig() {
    const marcar = (cont, valor) => document.querySelectorAll(`#${cont} button`).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === valor));
    marcar('rt-cfg-modo', cfg.modo);
    $('rt-sub-modo').textContent = cfg.modo === 'real'
        ? 'Real: se guardan, llegan por Telegram y mail, aparecen en Pedidos y se imprimen en la comandera del local. Mercado Pago cobra de verdad y el pedido entra recién cuando el pago está aprobado.'
        : 'Simulación: se guardan como "Simulado" y aparecen en Pedidos, no avisan por Telegram y los mails (del cliente y del local) llegan solo a emilianofilgueira@gmail.com. Al pasar a Real se borran todos.';
    marcar('rt-cfg-acceso', cfg.acceso);
    $('rt-sub-acceso').textContent = cfg.acceso === 'todos' ? 'Cualquier cliente logueado.' : 'Solo los usuarios del panel. Los clientes ven "Muy pronto".';
    $('rt-aviso-acceso').hidden = cfg.acceso !== 'todos';

    $('rt-fila-imprimir-sim').hidden = cfg.modo === 'real';
    $('rt-cfg-imprimir-sim').checked = !!cfg.imprimirSimulados;
    $('rt-sub-imprimir-sim').textContent = cfg.imprimirSimulados
        ? 'Sí: salen en la comandera del local con el cartel "SIMULACIÓN · NO PREPARAR". Apagalo cuando termines de probar.'
        : 'No: los simulados no se imprimen. Prendelo para probar la impresora del local.';

    $('rt-cfg-activo').checked = cfg.activo;
    $('rt-sub-activo').textContent = cfg.activo ? 'Los clientes pueden hacer pedidos.' : 'En pausa: nadie puede pedir.';
    $('rt-bloque-pausa').hidden = cfg.activo;
    $('rt-cfg-mensaje').value = cfg.mensajePausa;

    $('rt-cfg-mp').checked = cfg.pagos.mercadopago;
    marcar('rt-cfg-alretirar', cfg.pagos.alRetirar);
    $('rt-sub-alretirar').textContent = { off: 'Nadie puede pagar en el local.', confianza: 'Solo los clientes de la lista de abajo.', todos: 'Cualquier cliente logueado.' }[cfg.pagos.alRetirar];

    $('rt-cfg-dias').innerHTML = DIAS.map(([v, t]) => `<button type="button" data-dia="${v}" aria-pressed="${cfg.horario.dias.includes(v)}">${t}</button>`).join('');
    $('rt-cfg-desde').value = cfg.horario.desde;
    $('rt-cfg-hasta').value = cfg.horario.hasta;
    $('rt-cfg-anticipacion').value = String(cfg.anticipacionMin);
    $('rt-cfg-intervalo').value = String(cfg.intervaloMin);
    $('rt-cfg-ventana').value = String(cfg.ventanaMaxHoras);
    $('rt-cfg-adelante').value = String(cfg.diasAdelante);
    $('rt-cfg-aviso').value = cfg.avisoDemora;
    renderSugerencia();
    validar();
}

// ── Sugerencia del día ──
function renderSugerencia() {
    const s = cfg.sugerencia;
    const elegibles = platos.filter(p => p.paraRetirar && p.precio != null);
    const actual = platos.find(p => p.id === s.platoId);
    // Si el plato elegido ya no está para retirar, igual se muestra en la lista para poder cambiarlo
    const lista = actual && !elegibles.includes(actual) ? [actual, ...elegibles] : elegibles;
    $('rt-cfg-sug-plato').innerHTML = '<option value="">— Sin sugerencia —</option>' +
        lista.map(p => `<option value="${esc(p.id)}">${esc(p.nombre)}${p.precio != null ? ' · ' + pesos(p.precio) : ''}</option>`).join('');
    $('rt-cfg-sug-plato').value = s.platoId || '';
    $('rt-cfg-sug-dura').value = s.hasta ? 'hoy' : 'siempre';
    $('rt-cfg-sug-texto').value = s.texto || '';
    const hoy = isoDe(new Date());
    $('rt-sub-sug').textContent = !s.platoId ? 'No se muestra ninguna sugerencia.'
        : actual && !actual.paraRetirar ? '⚠️ Ese plato ya no está habilitado para retirar: no se muestra.'
        : s.hasta && s.hasta < hoy ? 'Ya venció (era solo por un día): no se muestra. Elegí "Solo hoy" de nuevo o cambiá el plato.'
        : s.hasta ? 'Se muestra hoy y mañana se saca sola.'
        : 'Se muestra hasta que la cambies o la saques.';
}

function errores() {
    const e = {};
    if (!cfg.pagos.mercadopago && cfg.pagos.alRetirar === 'off') e.pagos = true;
    if (!cfg.horario.dias.length) e.horario = 'Elegí al menos un día.';
    else if (!cfg.horario.desde || !cfg.horario.hasta || cfg.horario.desde >= cfg.horario.hasta) e.horario = '"Hasta" tiene que ser más tarde que "Desde".';
    return e;
}

function validar() {
    const e = errores();
    $('rt-aviso-pagos').hidden = !e.pagos;
    $('rt-aviso-horario').hidden = !e.horario;
    $('rt-aviso-horario').textContent = e.horario || '';
    const sinNadie = !cfg.pagos.mercadopago && cfg.pagos.alRetirar === 'confianza' && confianza.size === 0;
    $('rt-aviso-confianza').hidden = !sinNadie;
    $('rt-aviso-confianza').textContent = sinNadie ? 'Con Mercado Pago apagado y la lista de confianza vacía, por ahora nadie puede pedir.' : '';
    const cambio = JSON.stringify(cfg) !== cfgGuardada;
    $('rt-btn-guardar').disabled = !cambio || Object.keys(e).length > 0;
    if (cambio) $('rt-estado-guardado').textContent = Object.keys(e).length ? 'Hay cambios sin guardar · corregí lo marcado en rojo.' : 'Hay cambios sin guardar.';
    // Con cambios pendientes la barra queda fija abajo de la pantalla, para no olvidarse de guardar
    $('rt-barra-guardar').classList.toggle('rt-guardar-pendiente', cambio);
    $('rt-btn-descartar').hidden = !cambio;
    ubicarBarraGuardar();
}

// La barra fija ocupa justo el ancho del panel derecho (<main>), sin tapar el menú ni la barra de scroll
function ubicarBarraGuardar() {
    const barra = $('rt-barra-guardar'), main = document.querySelector('main');
    if (!barra || !main || !barra.classList.contains('rt-guardar-pendiente')) return;
    barra.style.left = main.getBoundingClientRect().left + 'px';
    barra.style.width = main.clientWidth + 'px';
}

function bindConfig() {
    const seg = (id, aplicar) => { $(id).onclick = (ev) => { const b = ev.target.closest('button'); if (!b) return; aplicar(b.dataset.v); renderConfig(); }; };
    seg('rt-cfg-modo', v => { cfg.modo = v; });
    seg('rt-cfg-acceso', v => { cfg.acceso = v; });
    seg('rt-cfg-alretirar', v => { cfg.pagos.alRetirar = v; });
    $('rt-cfg-activo').onchange = (ev) => { cfg.activo = ev.target.checked; renderConfig(); };
    $('rt-cfg-mp').onchange = (ev) => { cfg.pagos.mercadopago = ev.target.checked; renderConfig(); };
    $('rt-cfg-imprimir-sim').onchange = (ev) => { cfg.imprimirSimulados = ev.target.checked; renderConfig(); };
    $('rt-cfg-mensaje').oninput = (ev) => { cfg.mensajePausa = ev.target.value; validar(); };
    $('rt-cfg-aviso').oninput = (ev) => { cfg.avisoDemora = ev.target.value; validar(); };
    // "Solo hoy" guarda la fecha de hoy; elegir plato o duración la renueva
    const fechaSug = () => { cfg.sugerencia.hasta = $('rt-cfg-sug-dura').value === 'hoy' ? isoDe(new Date()) : ''; };
    $('rt-cfg-sug-plato').onchange = (ev) => { cfg.sugerencia.platoId = ev.target.value; fechaSug(); renderConfig(); };
    $('rt-cfg-sug-dura').onchange = () => { fechaSug(); renderConfig(); };
    $('rt-cfg-sug-texto').oninput = (ev) => { cfg.sugerencia.texto = ev.target.value; validar(); };
    $('rt-cfg-dias').onclick = (ev) => {
        const b = ev.target.closest('button'); if (!b) return;
        const v = Number(b.dataset.dia);
        cfg.horario.dias = cfg.horario.dias.includes(v) ? cfg.horario.dias.filter(d => d !== v) : [...cfg.horario.dias, v];
        renderConfig();
    };
    $('rt-cfg-desde').onchange = (ev) => { cfg.horario.desde = ev.target.value; validar(); };
    $('rt-cfg-hasta').onchange = (ev) => { cfg.horario.hasta = ev.target.value; validar(); };
    const num = (id, campo) => { $(id).onchange = (ev) => { cfg[campo] = Number(ev.target.value); validar(); }; };
    num('rt-cfg-anticipacion', 'anticipacionMin'); num('rt-cfg-intervalo', 'intervaloMin');
    num('rt-cfg-ventana', 'ventanaMaxHoras'); num('rt-cfg-adelante', 'diasAdelante');

    $('rt-btn-descartar').onclick = () => {
        cfg = JSON.parse(cfgGuardada);
        $('rt-estado-guardado').textContent = '';
        renderConfig();
    };

    $('rt-btn-guardar').onclick = async () => {
        $('rt-btn-guardar').disabled = true;
        $('rt-estado-guardado').textContent = 'Guardando…';
        try {
            // Al pasar de Simulación a Real se borran todos los pedidos simulados
            let simulados = [];
            const pasaAReal = cfg.modo === 'real' && JSON.parse(cfgGuardada).modo !== 'real';
            if (pasaAReal) {
                simulados = (await getDocs(query(collection(db, 'pedidos_retiro'), where('simulado', '==', true)))).docs;
                if (simulados.length && !confirm(`Al pasar a Real se borran los ${simulados.length} pedido${simulados.length === 1 ? '' : 's'} simulado${simulados.length === 1 ? '' : 's'}. ¿Seguimos?`)) {
                    $('rt-estado-guardado').textContent = 'Hay cambios sin guardar.';
                    validar();
                    return;
                }
            }
            await setDoc(doc(db, 'config', 'retiro'), { ...cfg, actualizado: serverTimestamp() });
            cfgGuardada = JSON.stringify(cfg);
            if (pasaAReal) await borrarSimulados(simulados).catch(e => {
                console.error(e);
                alert('❌ Se guardó, pero no se pudieron borrar todos los pedidos simulados. Volvé a guardar en Simulación y después en Real.');
            });
            $('rt-estado-guardado').textContent = 'Guardado.';
            renderTagModo();
            alert('Configuración de retiros guardada');
        } catch (e) {
            console.error(e);
            $('rt-estado-guardado').textContent = 'No se pudo guardar. Probá de nuevo.';
        }
        validar();
    };
    const main = document.querySelector('main');
    if (main && window.ResizeObserver) new ResizeObserver(ubicarBarraGuardar).observe(main);
    else window.addEventListener('resize', ubicarBarraGuardar);
    window.addEventListener('beforeunload', (ev) => { if (iniciadoConfig && JSON.stringify(cfg) !== cfgGuardada) ev.preventDefault(); });
}

// Borra los pedidos simulados (de a 400 por lote) y reinicia su numeración S-0001
async function borrarSimulados(docs) {
    for (let i = 0; i < docs.length; i += 400) {
        const lote = writeBatch(db);
        docs.slice(i, i + 400).forEach(d => lote.delete(d.ref));
        await lote.commit();
    }
    await setDoc(doc(db, 'metadata', 'pedidos_retiro_sim'), { ultimo: 0 });
    if (docs.length) alert(`🧹 Se borraron ${docs.length} pedido${docs.length === 1 ? '' : 's'} simulado${docs.length === 1 ? '' : 's'}`);
}

// ═══ PLATOS ═════════════════════════════════════════════════════════════════
// Se listan todos los platos de la carta, también los que no se ven en ella
// (activo: false): se pueden vender solo para retirar.
function montarPlatos() {
    $('rt-platos-app').innerHTML = `
    <div class="card rt-card">
        <h4>Platos para retirar</h4>
        <p class="rt-desc">Marcá qué platos se pueden pedir para retirar. Podés prender también los que no se ven en la carta. Se guarda al tocar el interruptor.</p>
        <div class="rt-herramientas">
            <input type="search" id="rt-buscar-plato" placeholder="Buscar plato…" aria-label="Buscar plato">
            <span class="rt-contador" id="rt-contador-platos"></span>
        </div>
        <div id="rt-lista-platos"><p class="rt-vacio">Cargando platos…</p></div>
    </div>`;
    bindPlatos();
}

async function cargarPlatos() {
    const [s, p] = await Promise.all([getDocs(collection(db, 'carta_secciones')), getDocs(collection(db, 'carta_platos'))]);
    secciones = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
    platos = p.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
}

function renderPlatos() {
    const q = normalizar($('rt-buscar-plato').value.trim());
    const visibles = platos.filter(p => !q || normalizar(p.nombre).includes(q));
    $('rt-contador-platos').textContent = `${platos.filter(p => p.paraRetirar).length} de ${platos.length} habilitados`;
    if (!visibles.length) { $('rt-lista-platos').innerHTML = '<p class="rt-vacio">No hay platos con ese nombre.</p>'; return; }
    const grupos = [...secciones, { id: '__otros', nombre: 'Sin sección' }]
        .map(s => ({ s, lista: visibles.filter(p => s.id === '__otros' ? !secciones.some(x => x.id === p.seccionId) : p.seccionId === s.id) }))
        .filter(g => g.lista.length);
    $('rt-lista-platos').innerHTML = grupos.map(({ s, lista }) => `
        <div class="rt-sec-titulo">${esc(s.nombre)}${s.activa === false ? ' · sección oculta' : ''}</div>
        ${lista.map(p => {
            const thumb = fotoThumb(p.fotos?.[0]);
            return `
            <div class="rt-plato">
                ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy">` : '<div class="rt-sin-foto"></div>'}
                <div class="rt-txt">
                    <div class="rt-nom">${esc(p.nombre)}</div>
                    <div class="rt-sub">${p.precio == null ? '<span class="rt-badge rt-b-prueba">Sin precio: no se muestra</span>' : pesos(p.precio)}${p.activo === false ? ' <span class="rt-badge rt-b-retirado">No se ve en la carta</span>' : ''}</div>
                </div>
                ${switchHTML('', `Habilitar ${p.nombre} para retirar`, `data-plato="${p.id}" ${p.paraRetirar ? 'checked' : ''}`)}
            </div>`;
        }).join('')}`).join('');
}

function bindPlatos() {
    $('rt-buscar-plato').oninput = renderPlatos;
    $('rt-lista-platos').onchange = async (ev) => {
        const input = ev.target.closest('input[data-plato]'); if (!input) return;
        const p = platos.find(x => x.id === input.dataset.plato);
        const valor = input.checked;
        input.disabled = true;
        try {
            await updateDoc(doc(db, 'carta_platos', p.id), { paraRetirar: valor });
            p.paraRetirar = valor;
            if (iniciadoConfig) renderSugerencia();
            alert(`${p.nombre}: ${valor ? 'disponible' : 'ya no disponible'} para retirar`);
        } catch (e) {
            console.error(e);
            input.checked = !valor;
            alert('❌ No se pudo guardar. Probá de nuevo.');
        }
        input.disabled = false;
        renderPlatos();
    };
}

// ── Clientes de confianza ──
async function cargarConfianza() {
    const snap = await getDocs(collection(db, 'retiro_confianza'));
    confianza = new Map(snap.docs.map(d => [d.id, d.data()]));
}

const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase();

function filaCliente(uid, c, dentro) {
    return `
    <div class="rt-cliente-fila">
        <div class="rt-avatar" aria-hidden="true">${esc(iniciales(c.nombre || c.email))}</div>
        <div class="rt-txt">
            <div class="rt-nom">${esc(c.nombre || 'Sin nombre')}</div>
            <div class="rt-sub">${esc(c.email || '')}${c.dni ? ' · DNI ' + esc(c.dni) : ''}</div>
        </div>
        ${dentro ? `<button type="button" class="rt-btn" data-quitar="${uid}">Quitar</button>`
                 : `<button type="button" class="rt-btn rt-btn-oscuro" data-agregar="${uid}">Agregar</button>`}
    </div>`;
}

function renderConfianza() {
    $('rt-lista-confianza').innerHTML = confianza.size
        ? [...confianza].sort((a, b) => String(a[1].nombre).localeCompare(String(b[1].nombre))).map(([uid, c]) => filaCliente(uid, c, true)).join('')
        : '<p class="rt-vacio">Todavía no agregaste a nadie.</p>';
    validar();
}

async function buscarClientes() {
    const q = normalizar($('rt-buscar-cliente').value.trim());
    if (q.length < 2) { $('rt-resultados-clientes').innerHTML = ''; return; }
    if (!usuarios) {
        $('rt-resultados-clientes').innerHTML = '<p class="rt-vacio">Buscando…</p>';
        const snap = await getDocs(collection(db, 'usuarios_tienda'));
        usuarios = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
    }
    const res = usuarios.filter(u => !confianza.has(u.uid))
        .filter(u => [u.nombre, u.email, u.dni].some(x => normalizar(x).includes(q))).slice(0, 8);
    $('rt-resultados-clientes').innerHTML = res.length
        ? res.map(u => filaCliente(u.uid, u, false)).join('')
        : '<p class="rt-vacio">No encontramos clientes con cuenta con ese dato.</p>';
}

function bindConfianza() {
    let t;
    $('rt-buscar-cliente').oninput = () => { clearTimeout(t); t = setTimeout(() => buscarClientes().catch(console.error), 250); };
    $('rt-config-app').addEventListener('click', async (ev) => {
        const b = ev.target.closest('button[data-agregar], button[data-quitar]'); if (!b) return;
        b.disabled = true;
        try {
            if (b.dataset.agregar) {
                const u = usuarios.find(x => x.uid === b.dataset.agregar);
                const datos = { nombre: u.nombre || '', email: u.email || '', dni: u.dni || '', desde: serverTimestamp() };
                await setDoc(doc(db, 'retiro_confianza', u.uid), datos);
                confianza.set(u.uid, datos);
                alert(`${u.nombre || u.email} ahora puede pagar al retirar`);
            } else {
                const uid = b.dataset.quitar, c = confianza.get(uid);
                if (!confirm(`¿Quitar a ${c?.nombre || c?.email || 'este cliente'} de la lista de confianza?`)) { b.disabled = false; return; }
                await deleteDoc(doc(db, 'retiro_confianza', uid));
                confianza.delete(uid);
                alert('Quitado de la lista');
            }
            renderConfianza();
            buscarClientes().catch(console.error);
        } catch (e) {
            console.error(e); b.disabled = false; alert('❌ No se pudo guardar. Probá de nuevo.');
        }
    });
}

// ═══ API para admin-new.html (navigateTo) ══════════════════════════════════
export async function abrirPedidos() {
    if (!iniciadoPedidos) { iniciadoPedidos = true; montarPedidos(); }
    revisarCambioDeDia();
    renderSelectorDia();
    if (!desuscribir) escucharPedidos();
    try { await cargarConfig(); } catch (e) { console.error(e); }
    renderTagModo();
}

export function detenerPedidos() {
    desuscribir?.();
    desuscribir = null;
}

export async function abrirPlatos() {
    if (!iniciadoPlatos) { iniciadoPlatos = true; montarPlatos(); }
    try {
        await cargarPlatos();
    } catch (e) {
        console.error(e);
        alert('❌ No se pudieron cargar los platos. Recargá la página.');
    }
    renderPlatos();
    if (iniciadoConfig) renderSugerencia();
}

export async function abrirConfig() {
    if (iniciadoConfig) return;
    iniciadoConfig = true;
    montarConfig();
    // Cada parte carga por su lado: si una falla, el resto igual se muestra
    const [cfgRes, ...otros] = await Promise.allSettled([cargarConfig(), cargarPlatos(), cargarConfianza()]);
    if (cfgRes.status === 'fulfilled' && !cfgRes.value) $('rt-estado-guardado').textContent = 'Todavía no se guardó: se usan los valores por defecto.';
    const fallas = [cfgRes, ...otros].filter(r => r.status === 'rejected');
    if (fallas.length) {
        fallas.forEach(f => console.error(f.reason));
        alert('❌ No se pudo cargar toda la configuración de retiros. Recargá la página.');
    }
    renderConfig(); renderConfianza(); renderTagModo();
}
