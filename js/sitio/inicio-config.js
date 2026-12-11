// Inicio del sitio (corcegacafe.com.ar): botones, aviso y horario.
// Se guarda en Firestore en config/inicio (lectura pública, escribe el admin).
// Lo usan index.html (el inicio del sitio) y js/sitio/admin-inicio.js (el panel).

export const ESTILOS = [
    ['destacado', 'Destacado'],
    ['normal', 'Normal'],
    ['oscuro', 'Oscuro'],
    ['contorno', 'Contorno'],
    ['texto', 'Link simple'],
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
    ['/muypronto', 'Pedí y retirá (muy pronto)'],
    ['/pediyretira', 'Pedí y retirá'],
    ['/registro', 'Registro al club'],
    ['/consulta-cliente', 'Tarjeta de sellos'],
    ['/tienda', 'Tienda'],
    ['https://www.instagram.com/corcegacafe', 'Instagram'],
];

// Íconos de línea (mismo estilo que el admin). Se guarda la clave.
export const ICONOS = [
    ['carta', 'Carta', '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>'],
    ['cafe', 'Café', '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><path d="M6 2v2M10 2v2M14 2v2"/>'],
    ['bolsa', 'Bolsa', '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>'],
    ['tarjeta', 'Tarjeta de sellos', '<rect x="2" y="5" width="20" height="14" rx="2.5"/><circle cx="7" cy="10" r="1.3" fill="currentColor"/><circle cx="12" cy="10" r="1.3" fill="currentColor"/><circle cx="17" cy="10" r="1.3"/><circle cx="7" cy="14.5" r="1.3"/><circle cx="12" cy="14.5" r="1.3"/><circle cx="17" cy="14.5" r="1.3"/>'],
    ['tienda', 'Tienda', '<path d="M3 9.5 4.5 4h15L21 9.5"/><path d="M3 9.5a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8M10 20v-5h4v5"/>'],
    ['torta', 'Torta', '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1M2 21h20M7 8v3M12 8v3M17 8v3M7 4h.01M12 4h.01M17 4h.01"/>'],
    ['instagram', 'Instagram', '<rect x="2.5" y="2.5" width="19" height="19" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>'],
    ['regalo', 'Regalo', '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>'],
    ['estrella', 'Estrella', '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>'],
    ['corazon', 'Corazón', '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>'],
    ['ubicacion', 'Ubicación', '<path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>'],
    ['chat', 'Mensaje', '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>'],
    ['calendario', 'Fecha', '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'],
];
// Los primeros botones se guardaron con emojis: se pasan al ícono equivalente
const DE_EMOJI = { '🍽️': 'carta', '☕': 'cafe', '🛍️': 'bolsa', '🎟️': 'tarjeta', '🧁': 'torta', '🥐': 'torta', '📸': 'instagram', '🎁': 'regalo', '⭐': 'estrella', '🎉': 'estrella', '📍': 'ubicacion', '💬': 'chat' };

/** SVG del ícono (o '' si no tiene). */
export function iconoSVG(clave, clase = '') {
    const ic = ICONOS.find(([k]) => k === clave);
    return ic ? `<svg${clase ? ` class="${clase}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic[2]}</svg>` : '';
}
const iconoValido = (v) => (ICONOS.some(([k]) => k === v) ? v : DE_EMOJI[v] || '');

export const DIAS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [0, 'Dom']];

// Lo que se ve si config/inicio todavía no existe (los botones del index actual)
export const INICIO_DEFAULT = {
    aviso: { visible: false, texto: '', url: '' },
    // Fondo con dibujos (el del index de siempre) detrás de los botones
    fondoDibujos: true,
    fondoOpacidad: 0.75,   // 0.1 (casi invisible) a 1 (a pleno)
    // Segundo cartel al lado del estado del café (siempre con punto verde)
    extraEstado: { visible: true, texto: 'Tienda online 24 hs', url: '/tienda' },
    // Globito flotante con los datos del WiFi (abre un cartel con red, clave, copiar y QR)
    wifi: { visible: true, texto: 'WiFi', red: 'Corcega Rebeldia Cafetera2.4Ghz', clave: 'corcega309' },
    horario: {
        dias: [2, 3, 4, 5, 6, 0], abre: '08:00', cierra: '20:00',
        // {cierra} → "20 hs"; {abre} → "mañana 8 hs" / "el martes 8 hs"
        textoAbierto: 'Café abierto hasta las {cierra}',
        textoCerrado: 'Café cerrado · abre {abre}',
    },
    botones: [
        { id: 'carta', texto: 'Ver la carta', detalle: 'Con fotos de cada plato', url: '/carta', icono: 'carta',
          visible: true, estilo: 'destacado', etiqueta: { texto: 'Nuevo', color: 'amarillo', latido: true } },
        { id: 'pediyretira', texto: 'Pedí y retirá', detalle: 'Pedilo desde acá y pasá a buscarlo', url: '/muypronto', icono: 'bolsa',
          visible: false, estilo: 'normal', etiqueta: { texto: 'Pronto', color: 'coral', latido: false } },
        { id: 'registro', texto: 'Registrate y sumá cafecitos', detalle: 'Cada café suma en el Club Córcega', url: '/registro', icono: 'cafe',
          visible: true, estilo: 'normal', etiqueta: { texto: '', color: 'amarillo', latido: false } },
        { id: 'tarjeta', texto: 'Tu tarjeta Corceguera', detalle: 'Mirá cuántos sellos tenés', url: '/consulta-cliente', icono: 'tarjeta',
          visible: true, estilo: 'normal', etiqueta: { texto: '', color: 'amarillo', latido: false } },
        { id: 'tienda', texto: 'Tienda Córcega', detalle: 'Tortas, café y merch para llevar', url: '/tienda', icono: 'tienda',
          visible: true, estilo: 'normal', etiqueta: { texto: '', color: 'amarillo', latido: false } },
        { id: 'instagram', texto: 'Seguinos en Instagram', detalle: '@corcegacafe', url: 'https://www.instagram.com/corcegacafe', icono: 'instagram',
          visible: true, estilo: 'texto', nuevaPestana: true, etiqueta: { texto: '', color: 'amarillo', latido: false } },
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
        fondoDibujos: d.fondoDibujos !== false,
        fondoOpacidad: Number.isFinite(Number(d.fondoOpacidad)) && d.fondoOpacidad !== null && d.fondoOpacidad !== ''
            ? Math.round(Math.min(1, Math.max(0.1, Number(d.fondoOpacidad))) * 100) / 100 : base.fondoOpacidad,
        wifi: {
            visible: d.wifi ? d.wifi.visible === true : base.wifi.visible,
            texto: texto(d.wifi ? d.wifi.texto : base.wifi.texto, 24) || base.wifi.texto,
            red: texto(d.wifi ? d.wifi.red : base.wifi.red, 64),
            clave: texto(d.wifi ? d.wifi.clave : base.wifi.clave, 64),
        },
        extraEstado: {
            visible: d.extraEstado ? d.extraEstado.visible === true : base.extraEstado.visible,
            texto: texto(d.extraEstado ? d.extraEstado.texto : base.extraEstado.texto, 40),
            url: urlSegura(d.extraEstado ? d.extraEstado.url : base.extraEstado.url),
        },
        horario: {
            dias: Array.isArray(h.dias) ? h.dias.filter(n => Number.isInteger(n) && n >= 0 && n <= 6) : [...base.horario.dias],
            abre: esHora(h.abre) ? h.abre : base.horario.abre,
            cierra: esHora(h.cierra) ? h.cierra : base.horario.cierra,
            textoAbierto: texto(h.textoAbierto, 50) || base.horario.textoAbierto,
            textoCerrado: texto(h.textoCerrado, 50) || base.horario.textoCerrado,
        },
        botones: botones.slice(0, 20).map(b => ({
            id: texto(b.id, 20) || nuevoId(),
            texto: texto(b.texto, 60),
            detalle: texto(b.detalle, 90),
            url: texto(b.url, 300),
            icono: iconoValido(String(b.icono ?? '').trim()),
            visible: b.visible !== false,
            // Instagram arrancó como "contorno"; ahora va como link simple
            estilo: b.id === 'instagram' && b.estilo === 'contorno' ? 'texto' : valorDe(ESTILOS, b.estilo, 'normal'),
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

// "20:00" → "20 hs", "19:30" → "19:30 hs"
const hs = (t) => `${t.endsWith(':00') ? String(Number(t.slice(0, 2))) : t} hs`;

/** Estado del café: { abierto, texto } según el horario cargado. */
export function estadoLocal(horario, ahora = ahoraAR()) {
    const { dias, abre, cierra } = horario;
    const tAbierto = horario.textoAbierto || INICIO_DEFAULT.horario.textoAbierto;
    const tCerrado = horario.textoCerrado || INICIO_DEFAULT.horario.textoCerrado;
    const cerrado = (cuando) => ({ abierto: false, texto: tCerrado.replaceAll('{abre}', cuando).replaceAll('{cierra}', hs(cierra)) });
    if (!dias.length) return { abierto: false, texto: 'Café: horario a confirmar' };
    const abreHoy = dias.includes(ahora.dia);
    if (abreHoy && ahora.hhmm >= abre && ahora.hhmm < cierra) {
        return { abierto: true, texto: tAbierto.replaceAll('{cierra}', hs(cierra)).replaceAll('{abre}', hs(abre)) };
    }
    if (abreHoy && ahora.hhmm < abre) return cerrado(`hoy ${hs(abre)}`);
    for (let i = 1; i <= 7; i++) {
        const d = (ahora.dia + i) % 7;
        if (dias.includes(d)) return cerrado(`${i === 1 ? 'mañana' : `el ${NOMBRE_DIA[d]}`} ${hs(abre)}`);
    }
    return cerrado('pronto');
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

/** Texto del QR de WiFi que entienden las cámaras de Android e iPhone ("Conectarse a la red"). */
export function textoQrWifi({ red, clave }) {
    const e = (v) => String(v).replace(/([\\;,:"])/g, '\\$1');
    return clave ? `WIFI:T:WPA;S:${e(red)};P:${e(clave)};;` : `WIFI:T:nopass;S:${e(red)};;`;
}
