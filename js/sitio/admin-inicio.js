// Admin → Marketing → Inicio del sitio.
// Edita config/inicio: botones (prender/apagar, orden, texto, link, ícono,
// estilo, etiqueta, fechas), aviso de arriba y horario del local.
// A la derecha, vista previa en vivo de inicio-nuevo.html (?previa=1).
import { db, auth } from '../firebase-config.js';
import { doc, getDoc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import {
    INICIO_DEFAULT, ESTILOS, COLORES_ETIQUETA, LINKS, ICONOS, DIAS,
    normalizar, urlSegura, nuevoId, botonesVisibles, ahoraAR, iconoSVG,
} from './inicio-config.js?v=10';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const switchHTML = (attrs, label) =>
    `<label class="switch"><input type="checkbox" aria-label="${esc(label)}" ${attrs}><span class="slider round"></span></label>`;
const opciones = (lista, actual) => lista.map(([v, t]) => `<option value="${esc(v)}"${v === actual ? ' selected' : ''}>${esc(t)}</option>`).join('');

let cfg = normalizar(INICIO_DEFAULT);
let guardada = '';
let abierto = null;       // id del botón desplegado
let montado = false;
let previaLista = false;

// ═══ Estructura ════════════════════════════════════════════════════════════
function montar() {
    $('in-app').innerHTML = `
    <div class="in-layout">
        <div class="in-editor">
            <div class="card in-card">
                <div class="in-card-cab">
                    <div><h4>Botones</h4><p class="in-desc">Prendelos, apagalos, cambiales el orden (flechas o arrastrando) y tocá uno para editarlo.</p></div>
                    <span class="in-contador" id="in-contador"></span>
                </div>
                <ol class="in-lista" id="in-lista"></ol>
                <button type="button" class="in-agregar" id="in-agregar">+ Agregar botón</button>
            </div>

            <div class="card in-card">
                <div class="in-fila">
                    <div class="in-fila-txt"><h4>Fondo con dibujos</h4><p class="in-desc">Los caballitos del inicio de siempre, detrás de los botones. Apagado queda liso.</p></div>
                    ${switchHTML('id="in-fondo-on"', 'Fondo con dibujos')}
                </div>
                <div class="in-opacidad" id="in-fondo-campos">
                    <label for="in-fondo-op">Opacidad</label>
                    <input type="range" id="in-fondo-op" min="10" max="100" step="5">
                    <output id="in-fondo-op-val" for="in-fondo-op"></output>
                </div>
            </div>

            <div class="card in-card">
                <div class="in-fila">
                    <div class="in-fila-txt"><h4>Globito de WiFi</h4><p class="in-desc">Un botón flotante abajo a la derecha: al tocarlo muestra la red, la clave para copiar y un QR para que se conecten los demás de la mesa.</p></div>
                    ${switchHTML('id="in-wifi-on"', 'Mostrar el globito de WiFi')}
                </div>
                <div class="in-grid" id="in-wifi-campos">
                    <div class="input-group"><label for="in-wifi-red">Nombre de la red</label><input id="in-wifi-red" maxlength="64" autocomplete="off"></div>
                    <div class="input-group"><label for="in-wifi-clave">Clave</label><input id="in-wifi-clave" maxlength="64" autocomplete="off" spellcheck="false"></div>
                    <div class="input-group"><label for="in-wifi-texto">Texto del globito</label><input id="in-wifi-texto" maxlength="24" placeholder="WiFi"></div>
                </div>
            </div>

            <div class="card in-card">
                <div class="in-fila">
                    <div class="in-fila-txt"><h4>Aviso arriba de todo</h4><p class="in-desc">Una franja amarilla para novedades: "Hoy cerramos a las 18", "Llegó el pan dulce"…</p></div>
                    ${switchHTML('id="in-aviso-on"', 'Mostrar el aviso')}
                </div>
                <div class="in-grid" id="in-aviso-campos">
                    <div class="input-group in-ancho"><label for="in-aviso-texto">Texto</label><input id="in-aviso-texto" maxlength="140" placeholder="Ej: Este domingo abrimos de 9 a 14"></div>
                    <div class="input-group in-ancho"><label for="in-aviso-url">Link (opcional)</label><input id="in-aviso-url" placeholder="/tienda o https://…"><small class="in-error" id="in-aviso-url-err"></small></div>
                </div>
            </div>

            <div class="card in-card">
                <h4>Horario y carteles de arriba</h4>
                <p class="in-desc">El horario arma el cartel "Café abierto / cerrado" y la línea de "Dónde estamos".</p>
                <div class="in-dias" id="in-dias" role="group" aria-label="Días que abre">
                    ${DIAS.map(([n, t]) => `<button type="button" data-dia="${n}">${t}</button>`).join('')}
                </div>
                <div class="in-grid">
                    <div class="input-group"><label for="in-txt-abierto">Cartel cuando está abierto</label><input id="in-txt-abierto" maxlength="50" placeholder="Café abierto hasta las {cierra}"></div>
                    <div class="input-group"><label for="in-txt-cerrado">Cartel cuando está cerrado</label><input id="in-txt-cerrado" maxlength="50" placeholder="Café cerrado · abre {abre}"></div>
                </div>
                <p class="in-desc in-ayuda">{cierra} se cambia solo por la hora de cierre ("20 hs") y {abre} por cuándo abre ("mañana 8 hs", "el martes 8 hs").</p>
                <div class="in-grid">
                    <div class="input-group"><label for="in-abre">Abre</label><input type="time" id="in-abre"></div>
                    <div class="input-group"><label for="in-cierra">Cierra</label><input type="time" id="in-cierra"></div>
                </div>
                <div class="in-fila in-separada">
                    <div class="in-fila-txt"><div class="in-tit">Segundo cartel</div><p class="in-desc">Va al lado del de "Café abierto", siempre con punto verde. Ej: "Tienda online 24 hs".</p></div>
                    ${switchHTML('id="in-extra-on"', 'Mostrar el segundo cartel')}
                </div>
                <div class="in-grid" id="in-extra-campos">
                    <div class="input-group"><label for="in-extra-texto">Texto</label><input id="in-extra-texto" maxlength="40" placeholder="Tienda online 24 hs"></div>
                    <div class="input-group"><label for="in-extra-url">Link (opcional)</label><input id="in-extra-url" placeholder="/tienda"><small class="in-error" id="in-extra-url-err"></small></div>
                </div>
            </div>

            <div class="in-guardar" id="in-barra">
                <span id="in-estado" class="in-desc"></span>
                <button type="button" class="rt-btn" id="in-descartar" hidden>Descartar</button>
                <button type="button" class="btn-primary" id="in-guardar" disabled>Guardar cambios</button>
            </div>
        </div>

        <div class="in-previa" role="region" aria-label="Vista previa">
            <div class="in-previa-cab">
                <span>Vista previa</span>
                <a href="https://corcegacafe.com.ar/inicio-nuevo" target="_blank" rel="noopener">Abrir ↗</a>
            </div>
            <div class="in-telefono"><iframe id="in-iframe" title="Vista previa del inicio" src="inicio-nuevo.html?previa=1" loading="lazy"></iframe></div>
            <p class="in-desc in-centro">Muestra los cambios al instante, antes de guardar.</p>
        </div>
    </div>`;
    enlazar();
}

// ═══ Lista de botones ══════════════════════════════════════════════════════
function itemHTML(b, i) {
    const n = cfg.botones.length;
    const urlOk = !!urlSegura(b.url);
    const estado = estadoBoton(b);
    const linkPreset = LINKS.some(([v]) => v === b.url) ? b.url : '';
    return `
    <li class="in-item${b.visible ? '' : ' in-apagado'}${abierto === b.id ? ' in-abierto' : ''}" data-id="${esc(b.id)}" draggable="true">
        <div class="in-item-cab">
            <span class="in-asa" aria-hidden="true" title="Arrastrar">⠿</span>
            <div class="in-orden">
                <button type="button" data-accion="subir" aria-label="Subir ${esc(b.texto)}" ${i === 0 ? 'disabled' : ''}>↑</button>
                <button type="button" data-accion="bajar" aria-label="Bajar ${esc(b.texto)}" ${i === n - 1 ? 'disabled' : ''}>↓</button>
            </div>
            <button type="button" class="in-resumen" data-accion="abrir" aria-expanded="${abierto === b.id}">
                <span class="in-ico">${iconoSVG(b.icono)}</span>
                <span class="in-res-txt">
                    <b>${esc(b.texto) || '<em>Sin texto</em>'}</b>
                    <small>${esc(b.url) || 'Sin link'}</small>
                </span>
                ${b.etiqueta.texto ? `<span class="in-etq in-etq-${b.etiqueta.color}">${esc(b.etiqueta.texto)}</span>` : ''}
                <span class="in-aviso-item"${estado ? '' : ' hidden'}>${estado}</span>
            </button>
            ${switchHTML(`data-campo="visible" ${b.visible ? 'checked' : ''}`, `Mostrar ${b.texto}`)}
        </div>
        ${abierto === b.id ? editorHTML(b, linkPreset, urlOk) : ''}
    </li>`;
}

// Cartelito de la fila: por qué un botón no se ve en el sitio
function estadoBoton(b) {
    const hoy = ahoraAR().iso;
    if (!b.visible) return 'Apagado';
    if (!b.texto.trim() || !urlSegura(b.url)) return 'Falta completar';
    if ((b.desde && b.desde > hoy) || (b.hasta && b.hasta < hoy)) return 'Fuera de fecha';
    return '';
}

function editorHTML(b, linkPreset, urlOk) {
    return `
        <div class="in-edicion">
            <div class="in-grid">
                <div class="input-group"><label>Texto</label><input data-campo="texto" maxlength="60" value="${esc(b.texto)}" placeholder="Ej: Ver la carta"></div>
                <div class="input-group"><label>Bajada (opcional)</label><input data-campo="detalle" maxlength="90" value="${esc(b.detalle)}" placeholder="Ej: Con fotos de cada plato"></div>
                <div class="input-group"><label>Lleva a</label>
                    <select data-campo="linkPreset">${opciones([['', 'Otro link…'], ...LINKS], linkPreset)}</select></div>
                <div class="input-group"><label>Link</label><input data-campo="url" value="${esc(b.url)}" placeholder="/carta o https://…">
                    <small class="in-error">${b.url && !urlOk ? 'Usá una ruta del sitio (/carta) o un link https://' : ''}</small></div>
            </div>

            <div class="input-group"><label>Ícono</label>
                <div class="in-iconos">
                    ${ICONOS.map(([k, t]) => `<button type="button" data-icono="${k}" aria-pressed="${k === b.icono}" aria-label="${t}" title="${t}">${iconoSVG(k)}</button>`).join('')}
                    <button type="button" data-icono="" aria-pressed="${!b.icono}" class="in-sin-ico" title="Sin ícono">Sin ícono</button>
                </div>
            </div>

            <div class="input-group"><label>Estilo</label>
                <div class="in-seg" role="group" aria-label="Estilo">
                    ${ESTILOS.map(([v, t]) => `<button type="button" data-estilo="${v}" aria-pressed="${v === b.estilo}"><span class="in-muestra in-m-${v}"></span>${t}</button>`).join('')}
                </div>
            </div>

            <div class="in-grid">
                <div class="input-group"><label>Etiqueta (opcional)</label><input data-campo="etiquetaTexto" maxlength="16" value="${esc(b.etiqueta.texto)}" placeholder="Nuevo, 2x1, Hoy…"></div>
                <div class="input-group"><label>Color de la etiqueta</label><select data-campo="etiquetaColor">${opciones(COLORES_ETIQUETA, b.etiqueta.color)}</select></div>
            </div>
            <label class="in-check"><input type="checkbox" data-campo="latido" ${b.etiqueta.latido ? 'checked' : ''}> Que la etiqueta titile</label>
            <label class="in-check"><input type="checkbox" data-campo="nuevaPestana" ${b.nuevaPestana ? 'checked' : ''}> Abrir en otra pestaña</label>

            <div class="in-grid">
                <div class="input-group"><label>Mostrar desde (opcional)</label><input type="date" data-campo="desde" value="${b.desde}"></div>
                <div class="input-group"><label>Mostrar hasta (opcional)</label><input type="date" data-campo="hasta" value="${b.hasta}"></div>
            </div>

            <div class="in-acciones">
                <button type="button" class="rt-btn" data-accion="duplicar">Duplicar</button>
                <button type="button" class="rt-btn rt-btn-peligro" data-accion="borrar">Borrar</button>
                <button type="button" class="rt-btn rt-btn-oscuro" data-accion="abrir">Listo</button>
            </div>
        </div>`;
}

function renderLista(enfocar) {
    $('in-lista').innerHTML = cfg.botones.map(itemHTML).join('');
    const visibles = botonesVisibles(cfg).length;
    $('in-contador').textContent = `${visibles} de ${cfg.botones.length} a la vista`;
    if (enfocar) $('in-lista').querySelector(`[data-id="${enfocar.id}"] ${enfocar.sel}`)?.focus();
}

function renderOtros() {
    $('in-fondo-on').checked = cfg.fondoDibujos;
    $('in-fondo-campos').hidden = !cfg.fondoDibujos;
    $('in-fondo-op').value = Math.round(cfg.fondoOpacidad * 100);
    $('in-fondo-op-val').textContent = `${Math.round(cfg.fondoOpacidad * 100)}%`;
    $('in-aviso-on').checked = cfg.aviso.visible;
    $('in-aviso-texto').value = cfg.aviso.texto;
    $('in-aviso-url').value = cfg.aviso.url;
    $('in-aviso-campos').hidden = !cfg.aviso.visible;
    document.querySelectorAll('#in-dias button').forEach(b => b.setAttribute('aria-pressed', cfg.horario.dias.includes(Number(b.dataset.dia))));
    $('in-wifi-on').checked = cfg.wifi.visible;
    $('in-wifi-campos').hidden = !cfg.wifi.visible;
    $('in-wifi-red').value = cfg.wifi.red;
    $('in-wifi-clave').value = cfg.wifi.clave;
    $('in-wifi-texto').value = cfg.wifi.texto;
    $('in-extra-on').checked = cfg.extraEstado.visible;
    $('in-extra-texto').value = cfg.extraEstado.texto;
    $('in-extra-url').value = cfg.extraEstado.url;
    $('in-extra-campos').hidden = !cfg.extraEstado.visible;
    $('in-txt-abierto').value = cfg.horario.textoAbierto;
    $('in-txt-cerrado').value = cfg.horario.textoCerrado;
    $('in-abre').value = cfg.horario.abre;
    $('in-cierra').value = cfg.horario.cierra;
}

// Estado de guardado + vista previa (se llama después de cada cambio)
function cambio() {
    const errores = cfg.botones.some(b => b.visible && (!b.texto || !urlSegura(b.url)))
        || (cfg.aviso.visible && !cfg.aviso.texto) || (cfg.extraEstado.visible && !cfg.extraEstado.texto.trim()) || (cfg.wifi.visible && !cfg.wifi.red.trim())
        || cfg.horario.abre >= cfg.horario.cierra;
    const hay = JSON.stringify(cfg) !== guardada;
    $('in-guardar').disabled = !hay || errores;
    $('in-descartar').hidden = !hay;
    $('in-estado').textContent = !hay ? '' : errores
        ? 'Hay cambios sin guardar · completá lo que falta (texto y link de los botones prendidos, carteles, horario).'
        : 'Hay cambios sin guardar.';
    $('in-barra').classList.toggle('in-pendiente', hay);
    pegarBarra();
    $('in-contador').textContent = `${botonesVisibles(cfg).length} de ${cfg.botones.length} a la vista`;
    document.querySelectorAll('#in-lista .in-item').forEach(li => {
        const b = cfg.botones.find(x => x.id === li.dataset.id), et = li.querySelector('.in-aviso-item');
        if (!b || !et) return;
        et.textContent = estadoBoton(b);
        et.hidden = !et.textContent;
        li.classList.toggle('in-apagado', !b.visible);
    });
    mandarPrevia();
}

// El iframe se dibuja a 390 px (un celular) y se achica para entrar en el marco
function escalarPrevia() {
    const marco = document.querySelector('.in-telefono'), fr = $('in-iframe');
    if (!marco || !fr || !marco.clientWidth) return;
    const escala = marco.clientWidth / 390;
    fr.style.transform = `scale(${escala})`;
    marco.style.height = `${Math.round(820 * escala)}px`;
}

function mandarPrevia() {
    if (!previaLista) return;
    $('in-iframe')?.contentWindow?.postMessage({ tipo: 'inicio-previa', cfg }, location.origin);
}


// Con cambios, la barra queda fija abajo del panel (como en Retiros). Se mueve al
// <body> mientras tanto: algún contenedor del admin tiene transform y eso
// descoloca a position:fixed. Sin cambios vuelve a su lugar.
let lugarBarra = null;
function pegarBarra() {
    const barra = $('in-barra');
    if (!barra) return;
    const pendiente = barra.classList.contains('in-pendiente');
    if (pendiente && barra.parentElement !== document.body) {
        lugarBarra = document.createComment('barra');
        barra.replaceWith(lugarBarra);
        document.body.appendChild(barra);
    } else if (!pendiente && lugarBarra) {
        lugarBarra.replaceWith(barra);
        lugarBarra = null;
    }
    const main = document.querySelector('main');
    const cel = matchMedia('(max-width: 700px)').matches;
    if (!pendiente || !main || cel) { barra.style.left = barra.style.width = ''; return; }
    barra.style.left = main.getBoundingClientRect().left + 'px';
    barra.style.width = main.clientWidth + 'px';
}

// ═══ Eventos ═══════════════════════════════════════════════════════════════
const boton = (el) => cfg.botones.find(b => b.id === el.closest('.in-item')?.dataset.id);

function mover(desde, hasta) {
    if (hasta < 0 || hasta >= cfg.botones.length || desde === hasta) return;
    const [b] = cfg.botones.splice(desde, 1);
    cfg.botones.splice(hasta, 0, b);
}

function enlazar() {
    const lista = $('in-lista');

    lista.addEventListener('click', (e) => {
        const b = boton(e.target);
        if (!b) return;
        const i = cfg.botones.indexOf(b);
        const ic = e.target.closest('[data-icono]');
        const es = e.target.closest('[data-estilo]');
        const accion = e.target.closest('[data-accion]')?.dataset.accion;
        if (ic) { b.icono = ic.dataset.icono; renderLista({ id: b.id, sel: `[data-icono="${b.icono}"]` }); return cambio(); }   // '' = sin ícono
        if (es) { b.estilo = es.dataset.estilo; renderLista({ id: b.id, sel: `[data-estilo="${b.estilo}"]` }); return cambio(); }
        if (!accion) return;
        if (accion === 'abrir') { abierto = abierto === b.id ? null : b.id; renderLista({ id: b.id, sel: '.in-resumen' }); return; }
        if (accion === 'subir') { mover(i, i - 1); renderLista({ id: b.id, sel: i - 1 === 0 ? '[data-accion="bajar"]' : '[data-accion="subir"]' }); }
        if (accion === 'bajar') { mover(i, i + 1); renderLista({ id: b.id, sel: i + 1 === cfg.botones.length - 1 ? '[data-accion="subir"]' : '[data-accion="bajar"]' }); }
        if (accion === 'duplicar') {
            const copia = { ...structuredClone(b), id: nuevoId(), texto: `${b.texto} (copia)`.slice(0, 60), visible: false };
            cfg.botones.splice(i + 1, 0, copia);
            abierto = copia.id;
            renderLista({ id: copia.id, sel: '[data-campo="texto"]' });
        }
        if (accion === 'borrar') {
            if (!confirm(`¿Borrar el botón "${b.texto || 'sin texto'}"? Si te arrepentís, tocá Descartar antes de guardar.`)) return;
            cfg.botones.splice(i, 1);
            abierto = null;
            renderLista();
        }
        cambio();
    });

    // Campos: "input" para textos (sin re-render, así no se pierde el foco), "change" para el resto
    lista.addEventListener('input', (e) => {
        const b = boton(e.target), campo = e.target.dataset.campo;
        if (!b || !campo) return;
        const v = e.target.value;
        if (campo === 'texto' || campo === 'detalle' || campo === 'url') b[campo] = v.trim() ? v : '';
        else if (campo === 'etiquetaTexto') b.etiqueta.texto = v;
        else return;
        // Resumen de la fila al día sin redibujar el editor
        const fila = e.target.closest('.in-item');
        if (campo === 'texto') fila.querySelector('.in-res-txt b').textContent = v || 'Sin texto';
        if (campo === 'url') {
            fila.querySelector('.in-res-txt small').textContent = v || 'Sin link';
            fila.querySelector('[data-campo="linkPreset"]').value = LINKS.some(([u]) => u === v) ? v : '';
            fila.querySelector('[data-campo="url"] + .in-error').textContent = v && !urlSegura(v) ? 'Usá una ruta del sitio (/carta) o un link https://' : '';
        }
        cambio();
    });
    lista.addEventListener('change', (e) => {
        const b = boton(e.target), campo = e.target.dataset.campo;
        if (!b || !campo) return;
        const t = e.target;
        if (campo === 'visible') b.visible = t.checked;
        else if (campo === 'linkPreset') { if (t.value) b.url = t.value; else return; }
        else if (campo === 'etiquetaColor') b.etiqueta.color = t.value;
        else if (campo === 'latido') b.etiqueta.latido = t.checked;
        else if (campo === 'nuevaPestana') b.nuevaPestana = t.checked;
        else if (campo === 'desde' || campo === 'hasta') b[campo] = t.value;
        else if (['texto', 'detalle', 'url', 'etiquetaTexto'].includes(campo)) {
            // Al salir del campo solo se limpian espacios: sin redibujar, para no
            // comerse el click que el usuario está haciendo en otro lado
            b.texto = b.texto.trim(); b.detalle = b.detalle.trim(); b.url = b.url.trim();
            b.etiqueta.texto = b.etiqueta.texto.trim();
            return cambio();
        }
        else return;
        const activo = document.activeElement?.dataset?.campo;
        renderLista(activo ? { id: b.id, sel: `[data-campo="${activo}"]` } : null);
        cambio();
    });

    // Arrastrar y soltar (compu)
    let arrastrado = null;
    lista.addEventListener('dragstart', (e) => {
        const li = e.target.closest('.in-item');
        if (!li || e.target.closest('input, select, textarea')) return e.preventDefault();
        arrastrado = li.dataset.id;
        li.classList.add('in-arrastrando');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', arrastrado);
    });
    lista.addEventListener('dragover', (e) => {
        if (!arrastrado) return;
        e.preventDefault();
        const li = e.target.closest('.in-item');
        lista.querySelectorAll('.in-destino-arriba, .in-destino-abajo').forEach(x => x.classList.remove('in-destino-arriba', 'in-destino-abajo'));
        if (!li || li.dataset.id === arrastrado) return;
        const r = li.getBoundingClientRect();
        li.classList.add(e.clientY < r.top + r.height / 2 ? 'in-destino-arriba' : 'in-destino-abajo');
    });
    lista.addEventListener('drop', (e) => {
        if (!arrastrado) return;
        e.preventDefault();
        const li = e.target.closest('.in-item');
        if (li && li.dataset.id !== arrastrado) {
            const desde = cfg.botones.findIndex(b => b.id === arrastrado);
            const [b] = cfg.botones.splice(desde, 1);
            let hasta = cfg.botones.findIndex(x => x.id === li.dataset.id);
            if (li.classList.contains('in-destino-abajo')) hasta++;
            cfg.botones.splice(hasta, 0, b);
            renderLista();
            cambio();
        }
    });
    lista.addEventListener('dragend', () => {
        arrastrado = null;
        lista.querySelectorAll('.in-arrastrando, .in-destino-arriba, .in-destino-abajo')
            .forEach(x => x.classList.remove('in-arrastrando', 'in-destino-arriba', 'in-destino-abajo'));
    });

    $('in-agregar').onclick = () => {
        const b = normalizar({ botones: [{ id: nuevoId(), texto: '', url: '', icono: 'estrella', visible: true, estilo: 'normal' }] }).botones[0];
        cfg.botones.push(b);
        abierto = b.id;
        renderLista({ id: b.id, sel: '[data-campo="texto"]' });
        cambio();
    };

    $('in-fondo-on').onchange = (e) => { cfg.fondoDibujos = e.target.checked; $('in-fondo-campos').hidden = !e.target.checked; cambio(); };
    $('in-fondo-op').oninput = (e) => {
        cfg.fondoOpacidad = Number(e.target.value) / 100;
        $('in-fondo-op-val').textContent = `${e.target.value}%`;
        cambio();
    };

    // Aviso
    $('in-aviso-on').onchange = (e) => { cfg.aviso.visible = e.target.checked; $('in-aviso-campos').hidden = !e.target.checked; cambio(); };
    $('in-aviso-texto').oninput = (e) => { cfg.aviso.texto = e.target.value; cambio(); };
    $('in-aviso-url').oninput = (e) => {
        const v = e.target.value.trim();
        cfg.aviso.url = urlSegura(v);
        $('in-aviso-url-err').textContent = v && !cfg.aviso.url ? 'Usá una ruta del sitio (/tienda) o un link https://' : '';
        cambio();
    };

    // Segundo cartel
    $('in-wifi-on').onchange = (e) => { cfg.wifi.visible = e.target.checked; $('in-wifi-campos').hidden = !e.target.checked; cambio(); };
    $('in-wifi-red').oninput = (e) => { cfg.wifi.red = e.target.value; cambio(); };
    $('in-wifi-clave').oninput = (e) => { cfg.wifi.clave = e.target.value; cambio(); };
    $('in-wifi-texto').oninput = (e) => { cfg.wifi.texto = e.target.value; cambio(); };
    $('in-wifi-texto').onblur = (e) => { if (!cfg.wifi.texto.trim()) { cfg.wifi.texto = 'WiFi'; e.target.value = 'WiFi'; cambio(); } };
    $('in-extra-on').onchange = (e) => { cfg.extraEstado.visible = e.target.checked; $('in-extra-campos').hidden = !e.target.checked; cambio(); };
    $('in-extra-texto').oninput = (e) => { cfg.extraEstado.texto = e.target.value; cambio(); };
    $('in-extra-url').oninput = (e) => {
        const v = e.target.value.trim();
        cfg.extraEstado.url = urlSegura(v);
        $('in-extra-url-err').textContent = v && !cfg.extraEstado.url ? 'Usá una ruta del sitio (/tienda) o un link https://' : '';
        cambio();
    };

    // Horario
    $('in-dias').onclick = (e) => {
        const b = e.target.closest('[data-dia]');
        if (!b) return;
        const d = Number(b.dataset.dia);
        cfg.horario.dias = cfg.horario.dias.includes(d) ? cfg.horario.dias.filter(x => x !== d) : [...cfg.horario.dias, d];
        b.setAttribute('aria-pressed', cfg.horario.dias.includes(d));
        cambio();
    };
    $('in-txt-abierto').oninput = (e) => { cfg.horario.textoAbierto = e.target.value; cambio(); };
    $('in-txt-cerrado').oninput = (e) => { cfg.horario.textoCerrado = e.target.value; cambio(); };
    $('in-txt-abierto').onblur = $('in-txt-cerrado').onblur = () => {
        cfg.horario.textoAbierto = cfg.horario.textoAbierto.trim() || INICIO_DEFAULT.horario.textoAbierto;
        cfg.horario.textoCerrado = cfg.horario.textoCerrado.trim() || INICIO_DEFAULT.horario.textoCerrado;
        $('in-txt-abierto').value = cfg.horario.textoAbierto; $('in-txt-cerrado').value = cfg.horario.textoCerrado; cambio();
    };
    $('in-abre').onchange = (e) => { if (e.target.value) cfg.horario.abre = e.target.value; cambio(); };
    $('in-cierra').onchange = (e) => { if (e.target.value) cfg.horario.cierra = e.target.value; cambio(); };

    // Guardar / descartar
    $('in-guardar').onclick = guardar;
    addEventListener('resize', pegarBarra);
    $('in-descartar').onclick = () => {
        if (!confirm('¿Descartar los cambios sin guardar?')) return;
        cfg = JSON.parse(guardada);
        abierto = null;
        renderLista(); renderOtros(); cambio();
    };

    // La vista previa avisa cuando está lista para recibir cambios
    addEventListener('message', (e) => {
        if (e.origin === location.origin && e.data?.tipo === 'inicio-previa-lista') { previaLista = true; mandarPrevia(); }
    });
    new ResizeObserver(escalarPrevia).observe(document.querySelector('.in-telefono'));
    $('in-iframe').addEventListener('load', escalarPrevia);
    addEventListener('beforeunload', (e) => { if (JSON.stringify(cfg) !== guardada) e.preventDefault(); });
}

async function guardar() {
    const btn = $('in-guardar');
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
        const limpio = normalizar(cfg);
        await setDoc(doc(db, 'config', 'inicio'), {
            ...limpio,
            actualizado: serverTimestamp(),
            por: auth.currentUser?.email || 'admin',
        });
        cfg = limpio;
        guardada = JSON.stringify(cfg);
        renderLista(); renderOtros(); cambio();
        $('in-estado').textContent = '✓ Guardado. Ya se ve en el inicio nuevo.';
    } catch (e) {
        console.error(e);
        alert('❌ No se pudo guardar. Probá de nuevo.');
        cambio();
    } finally {
        btn.textContent = 'Guardar cambios';
    }
}

// ═══ API para admin-new.html (navigateTo) ══════════════════════════════════
export async function abrir() {
    if (!montado) {
        montado = true;
        montar();
        $('in-lista').innerHTML = '<li class="in-desc">Cargando…</li>';
    } else if (JSON.stringify(cfg) !== guardada) {
        return cambio();   // hay cambios sin guardar: no los piso
    }
    try {
        const snap = await getDoc(doc(db, 'config', 'inicio'));
        cfg = normalizar(snap.exists() ? snap.data() : INICIO_DEFAULT);
        // Si todavía no se guardó nunca, arranca con los botones del inicio actual (sin guardar)
        guardada = snap.exists() ? JSON.stringify(cfg) : '';
    } catch (e) {
        console.error(e);
        $('in-lista').innerHTML = '<li class="in-error">No se pudo cargar la configuración. Recargá la página.</li>';
        return;
    }
    renderLista(); renderOtros(); cambio(); escalarPrevia();
    if (!guardada) $('in-estado').textContent = 'Todavía no se guardó nunca: estos son los botones del inicio actual. Guardá para empezar.';
}
