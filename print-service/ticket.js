'use strict';

const { norm } = require('./escpos.js');
const { pesos, fechaHoraAR } = require('./formato.js');

const BASE_URL = 'https://corcegacafe.com.ar/seguimiento.html';

function formatFechaHora(ts) {
    const ms = msDe(ts);
    return ms ? fechaHoraAR(ms) : '—';
}

/**
 * Genera el ticket de un pedido.
 * @param {object} pedido  — datos del doc de Firestore
 * @param {string} id      — ID del documento
 * @param {object} b       — builder (EscposBuilder o ConsoleBuilder)
 */
function generarTicket(pedido, id, b) {
    const p   = pedido;
    const uid = p.orderNumber || id.slice(-8).toUpperCase();
    const qrUrl = `${BASE_URL}?id=${id}`;

    // ── CABECERA ──────────────────────────────────────────────────────────────
    b.espacio();
    b.bigBold('Corcega Cafe | TIENDA ONLINE');
    b.espacio();

    // Pago en efectivo / transferencia: se imprime ni bien se hace el pedido,
    // asi que se aclara bien grande como va a pagar el cliente.
    if (p.metodoPago === 'efectivo')      { b.bigBold('EFECTIVO');      b.espacio(); }
    if (p.metodoPago === 'transferencia') { b.bigBold('TRANSFERENCIA'); b.espacio(); }

    // ── FECHA/HORA DEL PEDIDO ────────────────────────────────────────────────
    b.centro(formatFechaHora(p.timestamp));
    b.espacio();

    // ── DATOS DEL CLIENTE ────────────────────────────────────────────────────
    b.boldLeft('Cliente:', norm(p.cliente?.nombre || '—'));
    b.boldLeft('Mail:', p.cliente?.email || '—');
    b.boldLeft('Celular:', p.cliente?.whatsapp || '—');
    if (p.cliente?.dni) {
        b.boldLeft('DNI:', p.cliente.dni);
    }
    b.boldLeft('Entrega:', norm(p.horario || 'A confirmar'));
    if (p.notas) {
        b.boldLeft('Nota:', norm(p.notas));
    }
    b.espacio();

    // ── ITEMS ─────────────────────────────────────────────────────────────────
    b.bold(`Pedido #${uid}`);
    b.linea();

    for (const item of (p.items || [])) {
        const nombre = norm(`${item.qty}x ${item.nombre}`);
        const precio = pesos((item.precio || 0) * (item.qty || 1));
        b.fila(nombre, precio);
        if (item.variantLabel) {
            b.izquierda(`   ${norm(item.variantLabel)}`);
        }
    }

    b.espacio();
    b.fila('Total:', pesos(p.total), true /* bold */);
    b.espacio();

    // ── COMPROBANTE MP ────────────────────────────────────────────────────────
    b.linea();
    b.espacio();
    const mpId = p.mp_payment_id || p.pagoId || null;
    if (mpId) {
        b.bold(`Nro comprobante MP: ${mpId}`);
    } else if (p.metodoPago === 'transferencia') {
        b.izquierda('Pago: Transferencia bancaria');
    } else if (p.metodoPago === 'efectivo') {
        b.izquierda('Pago: Efectivo en local');
    } else {
        b.izquierda('Comprobante MP: pendiente de confirmacion');
    }
    b.espacio();

    // ── QR DE SEGUIMIENTO ────────────────────────────────────────────────────
    b.linea();
    b.espacio();
    b.centro('Seguimiento de tu pedido:');
    b.qr(qrUrl);
    b.espacio();
    b.centro(`#${uid}`);
    b.espacio();

    b.cortar();
}

/**
 * Decide si un pedido hay que imprimirlo ahora.
 * - Pagados: siempre (Mercado Pago confirmado, o cobrado a mano por un admin).
 * - Efectivo / transferencia: apenas se crea (todavia sin pagar), cuando ya tiene numero de orden.
 */
const ESTADOS_SIN_PAGAR = ['pendiente_pago', 'transferencia', 'recibido'];
const ESTADOS_ESCUCHADOS = ['pagado', ...ESTADOS_SIN_PAGAR];
// Un efectivo/transferencia sin pagar más viejo que esto no se imprime solo
// (evita que al instalar salgan de golpe pedidos abandonados de hace semanas).
const MAX_EDAD_SIN_PAGAR_MS = 12 * 60 * 60 * 1000;

function msDe(ts) {
    if (!ts) return null;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (ts._seconds != null) return ts._seconds * 1000;
    if (ts.seconds != null) return ts.seconds * 1000;
    const n = new Date(ts).getTime();
    return Number.isFinite(n) ? n : null;
}

/**
 * Por qué NO se imprime un pedido de la tienda (null = hay que imprimirlo).
 * - reimprimir:true (pedido desde el admin): se imprime de nuevo.
 * - Pagados: siempre (Mercado Pago confirmado, o cobrado a mano por un admin).
 * - Efectivo / transferencia: apenas se crea (todavia sin pagar), cuando ya tiene
 *   numero de orden y si no es de hace más de 12 horas.
 * @param {object} opts { ahoraMs } — sin ahoraMs no se mira la antigüedad
 */
function motivoNoImprimir(p, opts = {}) {
    if (!p) return 'sin datos';
    if (!ESTADOS_ESCUCHADOS.includes(p.estado)) return 'estado ' + p.estado;
    if (p.reimprimir === true) return null;
    if (p.impreso === true) return 'ya impreso';
    if (p.estado === 'pagado') return null;
    if (!['efectivo', 'transferencia'].includes(p.metodoPago)) return 'espera el pago';
    if (!p.orderNumber) return 'sin numero todavia';
    const creado = msDe(p.timestamp);
    if (opts.ahoraMs && creado && opts.ahoraMs - creado > MAX_EDAD_SIN_PAGAR_MS) return 'viejo';
    return null;
}
const debeImprimir = (p, opts) => motivoNoImprimir(p, opts) === null;

module.exports = { generarTicket, debeImprimir, motivoNoImprimir, msDe, ESTADOS_ESCUCHADOS };
