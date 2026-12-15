/**
 * Pedí y retirá — pedidos para pasar a retirar (colección "pedidos_retiro").
 *
 * - crearPedidoRetiro (onCall): el ÚNICO camino para crear un pedido. Ignora
 *   precios/nombres que mande el navegador: relee platos y config/retiro,
 *   valida horario, medio de pago y acceso, y numera (R-0001) en transacción.
 *   Idempotente: el mismo "clave" del mismo cliente devuelve el mismo pedido.
 * - onPedidoRetiroCreated: aviso por Telegram + mail de confirmación.
 * - onPedidoRetiroUpdated: mail cuando pasa a "listo" o "cancelado".
 *
 * En modo simulación el pedido TAMBIÉN se guarda (para verlo en el panel),
 * marcado simulado:true, con numeración propia (S-0001) y sin Telegram; sus
 * mails (cliente y local) van todos a MAIL_PRUEBAS. El admin los borra todos al pasar a modo real.
 *
 * La comanda la imprime el print-service del local (CorcegaImpresora.exe, ver
 * print-service/ticket-retiro.js): escucha "recibido", marca impreso:true y
 * reimprime cuando el admin pone reimprimir:true. Los simulados solo salen si
 * config/retiro.imprimirSimulados está prendido. Mercado Pago todavía no está
 * integrado: si se elige, el pedido queda marcado como pago SIMULADO.
 */
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");

// Argentina es UTC-3 todo el año (sin horario de verano)
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;
const GRACIA_MS = 3 * 60 * 1000; // tolerancia por relojes/latencia al validar el horario
const ADMIN_EMAILS = ["emilianofilgueira@gmail.com", "lemacafesrl@gmail.com"];
const ESTADOS = ["recibido", "listo", "retirado", "cancelado", "no_vino"];
// Mails de "Pedí y retirá": en simulación TODOS (cliente y local) van a esta casilla.
const MAIL_PRUEBAS = "emilianofilgueira@gmail.com";
// Aviso de pedido nuevo para el local (además del Telegram)
const MAILS_LOCAL = ["emilianofilgueira@gmail.com"];

const CONFIG_DEFAULT = {
  activo: true,
  modo: "simulacion",          // 'simulacion' | 'real'
  acceso: "admins",            // 'admins' | 'todos'
  pagos: { mercadopago: true, alRetirar: "confianza" },
  horario: { dias: [1, 2, 3, 4, 5, 6], desde: "09:00", hasta: "19:00" },
  anticipacionMin: 30,
  ventanaMaxHoras: 3,
  intervaloMin: 15,
  diasAdelante: 1,
};

// ── Lógica pura (testeable sin Firebase) ─────────────────────────────────────
function mezclarConfig(d = {}) {
  return {
    ...CONFIG_DEFAULT, ...d,
    pagos: { ...CONFIG_DEFAULT.pagos, ...(d.pagos || {}) },
    horario: { ...CONFIG_DEFAULT.horario, ...(d.horario || {}) },
  };
}

const aMin = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + (m || 0); };

/** Fecha 'YYYY-MM-DD' de "hoy" en Argentina */
function hoyAR(ahoraMs) {
  return new Date(ahoraMs - AR_OFFSET_MS).toISOString().slice(0, 10);
}

/** Instante (ms UTC) de una fecha+hora de Argentina */
function instanteAR(fecha, hora) {
  const [y, mo, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) + AR_OFFSET_MS;
}

/** Devuelve null si el horario es válido, o el motivo si no */
function validarHorario(cfg, fecha, hora, ahoraMs) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || "") || !/^\d{2}:\d{2}$/.test(hora || "")) return "Horario inválido.";
  const [y, mo, d] = fecha.split("-").map(Number);
  const diaSemana = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  if (!cfg.horario.dias.includes(diaSemana)) return "Ese día no tomamos pedidos para retirar.";

  const m = aMin(hora), desde = aMin(cfg.horario.desde), hasta = aMin(cfg.horario.hasta);
  const paso = Math.max(5, Number(cfg.intervaloMin) || 15);
  if (m < desde || m > hasta || (m - desde) % paso !== 0) return "Ese horario no está disponible.";

  const diasDif = Math.round((Date.UTC(y, mo - 1, d) - Date.parse(hoyAR(ahoraMs) + "T00:00:00Z")) / 86400000);
  if (diasDif < 0 || diasDif > Number(cfg.diasAdelante || 0)) return "Ese día no está disponible.";

  const t = instanteAR(fecha, hora);
  if (t < ahoraMs + Number(cfg.anticipacionMin || 0) * 60000 - GRACIA_MS) return "Ese horario ya no está disponible: elegí uno más tarde.";
  const ventanaH = Number(cfg.ventanaMaxHoras || 0);
  if (ventanaH > 0 && t > ahoraMs + ventanaH * 3600000 + GRACIA_MS) return "Ese horario está demasiado lejos: elegí uno más cercano.";
  return null;
}

// ── Helpers con Firebase ─────────────────────────────────────────────────────
async function esAdmin(db, auth) {
  if (!auth) return false;
  if (ADMIN_EMAILS.includes(auth.token?.email)) return true;
  const [a, b] = await Promise.all([db.doc(`admins/${auth.uid}`).get(), db.doc(`admin/${auth.uid}`).get()]);
  return a.exists || b.exists;
}

const pesos = (n) => "$" + Number(n || 0).toLocaleString("es-AR");
const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const escMd = (s) => String(s ?? "").replace(/[_*`[\]]/g, "");
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

function textoDia(fecha, ahoraMs = Date.now()) {
  const hoy = hoyAR(ahoraMs);
  const manana = hoyAR(ahoraMs + 86400000);
  if (fecha === hoy) return "hoy";
  if (fecha === manana) return "mañana";
  const [y, mo, d] = fecha.split("-").map(Number);
  return `el ${DIAS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]} ${d}/${mo}`;
}

function mailHtml({ titulo, intro, pedido, extra = "" }) {
  const items = pedido.items.map((i) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;"><span style="font-weight:bold;color:#d86634;">${i.qty}x</span> ${escHtml(i.nombre)}</td>
      <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${pesos(i.precio * i.qty)}</td>
    </tr>`).join("");
  return `
  <div style="font-family:sans-serif;max-width:500px;margin:auto;text-align:center;color:#2b2b2b;padding:30px;border:1px solid #eee;border-radius:24px;">
    <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Córcega Café" style="max-width:140px;margin-bottom:26px;">
    <h2 style="color:#d86634;margin:0 0 10px;font-size:24px;">${titulo}</h2>
    <p style="font-size:16px;color:#555;line-height:1.5;">${intro}</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0;border-top:2px solid #f0f0f0;text-align:left;">
      ${items}
      <tr>
        <td style="padding:16px 0;font-size:17px;font-weight:800;">TOTAL</td>
        <td style="padding:16px 0;font-size:17px;font-weight:800;text-align:right;color:#d86634;">${pesos(pedido.total)}</td>
      </tr>
    </table>
    ${extra}
    <div style="margin-top:36px;padding-top:22px;border-top:1px solid #eee;">
      <p style="font-size:12px;color:#999;margin:0;line-height:1.5;">Nos vemos pronto en la isla.<br><strong>Córcega Café</strong></p>
    </div>
  </div>`;
}

// ── Factory: recibe los helpers/secretos que ya existen en index.js ─────────
module.exports = function crearFuncionesRetiro({ db, sendZeptoMail, zeptoToken, TELEGRAM_BOT_TOKEN, notificarTelegram }) {

  const crearPedidoRetiro = onCall({ region: "us-central1" }, async (req) => {
    const auth = req.auth;
    if (!auth) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const data = req.data || {};
    const ahora = Date.now();

    const cfgSnap = await db.doc("config/retiro").get();
    const cfg = mezclarConfig(cfgSnap.exists ? cfgSnap.data() : {});
    const admin_ = await esAdmin(db, auth);

    if (cfg.acceso !== "todos" && !admin_) throw new HttpsError("permission-denied", "Todavía no está disponible.");
    const simulado = cfg.modo !== "real";
    if (!cfg.activo) throw new HttpsError("failed-precondition", "Ahora no estamos tomando pedidos para retirar.");

    // Clave de idempotencia: un reintento del mismo checkout no duplica el pedido
    const clave = String(data.clave || "");
    if (!/^[A-Za-z0-9-]{8,64}$/.test(clave)) throw new HttpsError("invalid-argument", "Falta la clave del pedido.");
    const ref = db.collection("pedidos_retiro").doc(`${auth.uid}_${clave}`);
    const previo = await ref.get();
    if (previo.exists) {
      const d = previo.data();
      return { id: ref.id, numero: d.numero, repetido: true, simulado: !!d.simulado, items: d.items, total: d.total,
        cliente: { nombre: d.cliente?.nombre || "", whatsapp: d.cliente?.whatsapp || "" } };
    }

    // Ítems: se releen de la carta (precio y nombre del servidor, no del navegador)
    const pedidos = Array.isArray(data.items) ? data.items : [];
    if (!pedidos.length || pedidos.length > 30) throw new HttpsError("invalid-argument", "El pedido está vacío.");
    const cantidades = new Map();
    for (const it of pedidos) {
      const id = String(it?.platoId || "");
      const qty = Number(it?.qty);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !Number.isInteger(qty) || qty < 1 || qty > 20) {
        throw new HttpsError("invalid-argument", "Hay un producto inválido en el pedido.");
      }
      cantidades.set(id, Math.min(20, (cantidades.get(id) || 0) + qty));
    }
    const snaps = await db.getAll(...[...cantidades.keys()].map((id) => db.doc(`carta_platos/${id}`)));
    const items = [];
    for (const s of snaps) {
      const p = s.exists ? s.data() : null;
      // Vale aunque el plato no se vea en la carta (activo: false): lo que manda es paraRetirar
      if (!p || p.paraRetirar !== true || typeof p.precio !== "number") {
        throw new HttpsError("failed-precondition", `${p?.nombre || "Un producto"} ya no está disponible para retirar.`);
      }
      items.push({ platoId: s.id, nombre: p.nombre, precio: p.precio, qty: cantidades.get(s.id) });
    }
    const total = items.reduce((t, i) => t + i.precio * i.qty, 0);

    // Horario
    const fecha = String(data.fecha || ""), hora = String(data.hora || "");
    const errHorario = validarHorario(cfg, fecha, hora, ahora);
    if (errHorario) throw new HttpsError("failed-precondition", errHorario);

    // Medio de pago
    const metodoPago = data.metodoPago;
    if (metodoPago === "mercadopago") {
      if (!cfg.pagos.mercadopago) throw new HttpsError("failed-precondition", "Mercado Pago no está disponible.");
    } else if (metodoPago === "alRetirar") {
      const ar = cfg.pagos.alRetirar;
      const ok = ar === "todos" || (ar === "confianza" && (await db.doc(`retiro_confianza/${auth.uid}`).get()).exists);
      if (!ok) throw new HttpsError("permission-denied", "El pago al retirar no está habilitado para tu cuenta.");
    } else {
      throw new HttpsError("invalid-argument", "Elegí un medio de pago.");
    }

    // Cliente
    const perfilSnap = await db.doc(`usuarios_tienda/${auth.uid}`).get();
    const perfil = perfilSnap.exists ? perfilSnap.data() : {};
    const whatsapp = (String(perfil.whatsapp || data.whatsapp || "").replace(/\D/g, "")).slice(0, 15);
    const cliente = {
      uid: auth.uid,
      nombre: String(perfil.nombre || auth.token?.name || "").slice(0, 80),
      email: auth.token?.email || perfil.email || "",
      whatsapp,
      dni: perfil.dni || null,
    };
    if (!perfil.whatsapp && whatsapp && perfilSnap.exists) {
      perfilSnap.ref.update({ whatsapp }).catch((e) => logger.warn("No se pudo guardar el WhatsApp:", e.message));
    }

    const nota = String(data.nota || "").trim().slice(0, 200);
    // Los simulados llevan su propio contador para no gastar números reales
    const contador = db.doc(simulado ? "metadata/pedidos_retiro_sim" : "metadata/pedidos_retiro");

    const resultado = await db.runTransaction(async (t) => {
      const [ya, cont] = await Promise.all([t.get(ref), t.get(contador)]);
      if (ya.exists) return { numero: ya.data().numero, repetido: true };
      const n = (cont.exists ? cont.data().ultimo || 0 : 0) + 1;
      const numero = `${simulado ? "S" : "R"}-${String(n).padStart(4, "0")}`;
      t.set(contador, { ultimo: n }, { merge: true });
      t.set(ref, {
        numero, numeroInt: n,
        modo: simulado ? "simulacion" : "real",
        simulado,
        prueba: simulado || cfg.acceso !== "todos",   // mientras solo entran admins, todo es de prueba
        estado: "recibido",
        cliente,
        items,
        total,
        retiro: { fecha, hora, ts: admin.firestore.Timestamp.fromMillis(instanteAR(fecha, hora)) },
        metodoPago,
        pagado: metodoPago === "mercadopago",
        pagoSimulado: metodoPago === "mercadopago",
        nota,
        imprimir: false,
        historial: [{ estado: "recibido", en: admin.firestore.Timestamp.fromMillis(ahora), por: "cliente" }],
        creado: admin.firestore.FieldValue.serverTimestamp(),
      });
      return { numero, repetido: false };
    });

    return { id: ref.id, numero: resultado.numero, repetido: resultado.repetido, simulado, items, total, cliente: { nombre: cliente.nombre, whatsapp } };
  });

  const etiquetaAsunto = (p) => (p.simulado ? "[Simulación] " : p.prueba ? "[Prueba] " : "");

  // Mail al cliente (en simulación va a MAIL_PRUEBAS)
  async function enviarMail(pedido, asunto, html) {
    const to = pedido.simulado ? MAIL_PRUEBAS : pedido.cliente?.email;
    if (!to) return;
    await sendZeptoMail({
      fromKey: "tienda", to, toName: pedido.cliente?.nombre || to,
      subject: etiquetaAsunto(pedido) + asunto, htmlbody: html, token: zeptoToken.value(),
    });
  }

  // Mail al local con el pedido nuevo (en simulación va a MAIL_PRUEBAS)
  async function enviarMailLocal(p, pagoTxt) {
    const cliente = p.cliente || {};
    const wa = String(cliente.whatsapp || "").replace(/\D/g, "");
    const intro = `Pedido <strong>${p.numero}</strong> · retira <strong>${textoDia(p.retiro.fecha)} a las ${p.retiro.hora}</strong>`;
    const extra = `
      <table width="100%" cellpadding="0" cellspacing="0" style="text-align:left;font-size:14px;color:#444;">
        <tr><td style="padding:5px 0;color:#888;">Cliente</td><td>${escHtml(cliente.nombre || "Sin nombre")}</td></tr>
        ${cliente.email ? `<tr><td style="padding:5px 0;color:#888;">Email</td><td>${escHtml(cliente.email)}</td></tr>` : ""}
        ${wa ? `<tr><td style="padding:5px 0;color:#888;">WhatsApp</td><td><a href="https://wa.me/549${wa}">${wa}</a></td></tr>` : ""}
        <tr><td style="padding:5px 0;color:#888;">Pago</td><td>${escHtml(pagoTxt)}</td></tr>
        ${p.nota ? `<tr><td style="padding:5px 0;color:#888;">Aclaración</td><td>${escHtml(p.nota)}</td></tr>` : ""}
      </table>
      <p style="margin-top:20px;"><a href="https://admin.corcegacafe.com.ar/admin.html#retiros"
        style="display:inline-block;background:#01323f;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700;">Ver en el panel</a></p>`;
    await sendZeptoMail({
      fromKey: "tienda", to: p.simulado ? [MAIL_PRUEBAS] : MAILS_LOCAL,
      subject: `${etiquetaAsunto(p)}🛍️ Nuevo retiro ${p.numero} · ${textoDia(p.retiro.fecha)} ${p.retiro.hora}`,
      htmlbody: mailHtml({ titulo: "Nuevo pedido para retirar", intro, pedido: p, extra }),
      token: zeptoToken.value(),
    });
  }

  const onPedidoRetiroCreated = onDocumentCreated(
    { document: "pedidos_retiro/{id}", region: "us-central1", secrets: [zeptoToken, TELEGRAM_BOT_TOKEN] },
    async (event) => {
      const p = event.data?.data();
      if (!p) return;
      const pago = p.metodoPago === "alRetirar" ? `💵 Cobrar ${pesos(p.total)} al retirar` : (p.pagoSimulado ? "💳 Mercado Pago (simulado)" : "💳 Pagado");

      // Mail al local (en simulación a MAIL_PRUEBAS). Va aparte: si falla, igual sigue.
      if (!p.mailLocalEn) {
        try {
          await enviarMailLocal(p, pago.replace(/^\S+\s/, ""));
          await event.data.ref.update({ mailLocalEn: admin.firestore.FieldValue.serverTimestamp() });
        } catch (e) {
          logger.error(`Mail al local de ${p.numero} falló:`, e);
        }
      }

      // Los simulados no avisan por Telegram (es el canal del local)
      if (!p.simulado) await notificarTelegram(
        `${p.prueba ? "🧪 *PRUEBA* · " : ""}🛍️ *Nuevo retiro ${p.numero}*\n` +
        `🕑 Retira ${textoDia(p.retiro.fecha)} a las ${p.retiro.hora}\n👤 ${escMd(p.cliente?.nombre || "Sin nombre")}\n\n` +
        p.items.map((i) => `• ${i.qty}x ${escMd(i.nombre)}`).join("\n") +
        `\n\n${pago}${p.nota ? `\n📝 ${escMd(p.nota)}` : ""}`
      );

      if (p.mailConfirmacionEn) return;
      try {
        const intro = `Hola <strong>${escHtml(p.cliente?.nombre || "")}</strong>, recibimos tu pedido <strong>${p.numero}</strong>.<br>` +
          `Te esperamos <strong>${textoDia(p.retiro.fecha)} a las ${p.retiro.hora}</strong>.`;
        const extra = p.metodoPago === "alRetirar"
          ? `<p style="font-size:15px;background:#fff4e5;color:#8a4b00;padding:12px;border-radius:12px;">Pagás <strong>${pesos(p.total)}</strong> cuando lo pasás a buscar.</p>`
          : `<p style="font-size:15px;background:#e8f5ee;color:#1e7a4f;padding:12px;border-radius:12px;">Pago con Mercado Pago${p.pagoSimulado ? " (simulado, prueba)" : ""}.</p>`;
        await enviarMail(p, `🐎 Pedido para retirar ${p.numero}`,
          mailHtml({ titulo: "¡Recibimos tu pedido!", intro, pedido: p, extra }));
        await event.data.ref.update({ mailConfirmacionEn: admin.firestore.FieldValue.serverTimestamp() });
      } catch (e) {
        logger.error(`Mail de confirmación de ${p.numero} falló:`, e);
      }
    }
  );

  const onPedidoRetiroUpdated = onDocumentUpdated(
    { document: "pedidos_retiro/{id}", region: "us-central1", secrets: [zeptoToken] },
    async (event) => {
      const antes = event.data.before.data(), p = event.data.after.data();
      if (!p || antes.estado === p.estado || !ESTADOS.includes(p.estado)) return;
      try {
        if (p.estado === "listo" && !p.mailListoEn) {
          const intro = `Hola <strong>${escHtml(p.cliente?.nombre || "")}</strong>, tu pedido <strong>${p.numero}</strong> ya está listo. ¡Podés pasar a buscarlo!`;
          const extra = p.metodoPago === "alRetirar"
            ? `<p style="font-size:15px;background:#fff4e5;color:#8a4b00;padding:12px;border-radius:12px;">Recordá que pagás <strong>${pesos(p.total)}</strong> al retirar.</p>` : "";
          await enviarMail(p, `☕ Tu pedido ${p.numero} está listo`,
            mailHtml({ titulo: "¡Tu pedido está listo!", intro, pedido: p, extra }));
          await event.data.after.ref.update({ mailListoEn: admin.firestore.FieldValue.serverTimestamp() });
        }
        if (p.estado === "cancelado" && !p.mailCanceladoEn) {
          const intro = `Hola <strong>${escHtml(p.cliente?.nombre || "")}</strong>, tu pedido <strong>${p.numero}</strong> para ${textoDia(p.retiro.fecha)} a las ${p.retiro.hora} fue cancelado.` +
            (p.motivoCancelacion ? `<br><br><em>${escHtml(p.motivoCancelacion)}</em>` : "") +
            `<br><br>Si tenés alguna duda, escribinos.`;
          await enviarMail(p, `Pedido ${p.numero} cancelado`,
            mailHtml({ titulo: "Pedido cancelado", intro, pedido: p }));
          await event.data.after.ref.update({ mailCanceladoEn: admin.firestore.FieldValue.serverTimestamp() });
        }
      } catch (e) {
        logger.error(`Mail de estado ${p.estado} de ${p.numero} falló:`, e);
      }
    }
  );

  return { crearPedidoRetiro, onPedidoRetiroCreated, onPedidoRetiroUpdated };
};

// Para tests
module.exports._puro = { mezclarConfig, validarHorario, hoyAR, instanteAR, textoDia };
