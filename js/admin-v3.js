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
 *  7. Flotante de pendientes (retiros + tienda), arrastrable y con sonido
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
    campana: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    campanaOff: '<path d="M8.7 3a6 6 0 0 1 9.3 5c0 2.4.4 4.2 1 5.6M6 8c0 7-3 9-3 9h13"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20"/>',
    menos: '<path d="M5 12h14"/>',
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

// Órdenes de la tienda pagadas o en preparación (un conteo: casi no consume lecturas)
async function contarOrdenes() {
    // El menú cuenta pagadas + en preparación; el flotante solo las pagadas que nadie tomó todavía
    const [s, nuevas] = await Promise.all([
        getCountFromServer(query(collection(db, 'ordenes'), where('estado', 'in', ['pagado', 'en_preparacion']))),
        getCountFromServer(query(collection(db, 'ordenes'), where('estado', '==', 'pagado'))),
    ]);
    pendientes.ordenes = s.data().count;
    flot.ordenes = nuevas.data().count;
    ponerNumero('tienda-ordenes', pendientes.ordenes);
    pintarTareas();
    pintarFlotante();
}

async function cargarPendientes() {
    if (Date.now() - ultimaCarga < 2 * 60 * 1000) return;
    ultimaCarga = Date.now();
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const hace = (dias) => { const d = new Date(); d.setDate(d.getDate() - dias); return d; };

    const tareas = [
        contarOrdenes(),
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
    pintarFlotante();
    ponerNumero('reviews', pendientes.reviews);
    ponerNumero('tienda-carrito-abandonado', pendientes.carritos);
    pintarTareas();
}

// Pedí y retirá: pedidos abiertos (recibidos o listos) de hoy en adelante, EN VIVO porque
// son para dentro de un rato. Son pocos documentos; los simulados no cuentan.
const fechaLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
let escuchandoRetiros = false;
function escucharRetiros() {
    if (escuchandoRetiros) return;
    escuchandoRetiros = true;
    let primera = true;
    onSnapshot(query(collection(db, 'pedidos_retiro'), where('estado', 'in', ['recibido', 'listo'])), (snap) => {
        const hoy = fechaLocal();
        const cuenta = (p) => !p.simulado && (p.retiro?.fecha || '') >= hoy;
        flot.retiros = snap.docs.map(x => x.data()).filter(cuenta).map(p => ({
            estado: p.estado, fecha: p.retiro.fecha, hora: p.retiro.hora || '',
            ts: p.retiro.ts?.toMillis?.() ?? Date.parse(`${p.retiro.fecha}T${p.retiro.hora || '00:00'}:00-03:00`),
        }));
        if (!primera && snap.docChanges().some(c => c.type === 'added' && c.doc.data().estado === 'recibido' && cuenta(c.doc.data()))) sonar();
        primera = false;
        pendientes.retiros = flot.retiros.length;
        ponerNumero('retiros', pendientes.retiros);
        pintarTareas();
        pintarFlotante();
    }, (e) => { escuchandoRetiros = false; console.warn('[v3] retiros', e.message); });
}

// ¿La orden ya es un pedido en firme? Misma idea que la comandera (print-service/ticket.js):
// pagada, o en efectivo/transferencia apenas tiene número (todavía sin cobrar).
const ordenEntro = (o) => o.estado === 'pagado' ||
    (['efectivo', 'transferencia'].includes(o.metodoPago) && !!o.orderNumber
        && ['pendiente_pago', 'transferencia', 'recibido'].includes(o.estado));

// Tienda: escucha solo las órdenes de HOY (pocas lecturas). Cuando entra una suena (una
// sola vez por orden) y se recuenta lo pendiente, sin esperar a la recarga de cada 5 min.
let escuchandoOrdenes = false;
function escucharOrdenesHoy() {
    if (escuchandoOrdenes) return;
    escuchandoOrdenes = true;
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const avisadas = new Set();
    let primera = true;
    onSnapshot(query(collection(db, 'ordenes'), where('timestamp', '>=', Timestamp.fromDate(hoy))), (snap) => {
        let nueva = false;
        snap.docChanges().forEach(c => {
            if (c.type === 'removed' || avisadas.has(c.doc.id) || !ordenEntro(c.doc.data())) return;
            avisadas.add(c.doc.id);
            nueva = true;
        });
        if (!primera) {
            if (nueva) sonar();
            contarOrdenes().catch(e => console.warn('[v3] órdenes', e.message));
        }
        primera = false;
    }, (e) => { escuchandoOrdenes = false; console.warn('[v3] órdenes de hoy', e.message); });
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

/* ══ 7. Flotante de pendientes ════════════════════════════════════════ */
// Pastilla fija que se ve en todas las secciones mientras haya retiros abiertos u
// órdenes de la tienda pagadas que nadie empezó (las "en preparación" ya no cuentan). Se arrastra (recuerda dónde quedó), se achica
// a un círculo con el número y suena cuando entra un pedido (se puede silenciar).
const flot = { el: null, retiros: [], ordenes: 0, plegado: leer('v3-flot-plegado') === '1', mudo: leer('v3-flot-mudo') === '1' };
const ALERTA_MIN = 10;   // minutos antes del retiro en que se pone en alerta

// El navegador solo deja sonar después de un toque o tecla en la página
let audioCtx = null;
function prepararAudio() {
    try {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            audioCtx.onstatechange = pintarControlesSonido;
        }
        if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch { /* sin audio */ }
}
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, prepararAudio, { passive: true }));

// Campanitas de "entró un pedido": una melodía corta repetida, unos 7 segundos en total
const MELODIA = [[783.99, 0], [1046.5, .2], [1318.51, .4], [1567.98, .6], [1318.51, .95], [1567.98, 1.15]];   // [Hz, segundo]
const VUELTAS = 3, CADA_VUELTA = 2.4;
let sonando = null;   // volumen general de lo que está sonando, para poder cortarlo

function callar() {
    if (!sonando) return;
    const t = audioCtx.currentTime;
    sonando.gain.setTargetAtTime(0, t, .03);
    sonando = null;
}

function sonar() {
    if (flot.mudo || !audioCtx || audioCtx.state !== 'running') return;
    callar();   // si entran dos juntos, arranca de nuevo en vez de encimarse
    const general = audioCtx.createGain(), limite = audioCtx.createDynamicsCompressor();
    general.gain.value = .9;
    general.connect(limite).connect(audioCtx.destination);
    sonando = general;
    const t0 = audioCtx.currentTime + .03;
    let ultima;
    for (let v = 0; v < VUELTAS; v++) {
        MELODIA.forEach(([frec, desde]) => {
            // Fundamental + dos armónicos que se apagan antes: suena a campana
            [[1, .4, 1.5], [2, .14, .8], [3, .06, .4]].forEach(([armonico, volumen, dura]) => {
                const t = t0 + v * CADA_VUELTA + desde;
                const osc = audioCtx.createOscillator(), vol = audioCtx.createGain();
                osc.type = 'sine'; osc.frequency.value = frec * armonico;
                vol.gain.setValueAtTime(.0001, t);
                vol.gain.exponentialRampToValueAtTime(volumen, t + .015);
                vol.gain.exponentialRampToValueAtTime(.0001, t + dura);
                osc.connect(vol).connect(general);
                osc.start(t); osc.stop(t + dura + .02);
                if (armonico === 1) ultima = osc;
            });
        });
    }
    ultima.onended = () => { general.disconnect(); limite.disconnect(); if (sonando === general) sonando = null; };
}

function alternarMudo() {
    flot.mudo = !flot.mudo;
    guardar('v3-flot-mudo', flot.mudo ? '1' : '0');
    callar();
    pintarFlotante();
    pintarControlesSonido();
    if (!flot.mudo) probarSonido();   // se escucha cómo suena al prenderlo
}

async function probarSonido() {
    prepararAudio();
    try { await audioCtx?.resume(); } catch { /* queda "Tocá para activar" */ }
    sonar();
    pintarControlesSonido();
}

// Control siempre visible en Órdenes y en Pedidos: dice si va a sonar y lo prende o apaga.
// "bloqueado" = el navegador todavía no deja sonar porque nadie tocó la página.
const SONIDO = {
    activo: ['campana', 'Sonido activado', 'Suena cuando entra un pedido. Tocá para silenciar'],
    mudo: ['campanaOff', 'Sonido silenciado', 'Los pedidos nuevos no suenan. Tocá para activar'],
    bloqueado: ['campanaOff', 'Tocá para activar el sonido', 'El navegador no deja sonar hasta que toques la página'],
};
const estadoSonido = () => flot.mudo ? 'mudo' : audioCtx?.state === 'running' ? 'activo' : 'bloqueado';

function pintarControlesSonido() {
    const estado = estadoSonido(), [ico, txt, ayuda] = SONIDO[estado];
    document.querySelectorAll('.v3-sonido').forEach(b => {
        if (b.dataset.estado === estado) return;
        b.dataset.estado = estado;
        b.innerHTML = `${svg(ico)}<span>${txt}</span>`;
        b.title = ayuda;
    });
}

function armarControlesSonido() {
    const crear = () => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'v3-sonido';
        // El toque mismo desbloquea el audio antes del click: se recuerda cómo estaba
        let antes = null;
        ['pointerdown', 'keydown'].forEach(ev => b.addEventListener(ev, () => { antes = estadoSonido(); }));
        b.addEventListener('click', () => {
            const estado = antes || estadoSonido();
            antes = null;
            if (estado === 'bloqueado') probarSonido(); else alternarMudo();
        });
        return b;
    };
    $('#tienda-ordenes .ord-head-acc')?.prepend(crear());
    $('#retiros .rt-cab .rt-link')?.before(crear());
    pintarControlesSonido();
}

function textoFalta(min) {
    if (min < 0) return `hace ${-min} min · atrasado`;
    if (min === 0) return 'ahora';
    if (min < 60) return `en ${min} min`;
    return `en ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

function pintarFlotante() {
    const el = flot.el;
    if (!el) return;
    const ordenes = flot.ordenes;   // órdenes pagadas sin empezar
    const total = flot.retiros.length + ordenes;
    el.hidden = !total;
    if (!total) return;

    const porPreparar = flot.retiros.filter(p => p.estado === 'recibido').sort((a, b) => a.ts - b.ts);
    const listos = flot.retiros.length - porPreparar.length;
    const prox = porPreparar[0];
    const min = prox ? Math.round((prox.ts - Date.now()) / 60000) : null;
    el.classList.toggle('alerta', prox != null && min < ALERTA_MIN && min >= 0);
    el.classList.toggle('tarde', prox != null && min < 0);
    el.classList.toggle('plegado', flot.plegado);

    const filas = [];
    if (prox) {
        const dia = prox.fecha === fechaLocal() ? '' : `${prox.fecha.slice(8)}/${prox.fecha.slice(5, 7)} `;
        filas.push(`<button type="button" class="v3-flot-fila" data-ir="retiros">
            <span class="v3-flot-lbl">Próximo retiro</span>
            <span class="v3-flot-val">${esc(dia + prox.hora)}<small>${textoFalta(min)}</small></span>
            <span class="v3-flot-sub">${porPreparar.length} por preparar${listos ? ` · ${listos} ${listos === 1 ? 'listo' : 'listos'}` : ''}</span>
        </button>`);
    } else if (listos) {
        filas.push(`<button type="button" class="v3-flot-fila" data-ir="retiros">
            <span class="v3-flot-lbl">Pedí y retirá</span>
            <span class="v3-flot-val">${listos}<small>${listos === 1 ? 'listo' : 'listos'}</small></span>
            <span class="v3-flot-sub">${listos === 1 ? 'Esperando que lo retiren' : 'Esperando que los retiren'}</span>
        </button>`);
    }
    if (ordenes) {
        filas.push(`<button type="button" class="v3-flot-fila" data-ir="tienda-ordenes">
            <span class="v3-flot-lbl">Tienda online</span>
            <span class="v3-flot-val">${ordenes}<small>${ordenes === 1 ? 'orden nueva' : 'órdenes nuevas'}</small></span>
            <span class="v3-flot-sub">${ordenes === 1 ? 'Pagada, sin empezar' : 'Pagadas, sin empezar'}</span>
        </button>`);
    }
    $('.v3-flot-cuerpo', el).innerHTML = filas.join('');

    const bola = $('.v3-flot-bola', el);
    bola.textContent = total > 99 ? '99+' : total;
    bola.setAttribute('aria-label', `${total} ${total === 1 ? 'pendiente' : 'pendientes'}. Abrir`);
    const mudo = $('[data-flot="mudo"]', el);
    mudo.innerHTML = svg(flot.mudo ? 'campanaOff' : 'campana');
    mudo.setAttribute('aria-label', flot.mudo ? 'Activar el sonido de pedidos nuevos' : 'Silenciar el sonido de pedidos nuevos');
    mudo.title = flot.mudo ? 'Sonido apagado' : 'Sonido prendido';
    mudo.setAttribute('aria-pressed', String(flot.mudo));
    ubicarFlotante();
}

// Posición guardada (esquina superior izquierda), siempre dentro de la pantalla
function ubicarFlotante(pos) {
    const el = flot.el;
    if (!el || el.hidden) return;
    if (!pos) { try { pos = JSON.parse(leer('v3-flot-pos') || 'null'); } catch { pos = null; } }
    if (!pos) { el.style.left = el.style.top = ''; return; }   // sin mover: esquina por defecto (CSS)
    const x = Math.max(8, Math.min(pos.x, innerWidth - el.offsetWidth - 8));
    const y = Math.max(8, Math.min(pos.y, innerHeight - el.offsetHeight - 8));
    el.style.left = `${x}px`; el.style.top = `${y}px`;
    el.style.right = el.style.bottom = 'auto';
}

function armarFlotante() {
    const el = document.createElement('section');
    el.className = 'v3-flot'; el.hidden = true;
    el.setAttribute('aria-label', 'Pendientes de pedidos');
    el.innerHTML = `
        <div class="v3-flot-cab">
            <span class="v3-flot-asa" aria-hidden="true"></span>
            <button type="button" class="v3-flot-btn" data-flot="mudo"></button>
            <button type="button" class="v3-flot-btn" data-flot="plegar" aria-label="Achicar" title="Achicar">${svg('menos')}</button>
        </div>
        <div class="v3-flot-cuerpo"></div>
        <button type="button" class="v3-flot-bola" data-flot="plegar"></button>`;
    document.body.append(el);
    flot.el = el;

    // Arrastrar desde cualquier parte; si casi no se movió, cuenta como toque normal
    let inicio = null, arrastrando = false, recienArrastrado = false;
    el.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        const r = el.getBoundingClientRect();
        inicio = { x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    });
    el.addEventListener('pointermove', (e) => {
        if (!inicio || e.pointerId !== inicio.id) return;
        if (!arrastrando) {
            if (Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y) < 6) return;
            arrastrando = true;
            try { el.setPointerCapture(inicio.id); } catch { /* puntero ya suelto */ }
            el.classList.add('arrastrando');
        }
        ubicarFlotante({ x: e.clientX - inicio.dx, y: e.clientY - inicio.dy });
    });
    const soltar = () => {
        if (arrastrando) {
            guardar('v3-flot-pos', JSON.stringify({ x: parseFloat(el.style.left), y: parseFloat(el.style.top) }));
            el.classList.remove('arrastrando');
            recienArrastrado = true;
            setTimeout(() => { recienArrastrado = false; }, 0);
        }
        inicio = null; arrastrando = false;
    };
    el.addEventListener('pointerup', soltar);
    el.addEventListener('pointercancel', soltar);

    el.addEventListener('click', (e) => {
        if (recienArrastrado) { e.preventDefault(); e.stopPropagation(); return; }
        const b = e.target.closest('button');
        if (!b) return;
        callar();   // tocar el flotante corta el sonido: ya lo vieron
        if (b.dataset.ir) return ir(b.dataset.ir);
        if (b.dataset.flot === 'plegar') {
            flot.plegado = !flot.plegado;
            guardar('v3-flot-plegado', flot.plegado ? '1' : '0');
            pintarFlotante();
            (flot.plegado ? $('.v3-flot-bola', el) : $('[data-flot="plegar"]', el)).focus();
        }
        if (b.dataset.flot === 'mudo') {
            alternarMudo();
        }
    }, true);

    addEventListener('resize', () => ubicarFlotante());
    setInterval(pintarFlotante, 30000);   // los minutos que faltan
}

/* ══ Arranque ═════════════════════════════════════════════════════════ */
const pasos = [armarMenu, armarPestanas, armarBuscador, armarInicio, armarTarjetas, armarLimpiar, armarBarraCelular, armarFlotante, armarControlesSonido];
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
cuandoHayaSesion(escucharOrdenesHoy);
setInterval(() => { if (document.visibilityState === 'visible') cuandoHayaSesion(cargarPendientes); }, 5 * 60 * 1000);
