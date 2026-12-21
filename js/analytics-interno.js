/*
 * Tráfico interno fuera de Google Analytics.
 *
 * Apaga el envío a GA (G-NXMC00DZ81) en:
 *  - el panel admin (admin.corcegacafe.com.ar y las páginas de admin del sitio público),
 *  - los dispositivos del equipo: quedan marcados al entrar a una página de admin, o
 *    abriendo cualquier página con ?interno (para desmarcar: ?interno=0),
 *  - localhost (pruebas).
 *
 * También deja window.corcegaEsLocal: los snippets de Microsoft Clarity lo miran para no
 * grabar sesiones en localhost.
 *
 * Se carga de dos formas, siempre ANTES de que se configure GA:
 *  - <script src="js/analytics-interno.js"></script> justo antes del snippet de gtag,
 *  - import './analytics-interno.js' desde js/firebase-config.js (Firebase Analytics).
 * Es idempotente: si corre dos veces no pasa nada.
 */
(function () {
    var ID_GA = 'G-NXMC00DZ81';
    var CLAVE = 'corcega_interno';
    var PAGINAS_ADMIN = /(^|\/)(admin|admin-new|admin_estado_cliente|cliente|clientes-lista|filtros|graficos2?|historial-sellos|login|menu-upload|panel|registro-admin|retirar-admin)(\.html)?$/;
    var h = location.hostname;
    var esAdmin = /^(admin\.corcegacafe\.com\.ar|corcega-admin\.(web\.app|firebaseapp\.com))$/.test(h)
        || PAGINAS_ADMIN.test(location.pathname);
    var esLocal = h === 'localhost' || h === '127.0.0.1';
    var interno = esAdmin || esLocal;
    try {
        var marca = new URLSearchParams(location.search).get('interno');
        if (marca === '0') localStorage.removeItem(CLAVE);
        else if (marca !== null || esAdmin) localStorage.setItem(CLAVE, '1');
        if (localStorage.getItem(CLAVE) === '1') interno = true;
    } catch (e) { /* sin localStorage (modo privado): solo cuenta el tipo de página */ }

    if (interno) window['ga-disable-' + ID_GA] = true;
    window.corcegaTraficoInterno = interno;
    window.corcegaEsLocal = esLocal;
})();
