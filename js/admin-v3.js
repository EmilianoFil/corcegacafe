/**
 * admin-v3.js — rediseño completo de la v3 "Clarus" (solo hosting de prueba).
 * Lo inyecta scripts/build-admin-preview.mjs únicamente en /v3/.
 *
 * Igual que admin-motion.js: NO cambia la lógica del panel. Reacomoda los
 * mismos links del menú (conservan sus eventos), agrega atajos y lee algunos
 * conteos para "Para hacer hoy". Si algo falla acá, el panel sigue andando.
 *
 *  1. Menú por tareas + botón "Sumar sello" + grupo "Ajustes" plegable
 *  2. Pestañas que unen secciones hermanas (Productos/Categorías, etc.)
 *  3. Buscador general (⌘K / Ctrl+K)
 *  4. Inicio: 3 números del día + "Para hacer hoy" + números en el menú
 *  5. Tarjeta de sellos en Sumar Cafecito
 *  6. Barra inferior en el celular
 */
import { db } from './firebase-config.js';
import {
    collection, query, where, getDocs, getCountFromServer, onSnapshot, Timestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const ir = (id) => window._navigateTo?.(id);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normalizar = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const seccionActiva = () => $('.section-content.active')?.id;
const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin storage */ } };

const ICO = {
    sello: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
    buscar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    cake: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1M2 21h20M7 8v3M12 8v3M17 8v3M7 4h.01M12 4h.01M17 4h.01"/>',
    alerta: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 12-6.9M19 15v3M19 21h.01"/>',
    star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>',
    cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    regalo: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
};
const svg = (k, cls = 'mx-ico') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[k]}</svg>`;

/* ══ 1. Menú por tareas ═══════════════════════════════════════════════ */
// Secciones que no tienen entrada propia: se llega por pestañas desde su "madre"
const MADRE = {
    'tienda-clientes': 'clientes',
    'tienda-categorias': 'tienda-productos',
    'tienda-arrepentimientos': 'tienda-carrito-abandonado',
    'carta-secciones': 'carta-platos',
    'tienda-clarus': 'tienda-config',
    'retiros-platos': 'retiros',
};

const GRUPOS = [
    { titulo: null, items: [['dashboard', 'Inicio']] },
    { titulo: 'Club', items: [['clientes', 'Socios'], ['socios', 'Análisis']] },
    { titulo: 'Tienda', items: [['tienda-dashboard', 'Ventas'], ['tienda-ordenes', 'Órdenes'], ['tienda-productos', 'Productos'], ['tienda-cupones', 'Cupones'], ['tienda-carrito-abandonado', 'Recuperar ventas']] },
    { titulo: 'Carta', items: [['carta-platos', 'Platos'], ['carta-stats', 'Estadísticas']] },
    { titulo: 'Pedí y retirá', items: [['retiros', 'Pedidos']] },
    { titulo: 'Marketing', items: [['mails', 'Mails'], ['reviews', 'Reviews Google'], ['qrs', 'Códigos QR'], ['sitio-inicio', 'Inicio del sitio']] },
    { titulo: 'Ajustes', plegable: true, items: [['tienda-config', 'Tienda'], ['retiros-config', 'Retiros'], ['usuarios-panel', 'Usuarios del panel'], ['logs', 'Auditoría'], ['tools', 'Herramientas']] },
];

function ponerTexto(a, texto) {
    [...a.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).forEach(n => n.remove());
    a.append(' ' + texto);
}

function armarMenu() {
    const nav = $('#main-nav');
    if (!nav) return;
    const link = (id) => nav.querySelector(`a[href="#${id}"]`);
    const sello = link('puntos');

    // Botón destacado + buscador, entre el logo y el menú
    const arriba = document.createElement('div');
    arriba.className = 'v3-acciones';
    if (sello) {
        sello.className = 'v3-btn-sello';
        sello.innerHTML = `${svg('sello')}<span>Sumar sello</span>`;
        sello.closest('li')?.remove();
        arriba.append(sello);
    }
    arriba.insertAdjacentHTML('beforeend',
        `<button type="button" class="v3-buscar" data-v3-buscar>${svg('buscar')}<span>Buscar…</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>`);
    nav.before(arriba);

    // Los links se mueven (no se copian): conservan sus eventos de navegación
    const indicador = nav.querySelector('.mx-nav-indicador');
    const ocultos = document.createElement('ul');
    ocultos.hidden = true;
    Object.keys(MADRE).forEach(id => { const a = link(id); if (a) ocultos.append(a.closest('li')); });

    const nuevo = document.createDocumentFragment();
    GRUPOS.forEach(g => {
        const ul = document.createElement('ul');
        g.items.forEach(([id, texto]) => {
            const a = link(id);
            if (!a) return;
            ponerTexto(a, texto);
            ul.append(a.closest('li'));
        });
        if (g.titulo && g.plegable) {
            const abierto = leer('v3-ajustes') === '1';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nav-label v3-plegable';
            btn.setAttribute('aria-expanded', String(abierto));
            btn.innerHTML = `<span>${g.titulo}</span>${svg('chevron')}`;
            ul.className = 'v3-ajustes';
            ul.hidden = !abierto;
            btn.addEventListener('click', () => {
                ul.hidden = !ul.hidden;
                btn.setAttribute('aria-expanded', String(!ul.hidden));
                guardar('v3-ajustes', ul.hidden ? '0' : '1');
                dispatchEvent(new Event('resize')); // reubica el indicador del menú
            });
            nuevo.append(btn);
        } else if (g.titulo) {
            const t = document.createElement('div');
            t.className = 'nav-label';
            t.textContent = g.titulo;
            nuevo.append(t);
        }
        nuevo.append(ul);
    });
    nav.replaceChildren(...(indicador ? [indicador] : []), nuevo, ocultos);
    dispatchEvent(new Event('resize'));
}

// Marca en el menú la "madre" de la sección abierta y despliega Ajustes si hace falta
function marcarActivo() {
    const id = seccionActiva();
    const madre = MADRE[id];
    if (madre) document.querySelector(`#main-nav a[href="#${madre}"]`)?.classList.add('active');
    const activo = document.querySelector('#main-nav a.active');
    const ajustes = activo?.closest('.v3-ajustes');
    if (ajustes?.hidden) {
        ajustes.hidden = false;
        ajustes.previousElementSibling?.setAttribute('aria-expanded', 'true');
        dispatchEvent(new Event('resize'));
    }
    document.querySelectorAll('.v3-tabbar a').forEach(a => {
        const destino = a.getAttribute('href')?.slice(1);
        a.classList.toggle('active', destino === id || destino === madre);
    });
}

/* ══ 2. Pestañas entre secciones hermanas ═════════════════════════════ */
const PESTANAS = [
    [['clientes', 'Socios del club'], ['tienda-clientes', 'Clientes de la tienda']],
    [['tienda-productos', 'Productos'], ['tienda-categorias', 'Categorías']],
    [['tienda-carrito-abandonado', 'Carritos abandonados'], ['tienda-arrepentimientos', 'Arrepentimientos']],
    [['carta-platos', 'Platos'], ['carta-secciones', 'Secciones']],
    [['tienda-config', 'Configuración'], ['tienda-clarus', 'ClarusHub']],
    [['retiros', 'Pedidos'], ['retiros-platos', 'Platos'], ['retiros-config', 'Configuración']],
];

function armarPestanas() {
    PESTANAS.forEach(grupo => grupo.forEach(([id]) => {
        const sec = document.getElementById(id);
        if (!sec) return;
        const barra = document.createElement('div');
        barra.className = 'v3-pestanas';
        barra.setAttribute('role', 'tablist');
        grupo.forEach(([destino, texto]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('role', 'tab');
            b.setAttribute('aria-selected', String(destino === id));
            b.textContent = texto;
            if (destino !== id) b.addEventListener('click', () => ir(destino));
            barra.append(b);
        });
        sec.prepend(barra); // arriba del título, igual en todas las secciones
    }));
}

/* ══ 3. Buscador general ══════════════════════════════════════════════ */
const DESTINOS = [
    ['dashboard', 'Inicio', 'resumen general'], ['puntos', 'Sumar sello', 'cafecito cargar'],
    ['clientes', 'Socios del club', 'clientes'], ['tienda-clientes', 'Clientes de la tienda', 'registrados usuarios'],
    ['socios', 'Análisis de socios', 'rfm'], ['tienda-dashboard', 'Ventas de la tienda', 'dashboard tienda online'],
    ['tienda-ordenes', 'Órdenes', 'pedidos'], ['tienda-productos', 'Productos', 'stock'],
    ['tienda-categorias', 'Categorías', ''], ['tienda-cupones', 'Cupones', 'descuentos'],
    ['tienda-carrito-abandonado', 'Carritos abandonados', 'recuperar ventas'],
    ['tienda-arrepentimientos', 'Arrepentimientos', 'devoluciones'], ['carta-platos', 'Platos de la carta', 'menu'],
    ['carta-secciones', 'Secciones de la carta', 'menu'], ['carta-stats', 'Estadísticas de la carta', 'menu'],
    ['retiros', 'Pedidos para retirar', 'retiro pedí take away'],
    ['retiros-platos', 'Platos para retirar', 'retiro pedí habilitar carta'],
    ['retiros-config', 'Configuración de retiros', 'retiro horarios pagos confianza'],
    ['mails', 'Mails masivos', 'campañas'], ['reviews', 'Reviews de Google', 'reseñas'],
    ['qrs', 'Códigos QR', ''], ['sitio-inicio', 'Inicio del sitio', 'home botones web página principal index'], ['tienda-config', 'Configuración de la tienda', 'ajustes'],
    ['tienda-clarus', 'ClarusHub', ''], ['usuarios-panel', 'Usuarios del panel', 'permisos'],
    ['logs', 'Auditoría', 'logs'], ['tools', 'Herramientas', ''],
];

function buscarSocio(texto) {
    ir('puntos');
    setTimeout(() => {
        const input = $('#cliente-search');
        if (!input) return;
        input.value = texto;
        input.focus();
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, 80);
}

function armarBuscador() {
    const capa = document.createElement('div');
    capa.className = 'v3-paleta';
    capa.hidden = true;
    capa.innerHTML = `
        <div class="v3-paleta-caja" role="dialog" aria-modal="true" aria-label="Buscar en el panel">
            <div class="v3-paleta-campo">${svg('buscar')}
                <input type="text" placeholder="Buscá una sección o un socio por DNI o nombre" autocomplete="off" aria-label="Buscar">
                <kbd>Esc</kbd>
            </div>
            <ul class="v3-paleta-lista" role="listbox"></ul>
        </div>`;
    document.body.append(capa);
    const input = $('input', capa);
    const lista = $('.v3-paleta-lista', capa);
    let opciones = [], foco = 0;

    const pintar = () => {
        const q = input.value.trim();
        const nq = normalizar(q);
        // Coincide si alguna palabra de la sección empieza con lo escrito ("pro" → Productos)
        const coincide = (t, extra) => normalizar(`${t} ${extra}`).split(/\s+/).some(p => p.startsWith(nq));
        opciones = DESTINOS
            .filter(([, t, extra]) => !nq || coincide(t, extra))
            .map(([id, t]) => ({ texto: t, nota: 'Ir a la sección', accion: () => ir(id) }));
        if (q.length >= 3) {
            const socio = { texto: `Buscar socio “${q}”`, nota: 'En Sumar sello', accion: () => buscarSocio(q), socio: true };
            /\d/.test(q) || !opciones.length ? opciones.unshift(socio) : opciones.push(socio);
        }
        foco = 0;
        lista.innerHTML = opciones.length
            ? opciones.map((o, i) => `<li role="option" data-i="${i}" aria-selected="${i === foco}" class="${o.socio ? 'v3-socio' : ''}"><span>${esc(o.texto)}</span><small>${o.nota}</small></li>`).join('')
            : `<li class="v3-vacio">Escribí al menos 3 letras para buscar un socio.</li>`;
    };
    const marcar = () => lista.querySelectorAll('li[data-i]').forEach(li => {
        const sel = Number(li.dataset.i) === foco;
        li.setAttribute('aria-selected', String(sel));
        if (sel) li.scrollIntoView({ block: 'nearest' });
    });
    const abrir = () => {
        if (window.innerWidth <= 700) window._toggleDrawer?.(false);
        capa.hidden = false;
        input.value = '';
        pintar();
        requestAnimationFrame(() => input.focus());
    };
    const cerrar = () => { capa.hidden = true; };
    const elegir = (i) => { const o = opciones[i]; if (!o) return; cerrar(); o.accion(); };

    input.addEventListener('input', pintar);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); foco = Math.min(foco + 1, opciones.length - 1); marcar(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); foco = Math.max(foco - 1, 0); marcar(); }
        else if (e.key === 'Enter') { e.preventDefault(); elegir(foco); }
        else if (e.key === 'Escape') cerrar();
    });
    lista.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) elegir(Number(li.dataset.i)); });
    capa.addEventListener('mousedown', (e) => { if (e.target === capa) cerrar(); });
    addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); capa.hidden ? abrir() : cerrar(); }
        else if (e.key === 'Escape' && !capa.hidden) cerrar();
    });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-v3-buscar]')) abrir(); });
}

/* ══ 4. Inicio: números del día + "Para hacer hoy" ════════════════════ */
const pesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const pendientes = { ordenes: null, reviews: null, carritos: null, retiros: 0 };
let ultimaCarga = 0;

function armarInicio() {
    const dash = document.getElementById('dashboard');
    const grilla = dash?.querySelector('.stats-grid');
    if (!grilla) return;
    const bloque = document.createElement('div');
    bloque.className = 'v3-hoy';
    bloque.innerHTML = `
        <div class="v3-hoy-numeros">
            <div class="card stat-card v3-num"><span class="label">Cafés hoy</span><span class="value" id="v3-cafes-hoy">-</span><div class="trend" id="v3-cafes-hoy-trend"></div></div>
            <div class="card stat-card v3-num"><span class="label">Ventas tienda hoy</span><span class="value" id="v3-ventas-hoy">-</span><div class="trend" id="v3-ventas-hoy-trend"></div></div>
            <div class="card stat-card v3-num"><span class="label">Socios nuevos</span><span class="value" id="v3-socios-nuevos">-</span><div class="trend">últimos 7 días</div></div>
        </div>
        <div class="card v3-tareas">
            <h4>Para hacer hoy</h4>
            <ul id="v3-tareas-lista"><li class="v3-tarea-cargando">Revisando pendientes…</li></ul>
        </div>`;
    grilla.before(bloque);
    const sub = document.createElement('h4');
    sub.className = 'v3-sub';
    sub.textContent = 'Números de la semana';
    grilla.before(sub);

    // "Cafés hoy" es el "Ritmo de hoy" que ya calcula el resumen: se copia, no se recalcula
    const copiar = () => {
        const v = $('#stat-pace-val')?.textContent?.trim();
        if (v && v !== '-') $('#v3-cafes-hoy').textContent = v;
        const t = $('#trend-pace');
        if (t) { $('#v3-cafes-hoy-trend').innerHTML = t.innerHTML; $('#v3-cafes-hoy-trend').className = t.className; }
    };
    const pace = $('#stat-pace-val'), trend = $('#trend-pace');
    [pace, trend].forEach(el => el && new MutationObserver(copiar).observe(el, { childList: true, characterData: true, subtree: true, attributes: true }));
    copiar();

    // Cumpleaños y clientes en riesgo también salen de listas que ya dibuja el resumen
    ['birthday-list', 'churn-list'].forEach(id => {
        const ul = document.getElementById(id);
        if (ul) new MutationObserver(pintarTareas).observe(ul, { childList: true });
    });
}

const contarLista = (id) => {
    const ul = document.getElementById(id);
    if (!ul) return null;
    const items = ul.querySelectorAll('li span[style*="font-weight:600"]').length;
    const placeholder = /Calculando|Analizando|Cargando/.test(ul.textContent);
    return placeholder ? null : items;
};

function pintarTareas() {
    const ul = $('#v3-tareas-lista');
    if (!ul) return;
    const cumples = contarLista('birthday-list');
    const riesgo = contarLista('churn-list');
    const ver = (sel) => () => document.getElementById(sel)?.closest('.card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const tareas = [
        pendientes.ordenes && { ico: 'box', txt: `${pendientes.ordenes} ${pendientes.ordenes === 1 ? 'orden para preparar' : 'órdenes para preparar'}`, btn: 'Ver órdenes', fn: () => ir('tienda-ordenes') },
        pendientes.retiros && { ico: 'box', txt: `${pendientes.retiros} ${pendientes.retiros === 1 ? 'pedido para retirar abierto' : 'pedidos para retirar abiertos'}`, btn: 'Ver pedidos', fn: () => ir('retiros') },
        cumples && { ico: 'cake', txt: `${cumples} ${cumples === 1 ? 'socio cumple' : 'socios cumplen'} años esta semana`, btn: 'Ver quiénes', fn: ver('birthday-list') },
        riesgo && { ico: 'alerta', txt: `${riesgo >= 5 ? '5 o más socios habituales' : `${riesgo} ${riesgo === 1 ? 'socio habitual' : 'socios habituales'}`} no ${riesgo === 1 ? 'viene' : 'vienen'} hace +30 días`, btn: 'Ver quiénes', fn: ver('churn-list') },
        pendientes.reviews && { ico: 'star', txt: `${pendientes.reviews} ${pendientes.reviews === 1 ? 'reseña para responder' : 'reseñas para responder'}`, btn: 'Responder', fn: () => ir('reviews') },
        pendientes.carritos && { ico: 'cart', txt: `${pendientes.carritos} ${pendientes.carritos === 1 ? 'carrito abandonado' : 'carritos abandonados'}`, btn: 'Recuperar', fn: () => ir('tienda-carrito-abandonado') },
    ].filter(Boolean);

    const cargando = cumples === null || Object.values(pendientes).some(v => v === null);
    if (!tareas.length) {
        ul.innerHTML = cargando
            ? '<li class="v3-tarea-cargando">Revisando pendientes…</li>'
            : `<li class="v3-tarea-vacia">${svg('check')}<span>Todo al día. No hay nada pendiente por ahora.</span></li>`;
        return;
    }
    ul.replaceChildren(...tareas.map(t => {
        const li = document.createElement('li');
        li.className = 'v3-tarea';
        li.innerHTML = `<span class="v3-tarea-ico">${svg(t.ico)}</span><span class="v3-tarea-txt">${t.txt}</span><button type="button">${t.btn}</button>`;
        li.querySelector('button').addEventListener('click', t.fn);
        return li;
    }));
}

function ponerNumero(id, n) {
    document.querySelectorAll(`#main-nav a[href="#${id}"], .v3-tabbar a[href="#${id}"]`).forEach(el => {
        let b = el.querySelector('.v3-num-menu');
        if (!n) { b?.remove(); return; }
        if (!b) { b = document.createElement('span'); b.className = 'v3-num-menu'; el.append(b); }
        b.textContent = n > 99 ? '99+' : n;
    });
}

async function cargarPendientes() {
    if (Date.now() - ultimaCarga < 2 * 60 * 1000) return;
    ultimaCarga = Date.now();
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const hace = (dias) => { const d = new Date(); d.setDate(d.getDate() - dias); return d; };

    const tareas = [
        // Órdenes pagadas o en preparación (un conteo: casi no consume lecturas)
        getCountFromServer(query(collection(db, 'ordenes'), where('estado', 'in', ['pagado', 'en_preparacion'])))
            .then(s => { pendientes.ordenes = s.data().count; }),
        // Misma regla que la bandeja de Reviews, acotada al último mes
        getDocs(query(collection(db, 'google_reviews'), where('fecha', '>=', hace(30).toISOString().slice(0, 10))))
            .then(s => {
                pendientes.reviews = s.docs.map(d => d.data())
                    .filter(r => !r.respondida && (r.borrador || r.rating <= 2)).length;
            }),
        // Misma regla que "Carritos pendientes de recordatorio", últimas 2 semanas
        getDocs(query(collection(db, 'carritos_guardados'), where('actualizado', '>=', Timestamp.fromDate(hace(14)))))
            .then(s => {
                pendientes.carritos = s.docs.map(d => d.data()).filter(c => {
                    const act = c.actualizado?.toDate?.();
                    return (c.items || []).length > 0 && act && c.emailEnviadoPara !== act.getTime();
                }).length;
            }),
        // Ventas de hoy (solo las órdenes de hoy)
        getDocs(query(collection(db, 'ordenes'), where('timestamp', '>=', Timestamp.fromDate(hoy))))
            .then(s => {
                const ok = s.docs.map(d => d.data()).filter(o => !['cancelado', 'pendiente_pago', 'pendiente_devolucion'].includes(o.estado));
                const el = $('#v3-ventas-hoy');
                if (el) el.textContent = pesos.format(ok.reduce((t, o) => t + (Number(o.total) || 0), 0));
                const tr = $('#v3-ventas-hoy-trend');
                if (tr) tr.textContent = `${ok.length} ${ok.length === 1 ? 'orden' : 'órdenes'}`;
            }),
        getCountFromServer(query(collection(db, 'clientes'), where('creado', '>=', Timestamp.fromDate(hace(7)))))
            .then(s => { const el = $('#v3-socios-nuevos'); if (el) el.textContent = s.data().count; }),
    ];
    const r = await Promise.allSettled(tareas);
    r.filter(x => x.status === 'rejected').forEach(x => console.warn('[v3] pendientes', x.reason));
    Object.keys(pendientes).forEach(k => { if (pendientes[k] === null) pendientes[k] = 0; });
    ponerNumero('tienda-ordenes', pendientes.ordenes);
    ponerNumero('reviews', pendientes.reviews);
    ponerNumero('tienda-carrito-abandonado', pendientes.carritos);
    pintarTareas();
}

// Pedí y retirá: pedidos abiertos (recibidos o listos) de hoy en adelante, EN VIVO porque
// son para dentro de un rato. Son pocos documentos; los simulados no cuentan.
let escuchandoRetiros = false;
function escucharRetiros() {
    if (escuchandoRetiros) return;
    escuchandoRetiros = true;
    onSnapshot(query(collection(db, 'pedidos_retiro'), where('estado', 'in', ['recibido', 'listo'])), (snap) => {
        const d = new Date();
        const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        pendientes.retiros = snap.docs.map(x => x.data()).filter(p => !p.simulado && (p.retiro?.fecha || '') >= hoy).length;
        ponerNumero('retiros', pendientes.retiros);
        pintarTareas();
    }, (e) => { escuchandoRetiros = false; console.warn('[v3] retiros', e.message); });
}

// Espera a que el panel verifique la sesión antes de leer datos
function cuandoHayaSesion(fn) {
    const t0 = Date.now();
    const intentar = () => {
        const loader = document.getElementById('loader-global');
        const listo = window.auth?.currentUser && (!loader || loader.style.display === 'none');
        if (listo) return fn();
        if (Date.now() - t0 < 60000) setTimeout(intentar, 400);
    };
    intentar();
}

/* ══ 5. Tarjeta de sellos ═════════════════════════════════════════════ */
function tarjetaHTML(nombre, n, extra) {
    const puntos = Array.from({ length: 8 }, (_, i) => {
        const lleno = i < n;
        const ultimo = i === 7;
        const nuevo = extra.nuevo && i === n - 1;
        return `<span class="v3-p${lleno ? ' lleno' : ''}${ultimo ? ' premio' : ''}${nuevo ? ' nuevo' : ''}">${ultimo ? svg('regalo') : lleno ? svg('check') : ''}</span>`;
    }).join('');
    const nota = extra.regalo ? 'Café de regalo entregado. Arranca una tarjeta nueva.'
        : n >= 8 ? 'Tarjeta completa: el próximo café es gratis.'
        : `Le ${8 - n === 1 ? 'falta 1 sello' : `faltan ${8 - n} sellos`} para el café de regalo.`;
    return `<div class="v3-tarjeta-cab"><strong>${esc(nombre || 'Socio')}</strong><span>${Math.min(n, 8)} de 8</span></div>
        <div class="v3-puntos">${puntos}</div><p>${nota}</p>`;
}

function armarTarjetas() {
    const res = document.getElementById('resultado-puntos');
    if (res) {
        const card = document.createElement('div');
        card.className = 'v3-tarjeta';
        card.hidden = true;
        res.after(card);
        const actualizar = () => {
            const txt = res.textContent || '';
            const visible = res.style.display !== 'none' && res.classList.contains('success');
            let n = null, regalo = false;
            const m = txt.match(/Lleva (\d+) de 8/);
            if (m) n = Number(m[1]);
            else if (/Sello 8\/8/.test(txt)) n = 8;
            else if (/INVITACI/.test(txt)) { regalo = true; n = /arranca con 1 de 8/.test(txt) ? 1 : 0; }
            if (n !== null && /Promo Instagram aplicada/.test(txt)) n = Math.min(n + 1, 8);
            if (!visible || n === null) { card.hidden = true; return; }
            const nombre = ($('#cliente-search')?.value || '').split('·')[0].trim();
            const clave = `${nombre}|${n}|${regalo}`;
            if (card.dataset.clave === clave && !card.hidden) return;
            card.dataset.clave = clave;
            card.innerHTML = tarjetaHTML(nombre, n, { nuevo: !regalo, regalo });
            card.hidden = false;
        };
        new MutationObserver(actualizar).observe(res, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    }

    const qv = document.getElementById('quick-view-content');
    if (qv) {
        new MutationObserver(() => {
            if (qv.querySelector('.v3-tarjeta')) return;
            const items = [...qv.querySelectorAll('.client-info-item')];
            const val = (et) => items.find(i => i.querySelector('span')?.textContent === et)?.querySelector('strong')?.textContent || '';
            const m = val('Sellos').match(/(\d+)\s*\/\s*8/);
            if (!m) return;
            const card = document.createElement('div');
            card.className = 'v3-tarjeta';
            card.innerHTML = tarjetaHTML(val('Nombre'), Number(m[1]), {});
            qv.prepend(card);
        }).observe(qv, { childList: true });
    }
}

/* ══ 5b. Botón para limpiar la búsqueda de Sumar sello ════════════════ */
function armarLimpiar() {
    const input = document.getElementById('cliente-search');
    if (!input) return;
    // El input se envuelve (no se reemplaza): conserva el autocompletado del panel
    const caja = document.createElement('span');
    caja.className = 'v3-campo';
    input.before(caja);
    caja.append(input);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'v3-limpiar';
    btn.setAttribute('aria-label', 'Limpiar búsqueda');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    caja.append(btn);

    const mostrar = () => { btn.hidden = !input.value; };
    const limpiar = () => {
        input.value = '';
        // El panel, al recibir "input" vacío, borra el DNI elegido y cierra la lista
        input.dispatchEvent(new Event('input', { bubbles: true }));
        ['resultado-puntos', 'quick-view'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });
        mostrar();
        input.focus();
    };
    btn.addEventListener('mousedown', (e) => e.preventDefault()); // que el campo no pierda el foco
    btn.addEventListener('click', limpiar);
    input.addEventListener('input', mostrar);
    input.addEventListener('keydown', (e) => {
        const lista = document.getElementById('autocomplete-dropdown');
        if (e.key === 'Escape' && input.value && (!lista || lista.style.display === 'none')) limpiar();
    });
    // El panel completa el campo por código al elegir un socio (eso no dispara "input")
    setInterval(mostrar, 400);
    mostrar();
}

/* ══ 6. Barra inferior en el celular ══════════════════════════════════ */
function armarBarraCelular() {
    const barra = document.createElement('nav');
    barra.className = 'v3-tabbar';
    barra.setAttribute('aria-label', 'Accesos rápidos');
    barra.innerHTML = `
        <a href="#dashboard">${svg('home')}<span>Inicio</span></a>
        <a href="#clientes">${svg('users')}<span>Socios</span></a>
        <a href="#puntos" class="v3-tab-sello" aria-label="Sumar sello">${svg('sello')}<span>Sumar</span></a>
        <a href="#tienda-ordenes">${svg('box')}<span>Órdenes</span></a>
        <button type="button">${svg('menu')}<span>Más</span></button>`;
    barra.addEventListener('click', (e) => {
        const a = e.target.closest('a');
        if (a) { e.preventDefault(); ir(a.getAttribute('href').slice(1)); return; }
        if (e.target.closest('button')) window._toggleDrawer?.(true);
    });
    document.body.append(barra);
}

/* ══ Arranque ═════════════════════════════════════════════════════════ */
const pasos = [armarMenu, armarPestanas, armarBuscador, armarInicio, armarTarjetas, armarLimpiar, armarBarraCelular];
pasos.forEach(p => { try { p(); } catch (e) { console.warn('[v3]', p.name, e); } });

document.querySelectorAll('.section-content').forEach(s =>
    new MutationObserver(() => {
        if (!s.classList.contains('active')) return;
        marcarActivo();
        if (s.id === 'dashboard') cuandoHayaSesion(cargarPendientes);
    }).observe(s, { attributes: true, attributeFilter: ['class'] }));
marcarActivo();
cuandoHayaSesion(cargarPendientes);
cuandoHayaSesion(escucharRetiros);
setInterval(() => { if (document.visibilityState === 'visible') cuandoHayaSesion(cargarPendientes); }, 5 * 60 * 1000);
