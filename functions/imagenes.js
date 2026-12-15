// Fotos de producto rápidas: /img/productos/<archivo> → la foto del bucket, servida
// desde el CDN de Firebase Hosting.
//
// Las URLs de descarga de Storage (firebasestorage.googleapis.com/...?token=) tardan
// ~1,5 s en empezar a responder y vienen con "private, max-age=0", así que el navegador
// las vuelve a pedir en cada visita. Los archivos de productos se suben con Date.now()
// en el nombre (nunca se pisan), así que se pueden guardar en caché por un año: la
// primera vez la entrega esta función y después el CDN, en milisegundos.
//
// Rewrite en firebase.json (sitio corcega-web): "/img/**" → imagenProducto.
// Si falla, la tienda vuelve a la URL original de Storage (onerror en el <img>).
const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");

// Solo fotos de productos (incluye subcarpetas como productos/galeria/): nada de otras
// carpetas ni rutas raras (las carpetas no pueden tener puntos, así que no hay "..")
const RUTA = /^\/img\/(productos\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|png|webp))$/i;
const TIPOS = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

exports.imagenProducto = onRequest(
  { region: "us-central1", memory: "256MiB", maxInstances: 10, concurrency: 40 },
  async (req, res) => {
    const m = RUTA.exec(req.path);
    if (!m) return res.status(404).set("Cache-Control", "public, max-age=300").send("No existe");
    try {
      const [datos] = await admin.storage().bucket().file(m[1]).download();
      const ext = m[1].split(".").pop().toLowerCase();
      res.set("Content-Type", TIPOS[ext])
        .set("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable")
        .send(datos);
    } catch (e) {
      if (e.code === 404) return res.status(404).set("Cache-Control", "public, max-age=300").send("No existe");
      logger.error("imagenProducto", m[1], e.message);
      res.status(500).set("Cache-Control", "no-store").send("Error");
    }
  }
);
