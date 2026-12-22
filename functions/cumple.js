// Café de regalo por cumpleaños.
// Reemplaza (dic 2026) al sello de cumpleaños: el café va aparte de la tarjeta y
// vale 7 días contando el del cumple. Toda la lógica está acá (y no en index.js)
// para poder probarla sin mandar mails.
//
// clientes/{dni}.cafe_cumple = {
//   cumple, desde, hasta   "YYYY-MM-DD" (hora de Argentina)
//   gracia                 último día en que el mostrador todavía lo puede entregar vencido
//   aviso                  último día en que el mostrador ve "venció su café de cumple"
//   usado                  null | Timestamp de cuando se entregó en el mostrador
//   vencido                true si se entregó en los días de gracia
//   por                    null | mail de quien lo entregó
// }
// Al cliente (mail y tarjeta) solo se le muestra "hasta": los días de gracia son una
// atención del mostrador.

const DIAS_VIGENCIA = 7;
const DIAS_GRACIA = 3;
const DIAS_AVISO = 7;
const DIAS_ABIERTOS_DEFAULT = ["2", "3", "4", "5", "6", "0"]; // martes a domingo
const TZ = "America/Argentina/Buenos_Aires";

const hoyAR = (ahora = new Date()) => ahora.toLocaleDateString("en-CA", { timeZone: TZ });
const _fecha = (k) => new Date(`${k}T12:00:00Z`);
const _sumarDias = (k, n) => {
  const f = _fecha(k);
  f.setUTCDate(f.getUTCDate() + n);
  return f.toISOString().slice(0, 10);
};
const fechaTexto = (k) => _fecha(k)
  .toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
  .replace(",", "");

// Si el primer o el último día cae con el local cerrado, pasa al próximo abierto.
function calcularVigencia(cumple, { abiertos, bloqueadas } = {}) {
  const dias = (abiertos?.length ? abiertos : DIAS_ABIERTOS_DEFAULT).map(String);
  const cerradas = bloqueadas || [];
  const abre = (k) => dias.includes(String(_fecha(k).getUTCDay())) && !cerradas.includes(k);
  const proximoAbierto = (k) => {
    for (let i = 0; i < 30; i++) {
      const dia = _sumarDias(k, i);
      if (abre(dia)) return dia;
    }
    return k;
  };
  const hasta = proximoAbierto(_sumarDias(cumple, DIAS_VIGENCIA - 1));
  const gracia = proximoAbierto(_sumarDias(hasta, DIAS_GRACIA));
  return { desde: proximoAbierto(cumple), hasta, gracia, aviso: _sumarDias(gracia, DIAS_AVISO) };
}

function cumpleHoy(cliente, hoy) {
  const [anio, mes, dia] = hoy.split("-").map(Number);
  const d = Number(cliente.cumple_dia);
  const m = Number(cliente.cumple_mes);
  if (d === dia && m === mes) return true;
  // Nacidos el 29 de febrero: en los años no bisiestos, el 28
  const bisiesto = new Date(Date.UTC(anio, 1, 29)).getUTCMonth() === 1;
  return d === 29 && m === 2 && dia === 28 && mes === 2 && !bisiesto;
}

const _esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
function _primerNombre(nombre) {
  const n = String(nombre || "").trim().split(/\s+/)[0];
  return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : "";
}

const asuntoCumple = () => "¡Feliz cumple! 🎂 Te invitamos un café";

// Fondos con bgcolor además del estilo, y ningún texto claro: si un programa de mail
// saca los colores de fondo, todo (también el botón) se sigue leyendo.
function htmlCumple({ nombre, dni, cafe }) {
  const quien = _primerNombre(nombre);
  const desde = fechaTexto(cafe.desde);
  const hasta = fechaTexto(cafe.hasta);
  const bajada = cafe.desde === cafe.cumple
    ? "Hoy el café lo invitamos nosotros. Y si hoy no llegás, tenés unos días más para venir a buscarlo."
    : `Tu café de cumple lo invitamos nosotros. Hoy estamos cerrados, así que te esperamos desde el ${desde}.`;
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>¡Feliz cumple! Te invitamos un café</title></head>
<body bgcolor="#fbf7f0" style="margin:0;padding:0;background-color:#fbf7f0;">
<div style="display:none;max-height:0;overflow:hidden;">Tenés un café de regalo esperándote hasta el ${hasta}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#fbf7f0" style="background-color:#fbf7f0;"><tr><td align="center" style="padding:24px 14px 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:500px;font-family:Helvetica,Arial,sans-serif;color:#01323f;">
  <tr><td align="center"><img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" width="120" height="120" alt="Córcega Café" style="display:block;border:0;"></td></tr>
  <tr><td bgcolor="#ffffff" style="background-color:#ffffff;border-radius:20px;padding:32px 26px 30px;" align="center">
    <img src="https://corcegacafe.com.ar/css/img/cafe_cumple.png" width="190" height="190" alt="El caballo de Córcega con gorrito de cumpleaños" style="display:block;border:0;">
    <h1 style="margin:22px 0 10px;font-size:28px;line-height:1.2;color:#01323f;">¡Feliz cumple${quien ? `, ${_esc(quien)}` : ""}!</h1>
    <p style="margin:0 0 24px;font-size:16px;line-height:1.55;color:#4d5f65;">${bajada}</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#fdeee9" style="background-color:#fdeee9;border:2px dashed #ed7053;border-radius:16px;padding:20px 16px;">
      <div style="font-size:24px;line-height:1.25;font-weight:bold;color:#01323f;">Un café de regalo</div>
      <div style="margin-top:8px;font-size:15px;line-height:1.5;color:#01323f;">Del ${desde}<br>al <strong>${hasta}</strong></div>
    </td></tr></table>
    <p style="margin:24px 0;font-size:15px;line-height:1.6;color:#4d5f65;">Cuando vengas, avisanos que es tu cumple y <strong style="color:#01323f;">decinos tu DNI</strong>. No hace falta mostrar este mail.</p>
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#ed7053" style="background-color:#ed7053;border:2px solid #ed7053;border-radius:10px;"><a href="https://corcegacafe.com.ar/estado.html?dni=${encodeURIComponent(dni)}" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:bold;color:#01323f;text-decoration:none;">Ver mi café de regalo</a></td></tr></table>
    <p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#6c6862;">Va aparte de tu tarjeta del Club: tus sellos quedan como están.</p>
  </td></tr>
  <tr><td align="center" style="padding:24px 10px 0;font-size:14px;line-height:1.6;color:#4d5f65;">Te esperamos en la isla para festejarlo.<br><a href="https://www.instagram.com/corcegacafe" style="color:#a8432b;font-weight:bold;text-decoration:none;">@corcegacafe</a></td></tr>
</table></td></tr></table></body></html>`;
}

/**
 * Activa el café a todos los que cumplen hoy y les manda el mail.
 * No mira el sello de cumpleaños viejo: tenerlo activo no frena nada.
 * @param {(m: {email, nombre, asunto, html}) => Promise} enviarMail
 * @returns {{activados: number, enviados: number, fallidos: number}}
 */
async function procesarCumples({ db, enviarMail, registrar, logger, ahora = new Date() }) {
  const hoy = hoyAR(ahora);
  const [clientes, inicio, tienda] = await Promise.all([
    db.collection("clientes").get(),
    db.doc("config/inicio").get(),
    db.doc("configuracion/tienda").get(),
  ]);
  const vigencia = calcularVigencia(hoy, {
    abiertos: inicio.data()?.horario?.dias,
    bloqueadas: tienda.data()?.agenda?.fechasBloqueadas,
  });
  const total = { activados: 0, enviados: 0, fallidos: 0 };

  for (const doc of clientes.docs) {
    const c = doc.data();
    if (!cumpleHoy(c, hoy)) continue;
    if (c.cafe_cumple?.cumple === hoy) continue; // ya se activó (por si la función corre dos veces)

    const dni = c.dni || doc.id;
    const cafe = { cumple: hoy, ...vigencia, usado: null, vencido: false, por: null };
    try {
      await doc.ref.update({ cafe_cumple: cafe });
      total.activados++;
    } catch (error) {
      total.fallidos++;
      logger.error(`Café de cumple: no se pudo activar (DNI ${dni})`, error);
      continue; // sin café activado no se manda el mail
    }

    // Sin mail (o dado de baja) igual tiene el café en el mostrador
    const email = c.noMailing ? "" : String(c.email || "").trim();
    let resultado = c.noMailing ? "sin mail: se dio de baja" : "sin mail cargado";
    if (email) {
      try {
        const via = await enviarMail({ email, nombre: c.nombre, asunto: asuntoCumple(), html: htmlCumple({ nombre: c.nombre, dni, cafe }) });
        total.enviados++;
        resultado = `${email} (vía ${via})`;
      } catch (error) {
        total.fallidos++;
        resultado = `${email} (ERROR al enviar el mail)`;
        logger.error(`Café de cumple: falló el mail (DNI ${dni})`, error);
      }
    }
    try {
      await registrar(`DNI: ${dni} - ${c.nombre} - ${resultado}`);
    } catch (error) {
      logger.error(`Café de cumple: no se pudo registrar (DNI ${dni})`, error);
    }
  }
  return total;
}

module.exports = { hoyAR, calcularVigencia, cumpleHoy, asuntoCumple, htmlCumple, procesarCumples };
