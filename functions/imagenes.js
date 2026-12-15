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
//
// Con ?w=480 o ?w=800 entrega la foto en WebP a ese ancho (con sharp): pesa un 60–70 %
// menos que el JPEG original. Sin ?w entrega el archivo tal cual. Solo esos anchos, para
// que el CDN guarde pocas versiones de cada foto (el ?w forma parte de su clave).
const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const sharp = require("sharp");

// Solo fotos de productos (incluye subcarpetas como productos/galeria/): nada de otras
// carpetas ni rutas raras (las carpetas no pueden tener puntos, así que no hay "..")
const RUTA = /^\/img\/(productos\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|png|webp))$/i;
const TIPOS = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const ANCHOS = [480, 800];
const UN_ANIO = "public, max-age=31536000, s-maxage=31536000, immutable";

exports.imagenProducto = onRequest(
  { region: "us-central1", memory: "512MiB", maxInstances: 10, concurrency: 20 },
  async (req, res) => {
    const m = RUTA.exec(req.path);
    if (!m) return res.status(404).set("Cache-Control", "public, max-age=300").send("No existe");
    try {
      const ancho = Number(req.query.w);
      if (req.query.w !== undefined && !ANCHOS.includes(ancho)) {
        return res.status(400).set("Cache-Control", "public, max-age=300").send("Ancho no válido");
      }
      const [datos] = await admin.storage().bucket().file(m[1]).download();
      if (ancho) {
        try {
          const webp = await sharp(datos).rotate()
            .resize({ width: ancho, withoutEnlargement: true })
            .webp({ quality: 78, effort: 4 })
            .toBuffer();
          return res.set("Content-Type", "image/webp").set("Cache-Control", UN_ANIO).send(webp);
        } catch (e) {
          // Foto que sharp no puede leer: se entrega la original (mejor eso que nada)
          logger.warn("imagenProducto: no se pudo convertir", m[1], e.message);
        }
      }
      const ext = m[1].split(".").pop().toLowerCase();
      res.set("Content-Type", TIPOS[ext]).set("Cache-Control", UN_ANIO).send(datos);
    } catch (e) {
      if (e.code === 404) return res.status(404).set("Cache-Control", "public, max-age=300").send("No existe");
      logger.error("imagenProducto", m[1], e.message);
      res.status(500).set("Cache-Control", "no-store").send("Error");
    }
  }
);
