/**
 * Botón flotante de WhatsApp de la tienda.
 * Se configura en el admin (Configuración → Contacto): número, si se muestra,
 * el texto que aparece al pasar el mouse y el mensaje que llega ya escrito.
 * Datos en configuracion/tienda → contacto.{whatsapp, botonActivo, botonTexto, botonMensaje}.
 */
import { db } from '../firebase-config.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const TEXTO_DEFAULT = 'Escribile a la isla';
const MENSAJE_DEFAULT = '¡Hola Córcega! Vengo de la tienda online';
const MENSAJE_PRODUCTO = '¡Hola Córcega! Tengo una consulta sobre: ';
const PEEK_KEY = 'corcega_wa_peek';

// WhatsApp (sobre todo la app de escritorio) rompe los emojis que llegan por
// wa.me y los muestra como "?", así que se sacan del mensaje.
const sinEmojis = (s) => s.replace(/[\p{Extended_Pictographic}\u200D\uFE0F]/gu, '').replace(/\s{2,}/g, ' ').trim();

// En la página de un producto, el nombre del producto (si ya cargó)
function productoActual() {
    const titulo = document.getElementById('prod-title');
    const nombre = document.getElementById('breadcrumb-name');
    if (!titulo || !nombre || titulo.textContent.trim() === 'Cargando...') return '';
    return nombre.textContent.trim();
}

async function initWhatsappFloat() {
    let contacto = {};
    try {
        const snap = await getDoc(doc(db, 'configuracion', 'tienda'));
        if (snap.exists()) contacto = snap.data().contacto || {};
    } catch (e) {
        console.warn('whatsapp-float: no se pudo leer la configuración', e);
        return;
    }

    const numero = String(contacto.whatsapp || '').replace(/\D/g, '');
    if (!numero || contacto.botonActivo === false) return;

    const texto = (contacto.botonTexto || '').trim() || TEXTO_DEFAULT;
    const mensajeBase = sinEmojis(contacto.botonMensaje || '') || MENSAJE_DEFAULT;

    const a = document.createElement('a');
    a.className = 'wa-float';
    const armarLink = () => {
        const producto = productoActual();
        const base = producto ? sinEmojis(MENSAJE_PRODUCTO + producto) : mensajeBase;
        // En cursiva (_texto_ en WhatsApp) y con un salto de línea al final,
        // para que el cursor quede abajo y el cliente escriba directo
        const mensaje = `_${base.replace(/_/g, '')}_\n`;
        a.href = `https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}`;
    };
    armarLink();
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', `${texto} (WhatsApp)`);

    const icon = document.createElement('span');
    icon.className = 'wa-float__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<i class="fab fa-whatsapp"></i>';

    const label = document.createElement('span');
    label.className = 'wa-float__label';
    label.textContent = texto;

    a.append(icon, label);
    // El producto se carga después que el botón: se arma el link al momento de usarlo
    ['pointerenter', 'focus', 'touchstart'].forEach(ev => a.addEventListener(ev, armarLink, { passive: true }));
    a.addEventListener('click', () => {
        armarLink();
        window.gtag?.('event', 'whatsapp_click', { origen: 'boton_flotante_tienda' });
        window.fbq?.('track', 'Contact');
    });
    document.body.appendChild(a);

    // En pantallas sin hover (celular) el texto se asoma una sola vez por sesión
    const sinHover = window.matchMedia('(hover: none)').matches;
    let yaAsomo = false;
    try { yaAsomo = sessionStorage.getItem(PEEK_KEY) === '1'; } catch (e) {}
    if (sinHover && !yaAsomo) {
        const asomar = () => {
            // Si el popup de bienvenida está abierto, esperar a que lo cierren
            if (document.querySelector('#promo-overlay.open')) return setTimeout(asomar, 1500);
            a.classList.add('is-peek');
            try { sessionStorage.setItem(PEEK_KEY, '1'); } catch (e) {}
            setTimeout(() => a.classList.remove('is-peek'), 3500);
        };
        setTimeout(asomar, 4000);
    }
}

initWhatsappFloat();
