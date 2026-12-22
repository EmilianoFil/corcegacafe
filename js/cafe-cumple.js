// Café de regalo por cumpleaños: lo activa functions/cumple.js el día del cumple.
// Lo usan el mostrador (admin-new.html) y la tarjeta del cliente (estado.html).
export const hoyAR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });

// "2026-12-29" → "martes 29 de diciembre"
export const fechaTexto = (k) => new Date(`${k}T12:00:00Z`)
    .toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(',', '');

// 'disponible' → en fecha
// 'gracia'     → venció, pero el mostrador todavía lo puede entregar (3 días)
// 'vencido'    → venció del todo: una semana más solo se avisa
// 'usado'      → ya se entregó
// null         → no tiene, o pasó hace rato
export function estadoCafeCumple(cliente) {
    const c = cliente?.cafe_cumple;
    const hoy = hoyAR();
    if (!c?.hasta || hoy > c.aviso) return null;
    if (c.usado) return 'usado';
    return hoy <= c.hasta ? 'disponible' : hoy <= c.gracia ? 'gracia' : 'vencido';
}

export const sePuedeEntregar = (cliente) => ['disponible', 'gracia'].includes(estadoCafeCumple(cliente));

// Uso de los cafés activados en los últimos 12 meses (cada ficha guarda el último cumple)
export function resumenCafeCumple(clientes) {
    const r = { activados: 0, enFecha: 0, vencidos: 0, perdidos: 0, abiertos: 0 };
    const [anio, resto] = [Number(hoyAR().slice(0, 4)) - 1, hoyAR().slice(4)];
    for (const { cafe_cumple: c } of clientes) {
        if (!c?.cumple || c.cumple <= `${anio}${resto}`) continue;
        r.activados++;
        if (c.usado) r[c.vencido ? 'vencidos' : 'enFecha']++;
        else if (hoyAR() > c.gracia) r.perdidos++;
        else r.abiertos++;
    }
    return r;
}
