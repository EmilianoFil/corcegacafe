/**
 * Botón flotante de WhatsApp de la tienda.
 * Se configura en el admin (Configuración → Contacto): número, si se muestra,
 * el texto que aparece al pasar el mouse y el mensaje que llega ya escrito.
 * Datos en configuracion/tienda → contacto.{whatsapp, botonActivo, botonTexto, botonMensaje}.
 */
import { db } from '../firebase-config.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const TEXTO_DEFAULT = 'Escribile a la isla';
const MENSAJE_DEFAULT = '¡Hola Córcega! Vengo de la tienda online 👋';
const PEEK_KEY = 'corcega_wa_peek';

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
    const mensaje = (contacto.botonMensaje || '').trim() || MENSAJE_DEFAULT;

    const a = document.createElement('a');
    a.className = 'wa-float';
    a.href = `https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}`;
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
    a.addEventListener('click', () => {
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
