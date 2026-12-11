// Inicio del sitio (corcegacafe.com.ar): botones, aviso y horario.
// Se guarda en Firestore en config/inicio (lectura pública, escribe el admin).
// Lo usan inicio-nuevo.html (la página) y js/sitio/admin-inicio.js (el panel).

export const ESTILOS = [
    ['destacado', 'Destacado'],
    ['normal', 'Normal'],
    ['oscuro', 'Oscuro'],
    ['contorno', 'Contorno'],
];

export const COLORES_ETIQUETA = [
    ['amarillo', 'Amarillo'],
    ['coral', 'Coral'],
    ['verde', 'Verde'],
    ['blanco', 'Blanco'],
];

// Atajos para el campo "Link" del panel
export const LINKS = [
    ['/carta', 'Carta'],
    ['/pediyretira', 'Pedí y retirá'],
    ['/registro', 'Registro al club'],
    ['/consulta-cliente', 'Tarjeta de sellos'],
    ['/tienda', 'Tienda'],
    ['https://www.instagram.com/corcegacafe', 'Instagram'],
];

export const ICONOS = ['☕', '🍽️', '🛍️', '🎟️', '🧁', '🥐', '📸', '🎁', '⭐', '📍', '💬', '🎉'];

export const DIAS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [0, 'Dom']];

// Lo que se ve si config/inicio todavía no existe (los botones del index actual)
export const INICIO_DEFAULT = {
    aviso: { visible: false, texto: '', url: '' },
    horario: { dias: [2, 3, 4, 5, 6, 0], abre: '08:00', cierra: '20:00' },
    botones: [
        { id: 'carta', texto: 'Ver la carta', detalle: 'Con fotos de cada plato', url: '/carta', icono: '🍽️',
          visible: true, estilo: 'destacado', etiqueta: { texto: 'Nuevo', color: 'amarillo', latido: true } },
        { id: 'pediyretira', texto: 'Pedí y retirá', detalle: 'Pedilo desde acá y pasá a buscarlo', url: '/pediyretira', icono: '🛍️',
          visible: false, estilo: 'normal', etiqueta: { texto: 'Pronto', color: 'coral', latido: false } },
        { id: 'registro', texto: 'Registrate y sumá cafecitos', detalle: 'Cada café suma en el Club Córcega', url: '/registro', icono: '☕',
          visible: true, estilo: 'normal', etiqueta: { texto: '', color: 'amarillo', latido: false } },
        { id: 'tarjeta', texto: 'Tu tarjeta Corceguera', detalle: 'Mirá cuántos sellos tenés', url: '/consulta-cliente', icono: '🎟️',
          visible: true, estilo: 'normal', etiqueta: { texto: '', color: 'amarillo', latido: false } },
        { id: 'tienda', texto: 'Tienda Córcega', detalle: 'Tortas, café y merch para llevar', url: '/tienda', icono: '🧁',
          visible: true, estilo: 'normal', etiqueta: { texto: '', color: 'amarillo', latido: false } },
        { id: 'instagram', texto: 'Seguinos en Instagram', detalle: '@corcegacafe', url: 'https://www.instagram.com/corcegacafe', icono: '📸',
          visible: true, estilo: 'contorno', nuevaPestana: true, etiqueta: { texto: '', color: 'amarillo', latido: false } },
    ],
};

const texto = (v, max) => String(v ?? '').trim().slice(0, max);
const valorDe = (lista, v, porDefecto) => (lista.some(([k]) => k === v) ? v : porDefecto);
const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const esHora = (v) => /^\d{2}:\d{2}$/.test(v || '');

/** Link permitido: rutas del sitio, https, mailto, tel o WhatsApp. Si no, ''. */
export function urlSegura(url) {
    const u = String(url ?? '').trim();
    if (/^\/(?!\/)[^\s]*$/.test(u)) return u;                       // /carta, /tienda?cat=1
    if (/^[\w-]+\.html([?#][^\s]*)?$/.test(u)) return u;            // carta.html
    if (/^https:\/\/[^\s]+$/i.test(u)) return u;
    if (/^(mailto|tel):[^\s]+$/i.test(u)) return u;
    return '';
}

export function nuevoId() {
    return 'b' + Math.random().toString(36).slice(2, 8);
}

/** Completa y limpia lo que venga de Firestore (o del panel) para poder mostrarlo. */
export function normalizar(datos) {
    const d = datos || {};
    const base = INICIO_DEFAULT;
    const botones = Array.isArray(d.botones) ? d.botones : structuredClone(base.botones);
    const h = d.horario || {};
    return {
        aviso: {
            visible: d.aviso?.visible === true,
            texto: texto(d.aviso?.texto, 140),
            url: urlSegura(d.aviso?.url),
        },
        horario: {
            dias: Array.isArray(h.dias) ? h.dias.filter(n => Number.isInteger(n) && n >= 0 && n <= 6) : [...base.horario.dias],
            abre: esHora(h.abre) ? h.abre : base.horario.abre,
            cierra: esHora(h.cierra) ? h.cierra : base.horario.cierra,
        },
        botones: botones.slice(0, 20).map(b => ({
            id: texto(b.id, 20) || nuevoId(),
            texto: texto(b.texto, 60),
            detalle: texto(b.detalle, 90),
            url: texto(b.url, 300),
            icono: texto(b.icono, 8),
            visible: b.visible !== false,
            estilo: valorDe(ESTILOS, b.estilo, 'normal'),
            nuevaPestana: b.nuevaPestana === true,
            desde: esFecha(b.desde) ? b.desde : '',
            hasta: esFecha(b.hasta) ? b.hasta : '',
            etiqueta: {
                texto: texto(b.etiqueta?.texto, 16),
                color: valorDe(COLORES_ETIQUETA, b.etiqueta?.color, 'amarillo'),
                latido: b.etiqueta?.latido === true,
            },
        })),
    };
}

// ─── Fecha y hora de Buenos Aires (el sitio se ve desde cualquier lado) ─────
export function ahoraAR(fecha = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(fecha).map(x => [x.type, x.value]));
    const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    return { iso: `${p.year}-${p.month}-${p.day}`, dia, hhmm: `${p.hour}:${p.minute}` };
}

/** Botones que se muestran hoy: prendidos, con texto y link válido, y dentro de sus fechas. */
export function botonesVisibles(cfg, hoy = ahoraAR().iso) {
    return cfg.botones.filter(b => b.visible && b.texto && urlSegura(b.url) &&
        (!b.desde || b.desde <= hoy) && (!b.hasta || b.hasta >= hoy));
}

const NOMBRE_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Estado del local: { abierto, texto } según el horario cargado. */
export function estadoLocal(horario, ahora = ahoraAR()) {
    const { dias, abre, cierra } = horario;
    if (!dias.length) return { abierto: false, texto: 'Horario a confirmar' };
    const abreHoy = dias.includes(ahora.dia);
    if (abreHoy && ahora.hhmm >= abre && ahora.hhmm < cierra) return { abierto: true, texto: `Abierto ahora · hasta las ${cierra}` };
    if (abreHoy && ahora.hhmm < abre) return { abierto: false, texto: `Cerrado · abrimos hoy a las ${abre}` };
    for (let i = 1; i <= 7; i++) {
        const d = (ahora.dia + i) % 7;
        if (dias.includes(d)) return { abierto: false, texto: `Cerrado · abrimos ${i === 1 ? 'mañana' : `el ${NOMBRE_DIA[d]}`} a las ${abre}` };
    }
    return { abierto: false, texto: 'Cerrado' };
}

/** "Mar a dom · 8 a 20 hs" */
export function textoHorario(horario) {
    const orden = [1, 2, 3, 4, 5, 6, 0].filter(d => horario.dias.includes(d));
    if (!orden.length) return 'Horario a confirmar';
    const corto = (d) => DIAS.find(([n]) => n === d)[1].toLowerCase();
    const seguidos = orden.every((d, i) => i === 0 || [1, 2, 3, 4, 5, 6, 0].indexOf(d) === [1, 2, 3, 4, 5, 6, 0].indexOf(orden[i - 1]) + 1);
    const dias = orden.length === 7 ? 'Todos los días'
        : seguidos && orden.length > 2 ? `${corto(orden[0])} a ${corto(orden.at(-1))}` : orden.map(corto).join(', ');
    const h = (t) => (t.endsWith(':00') ? String(Number(t.slice(0, 2))) : t);
    return `${dias.charAt(0).toUpperCase() + dias.slice(1)} · ${h(horario.abre)} a ${h(horario.cierra)} hs`;
}
