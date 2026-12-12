// Navegadores internos de apps (Instagram, Facebook, TikTok, LINE).
// Google bloquea el inicio de sesión dentro de esos navegadores, así que en
// lugar del botón "Entrar con Google" mostramos un aviso con un botón para
// abrir la misma página en Safari/Chrome. El login con email sí funciona ahí.
//
// Lo usan: carta (js/carta/carta-social.js), tienda (tienda-auth.js,
// checkout-v8.js, header-component.js) y retirar-v2.html.

const CLAVE_CARRITO = 'corcega_cart';   // carrito de la tienda (localStorage)
const PARAM_CARRITO = 'carrito';

/** Nombre de la app si la página está abierta dentro de una, o null. */
export function appInterna(ua = navigator.userAgent || '') {
    if (/Instagram/i.test(ua)) return 'Instagram';
    if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'Facebook';
    if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return 'TikTok';
    if (/Line\//i.test(ua)) return 'LINE';
    return null;
}

export const esIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || '');

/** Link que abre `url` en Safari (iPhone) o Chrome (Android) desde la app. */
export function hrefNavegador(url) {
    if (esIOS()) return url.replace(/^https:\/\//, 'x-safari-https://');
    return `intent://${url.replace(/^https?:\/\//, '')}#Intent;scheme=https;package=com.android.chrome;` +
        `S.browser_fallback_url=${encodeURIComponent(url)};end`;
}

// ─── Carrito de la tienda en la dirección ───────────────────────────────────
// Safari no ve el localStorage de Instagram: el carrito viaja en ?carrito=
// (JSON en base64url) y se recupera al abrir la página si el carrito local está vacío.
const aB64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = (s) => new TextDecoder().decode(
    Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));

/** La dirección actual con el carrito de la tienda adentro (si hay). */
export function urlConCarritoTienda() {
    const u = new URL(location.href);
    u.hash = '';
    u.searchParams.delete(PARAM_CARRITO);
    try {
        const c = localStorage.getItem(CLAVE_CARRITO);
        if (c && JSON.parse(c).length) u.searchParams.set(PARAM_CARRITO, aB64(c));
    } catch { /* sin carrito */ }
    return u.toString();
}

// Corre al importar el módulo, antes de que la tienda lea el carrito
(function recuperarCarritoTienda() {
    const u = new URL(location.href);
    const c = u.searchParams.get(PARAM_CARRITO);
    if (!c) return;
    try {
        const actual = JSON.parse(localStorage.getItem(CLAVE_CARRITO) || '[]');
        const items = JSON.parse(deB64(c));
        if (!actual.length && Array.isArray(items) && items.length) {
            // Nueva reserva de 10 minutos desde ahora
            localStorage.setItem(CLAVE_CARRITO, JSON.stringify(items.map(i => ({ ...i, reservadoEn: Date.now() }))));
        }
    } catch (e) { console.warn('No se pudo recuperar el carrito:', e); }
    u.searchParams.delete(PARAM_CARRITO);
    history.replaceState(history.state, '', u.toString());
})();

// ─── Aviso en lugar del botón de Google ─────────────────────────────────────
/**
 * Si la página está dentro de una app, oculta `boton` (el de Google) y pone el
 * aviso antes. `obtenerUrl` arma la dirección a abrir en el momento del toque.
 * Devuelve true si mostró el aviso.
 */
export function prepararBotonGoogle(boton, { obtenerUrl = () => location.href } = {}) {
    const app = appInterna();
    if (!app || !boton) return false;
    // A prueba (dic 2026): el botón de Google queda visible también dentro de las apps,
    // para ver si Google deja entrar. Para volver a ocultarlo: boton.style.display = 'none';
    if (boton.previousElementSibling?.classList.contains('aviso-app-interna')) return true;

    const aviso = document.createElement('div');
    aviso.className = 'aviso-app-interna';
    aviso.setAttribute('role', 'note');
    aviso.style.cssText = 'display:flex;flex-direction:column;gap:8px;background:#fff4e5;color:#8a4b00;' +
        'border-radius:12px;padding:14px;margin-bottom:16px;font-size:.84rem;line-height:1.45;text-align:left;font-family:inherit;';
    const navegador = esIOS() ? 'Safari' : 'Chrome';
    aviso.innerHTML = `
        <b style="font-size:.9rem">Estás navegando dentro de ${app}</b>
        <span>Puede que Google no te deje entrar con tu cuenta desde acá. Si pasa, abrí la página en ${navegador} o entrá con tu email.</span>
        <a href="#" style="display:block;text-align:center;text-decoration:none;background:#01323f;color:#fff;
            border-radius:999px;padding:12px 16px;font-weight:700;margin-top:4px;">Abrir en ${navegador}</a>
        <small style="font-size:.76rem;opacity:.85">Si no se abre: tocá los tres puntitos (···) de arriba y elegí “Abrir en el navegador”.</small>`;
    // El link se arma al tocar, para llevar el estado de ese momento (ej. el carrito).
    // Algunas versiones de Instagram bloquean el salto a Safari: si a los 1,5 s la
    // página sigue a la vista, no se abrió, y se destaca el camino de los tres puntitos.
    const ayuda = aviso.querySelector('small');
    aviso.querySelector('a').addEventListener('click', (e) => {
        e.currentTarget.href = hrefNavegador(obtenerUrl());
        setTimeout(() => {
            if (document.visibilityState !== 'visible') return;
            ayuda.style.cssText = 'display:block;font-size:.84rem;font-weight:700;line-height:1.45;color:#01323f;' +
                'background:#ffe2b8;border-radius:10px;padding:10px 12px;';
            ayuda.innerHTML = `↗ ${app} no dejó abrirlo solo. Tocá los <b>tres puntitos (···)</b> de arriba a la derecha y elegí <b>“Abrir en el navegador externo”</b>.`;
        }, 1500);
    });
    boton.before(aviso);
    return true;
}
