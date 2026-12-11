// Vista previa de la comanda de "Pedí y retirá" (texto monoespaciado).
// La usan pediyretira.html (confirmación) y el admin (js/retiro/admin-retiro.js, "Ver comanda").
// La que se IMPRIME la arma print-service/ticket-retiro.js (mismo contenido, 48 columnas
// y letra grande): si cambiás algo acá, cambialo también allá.

const ANCHO = 32;
const pesos = (n) => '$' + Number(n || 0).toLocaleString('es-AR');

/**
 * @param {object} p  pedido: { numero?, cliente:{nombre, whatsapp}, items:[{nombre, qty, precio}],
 *                     total, retiro:{hora}, metodoPago, pagoSimulado?, nota? }
 * @param {string} etiquetaDia  "Hoy", "Mañana", "vie 4", etc.
 */
export function textoComanda(p, etiquetaDia) {
    const linea = '-'.repeat(ANCHO);
    const centrar = (t) => ' '.repeat(Math.max(0, Math.floor((ANCHO - t.length) / 2))) + t;
    const fila = (izq, der) => izq + ' '.repeat(Math.max(1, ANCHO - izq.length - der.length)) + der;
    // Nombre completo partido en renglones (cocina tiene que leerlo entero); el precio va en el último
    const filaItem = (texto, precio) => {
        const lineas = [];
        let actual = '';
        for (const palabra of texto.split(' ')) {
            const prueba = actual ? `${actual} ${palabra}` : palabra;
            if (prueba.length > ANCHO && actual) { lineas.push(actual); actual = '    ' + palabra; }
            else actual = prueba;
        }
        if (actual.length + precio.length + 1 > ANCHO) { lineas.push(actual); actual = ''; }
        lineas.push(fila(actual, precio));
        return lineas.join('\n');
    };
    const pago = p.metodoPago === 'alRetirar'
        ? centrar(`>> COBRAR ${pesos(p.total)} <<`)
        : centrar(p.pagoSimulado ? 'MERCADO PAGO (SIMULADO)' : 'PAGADO - MERCADO PAGO');

    return [
        centrar('CORCEGA CAFE'),
        centrar('** PARA RETIRAR **'),
        linea,
        `RETIRA: ${String(etiquetaDia).toUpperCase()} ${p.retiro?.hora || ''}`,
        `Cliente: ${p.cliente?.nombre || ''}`,
        p.cliente?.whatsapp ? `WhatsApp: ${p.cliente.whatsapp}` : null,
        linea,
        ...(p.items || []).map(i => filaItem(`${i.qty} x ${i.nombre}`, pesos(i.precio * i.qty))),
        linea,
        fila('TOTAL', pesos(p.total)),
        pago,
        p.nota ? linea : null,
        p.nota ? `Nota: ${p.nota}` : null,
        linea,
        centrar(p.numero ? `Pedido ${p.numero}` : '(simulación)'),
    ].filter(x => x !== null).join('\n');
}

/** "Hoy" / "Mañana" / "vie 4" para una fecha 'YYYY-MM-DD' (hora local del navegador) */
export function etiquetaDia(iso) {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const [y, m, d] = String(iso).split('-').map(Number);
    const f = new Date(y, m - 1, d);
    const dif = Math.round((f - hoy) / 86400000);
    if (dif === 0) return 'Hoy';
    if (dif === 1) return 'Mañana';
    if (dif === -1) return 'Ayer';
    return `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][f.getDay()]} ${d}/${m}`;
}
