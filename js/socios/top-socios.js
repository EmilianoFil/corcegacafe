// Top de socios (admin → Socios): total histórico y año por año.
// Total: sale de la ficha de cada socio, igual que la columna "Total" de la tabla.
// Año: cuenta los cafés de la colección "logs", con el mismo criterio que
// functions/coffee-events.js (descuenta lo que se deshizo en el mostrador).

const PRIMER_ANIO = 2025; // el Club arrancó en junio de 2025
const TZ = 'America/Argentina/Buenos_Aires';
const VENTANA_DESHACER_MS = 12 * 60 * 60 * 1000;
const CORTO = 10, LARGO = 100;

// canje: true = café gratis; null = no es un café, pero un "Deshacer" lo puede anular
const MOVIMIENTOS = {
    sumar_cafecito: { canje: false },
    'registro_manual + cargar_cafecito': { canje: false },
    invitar_cafecito: { canje: true },
    entregar_cafe_cumple: { canje: true },
    entregar_cafe_cumple_vencido: { canje: true },
    marcar_instagram: null,
};
const DESHACER = 'deshacer_operacion';
export const ACCIONES = [...Object.keys(MOVIMIENTOS), DESHACER];

export const anioAR = (fecha = new Date()) => Number(fecha.toLocaleDateString('en-CA', { timeZone: TZ }).slice(0, 4));
const diaAR = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(0, 10); // Argentina es UTC-3 todo el año

function dniDe(accion, detalles) {
    const patron = accion === DESHACER ? /sobre DNI\s+(.+)$/ : /^(?:IG Promo )?DNI:\s*(.*?)(?:\s+-(?:\s|$)|$)/;
    return String(detalles || '').trim().match(patron)?.[1].trim() || '';
}

// logs [{accion, detalles, ms}] → Map dni → { cafes, canjes, dias }
export function contarCafes(logs) {
    const porDni = new Map();
    for (const log of logs.filter(l => ACCIONES.includes(l.accion)).sort((a, b) => a.ms - b.ms)) {
        const dni = dniDe(log.accion, log.detalles);
        if (!dni) continue;
        if (!porDni.has(dni)) porDni.set(dni, []);
        const pila = porDni.get(dni);
        if (log.accion !== DESHACER) pila.push(log);
        else if (pila.length && log.ms - pila.at(-1).ms <= VENTANA_DESHACER_MS) pila.pop();
    }
    const cuenta = new Map();
    for (const [dni, pila] of porDni) {
        const cafes = pila.filter(l => MOVIMIENTOS[l.accion]);
        if (!cafes.length) continue;
        cuenta.set(dni, {
            cafes: cafes.length,
            canjes: cafes.filter(l => MOVIMIENTOS[l.accion].canje).length,
            dias: new Set(cafes.map(l => diaAR(l.ms))).size,
        });
    }
    return cuenta;
}

const ordenar = (filas) => filas.sort((a, b) =>
    b.cafes - a.cafes || (b.dias || 0) - (a.dias || 0) || a.nombre.localeCompare(b.nombre, 'es'));

export const topTotal = (clientes) => ordenar(clientes
    .filter(c => c.cafes_acumulados_total > 0)
    .map(c => ({ dni: String(c.dni), nombre: c.nombre || String(c.dni), cafes: c.cafes_acumulados_total, canjes: c.cafecitos_invitados || 0 })));

export function topAnio(cuenta, clientes) {
    const nombres = new Map(clientes.map(c => [String(c.dni), c.nombre]));
    // Sin ficha = pruebas o socios borrados: no van al ranking
    return ordenar([...cuenta].filter(([dni]) => nombres.has(dni))
        .map(([dni, n]) => ({ dni, nombre: nombres.get(dni) || dni, ...n })));
}

/**
 * @param {HTMLElement} caja
 * @param {Array} clientes fichas ya cargadas
 * @param {(anio: number) => Promise<Array<{accion, detalles, ms}>>} leerLogs
 */
export function iniciarTopSocios(caja, clientes, leerLogs) {
    const anios = [];
    for (let a = anioAR(); a >= PRIMER_ANIO; a--) anios.push(a);
    const cuentas = new Map(); // año → promesa: cada año se lee una sola vez
    let vista = 'total', largo = false;

    caja.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:8px;">
            <h4 style="margin:0;">Top de socios</h4>
            <div class="rank-toggles" role="group" aria-label="Período del top">
                ${['total', ...anios].map(v => `<button type="button" class="btn-top-socios btn-rank-toggle" data-v="${v}">${v === 'total' ? 'Total' : v}</button>`).join('')}
            </div>
        </div>
        <p class="top-nota" style="font-size:0.8rem;color:var(--text-muted);margin:0 0 12px;"></p>
        <div class="top-tabla" style="overflow-x:auto;" aria-live="polite"></div>
        <button type="button" class="top-mas" style="margin-top:12px;padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:var(--white);color:inherit;font:inherit;font-size:0.85rem;font-weight:600;cursor:pointer;"></button>`;
    const $ = (s) => caja.querySelector(s);

    function dibujar(filas) {
        const conDias = vista !== 'total';
        const mas = $('.top-mas');
        mas.hidden = filas.length <= CORTO;
        mas.textContent = largo ? `Ver solo los primeros ${CORTO}` : `Ver los primeros ${Math.min(LARGO, filas.length)}`;
        const tabla = $('.top-tabla');
        if (!filas.length) {
            tabla.textContent = 'Todavía no hay cafés registrados en este período.';
            return;
        }
        const celda = (tag, texto, num) => {
            const c = document.createElement(tag);
            c.textContent = texto;
            c.style.cssText = `padding:9px 6px;text-align:${num ? 'right' : 'left'};border-bottom:1px solid var(--border);`;
            if (tag === 'th') c.style.cssText += 'font-size:0.75rem;color:var(--text-muted);font-weight:600;';
            return c;
        };
        const t = document.createElement('table');
        t.style.cssText = 'width:100%;border-collapse:collapse;font-size:0.9rem;font-variant-numeric:tabular-nums;';
        const cab = t.createTHead().insertRow();
        cab.append(celda('th', '#', true), celda('th', 'Socio'), celda('th', 'Cafés', true), celda('th', 'Gratis', true));
        if (conDias) cab.append(celda('th', 'Días', true));
        const cuerpo = t.createTBody();
        filas.slice(0, largo ? LARGO : CORTO).forEach((f, i) => {
            const nombre = celda('td', '');
            const link = document.createElement('a'); // textContent: el nombre lo escribe el cliente al registrarse
            link.href = `cliente.html?dni=${encodeURIComponent(f.dni)}`;
            link.textContent = f.nombre;
            link.style.cssText = 'color:inherit;font-weight:500;';
            nombre.append(link);
            const cafes = celda('td', f.cafes, true);
            cafes.style.fontWeight = '700';
            const fila = cuerpo.insertRow();
            fila.append(celda('td', i + 1, true), nombre, cafes, celda('td', f.canjes, true));
            if (conDias) fila.append(celda('td', f.dias, true));
        });
        tabla.replaceChildren(t);
    }

    async function mostrar() {
        const pedida = vista;
        caja.querySelectorAll('.btn-top-socios').forEach(b => {
            b.classList.toggle('active', b.dataset.v === vista);
            b.setAttribute('aria-pressed', b.dataset.v === vista);
        });
        if (vista === 'total') {
            $('.top-nota').textContent = 'Desde que arrancó el Club. Incluye los sellos de regalo.';
            dibujar(topTotal(clientes));
            return;
        }
        $('.top-nota').textContent = 'Cafés registrados en el mostrador, pagos y gratis. Días: cuántos días distintos vino.' +
            (vista === String(PRIMER_ANIO) ? ' El Club arrancó en junio de 2025.' : '');
        $('.top-mas').hidden = true;
        if (!cuentas.has(vista)) {
            $('.top-tabla').textContent = 'Contando cafés...';
            cuentas.set(vista, leerLogs(Number(vista)).then(contarCafes));
        }
        try {
            const cuenta = await cuentas.get(pedida);
            if (vista === pedida) dibujar(topAnio(cuenta, clientes));
        } catch (e) {
            cuentas.delete(pedida); // al volver a tocar el año, reintenta
            console.error('Top de socios:', e);
            if (vista === pedida) $('.top-tabla').textContent = 'No se pudo cargar. Fijate la conexión y tocá el año de nuevo.';
        }
    }

    // Asignado (no addEventListener): la sección puede volver a iniciarse
    caja.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.v) vista = b.dataset.v;
        else largo = !largo;
        mostrar();
    };
    return mostrar();
}
