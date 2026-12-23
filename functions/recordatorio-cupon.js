// Recordatorio de vencimiento del cupón de bienvenida.
// La lógica de "a quién le toca" está acá (y no en index.js) para poder
// simularla desde un script local sin mandar nada.

const DIA_MS = 24 * 60 * 60 * 1000;
const DIAS_AVISO = 7; // se avisa una sola vez, cuando faltan 7 días o menos

function _vencimientoCupon(cupon, creacionCuenta) {
  if (cupon.vencimientoTipo === "fecha" && cupon.vencimientoFecha?.toDate) {
    return cupon.vencimientoFecha.toDate();
  }
  if (cupon.vencimientoTipo === "diasRegistro" && cupon.vencimientoDias && creacionCuenta) {
    return new Date(creacionCuenta.getTime() + cupon.vencimientoDias * DIA_MS);
  }
  return null; // sin vencimiento: no hay nada que recordar
}

// Devuelve [{ uid, nombre, email, codigo, cupon, vence, diasRestantes }]
async function buscarCandidatos(db, auth, ahora = new Date()) {
  const usuarios = await db.collection("usuarios_tienda").get();
  const cupones = {};
  const candidatos = [];

  for (const docU of usuarios.docs) {
    const u = docU.data();
    const uid = docU.id;
    const codigo = u.cuponBienvenidaCodigo;
    if (!codigo || !u.email) continue;
    if (u.cuponRecordatorioEnviado?.[codigo]) continue; // ya se le avisó de este cupón

    if (!(codigo in cupones)) {
      const s = await db.collection("cupones").doc(codigo).get();
      cupones[codigo] = s.exists ? s.data() : null;
    }
    const cupon = cupones[codigo];
    if (!cupon || cupon.activo === false) continue;
    if (cupon.alcance !== "publico" && !(cupon.uids || []).includes(uid)) continue;
    if ((cupon.usos || []).some((x) => x.uid === uid)) continue; // ya lo usó
    if (cupon.usoMaximoTotal && (cupon.usos || []).length >= cupon.usoMaximoTotal) continue;

    let creacion = null;
    if (cupon.vencimientoTipo === "diasRegistro") {
      try {
        creacion = new Date((await auth.getUser(uid)).metadata.creationTime);
      } catch (e) {
        creacion = u.creado?.toDate ? u.creado.toDate() : null;
      }
    }
    const vence = _vencimientoCupon(cupon, creacion);
    if (!vence) continue;
    const diasRestantes = Math.ceil((vence.getTime() - ahora.getTime()) / DIA_MS);
    if (diasRestantes < 1 || diasRestantes > DIAS_AVISO) continue;

    if (cupon.soloPrimeraCompra) {
      const ords = await db.collection("ordenes").where("cliente.uid", "==", uid).get();
      if (ords.docs.some((o) => o.data().estado !== "cancelado")) continue; // ya compró
    }

    candidatos.push({ uid, nombre: u.nombre || "", email: u.email, codigo, cupon, vence, diasRestantes });
  }
  return candidatos;
}

function _textoDescuento(cupon) {
  const valor = cupon.tipo === "porcentaje"
    ? `${cupon.valor}% de descuento`
    : `$${Number(cupon.valor).toLocaleString("es-AR")} de descuento`;
  return cupon.soloPrimeraCompra ? `${valor} en tu primera compra` : `${valor} en la tienda`;
}

function asuntoRecordatorio(c) {
  const cuando = c.diasRestantes === 1 ? "mañana" : `en ${c.diasRestantes} días`;
  return `⏰ Tu cupón ${c.codigo} vence ${cuando}`;
}

function htmlRecordatorio(c) {
  // Algunas cuentas tienen el mail cargado como nombre: ahí se saluda sin nombre.
  const nombre = (c.nombre || "").trim().split(/\s+/)[0];
  const saludo = !nombre || nombre.includes("@") ? "¡Hola!" : `¡Hola, ${nombre}!`;
  const fecha = c.vence.toLocaleDateString("es-AR", { day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" });
  const cuando = c.diasRestantes === 1 ? "mañana" : `en ${c.diasRestantes} días`;
  return `
    <div style="font-family:sans-serif; max-width:480px; margin:auto; text-align:center; color:#2b2b2b;">
      <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="max-width:110px; margin-bottom:20px;">
      <h2 style="margin:0 0 8px; color:#2b2b2b;">${saludo} ⏰</h2>
      <p style="margin:0 0 20px; color:#666; font-size:15px; line-height:1.6;">Te queda poquito: tu cupón vence <strong>${cuando}</strong> (el ${fecha}) y todavía no lo usaste.</p>

      <div style="background:#f0f7ff; border:1.5px solid #cce0ff; border-radius:14px; padding:20px; margin:0 0 22px;">
        <div style="font-size:11px; color:#666; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px;">Tu código</div>
        <div style="font-size:1.6rem; font-weight:900; color:#1a4a8a; letter-spacing:0.05em; margin-bottom:6px;">${c.codigo}</div>
        <div style="font-size:13px; color:#1a4a8a;">${_textoDescuento(c.cupon)}</div>
      </div>

      <p style="margin:0 0 22px; color:#666; font-size:14px; line-height:1.6;">Entrá con tu cuenta y, al llegar al pago, <strong>el descuento se aplica solo</strong>.</p>

      <a href="https://corcegacafe.com.ar/tienda.html" style="display:inline-block; padding:12px 26px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px; font-size:15px;">
        Ir a la tienda
      </a>

      <hr style="margin:26px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
      <p style="margin: 0;">Seguinos en Instagram</p>
      <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; justify-content:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
        <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
        @corcegacafe
      </a>
    </div>
  `;
}

module.exports = { buscarCandidatos, asuntoRecordatorio, htmlRecordatorio, DIAS_AVISO };
