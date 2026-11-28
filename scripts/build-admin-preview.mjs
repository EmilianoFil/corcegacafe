#!/usr/bin/env node
/**
 * Arma las copias del panel admin rediseñado para el hosting paralelo de
 * Firebase (sitio "corcega-admin"). NO toca ningún archivo de producción:
 * copia lo necesario a hosting-admin/ y le inyecta el skin.
 *
 *   hosting-admin/        → v2 "Córcega full"   (https://corcega-admin.web.app)
 *   hosting-admin/v3/     → v3 "Clarus"         (https://corcega-admin.web.app/v3/) — estilo ClarusHub Business / StockOS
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
    { skin: 'v2', dir: '', admin: 'css/admin-v2.css', login: 'css/admin-v2-login.css' },
    // v3 además reorganiza el menú y suma atajos (js/admin-v3.js)
    { skin: 'v3', dir: 'v3', admin: 'css/admin-v3.css', login: 'css/admin-v3-login.css', js: 'js/admin-v3.js' },
];

const version = Date.now().toString(36);

function selector(actual, pagina) {
    const link = (href, txt, activo) =>
        `<a href="${href}"${activo ? ' aria-current="page"' : ''}>${txt}</a>`;
    return `\n<nav class="mx-version" aria-label="Cambiar versión del admin">` +
        link(`/${pagina}`, 'v2 Córcega', actual === 'v2') +
        link(`/v3/${pagina}`, 'v3 Clarus', actual === 'v3') +
        link(`https://corcegacafe.com.ar/${pagina}`, 'Actual ↗', false) +
        `</nav>\n`;
}

function inyectar(html, archivo, v) {
    const css = (href) => `    <link rel="stylesheet" href="${href}?v=${version}">\n`;
    if (!html.includes('</head>') || !html.includes('</body>')) throw new Error(`${archivo} no tiene </head> o </body>`);

    if (archivo === 'admin-new.html') {
        html = html.replace('<html lang="es">', `<html lang="es" data-skin="${v.skin}">`);
        html = html.replace('</head>', css('css/admin-motion.css') + css(v.admin) + '</head>');
        html = html.replace('</body>',
            `<script src="js/admin-motion.js?v=${version}" defer></script>` +
            (v.js ? `<script type="module" src="${v.js}?v=${version}"></script>` : '') +
            `${selector(v.skin, 'admin-new.html')}</body>`);
    } else if (archivo === 'login.html') {
        html = html.replace('</head>', css('css/admin-motion.css') + css(v.login) + '</head>');
        html = html.replace('</body>', `${selector(v.skin, 'login.html')}</body>`);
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
        writeFileSync(join(dest, f), inyectar(readFileSync(join(ROOT, f), 'utf8'), f, v));
    }
}

// Sitio de prueba: que ningún buscador lo indexe
writeFileSync(join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');

console.log(`✔ hosting-admin/ listo: ${htmls.length} páginas × ${VARIANTES.map(v => v.skin).join(' + ')}`);
