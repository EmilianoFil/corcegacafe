// SEO: páginas que llegan ya escritas a Google y a los asistentes de IA.
// La tienda y la carta se arman con JavaScript en el navegador; los buscadores
// y las IA que no ejecutan JS veían "Cargando...". Estas funciones entregan el
// mismo contenido en el HTML inicial (mismos datos que ve el cliente).
//
//   /producto?id=X  → producto.html con nombre, precio, foto, descripción y
//                     ficha schema.org Product ya puestos (el JS después sigue igual)
//   /menu           → la carta en texto (secciones, platos y precios) + schema.org Menu
//   /sitemap.xml    → generado en el momento con los productos activos
//
// Rewrites en firebase.json (sitio corcega-web). Respuestas cacheadas 10 min en el CDN.
const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");

const BASE = "https://corcegacafe.com.ar";
const IMAGEN_DEFAULT = `${BASE}/css/img/og-imagen.jpg`;
const CACHE = "public, max-age=300, s-maxage=600";
const OPCIONES = { region: "us-central1", memory: "256MiB" };

const db = () => admin.firestore();

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
const sinHtml = (s) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const recortar = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s);
const pesos = (n) => `$${Number(n).toLocaleString("es-AR")}`;
// JSON dentro de <script>: que un "</script>" en un texto no cierre la etiqueta
const jsonLd = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;

// Plantilla de producto: la misma producto.html publicada (copia en /plantilla-producto.html,
// porque /producto.html redirige acá). Se guarda en memoria unos minutos.
// Se lee del mismo sitio que recibió el pedido (producción o un canal de prueba de Hosting),
// solo si es un dominio de Córcega.
const plantillas = new Map();
function origen(req) {
  const host = String(req.get?.("x-forwarded-host") || "").split(",")[0].trim();
  return /^(corcegacafe\.com\.ar|corcega-web(--[a-z0-9-]+)?\.web\.app)$/.test(host) ? `https://${host}` : BASE;
}
async function plantillaProducto(req) {
  const desde = origen(req);
  const guardada = plantillas.get(desde);
  if (guardada && Date.now() < guardada.hasta) return guardada.html;
  const r = await fetch(`${desde}/plantilla-producto.html`);
  if (!r.ok) throw new Error(`plantilla producto (${desde}): HTTP ${r.status}`);
  const html = await r.text();
  plantillas.set(desde, { html, hasta: Date.now() + 5 * 60 * 1000 });
  return html;
}

// Reemplaza una sola vez; si la plantilla cambió y no encuentra el texto, lo deja como está
const poner = (html, buscar, nuevo) => (buscar.test(html) ? html.replace(buscar, nuevo) : html);

exports.paginaProducto = onRequest(OPCIONES, async (req, res) => {
  let html;
  try {
    html = await plantillaProducto(req);
  } catch (e) {
    logger.error("paginaProducto plantilla:", e);
    // Sin plantilla: la página estática igual funciona (se completa con JS)
    res.redirect(302, `/plantilla-producto.html${req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : ""}`);
    return;
  }

  const id = String(req.query.id || "");
  let p = null;
  if (/^[A-Za-z0-9_-]{5,40}$/.test(id)) {
    try {
      const snap = await db().collection("productos").doc(id).get();
      if (snap.exists) p = snap.data();
    } catch (e) {
      logger.error("paginaProducto:", e);
    }
  }

  res.set("Content-Type", "text/html; charset=utf-8");
  res.set("Cache-Control", CACHE);

  if (!p) {
    // Sin producto: la página igual funciona (el JS muestra el aviso), pero no se indexa
    res.status(id ? 404 : 200).send(poner(html, /<meta name="robots"[^>]*>/, '<meta name="robots" content="noindex, follow" />'));
    return;
  }

  const url = `${BASE}/producto?id=${encodeURIComponent(id)}`;
  const nombre = String(p.nombre || "Producto").trim();
  const textoLargo = sinHtml(p.descripcion_larga || p.descripcion || "");
  const desc = recortar(sinHtml(p.descripcion || p.descripcion_larga || nombre), 140) + " — Pedí online en Córcega Café, Caballito.";
  const imagenes = [p.imagenUrl, ...(Array.isArray(p.imagenes) ? p.imagenes : [])].filter((x) => typeof x === "string" && x);
  const imagen = imagenes[0] || IMAGEN_DEFAULT;
  const titulo = `${nombre} | Córcega Café, Caballito`;
  const hayStock = p.stockIlimitado === true || !(typeof p.stock === "number" && p.stock <= 0);
  const activo = p.activo !== false;

  const ficha = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: nombre,
    description: recortar(textoLargo || nombre, 500),
    image: imagenes.length ? imagenes : [IMAGEN_DEFAULT],
    url,
    category: p.categoria || undefined,
    brand: { "@type": "Brand", name: "Córcega Café" },
  };
  if (p.precio != null && activo) {
    ficha.offers = {
      "@type": "Offer",
      url,
      price: Number(p.precio),
      priceCurrency: "ARS",
      availability: hayStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      seller: { "@type": "CafeOrCoffeeShop", name: "Córcega Café", url: BASE },
      // Sin envíos por ahora: se compra online y se retira en el local
      shippingDetails: {
        "@type": "OfferShippingDetails",
        doesNotShip: true,
        shippingDestination: { "@type": "DefinedRegion", addressCountry: "AR" },
      },
      // Botón de arrepentimiento (Art. 34, Ley 24.240): 10 días corridos, gastos a cargo del vendedor
      hasMerchantReturnPolicy: {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "AR",
        returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
        merchantReturnDays: 10,
        returnMethod: "https://schema.org/ReturnInStore",
        returnFees: "https://schema.org/FreeReturn",
        merchantReturnLink: `${BASE}/arrepentimiento`,
      },
    };
  }

  html = poner(html, /<title>[^<]*<\/title>/, `<title>${esc(titulo)}</title>`);
  html = poner(html, /<meta name="robots"[^>]*>/, `<meta name="robots" content="${activo ? "index, follow" : "noindex, follow"}" />`);
  html = poner(html, /<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}" />`);
  html = poner(html, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(titulo)}" />`);
  html = poner(html, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(desc)}" />`);
  html = poner(html, /<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${esc(url)}" />`);
  html = poner(html, /<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${esc(imagen)}" />`);
  html = poner(html, /<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${esc(titulo)}" />`);
  html = poner(html, /<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${esc(desc)}" />`);
  html = html.replace("</head>", `    <link rel="canonical" href="${esc(url)}" />\n    ${jsonLd(ficha)}\n</head>`);

  // Contenido visible ya escrito (el JS lo vuelve a completar igual al cargar)
  html = poner(html, /(<span id="breadcrumb-name"[^>]*>)[^<]*/, `$1${esc(nombre)}`);
  html = poner(html, /(<span class="cat-tag" id="prod-cat-tag">)[^<]*/, `$1${esc(String(p.categoria || "").toUpperCase())}`);
  html = poner(html, /(<h1 id="prod-title">)[^<]*/, `$1${esc(nombre)}`);
  html = poner(html, /(<span class="price-hero" id="prod-price">)[^<]*/, `$1${p.precio != null ? esc(pesos(p.precio)) : ""}`);
  html = poner(html, /(<div class="product-bio" id="prod-desc">)[\s\S]*?(<\/div>)/, `$1${esc(textoLargo)}$2`);
  html = poner(html, /<img id="main-prod-img" src="" alt="">/, `<img id="main-prod-img" src="${esc(imagen)}" alt="${esc(nombre)}">`);

  res.status(200).send(html);
});

// Etiquetas de la carta → texto y dieta de schema.org
const ETIQUETAS = {
  "vegano": { texto: "Vegano", dieta: "https://schema.org/VeganDiet" },
  "vegetariano": { texto: "Vegetariano", dieta: "https://schema.org/VegetarianDiet" },
  "sin-tacc": { texto: "Sin TACC", dieta: "https://schema.org/GlutenFreeDiet" },
  "nuevo": { texto: "Nuevo" },
};

exports.paginaMenu = onRequest(OPCIONES, async (req, res) => {
  let secciones = [];
  let platos = [];
  let productos = [];
  try {
    const [s, p, t] = await Promise.all([
      db().collection("carta_secciones").orderBy("orden").get(),
      db().collection("carta_platos").orderBy("orden").get(),
      // La tienda va al final, con links a cada producto: así las páginas de producto
      // tienen un link interno desde una página que llega escrita (la tienda se arma con JS)
      db().collection("productos").where("activo", "==", true).get().catch((e) => {
        logger.error("paginaMenu productos:", e);
        return { docs: [] };
      }),
    ]);
    secciones = s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => x.activa !== false);
    platos = p.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => x.activo !== false);
    // Mismo orden que la tienda (js/tienda/orden-productos.js)
    const posicion = (x) => (Number.isFinite(x.orden) ? x.orden : Number.MAX_SAFE_INTEGER);
    const creado = (x) => x.creadoEn?.toMillis?.() || 0;
    productos = t.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => posicion(a) - posicion(b) || creado(b) - creado(a));
  } catch (e) {
    logger.error("paginaMenu:", e);
    res.redirect(302, "/carta");
    return;
  }

  const grupos = secciones
    .map((s) => ({ ...s, platos: platos.filter((p) => p.seccionId === s.id) }))
    .filter((s) => s.platos.length);

  const menuLd = {
    "@context": "https://schema.org",
    "@type": "Menu",
    name: "Carta de Córcega Café",
    url: `${BASE}/menu`,
    inLanguage: "es-AR",
    hasMenuSection: grupos.map((s) => ({
      "@type": "MenuSection",
      name: String(s.nombre || "").trim(),
      hasMenuItem: s.platos.map((p) => {
        const item = { "@type": "MenuItem", name: String(p.nombre || "").trim() };
        if (p.descripcion) item.description = sinHtml(p.descripcion);
        if (p.precio != null) item.offers = { "@type": "Offer", price: Number(p.precio), priceCurrency: "ARS" };
        const dietas = (p.tags || []).map((t) => ETIQUETAS[t]?.dieta).filter(Boolean);
        if (dietas.length) item.suitableForDiet = dietas;
        return item;
      }),
    })),
  };

  const lista = grupos.map((s) => `
    <section>
      <h2>${esc(String(s.nombre || "").trim())}</h2>
      <ul>${s.platos.map((p) => {
        const tags = (p.tags || []).map((t) => ETIQUETAS[t]?.texto).filter(Boolean);
        return `
        <li>
          <div class="fila"><h3>${esc(String(p.nombre || "").trim())}</h3>${p.precio != null ? `<span class="precio">${esc(pesos(p.precio))}</span>` : ""}</div>
          ${p.descripcion ? `<p>${esc(sinHtml(p.descripcion))}</p>` : ""}
          ${tags.length ? `<p class="tags">${tags.map(esc).join(" · ")}</p>` : ""}
          <a class="ver" href="/carta?plato=${encodeURIComponent(p.id)}">Ver foto</a>
        </li>`;
      }).join("")}
      </ul>
    </section>`).join("");

  const tienda = productos.length ? `
    <section>
      <h2>Tienda: tortas, pastelería de encargo y café</h2>
      <p class="intro">Se compran online y se retiran en el local.</p>
      <ul>${productos.map((p) => `
        <li>
          <div class="fila"><h3><a href="/producto?id=${encodeURIComponent(p.id)}">${esc(String(p.nombre || "").trim())}</a></h3>${p.precio != null ? `<span class="precio">${esc(pesos(p.precio))}</span>` : ""}</div>
          ${p.descripcion ? `<p>${esc(recortar(sinHtml(p.descripcion), 160))}</p>` : ""}
        </li>`).join("")}
      </ul>
    </section>` : "";

  const desc = "Carta completa de Córcega Café con precios: café de especialidad, brunch, pastelería, sándwiches, opciones veganas y productos sin TACC envasados. Pet friendly. Av. Donato Álvarez 309, Caballito.";

  res.set("Content-Type", "text/html; charset=utf-8");
  res.set("Cache-Control", CACHE);
  res.send(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="only light">
<meta name="darkreader-lock">
<title>Carta con precios | Córcega Café — Caballito, Buenos Aires</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${BASE}/menu">
<meta property="og:type" content="website">
<meta property="og:title" content="Carta con precios | Córcega Café">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${BASE}/menu">
<meta property="og:image" content="${IMAGEN_DEFAULT}">
<meta property="og:site_name" content="Córcega Café">
<link rel="icon" href="/favicon.ico" type="image/x-icon">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Syncopate:wght@700&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<script src="/js/analytics-interno.js"></script>
<script async src="https://www.googletagmanager.com/gtag/js?id=G-NXMC00DZ81"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-NXMC00DZ81');</script>
${jsonLd(menuLd)}
<style>
  :root { --bg: #fdfcf7; --dark: #01323f; --coral: #ed7053; --border: #e0dbd2; --muted: #6f6a63; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--dark); font-family: Inter, system-ui, sans-serif; -webkit-font-smoothing: antialiased; line-height: 1.45; }
  .envoltura { max-width: 760px; margin: 0 auto; padding: 28px 20px 80px; }
  header { text-align: center; margin-bottom: 28px; }
  header img { width: 64px; height: 64px; }
  h1 { font-family: Syncopate, sans-serif; font-size: 1.15rem; letter-spacing: 3px; text-transform: uppercase; margin: 10px 0 6px; }
  .datos { color: var(--muted); font-size: .9rem; margin: 0 0 16px; }
  .boton { display: inline-block; background: var(--dark); color: #fff; text-decoration: none; font-weight: 600; font-size: .9rem; padding: 10px 18px; border-radius: 999px; }
  .boton:focus-visible, .ver:focus-visible { outline: 3px solid var(--coral); outline-offset: 3px; }
  h2 { font-family: Syncopate, sans-serif; font-size: .72rem; letter-spacing: 2.5px; text-transform: uppercase; color: var(--coral); border-bottom: 1px solid var(--border); padding-bottom: 8px; margin: 34px 0 6px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { padding: 12px 0; border-bottom: 1px dashed var(--border); }
  .fila { display: flex; justify-content: space-between; gap: 16px; align-items: baseline; }
  h3 { font-size: 1rem; margin: 0; font-weight: 700; }
  h3 a { color: inherit; }
  .intro { margin: 4px 0 0; color: var(--muted); font-size: .9rem; }
  .precio { font-weight: 700; white-space: nowrap; }
  li p { margin: 4px 0 0; color: var(--muted); font-size: .9rem; }
  .tags { font-size: .78rem !important; color: var(--dark) !important; font-weight: 600; }
  .ver { display: inline-block; margin-top: 4px; font-size: .8rem; color: var(--dark); }
  footer { margin-top: 40px; text-align: center; color: var(--muted); font-size: .85rem; }
  footer a { color: var(--dark); }
</style>
</head>
<body>
<div class="envoltura">
  <header>
    <a href="/" aria-label="Inicio de Córcega Café"><img src="/css/img/Corcega_Logo_Original.png" alt="Córcega Café" width="64" height="64"></a>
    <h1>Carta de Córcega Café</h1>
    <p class="datos">Café de especialidad en Av. Donato Álvarez 309, Caballito, Buenos Aires · Martes a domingo de 8 a 20 hs · Pet friendly: los perros pueden entrar · Productos sin TACC envasados · Precios en pesos argentinos</p>
    <a class="boton" href="/carta">Ver la carta con fotos</a>
  </header>
  <main>${lista}${tienda}
  </main>
  <footer>
    <p>Para pedir con anticipación y pasar a retirar: <a href="/pediyretira">Pedí y retirá</a> · Tortas y pastelería de encargo: <a href="/tienda">Tienda online</a> · <a href="/registro">Club de cafecitos</a></p>
  </footer>
</div>
</body>
</html>`);
});

// Sitemap: se arma en cada pedido (cacheado), así siempre refleja la tienda actual
exports.sitemapXml = onRequest(OPCIONES, async (req, res) => {
  const fijas = [
    ["/", "1.0"], ["/carta", "0.9"], ["/menu", "0.9"], ["/tienda", "0.9"], ["/pediyretira", "0.8"], ["/registro", "0.6"],
  ].map(([u, pr]) => `  <url><loc>${BASE}${u}</loc><changefreq>weekly</changefreq><priority>${pr}</priority></url>`);

  let productos = [];
  try {
    const snap = await db().collection("productos").where("activo", "==", true).get();
    productos = snap.docs.map((d) => {
      const f = d.data().actualizadoEn;
      const lastmod = f?.toDate ? `<lastmod>${f.toDate().toISOString().split("T")[0]}</lastmod>` : "";
      return `  <url><loc>${BASE}/producto?id=${d.id}</loc>${lastmod}<changefreq>weekly</changefreq><priority>0.7</priority></url>`;
    });
  } catch (e) {
    logger.error("sitemapXml:", e);
  }

  res.set("Content-Type", "application/xml; charset=utf-8");
  res.set("Cache-Control", "public, max-age=3600, s-maxage=3600");
  res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...fijas, ...productos].join("\n")}\n</urlset>`);
});
