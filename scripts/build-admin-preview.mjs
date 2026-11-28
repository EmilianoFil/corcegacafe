#!/usr/bin/env node
/**
 * Arma la copia del panel admin con el restyling v2 para el hosting paralelo
 * de Firebase (sitio "corcega-admin"). NO toca ningún archivo de producción:
 * copia lo necesario a hosting-admin/ y le inyecta css/admin-v2.css.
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

// Páginas que reciben el restyling y la hoja que se les inyecta
const RESTYLE = {
    'admin-new.html': 'css/admin-v2.css',
    'login.html': 'css/admin-v2-login.css',
};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const c of CARPETAS) {
    cpSync(join(ROOT, c), join(OUT, c), {
        recursive: true,
        filter: (src) => !/\.DS_Store$|\.xlsx$/.test(src),
    });
}
for (const a of ARCHIVOS) cpSync(join(ROOT, a), join(OUT, a));

const htmls = readdirSync(ROOT).filter(f =>
    f.endsWith('.html') && statSync(join(ROOT, f)).isFile() && !EXCLUIR_HTML.some(rx => rx.test(f)));

const version = Date.now().toString(36);
for (const f of htmls) {
    let html = readFileSync(join(ROOT, f), 'utf8');
    const hoja = RESTYLE[f];
    if (hoja) {
        if (!html.includes('</head>')) throw new Error(`${f} no tiene </head>`);
        html = html.replace('</head>', `    <link rel="stylesheet" href="${hoja}?v=${version}">\n</head>`);
    }
    writeFileSync(join(OUT, f), html);
}

// Sitio de prueba: que ningún buscador lo indexe
writeFileSync(join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');

console.log(`✔ hosting-admin/ listo: ${htmls.length} páginas, restyling en ${Object.keys(RESTYLE).join(', ')}`);
