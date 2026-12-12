#!/usr/bin/env node
/**
 * Arma hosting-public/ para el sitio público corcegacafe.com.ar en Firebase
 * (sitio "corcega-web"). Copia lo que hay en el último commit (HEAD), igual
 * que lo que publicaba GitHub Pages, sin los archivos internos que no son
 * parte de la web (código de funciones, servicio de impresión, reglas, etc.).
 *
 * Uso (desde la raíz del repo, después de commitear):
 *   node scripts/build-sitio-publico.mjs
 *   firebase deploy --only hosting:corcega-web --project corcega-loyalty-club
 */
import { execSync } from 'node:child_process';
import { rmSync, mkdirSync, readdirSync, readFileSync, statSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'hosting-public');

// Internos: estaban en el repo pero no son páginas ni recursos del sitio
const EXCLUIR = [
    'functions', 'print-service', 'scripts', 'hosting-share', '.github',
    'firebase.json', 'firestore.rules', 'firestore.indexes.json', 'storage.rules',
    '.firebaserc', '.nojekyll', '.gitignore', 'CNAME', 'README.md', 'CONTEXTO_SESSION.md',
    'historial-sellos.html', // página del admin: solo en admin.corcegacafe.com.ar
    'retirar-admin.html',    // ídem: configuración de "Pedí y retirá"
];
const EXCLUIR_RX = [/\.tar\.gz$/, /\.md$/, /(^|\/)\.DS_Store$/, /^\.firebase\//, /package(-lock)?\.json$/];

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
// Exactamente lo commiteado (no lo que haya suelto o a medio editar en la carpeta)
execSync(`git archive HEAD | tar -x -C "${OUT}"`, { cwd: ROOT, stdio: 'inherit' });

const borrar = (rel) => rmSync(join(OUT, rel), { recursive: true, force: true });
EXCLUIR.forEach(borrar);
const recorrer = (dir, base = '') => readdirSync(dir).forEach(n => {
    const rel = base ? `${base}/${n}` : n;
    const abs = join(dir, n);
    if (EXCLUIR_RX.some(rx => rx.test(rel))) return rmSync(abs, { recursive: true, force: true });
    if (statSync(abs).isDirectory()) recorrer(abs, rel);
});
recorrer(OUT);

// La página de "mantenimiento" también es la de error: Firebase muestra 404.html
// para cualquier dirección que no exista (detecta sola qué texto mostrar).
if (existsSync(join(OUT, 'mantenimiento.html'))) copyFileSync(join(OUT, 'mantenimiento.html'), join(OUT, '404.html'));

// /producto lo arma la función paginaProducto (functions/seo.js) a partir de esta copia
// de producto.html: /producto.html redirige a /producto, así que la plantilla va aparte
// (en la raíz, para que sus rutas relativas a css/ y js/ sigan andando si se abre directo).
copyFileSync(join(OUT, 'producto.html'), join(OUT, 'plantilla-producto.html'));

// GitHub Pages sirve /carta como /carta.html: firebase.json tiene una regla por página.
// Si se agrega una página nueva y falta su regla, avisar.
const reglas = JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8'))
    .hosting.find(h => h.site === 'corcega-web').rewrites.map(r => r.destination || `${r.source}.html`);
const paginas = readdirSync(OUT).filter(f => f.endsWith('.html'));
const faltan = paginas.filter(p => !['index.html', '404.html', 'plantilla-producto.html'].includes(p) && !reglas.includes(`/${p}`));
if (faltan.length) console.warn(`⚠️  Falta la regla sin ".html" en firebase.json para: ${faltan.join(', ')}`);

console.log(`✔ hosting-public/ listo: ${paginas.length} páginas`);
