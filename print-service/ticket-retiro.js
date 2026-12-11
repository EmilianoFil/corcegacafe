'use strict';

/**
 * ticket-retiro.js — Comanda de "Pedí y retirá" (colección pedidos_retiro).
 *
 * Cuándo se imprime (ver motivoNoImprimirRetiro):
 *  - Pedido en estado "recibido" que todavía no se imprimió.
 *  - Paga al retirar: apenas se crea. Mercado Pago: cuando está pagado
 *    (hoy el pago es simulado y ya viene pagado:true al crearse).
 *  - Simulados: solo si en el admin está prendido "Imprimir los simulados"
 *    (config/retiro.imprimirSimulados), y salen con cartel de NO PREPARAR.
 *  - Si el horario de retiro ya pasó hace más de 1 hora, no se imprime solo.
 *  - reimprimir:true (botón "Reimprimir" del admin): se vuelve a imprimir.
 */

const { msDe } = require('./ticket.js');
const { pesos, fechaHoraAR } = require('./formato.js');

const AR_OFFSET_MS   = 3 * 60 * 60 * 1000;   // Argentina UTC-3 todo el año
const MAX_ATRASO_MS  = 60 * 60 * 1000;
const ESTADOS_RETIRO = ['recibido', 'listo'];  // los que escucha el servicio
const DIAS = ['DOMINGO', 'LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO'];

const hoyAR = (ms) => new Date(ms - AR_OFFSET_MS).toISOString().slice(0, 10);

/** Instante (ms) del retiro: retiro.ts o, si falta, fecha+hora de Argentina */
function retiroMs(p) {
    const ts = msDe(p.retiro?.ts);
    if (ts) return ts;
    const f = p.retiro?.fecha, h = p.retiro?.hora;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f || '') || !/^\d{2}:\d{2}$/.test(h || '')) return null;
    const [y, mo, d] = f.split('-').map(Number);
    const [hh, mi] = h.split(':').map(Number);
    return Date.UTC(y, mo - 1, d, hh, mi) + AR_OFFSET_MS;
}

/** "HOY", "MANANA" o "VIE 12/12" para la fecha del retiro */
function diaRetiro(fecha, ahoraMs) {
    if (!fecha) return '';
    if (fecha === hoyAR(ahoraMs)) return 'HOY';
    if (fecha === hoyAR(ahoraMs + 86400000)) return 'MANANA';
    const [y, mo, d] = fecha.split('-').map(Number);
    return `${DIAS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()].slice(0, 3)} ${d}/${mo}`;
}

function fechaLarga(fecha) {
    if (!fecha) return '';
    const [y, mo, d] = fecha.split('-').map(Number);
    const dia = DIAS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()].toLowerCase();
    return `${dia} ${d}/${mo}`;
}

function horaDe(ts) {
    const ms = msDe(ts);
    return ms ? fechaHoraAR(ms, { anio: false }) : '';
}

/**
 * Por qué NO se imprime (null = hay que imprimirlo).
 * @param {object} opts { imprimirSimulados, ahoraMs }
 */
function motivoNoImprimirRetiro(p, opts = {}) {
    if (!p) return 'sin datos';
    if (!ESTADOS_RETIRO.includes(p.estado)) return 'estado ' + p.estado;
    if (p.simulado && !opts.imprimirSimulados) return 'simulado';
    if (p.reimprimir === true) return null;
    if (p.impreso === true) return 'ya impreso';
    if (p.estado !== 'recibido') return 'estado ' + p.estado;
    if (!(p.metodoPago === 'alRetirar' || p.pagado === true)) return 'espera el pago';
    const t = retiroMs(p);
    if (opts.ahoraMs && t && t < opts.ahoraMs - MAX_ATRASO_MS) return 'viejo';
    return null;
}
const debeImprimirRetiro = (p, opts) => motivoNoImprimirRetiro(p, opts) === null;

/**
 * Arma la comanda.
 * @param {object} p   — doc de pedidos_retiro
 * @param {string} id  — ID del doc
 * @param {object} b   — EscposBuilder o ConsoleBuilder
 */
function generarTicketRetiro(p, id, b, ahoraMs = Date.now()) {
    const numero = p.numero || id.slice(-6).toUpperCase();
    const fecha  = p.retiro?.fecha;
    const hora   = p.retiro?.hora || '';

    b.espacio();
    if (p.simulado) {
        b.grande('SIMULACION');
        b.bigBold('NO PREPARAR - ES UNA PRUEBA');
        b.espacio();
    } else if (p.prueba) {
        b.grande('* PRUEBA *');
        b.espacio();
    }
    if (p.reimprimir === true) { b.bigBold('(REIMPRESION)'); b.espacio(); }

    b.bigBold('Corcega Cafe | PARA RETIRAR');
    b.espacio();
    b.grande(`${diaRetiro(fecha, ahoraMs)} ${hora}`.trim());
    b.centro(`Retira el ${fechaLarga(fecha)} a las ${hora}`);
    b.espacio();

    // ── PAGO ─────────────────────────────────────────────────────────────────
    if (p.metodoPago === 'alRetirar') {
        b.grande(`COBRAR ${pesos(p.total)}`);
        b.centro('Paga al retirar');
    } else if (p.pagoSimulado) {
        b.bigBold('MERCADO PAGO (SIMULADO)');
        b.centro('Pago de prueba: no entro plata');
    } else {
        b.bigBold('PAGADO - MERCADO PAGO');
    }
    b.espacio();

    // ── CLIENTE ──────────────────────────────────────────────────────────────
    b.boldLeft('Cliente:', p.cliente?.nombre || '—');
    if (p.cliente?.whatsapp) b.boldLeft('WhatsApp:', p.cliente.whatsapp);
    if (p.nota) {
        b.espacio();
        b.filaLarga(`NOTA: ${p.nota}`, '', true);
    }
    b.espacio();

    // ── ITEMS ────────────────────────────────────────────────────────────────
    b.bold(`Pedido ${numero}`);
    b.linea();
    for (const item of (p.items || [])) {
        const qty = item.qty || 1;
        b.filaLarga(`${qty} x ${item.nombre || ''}`, pesos((item.precio || 0) * qty), true);
    }
    b.linea();
    b.fila('TOTAL', pesos(p.total), true);
    if (p.mp_payment_id) b.izquierda(`Comprobante MP: ${p.mp_payment_id}`);
    b.espacio();

    const creado = horaDe(p.creado);
    if (creado) b.centro(`Pedido hecho: ${creado}`);
    b.grande(numero);
    b.espacio();
    b.cortar();
}

module.exports = {
    generarTicketRetiro, debeImprimirRetiro, motivoNoImprimirRetiro,
    ESTADOS_RETIRO, retiroMs, diaRetiro,
};
