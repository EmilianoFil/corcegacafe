'use strict';

/**
 * formato.js — Números y fechas "a la argentina" SIN depender de toLocaleString.
 * El .exe (pkg) trae Node sin el idioma español: toLocaleString('es-AR') da
 * "12/11/2026" y "$21,500" (formato de EE.UU.). Esto siempre da 11/12/2026 y $21.500.
 */

const AR_OFFSET_MS = 3 * 60 * 60 * 1000;   // Argentina UTC-3 todo el año
const dos = (n) => String(n).padStart(2, '0');

/** 21500 → "21.500"; 1234.5 → "1.234,50" */
function numeroAR(n) {
    const v = Number(n) || 0;
    const neg = v < 0;
    const abs = Math.abs(v);
    const entero = Math.floor(Math.round(abs * 100) / 100);
    const cent = Math.round((abs - entero) * 100);
    const miles = String(entero).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + miles + (cent ? ',' + dos(cent) : '');
}

const pesos = (n) => '$' + numeroAR(n);

/** Partes de la fecha/hora en Argentina para un instante en ms */
function partesAR(ms) {
    const d = new Date(ms - AR_OFFSET_MS);
    return { dia: d.getUTCDate(), mes: d.getUTCMonth() + 1, anio: d.getUTCFullYear(), h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds() };
}

/** "11/12/2026 13:05" (o "11/12 13:05" con anio:false; con segundos:true agrega ":ss") */
function fechaHoraAR(ms, { anio = true, segundos = false } = {}) {
    if (ms == null || !Number.isFinite(ms)) return '—';
    const p = partesAR(ms);
    return `${dos(p.dia)}/${dos(p.mes)}${anio ? '/' + p.anio : ''} ${dos(p.h)}:${dos(p.m)}${segundos ? ':' + dos(p.s) : ''}`;
}

const horaAR = (ms) => { const p = partesAR(ms); return `${dos(p.h)}:${dos(p.m)}:${dos(p.s)}`; };

module.exports = { AR_OFFSET_MS, numeroAR, pesos, fechaHoraAR, horaAR };
