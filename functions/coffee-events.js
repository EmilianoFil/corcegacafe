/**
 * getCoffeeEvents — cafés servidos según el registro del Club (colección "logs").
 *
 * Solo lectura, la consume ClarusHub (indicadores de cafecitos). No es pública:
 * se entra únicamente por IAM con la cuenta de ejecución de esas funciones.
 * NUNCA devuelve ni loguea datos personales (DNI, nombre, mail, usuario, detalles).
 */
const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");

const INVOKER = "675956997664-compute@developer.gserviceaccount.com";
const MAX_DIAS = 400;
const DIA_MS = 86400000;
const VENTANA_DESHACER_MS = 12 * 60 * 60 * 1000;

// Argentina es UTC-3 todo el año (sin horario de verano)
const AR_OFFSET = "-03:00";

// Movimientos que un "Deshacer" puede anular. k = tipo de café servido;
// null = no es un café (no se devuelve, pero sí consume un deshacer).
const MOVIMIENTOS = {
  "sumar_cafecito": "sello",
  "registro_manual + cargar_cafecito": "alta",
  "invitar_cafecito": "regalo",
  "entregar_cafe_cumple": "regalo",
  "entregar_cafe_cumple_vencido": "regalo",
  "marcar_instagram": null,
};
const DESHACER = "deshacer_operacion";

// ── Lógica pura ───────────────────────────────────────────────

// Medianoche de Argentina de una fecha YYYY-MM-DD, en ms; NaN si no es válida
function inicioDiaAR(fecha) {
  if (typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return NaN;
  const utc = new Date(`${fecha}T00:00:00Z`);
  // Rechaza fechas inexistentes que Date acomoda solo (ej. 31 de abril)
  if (Number.isNaN(utc.getTime()) || utc.toISOString().slice(0, 10) !== fecha) return NaN;
  return Date.parse(`${fecha}T00:00:00${AR_OFFSET}`);
}

// { desde, hasta } en ms ([desde, hasta) ) o { error }
function parsearRango(from, to) {
  const desde = inicioDiaAR(from);
  const ultimoDia = inicioDiaAR(to);
  if (Number.isNaN(desde) || Number.isNaN(ultimoDia)) {
    return { error: "from y to son obligatorios, con formato YYYY-MM-DD" };
  }
  if (ultimoDia < desde) return { error: "from no puede ser posterior a to" };
  const dias = Math.round((ultimoDia - desde) / DIA_MS) + 1;
  if (dias > MAX_DIAS) return { error: `el rango no puede superar los ${MAX_DIAS} días` };
  return { desde, hasta: ultimoDia + DIA_MS };
}

function dniDe(accion, detalles) {
  const det = String(detalles || "").trim();
  const patron = accion === DESHACER
    ? /sobre DNI\s+(.+)$/
    : /^(?:IG Promo )?DNI:\s*(.*?)(?:\s+-(?:\s|$)|$)/;
  const m = det.match(patron);
  return m ? m[1].trim() : "";
}

/**
 * logs → eventos de café.
 * @param {Array<{accion: string, detalles: string, ms: number}>} logs
 *   Deben cubrir desde `desde` hasta `hasta` + 12 h (para los deshacer tardíos).
 * @returns {{events: Array<{t: string, k: string}>, undone: number}}
 */
function logsAEventos(logs, desde, hasta) {
  const ordenados = [...logs].sort((a, b) => a.ms - b.ms);
  const movimientos = [];
  const pendientesPorDni = new Map(); // dni → pila de movimientos sin anular

  for (const log of ordenados) {
    if (log.accion === DESHACER) {
      const pila = pendientesPorDni.get(dniDe(log.accion, log.detalles));
      const ultimo = pila && pila[pila.length - 1];
      if (ultimo && log.ms - ultimo.ms <= VENTANA_DESHACER_MS) {
        pila.pop().anulado = true;
      }
    } else if (Object.hasOwn(MOVIMIENTOS, log.accion)) {
      const mov = { ms: log.ms, k: MOVIMIENTOS[log.accion], anulado: false };
      movimientos.push(mov);
      const dni = dniDe(log.accion, log.detalles);
      if (!dni) continue; // sin DNI legible no hay deshacer que lo alcance
      if (!pendientesPorDni.has(dni)) pendientesPorDni.set(dni, []);
      pendientesPorDni.get(dni).push(mov);
    }
  }

  const cafes = movimientos.filter((m) => m.k && m.ms >= desde && m.ms < hasta);
  return {
    events: cafes.filter((m) => !m.anulado).map((m) => ({ t: new Date(m.ms).toISOString(), k: m.k })),
    undone: cafes.filter((m) => m.anulado).length,
  };
}

// ── Cloud Function ────────────────────────────────────────────

async function leerLogs(desde, hasta) {
  // Usa el índice (accion, timestamp) de firestore.indexes.json
  const snap = await admin.firestore().collection("logs")
    .where("accion", "in", [...Object.keys(MOVIMIENTOS), DESHACER])
    .where("timestamp", ">=", new Date(desde))
    .where("timestamp", "<", new Date(hasta + VENTANA_DESHACER_MS))
    .orderBy("timestamp", "asc")
    .select("accion", "detalles", "timestamp")
    .get();

  return snap.docs.map((d) => {
    const { accion, detalles, timestamp } = d.data();
    return { accion, detalles, ms: timestamp.toMillis() };
  });
}

const getCoffeeEvents = onRequest(
  { region: "us-central1", invoker: INVOKER, cors: false, memory: "512MiB", timeoutSeconds: 120 },
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "GET") {
      res.set("Allow", "GET");
      return res.status(405).json({ ok: false, error: "solo se acepta GET" });
    }

    const { from, to } = req.query;
    const rango = parsearRango(from, to);
    if (rango.error) return res.status(400).json({ ok: false, error: rango.error });

    try {
      const logs = await leerLogs(rango.desde, rango.hasta);
      return res.status(200).json({ ok: true, from, to, ...logsAEventos(logs, rango.desde, rango.hasta) });
    } catch (error) {
      // Solo el código y el mensaje de Firestore: nunca el contenido de los logs
      logger.error("getCoffeeEvents: fallo al leer", { code: error.code, message: error.message });
      return res.status(500).json({ ok: false, error: "error interno" });
    }
  }
);

module.exports = { getCoffeeEvents, parsearRango, logsAEventos };
