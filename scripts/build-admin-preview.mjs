#!/usr/bin/env node
/**
 * Arma el panel admin rediseñado para el sitio "corcega-admin" de Firebase.
 * NO toca ningún archivo del repo: copia lo necesario a hosting-admin/ y le
 * inyecta el skin. El admin queda en admin.html (admin-new.html redirige ahí,
 * ver firebase.json).
 *
 *   hosting-admin/        → v3 "Clarus", el admin en uso  (https://admin.corcegacafe.com.ar/admin.html)
 *   hosting-admin/v2/     → v2 "Córcega full", de referencia (https://admin.corcegacafe.com.ar/v2/admin.html)
 *
 * Las direcciones viejas corcega-admin.web.app / .firebaseapp.com redirigen al
 * subdominio (script al inicio de cada página).
 *
 * Uso (desde la raíz del repo):
 *   node scripts/build-admin-preview.mjs
 *   firebase deploy --only hosting:corcega-admin --project corcega-loyalty-club
 */
import { cpSync, rmSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'hosting-admin');

// Carpetas y archivos que el admin necesita (el resto del repo no se publica)
const CARPETAS = ['js', 'css', 'icons'];
const ARCHIVOS = ['favicon.ico', 'manifest.json'];
// Páginas viejas o de uso personal que no hace falta publicar
const EXCLUIR_HTML = [/^_OLD/, /^emilianofil_/, /^email-/, /^footer-copyright/];

const VARIANTES = [
    // v3 además reorganiza el menú y suma atajos (js/admin-v3.js)
    { skin: 'v3', dir: '', admin: 'css/admin-v3.css', login: 'css/admin-v3-login.css', js: 'js/admin-v3.js',
      tituloLogin: 'Panel Administración' },
    { skin: 'v2', dir: 'v2', admin: 'css/admin-v2.css', login: 'css/admin-v2-login.css' },
];

const version = Date.now().toString(36);

// Si la página se abre en la dirección vieja de Firebase, pasa al subdominio (misma ruta y sección)
const A_SUBDOMINIO = `<script>(function () {
        var h = location.hostname;
        if (h === 'corcega-admin.web.app' || h === 'corcega-admin.firebaseapp.com') {
            location.replace('https://admin.corcegacafe.com.ar' + location.pathname + location.search + location.hash);
        }
    })();</script>`;

function inyectar(html, archivo, v) {
    const css = (href) => `    <link rel="stylesheet" href="${href}?v=${version}">\n`;
    if (!html.includes('</head>') || !html.includes('</body>')) throw new Error(`${archivo} no tiene </head> o </body>`);
    html = html.replace(/<head>/i, `<head>\n    ${A_SUBDOMINIO}`);

    if (archivo === 'admin-new.html') {
        html = html.replace('<html lang="es">', `<html lang="es" data-skin="${v.skin}">`);
        html = html.replace('</head>', css('css/admin-motion.css') + css(v.admin) + '</head>');
        // Antes del ÚLTIMO </body>: un "</body>" dentro de un script del admin no debe recibir la inyección
        const finBody = html.lastIndexOf('</body>');
        html = html.slice(0, finBody) +
            `<script src="js/admin-motion.js?v=${version}" defer></script>` +
            (v.js ? `<script type="module" src="${v.js}?v=${version}"></script>` : '') + html.slice(finBody);
    } else if (archivo === 'login.html') {
        html = html.replace('</head>', css('css/admin-motion.css') + css(v.login) + '</head>');
        if (v.tituloLogin) {
            html = html.replace('<h1>Acceso Admin</h1>', `<h1>${v.tituloLogin}</h1>`)
                .replace('<title>Iniciar Sesión | Córcega Café</title>', `<title>${v.tituloLogin} | Córcega Café</title>`);
        }
    }
    return html;
}

rmSync(OUT, { recursive: true, force: true });

const htmls = readdirSync(ROOT).filter(f =>
    f.endsWith('.html') && statSync(join(ROOT, f)).isFile() && !EXCLUIR_HTML.some(rx => rx.test(f)));

for (const v of VARIANTES) {
    const dest = join(OUT, v.dir);
    mkdirSync(dest, { recursive: true });
    for (const c of CARPETAS) {
        cpSync(join(ROOT, c), join(dest, c), {
            recursive: true,
            filter: (src) => !/\.DS_Store$|\.xlsx$/.test(src),
        });
    }
    for (const a of ARCHIVOS) cpSync(join(ROOT, a), join(dest, a));
    for (const f of htmls) {
        if (f === 'admin.html' || f === 'admin-new.html') continue; // el admin va aparte
        writeFileSync(join(dest, f), inyectar(readFileSync(join(ROOT, f), 'utf8'), f, v));
    }
    // admin-new.html (con el skin) se publica como admin.html, que es a donde manda el login
    writeFileSync(join(dest, 'admin.html'), inyectar(readFileSync(join(ROOT, 'admin-new.html'), 'utf8'), 'admin-new.html', v));
}

// Sitio de prueba: que ningún buscador lo indexe
writeFileSync(join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');

console.log(`✔ hosting-admin/ listo: ${htmls.length} páginas × ${VARIANTES.map(v => v.skin).join(' + ')}`);
