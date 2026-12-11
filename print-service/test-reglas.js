'use strict';

/**
 * test-reglas.js — Prueba las reglas de "cuándo se imprime" y muestra los tickets.
 * Uso:  node test-reglas.js     (no toca Firestore ni la impresora)
 */

const assert = require('assert');
const { ConsoleBuilder, partirFila } = require('./escpos.js');
const { motivoNoImprimir, generarTicket } = require('./ticket.js');
const { motivoNoImprimirRetiro, generarTicketRetiro, diaRetiro } = require('./ticket-retiro.js');

const AHORA = Date.UTC(2026, 11, 11, 15, 0);   // 11/12/2026 12:00 en Argentina
const hace = (min) => ({ _seconds: Math.floor((AHORA - min * 60000) / 1000) });
let ok = 0;
const caso = (nombre, real, esperado) => { assert.strictEqual(real, esperado, `${nombre}: dio ${real}, esperaba ${esperado}`); ok++; };

// ── Tienda ──
const t = (extra) => motivoNoImprimir({ estado: 'pendiente_pago', metodoPago: 'mercadopago', orderNumber: '0105', timestamp: hace(5), ...extra }, { ahoraMs: AHORA });
caso('MP sin pagar', t({}), 'espera el pago');
caso('MP pagado', t({ estado: 'pagado' }), null);
caso('MP pagado ya impreso', t({ estado: 'pagado', impreso: true }), 'ya impreso');
caso('pagado viejo igual se imprime', t({ estado: 'pagado', timestamp: hace(60 * 24 * 30) }), null);
caso('efectivo recién creado sin número', t({ metodoPago: 'efectivo', orderNumber: undefined }), 'sin numero todavia');
caso('efectivo con número', t({ metodoPago: 'efectivo' }), null);
caso('transferencia con número', t({ metodoPago: 'transferencia', estado: 'transferencia' }), null);
caso('efectivo de hace 2 días', t({ metodoPago: 'efectivo', timestamp: hace(60 * 48) }), 'viejo');
caso('efectivo impreso', t({ metodoPago: 'efectivo', impreso: true }), 'ya impreso');
caso('reimprimir pagado', t({ estado: 'pagado', impreso: true, reimprimir: true }), null);
caso('entregado no se escucha', t({ estado: 'entregado', reimprimir: true }), 'estado entregado');

// ── Retiro ──
const retiro = (minDesdeAhora) => {
    const ms = AHORA + minDesdeAhora * 60000;
    const ar = new Date(ms - 3 * 3600000).toISOString();
    return { fecha: ar.slice(0, 10), hora: ar.slice(11, 16), ts: { _seconds: Math.floor(ms / 1000) } };
};
const r = (extra, opts = {}) => motivoNoImprimirRetiro({
    estado: 'recibido', metodoPago: 'alRetirar', pagado: false, simulado: false, prueba: false,
    retiro: retiro(45), ...extra,
}, { ahoraMs: AHORA, imprimirSimulados: false, ...opts });
caso('al retirar recién creado', r({}), null);
caso('MP pagado', r({ metodoPago: 'mercadopago', pagado: true }), null);
caso('MP sin pagar (futuro MP real)', r({ metodoPago: 'mercadopago', pagado: false }), 'espera el pago');
caso('ya impreso', r({ impreso: true }), 'ya impreso');
caso('listo sin imprimir no sale', r({ estado: 'listo' }), 'estado listo');
caso('listo con reimprimir', r({ estado: 'listo', impreso: true, reimprimir: true }), null);
caso('retirado', r({ estado: 'retirado' }), 'estado retirado');
caso('simulado con interruptor apagado', r({ simulado: true }), 'simulado');
caso('simulado con interruptor prendido', r({ simulado: true }, { imprimirSimulados: true }), null);
caso('prueba (real, solo admins)', r({ prueba: true }), null);
caso('retiro hace 30 min todavía sale', r({ retiro: retiro(-30) }), null);
caso('retiro hace 3 horas no sale', r({ retiro: retiro(-180) }), 'viejo');
caso('sin ts usa fecha+hora', r({ retiro: { ...retiro(-180), ts: undefined } }), 'viejo');
caso('día HOY', diaRetiro(retiro(45).fecha, AHORA), 'HOY');
caso('día MANANA', diaRetiro(retiro(60 * 24).fecha, AHORA), 'MANANA');
caso('día otro', diaRetiro('2026-12-14', AHORA), 'LUN 14/12');

// ── Partir renglones ──
const lineas = partirFila('2 x Tostado de jamon crudo, rucula y parmesano en pan de masa madre', '$25.000', 48);
lineas.forEach(l => assert.ok(l.length <= 48, 'renglón largo: ' + l));
caso('último renglón con precio', lineas[lineas.length - 1].endsWith('$25.000'), true);
partirFila('x'.repeat(120), '$1', 48).forEach(l => assert.ok(l.length <= 48, 'palabra gigante: ' + l));

console.log(`\n✓ ${ok} casos OK\n`);

// ── Tickets de muestra ──
const muestra = (titulo, fn) => {
    const b = ConsoleBuilder(48);
    fn(b);
    console.log(`┌─ ${titulo} ${'─'.repeat(44 - titulo.length)}┐`);
    b.render().split('\n').forEach(l => console.log('│ ' + l));
    console.log('└' + '─'.repeat(48) + '┘\n');
};

muestra('RETIRO · paga al retirar', (b) => generarTicketRetiro({
    numero: 'R-0007', estado: 'recibido', metodoPago: 'alRetirar', pagado: false, total: 21500,
    cliente: { nombre: 'Martina Gómez', whatsapp: '1155556666' },
    items: [
        { nombre: 'Tostado de jamón crudo, rúcula y parmesano en pan de masa madre', precio: 9500, qty: 1 },
        { nombre: 'Flat white', precio: 4000, qty: 3 },
    ],
    nota: 'Sin rúcula por favor, paso con el auto',
    retiro: retiro(45), creado: hace(2),
}, 'abc', b, AHORA));

muestra('RETIRO · simulado MP', (b) => generarTicketRetiro({
    numero: 'S-0005', estado: 'recibido', metodoPago: 'mercadopago', pagado: true, pagoSimulado: true,
    simulado: true, prueba: true, total: 4000, cliente: { nombre: 'Emiliano' },
    items: [{ nombre: 'Medialuna', precio: 2000, qty: 2 }], retiro: retiro(60 * 24), creado: hace(1),
}, 'abc', b, AHORA));

muestra('TIENDA · efectivo', (b) => generarTicket({
    orderNumber: '0105', metodoPago: 'efectivo', total: 7700, timestamp: hace(1), horario: 'Viernes 12/12 10:00',
    cliente: { nombre: 'Juan Pérez', email: 'juan@mail.com', whatsapp: '1122334455' },
    items: [{ qty: 2, nombre: 'Café en grano 250g', precio: 3850, variantLabel: 'Molido para moka' }],
}, 'xKj3pQ8mNAB12CD34', b));

// ── Formato argentino (sin depender del idioma de Node) ──
const { pesos: $f, fechaHoraAR } = require('./formato.js');
assert.strictEqual($f(21500), '$21.500');
assert.strictEqual($f(1234567), '$1.234.567');
assert.strictEqual($f(0), '$0');
assert.strictEqual($f(999), '$999');
assert.strictEqual($f(1500.5), '$1.500,50');
assert.strictEqual(fechaHoraAR(AHORA), '11/12/2026 12:00');
assert.strictEqual(fechaHoraAR(Date.UTC(2026, 0, 1, 2, 30)), '31/12/2025 23:30');
console.log('✓ formato argentino OK');
