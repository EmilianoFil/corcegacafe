const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentUpdated, onDocumentCreated, onDocumentWritten } = require("firebase-functions/v2/firestore");
const { setGlobalOptions } = require("firebase-functions/v2");
const { defineSecret } = require("firebase-functions/params");

setGlobalOptions({ region: "us-central1" });

const logger = require("firebase-functions/logger");
const nodemailer = require("nodemailer");
const cors = require("cors");
const corsHandler = cors({ origin: true });
const https = require("https");
const querystring = require("querystring");

const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();

const zeptoFunctions = require("./zepto-functions");
const { sendZeptoMail } = require("./zepto");

// Lee configuracion/tienda.mailProvider.{funcionKey} para decidir Gmail vs ZeptoMail
// por función — permite migrar de a un mail por vez y volver atrás sin redeploy.
async function _resolverProveedorMail(funcionKey) {
  try {
    const snap = await db.collection("configuracion").doc("tienda").get();
    return snap.data()?.mailProvider?.[funcionKey] || "gmail";
  } catch (e) {
    logger.warn(`No se pudo leer mailProvider.${funcionKey}, uso gmail por defecto:`, e.message);
    return "gmail";
  }
}

// Verifica que el request tenga un token de admin válido
const verificarAuthAdmin = async (req, res) => {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    res.status(401).json({ error: "No autorizado." });
    return false;
  }
  try {
    await admin.auth().verifyIdToken(token);
    return true;
  } catch (e) {
    res.status(403).json({ error: "Token inválido o expirado." });
    return false;
  }
};

// --- HELPERS VISUALES ---
const renderStepperHtml = (estadoActual) => {
    const pasos = [
        { id: 'recibido', label: 'Pedido recibido', icon: '📝' },
        { id: 'pagado', label: 'Pago confirmado', icon: '💳' },
        { id: 'en_preparacion', label: 'Preparando', icon: '☕' },
        { id: 'listo', label: 'Listo para retirar', icon: '🎁' },
        { id: 'finalizado', label: 'Entregado', icon: '✨' }
    ];

    if (estadoActual === 'cancelado') {
        return `
        <div style="margin: 30px 0; padding: 20px; background: #fff5f5; border-radius: 20px; border: 1px solid #ffd7d7; text-align: center; color: #a33; font-size: 15px; font-weight: 700;">
            ↩️ Pedido cancelado
        </div>`;
    }

    if (estadoActual === 'pendiente_devolucion') {
        return `
        <div style="margin: 30px 0; padding: 20px; background: #fff8e1; border-radius: 20px; border: 1px solid #ffe082; text-align: center; color: #7a5000; font-size: 15px; font-weight: 700;">
            📦 Devolución pendiente — esperando recepción del producto en el local
        </div>`;
    }

    let indexActual = pasos.findIndex(p => p.id === estadoActual);
    if (estadoActual === 'pendiente_pago' || estadoActual === 'transferencia') indexActual = 0;
    if (indexActual === -1) indexActual = 0;

    return `
        <div style="margin: 30px 0; padding: 20px; background: #fdfcf7; border-radius: 20px; border: 1px solid #f0eee4;">
            <div style="text-align: left; display: inline-block; width: 100%;">
                ${pasos.map((paso, idx) => {
                    const esCompletado = idx <= indexActual;
                    const esUltimo = idx === pasos.length - 1;
                    const colorPaso = esCompletado ? '#d86634' : '#cccccc';
                    
                    return `
                        <div style="display: flex; align-items: center; margin-bottom: ${esUltimo ? '0' : '15px'};">
                            <div style="min-width: 30px; font-size: 20px; text-align: center; color: ${colorPaso};">
                                ${paso.icon}
                            </div>
                            <div style="margin-left: 15px; font-size: 14px; font-weight: ${idx === indexActual ? 'bold' : 'normal'}; color: ${esCompletado ? '#2b2b2b' : '#999'};">
                                ${paso.label}
                            </div>
                            ${idx === indexActual ? `
                                <span style="margin-left: 10px; font-size: 9px; background: #d86634; color: white; padding: 2px 8px; border-radius: 10px; font-weight: 800; display: inline-block; vertical-align: middle; line-height: 14px; height: 14px;">
                                    AHORA
                                </span>` : ''}
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
};

const emailUser = defineSecret("EMAIL_USER");
const emailPass = defineSecret("EMAIL_PASS");
const STOCKOS_API_KEY = defineSecret("STOCKOS_API_KEY");
const CLARUS_API_KEY = defineSecret("CLARUS_API_KEY");
const CLARUS_ENDPOINT = defineSecret("CLARUS_ENDPOINT");
const TELEGRAM_BOT_TOKEN = defineSecret("TELEGRAM_BOT_TOKEN");
const MAILERLITE_API_KEY = defineSecret("MAILERLITE_API_KEY");
const ZOHO_CAMPAIGNS_REFRESH_TOKEN = defineSecret("ZOHO_CAMPAIGNS_REFRESH_TOKEN");
const ZOHO_CAMPAIGNS_CLIENT_ID = defineSecret("ZOHO_CAMPAIGNS_CLIENT_ID");
const ZOHO_CAMPAIGNS_CLIENT_SECRET = defineSecret("ZOHO_CAMPAIGNS_CLIENT_SECRET");

const { agregarAZohoCampaigns } = require("./campaigns");

const agregarASuscriptores = async (email, nombre, dni) => {
  try {
    await agregarAZohoCampaigns(
      { email, nombre, dni },
      {
        clientId: ZOHO_CAMPAIGNS_CLIENT_ID.value(),
        clientSecret: ZOHO_CAMPAIGNS_CLIENT_SECRET.value(),
        refreshToken: ZOHO_CAMPAIGNS_REFRESH_TOKEN.value(),
      }
    );
  } catch (e) {
    logger.warn("Error agregando a Zoho Campaigns:", e.message);
  }
};
const TELEGRAM_CHAT_ID = "4755184";
const TELEGRAM_GROUP_ID = "-5218118104";
const TELEGRAM_CHAT_IDS = [TELEGRAM_CHAT_ID, TELEGRAM_GROUP_ID];

exports.enviarMailRegistro = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken, ZOHO_CAMPAIGNS_REFRESH_TOKEN, ZOHO_CAMPAIGNS_CLIENT_ID, ZOHO_CAMPAIGNS_CLIENT_SECRET] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const { nombre, mail, dni } = req.body;
      const email = mail;

      const subject = "¡Bienvenido/a al Club de Recompensas!";
      const html = `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b;">
            <h2>¡Bienvenido/a al Club de Cafecitos de Córcega! ☕</h2>
            <p>Hola <strong>${nombre}</strong>, ya estás registrado con el DNI <strong>${dni}</strong>.</p>
            <p>Esta es tu tarjeta, hay que empezar a llenarla:</p>
            <img src="https://corcegacafe.com.ar/css/img/tarjeta-vacia.png" alt="Tarjeta de cafecitos" style="max-width:100%; margin:20px 0; border-radius:16px; box-shadow:0 2px 10px rgba(0,0,0,0.1);">

            <div style="margin-bottom: 30px;">
              <div style="margin-bottom: 12px;">
                <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="display: block; margin: 0 auto; max-width: 120px;">
              </div>
              <div>
                <a href="https://corcegacafe.com.ar/estado.html?dni=${dni}" style="display:inline-block; padding:12px 24px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px;">
                  Ver mi tarjeta
                </a>
              </div>
            </div>

            <p style="margin-top:30px;">Nos vemos pronto en la isla 🏝️.</p>
            <hr style="margin:30px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
            <p style="margin: 0;">Seguinos en Instagram</p>
            <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
              <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
              @corcegacafe
            </a>
          </div>
        `;

      try {
        const proveedor = await _resolverProveedorMail("enviarMailRegistro");
        if (proveedor === "zepto") {
          await sendZeptoMail({ fromKey: "club", to: email, toName: nombre, subject, htmlbody: html, token: zeptoFunctions.zeptoToken.value() });
        } else {
          const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: emailUser.value(), pass: emailPass.value() } });
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: email, subject, html });
        }
        await agregarASuscriptores(email, nombre, dni);
        const logRef = await db.collection("logs").add({
          accion: "enviar_mail_bienvenida",
          detalles: `DNI: ${dni} - ${nombre} - ${email} (vía ${proveedor})`,
          usuario: "Correo_Bienvenida",
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });
        logger.info("Log creado con ID: " + logRef.id);
        logger.info("Correo enviado a " + email);
        res.status(200).send("Correo enviado");
      } catch (error) {
        logger.error("Error al enviar correo:", error);
        res.status(500).send("Error al enviar correo");
      }
    });
  }
);

exports.enviarMailRegistroTA = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken, ZOHO_CAMPAIGNS_REFRESH_TOKEN, ZOHO_CAMPAIGNS_CLIENT_ID, ZOHO_CAMPAIGNS_CLIENT_SECRET] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const { nombre, mail, dni } = req.body;
      const email = mail;

      const subject = "¡Bienvenido/a al Club de Recompensas!";
      const html = `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b;">
            <h2>¡Bienvenido/a al Club de Cafecitos de Córcega! ☕</h2>
            <p>Hola <strong>${nombre}</strong>, ya estás registrado con el DNI <strong>${dni}</strong>.</p>
            <p>Esta es tu tarjeta, hay que empezar a llenarla:</p>
            <img src="https://corcegacafe.com.ar/css/img/tarjeta-vacia-TA.png" alt="Tarjeta de cafecitos" style="max-width:100%; margin:20px 0; border-radius:16px; box-shadow:0 2px 10px rgba(0,0,0,0.1);">

            <div style="margin-bottom: 30px;">
              <div style="margin-bottom: 12px;">
                <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="display: block; margin: 0 auto; max-width: 120px;">
              </div>
              <div>
                <a href="https://corcegacafe.com.ar/estado.html?dni=${dni}" style="display:inline-block; padding:12px 24px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px;">
                  Ver mi tarjeta
                </a>
              </div>
            </div>

            <p style="margin-top:30px;">Nos vemos pronto en la isla 🏝️.</p>
            <hr style="margin:30px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
            <p style="margin: 0;">Seguinos en Instagram</p>
            <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
              <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
              @corcegacafe
            </a>
          </div>
        `;

      try {
        const proveedor = await _resolverProveedorMail("enviarMailRegistroTA");
        if (proveedor === "zepto") {
          await sendZeptoMail({ fromKey: "club", to: email, toName: nombre, subject, htmlbody: html, token: zeptoFunctions.zeptoToken.value() });
        } else {
          const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: emailUser.value(), pass: emailPass.value() } });
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: email, subject, html });
        }
        await agregarASuscriptores(email, nombre, dni);
        const logRef = await db.collection("logs").add({
          accion: "enviar_mail_bienvenida_ig",
          detalles: `DNI: ${dni} - ${nombre} - ${email} (vía ${proveedor})`,
          usuario: "Correo_Bienvenida_ig",
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });
        logger.info("Log creado con ID: " + logRef.id);
        logger.info("Correo enviado a " + email);
        res.status(200).send("Correo enviado");
      } catch (error) {
        logger.error("Error al enviar correo:", error);
        res.status(500).send("Error al enviar correo");
      }
    });
  }
);

exports.enviarMailRegistroIG = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken, ZOHO_CAMPAIGNS_REFRESH_TOKEN, ZOHO_CAMPAIGNS_CLIENT_ID, ZOHO_CAMPAIGNS_CLIENT_SECRET] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const { nombre, mail, dni } = req.body;
      const email = mail;

      const subject = "¡Bienvenido/a al Club de Recompensas!";
      const html = `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b;">
            <h2>¡Bienvenido/a al Club de Cafecitos de Córcega! ☕</h2>
            <p>Hola <strong>${nombre}</strong>, ya estás registrado con el DNI <strong>${dni}</strong>.</p>
            <p>Esta es tu tarjeta, hay que empezar a llenarla:</p>
            <img src="https://corcegacafe.com.ar/css/img/tarjeta-vacia-IG.png" alt="Tarjeta de cafecitos" style="max-width:100%; margin:20px 0; border-radius:16px; box-shadow:0 2px 10px rgba(0,0,0,0.1);">

            <div style="margin-bottom: 30px;">
              <div style="margin-bottom: 12px;">
                <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="display: block; margin: 0 auto; max-width: 120px;">
              </div>
              <div>
                <a href="https://corcegacafe.com.ar/estado.html?dni=${dni}" style="display:inline-block; padding:12px 24px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px;">
                  Ver mi tarjeta
                </a>
              </div>
            </div>

            <p style="margin-top:30px;">Nos vemos pronto en la isla 🏝️.</p>
            <hr style="margin:30px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
            <p style="margin: 0;">Seguinos en Instagram</p>
            <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
              <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
              @corcegacafe
            </a>
          </div>
        `;

      try {
        const proveedor = await _resolverProveedorMail("enviarMailRegistroIG");
        if (proveedor === "zepto") {
          await sendZeptoMail({ fromKey: "club", to: email, toName: nombre, subject, htmlbody: html, token: zeptoFunctions.zeptoToken.value() });
        } else {
          const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: emailUser.value(), pass: emailPass.value() } });
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: email, subject, html });
        }
        await agregarASuscriptores(email, nombre, dni);
        const logRef = await db.collection("logs").add({
          accion: "enviar_mail_bienvenida_ig",
          detalles: `DNI: ${dni} - ${nombre} - ${email} (vía ${proveedor})`,
          usuario: "Correo_Bienvenida_ig",
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });
        logger.info("Log creado con ID: " + logRef.id);
        logger.info("Correo enviado a " + email);
        res.status(200).send("Correo enviado");
      } catch (error) {
        logger.error("Error al enviar correo:", error);
        res.status(500).send("Error al enviar correo");
      }
    });
  }
);

exports.enviarMailFelicitaciones = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const { nombre, mail, dni } = req.body;
      const email = mail;

      const subject = "🎉 ¡Completaste tu tarjeta! Te invitamos tu próximo café";
      const html = `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b;">
            <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="max-width:110px; margin-bottom:20px;">
            <h2 style="margin:0 0 8px; color:#2b2b2b;">¡Lo lograste, ${nombre}! 🎉</h2>
            <p style="margin:0 0 20px; color:#666; font-size:15px; line-height:1.6;">Completaste tu tarjeta de cafecitos — te invitamos tu próximo café.</p>

            <div style="background:#f0f7ff; border:1.5px solid #cce0ff; border-radius:14px; padding:16px; margin:0 0 20px;">
              <div style="font-size:11px; color:#666; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:4px;">Tu premio</div>
              <div style="font-size:1.25rem; font-weight:900; color:#1a4a8a;">☕ Te invitamos tu próximo café</div>
            </div>

            <img src="https://corcegacafe.com.ar/css/img/tarjeta-llena.png" alt="Tarjeta completa" style="max-width:100%; margin:0 0 20px; border-radius:16px; box-shadow:0 2px 10px rgba(0,0,0,0.1);">

            <a href="https://corcegacafe.com.ar/estado.html?dni=${dni}" style="display:inline-block; padding:12px 24px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px;">
              Ver mi estado
            </a>

            <p style="margin-top:26px; color:#999; font-size:13px;">Pasá cuando quieras, te esperamos en la isla 🏝️.</p>

            <div style="margin-top:20px; padding-top:18px; border-top:1px dashed #eee; font-size:12.5px; color:#999; text-align:left;">
              PD: mientras tanto, ¿ya conocés nuestra <a href="https://corcegacafe.com.ar/tienda.html" style="color:#d86634; font-weight:700; text-decoration:none;">tienda online</a>? Café en grano, merch y pastelería para llevar.
            </div>

            <hr style="margin:26px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
            <p style="margin: 0;">Seguinos en Instagram</p>
            <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
              <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
              @corcegacafe
            </a>
          </div>
        `;

      try {
        const proveedor = await _resolverProveedorMail("enviarMailFelicitaciones");

        if (proveedor === "zepto") {
          await sendZeptoMail({
            fromKey: "club",
            to: email,
            toName: nombre,
            subject,
            htmlbody: html,
            token: zeptoFunctions.zeptoToken.value(),
          });
        } else {
          const transporter = nodemailer.createTransport({
            service: "gmail",
            auth: { user: emailUser.value(), pass: emailPass.value() },
          });
          await transporter.sendMail({
            from: `Córcega Café <${emailUser.value()}>`,
            to: email,
            subject,
            html,
          });
        }

        const logRef = await db.collection("logs").add({
          accion: "enviar_mail_felicitaciones",
          detalles: `DNI: ${dni} - ${nombre} - ${email} (vía ${proveedor})`,
          usuario: "Correo_Felicitacion",
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });
        logger.info("Log de felicitación creado: " + logRef.id);
        res.status(200).send("Correo de felicitación enviado");
      } catch (error) {
        logger.error("Error al enviar correo de felicitación:", error);
        res.status(500).send("Error al enviar correo de felicitación");
      }
    });
  }
);

exports.selloCumpleaniosDiario = onSchedule(
  {
    schedule: "0 8 * * *", // todos los días a las 8:00
    timeZone: "America/Argentina/Buenos_Aires",
    secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken],
  },
  async (event) => {
    const snapshot = await db.collection("clientes").get();
    const hoy = new Date();
    const dia = hoy.getDate();
    const mes = hoy.getMonth() + 1;

    const proveedor = await _resolverProveedorMail("selloCumpleaniosDiario");
    const transporter = proveedor === "zepto" ? null : nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: emailUser.value(),
        pass: emailPass.value(),
      },
    });

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const { nombre, email, dni, cumple_dia, cumple_mes, sello_cumpleanios_activo } = data;

      if (
        cumple_dia === dia &&
        cumple_mes === mes &&
        !sello_cumpleanios_activo &&
        email
      ) {
        await db.collection("clientes").doc(doc.id).update({
          sello_cumpleanios_activo: true,
          sello_cumpleanios_ultimo: hoy.getFullYear(),
        });
        // Sumar un café adicional por cumpleaños
        await db.collection("clientes").doc(doc.id).update({
          cafes: admin.firestore.FieldValue.increment(1),
          cafes_acumulados_total: admin.firestore.FieldValue.increment(1),
        });

        const subject = "¡Feliz cumpleaños! 🎂 Te regalamos un sello";
        const html = `
            <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b;">
  <h2>¡Feliz cumple, ${nombre}! 🎉</h2>
  <p>Hoy es tu día, y queremos regalarte un sello especial en tu tarjeta de cafecitos.</p>
  <p>Ya está activo, y se va a usar automáticamente la próxima vez que pases por el café.</p>

  <div style="margin-bottom: 30px;">
    <div style="margin-bottom: 12px;">
      <img src="https://corcegacafe.com.ar/css/img/sello_cumpleanos.png" alt="Sello de cumpleaños" style="max-width:140px; margin:0 auto 16px; border-radius:50%; box-shadow:0 2px 10px rgba(0,0,0,0.1); display:block;">
    </div>
    <div>
      <a href="https://corcegacafe.com.ar/estado.html?dni=${dni}" style="display:inline-block; padding:12px 24px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px;">
        Ver mi tarjeta
      </a>
    </div>
  </div>

  <p style="margin-top:30px;">Te esperamos para festejarlo como se debe 🐎.</p>
  <hr style="margin:30px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
  <p style="margin: 0;">Seguinos en Instagram</p>
  <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
    <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
    @corcegacafe
  </a>
</div>
          `;

        try {
          if (proveedor === "zepto") {
            await sendZeptoMail({ fromKey: "club", to: email, toName: nombre, subject, htmlbody: html, token: zeptoFunctions.zeptoToken.value() });
          } else {
            await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: email, subject, html });
          }
          await db.collection("logs").add({
            accion: "sello_cumpleanios_auto",
            detalles: `DNI: ${dni} - ${nombre} - ${email} (vía ${proveedor})`,
            usuario: "Cron_Cumpleaños",
            timestamp: admin.firestore.FieldValue.serverTimestamp(),
          });
          logger.info(`✅ Cumpleaños activado y correo enviado a ${email}`);
        } catch (error) {
          logger.error("❌ Error al enviar mail de cumpleaños:", error);
        }
      }
    }
  }
);

// ============================================
// CARRITO ABANDONADO
// ============================================
// Argentina no tiene horario de verano desde 2009 → offset fijo UTC-3.
// Evitamos usar getHours()/setHours() del runtime (que corre en UTC en
// Cloud Functions) y en cambio desplazamos el instante para leer/escribir
// la hora de pared de Argentina con los getters/setters UTC.
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;

function _argentinaParts(date) {
  const shifted = new Date(date.getTime() + AR_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function _argentinaDate(year, month, day, hour, minute) {
  return new Date(Date.UTC(year, month, day, hour, minute) - AR_OFFSET_MS);
}

// Calcula cuándo debe salir el recordatorio de carrito abandonado, según el
// modo elegido en admin (configuracion/tienda.carritoAbandonado):
//  - "mismaHora": al día siguiente, a la misma hora del abandono si cae
//    dentro de [horaMin, horaMax]; si no, a horaMax del día siguiente.
//  - "xHoras": abandono + xHoras horas, pero si eso cae fuera de
//    [horaMin, horaMax] se empuja a la próxima apertura de esa ventana.
function _calcularHorarioEnvioCarrito(abandonoUTC, modo, xHoras, horaMin, horaMax) {
  if (modo === "xHoras") {
    const objetivoUTC = new Date(abandonoUTC.getTime() + xHoras * 60 * 60 * 1000);
    const p = _argentinaParts(objetivoUTC);
    const horaDecimal = p.hour + p.minute / 60;
    if (horaDecimal > horaMax) return _argentinaDate(p.year, p.month, p.day + 1, horaMin, 0);
    if (horaDecimal < horaMin) return _argentinaDate(p.year, p.month, p.day, horaMin, 0);
    return objetivoUTC;
  }
  const p = _argentinaParts(abandonoUTC);
  const horaDecimal = p.hour + p.minute / 60;
  if (horaDecimal >= horaMin && horaDecimal <= horaMax) {
    return _argentinaDate(p.year, p.month, p.day + 1, p.hour, p.minute);
  }
  return _argentinaDate(p.year, p.month, p.day + 1, horaMax, 0);
}

// Revalida stock actual de cada ítem del carrito guardado contra el catálogo.
// Los combos no se revalidan acá (no tenemos el motor de combos del cliente
// disponible en el backend) — se revalidan igual al restaurar el carrito y,
// en última instancia, en el checkout, así que nunca se vende sin stock real.
async function _revisarStockCarrito(items) {
  const itemsDisponibles = [];
  const itemsSinStock = [];
  for (const item of items) {
    if (item.stockIlimitado === true || item.esCombo) { itemsDisponibles.push(item); continue; }
    try {
      const pSnap = await db.collection("productos").doc(item.id).get();
      if (!pSnap.exists) { itemsSinStock.push(item); continue; }
      const p = pSnap.data();
      let stockOk;
      if (item.variantKey && p.tieneVariantes && p.variantes) {
        const v = p.variantes[item.variantKey];
        stockOk = v ? (v.stockIlimitado || (v.stock || 0) >= item.qty) : false;
      } else {
        stockOk = p.stockIlimitado || (p.stock || 0) >= item.qty;
      }
      if (stockOk) itemsDisponibles.push(item); else itemsSinStock.push(item);
    } catch (e) {
      itemsDisponibles.push(item); // ante error de red no lo sacamos del mail
    }
  }
  return { itemsDisponibles, itemsSinStock };
}

function _buildHtmlCarritoAbandonado({ nombre, dni, items, itemsSinStock, esPrimeraCompra }) {
  const filasItems = items.map((item) => {
    const detalle = item.variantLabel || item.comboVariantLabel;
    return `
      <tr>
        <td style="font-family:Georgia,serif;color:#ffffff;font-size:15px;padding:8px 0;border-bottom:1px solid #144a58;">
          ${item.nombre}${detalle ? ` <span style="color:#7fa8b3;font-size:12px;">(${detalle})</span>` : ""}
        </td>
        <td align="right" style="font-family:Georgia,serif;color:#c8c8c8;font-size:14px;padding:8px 0;border-bottom:1px solid #144a58;">x${item.qty}</td>
        <td align="right" style="font-family:Georgia,serif;color:#ffffff;font-size:15px;padding:8px 0;border-bottom:1px solid #144a58;width:90px;">$${Number((item.precio || 0) * item.qty).toLocaleString("es-AR")}</td>
      </tr>`;
  }).join("");

  const bloqueSinStock = itemsSinStock.length > 0 ? `
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px;background-color:#2a1815;border-left:3px solid #eb6f53;border-radius:4px;">
        <tr><td style="padding:14px 20px;">
          <p style="font-family:Georgia,serif;color:#f0c4b8;font-size:13.5px;line-height:1.6;margin:0;">
            ☹ Lamentablemente ${itemsSinStock.map((i) => `<strong>${i.nombre}</strong>`).join(", ")} ya no ${itemsSinStock.length > 1 ? "tienen" : "tiene"} stock disponible — lo${itemsSinStock.length > 1 ? "s" : ""} sacamos de tu carrito, pero el resto sigue guardado para vos.
          </p>
        </td></tr>
      </table>` : "";

  const bloqueCupon = esPrimeraCompra ? `
      <p style="font-family:Georgia,serif;color:#008ba4;font-size:17px;line-height:1.75;margin:0 0 8px;font-style:italic;">
        Y tu 15% OFF de bienvenida sigue activo para esta compra.
      </p>` : "";

  const token = dni ? Buffer.from(String(dni)).toString("base64") : "";
  const unsubscribeUrl = `https://corcegacafe.com.ar/cancelar.html?id=${token}`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Córcega — Algo quedó pendiente acá</title>
  <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,700;1,400&family=Syncopate:wght@400;700&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background-color:#f0ebe4;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f0ebe4;">
    <tr>
      <td align="center" style="padding:24px 16px;">
        <table width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">

          <tr>
            <td style="background-color:#01323f;padding:36px 40px;text-align:center;">
              <p style="font-family:'Syncopate',Arial,sans-serif;color:#ffffff;font-size:28px;font-weight:700;letter-spacing:8px;text-transform:uppercase;margin:0;">CÓRCEGA</p>
              <p style="font-family:'Syncopate',Arial,sans-serif;color:#008ba4;font-size:9px;font-weight:400;letter-spacing:5px;text-transform:uppercase;margin:6px 0 0;">rebeldía cafetera</p>
            </td>
          </tr>

          <tr>
            <td style="background-color:#eb6f53;padding:52px 40px 44px;text-align:center;">
              <h1 style="font-family:'Playfair Display',Georgia,serif;color:#ffffff;font-size:34px;margin:0;line-height:1.2;letter-spacing:0.5px;">ALGO QUEDÓ<br>PENDIENTE ACÁ</h1>
              <p style="font-family:'Syncopate',Arial,sans-serif;color:#01323f;font-size:11px;letter-spacing:4px;margin:20px 0 0;text-transform:uppercase;font-weight:700;">y te guardamos todo &nbsp;☕</p>
            </td>
          </tr>

          <tr>
            <td style="background-color:#01323f;padding:48px 48px 8px;">
              <p style="font-family:Georgia,serif;color:#ffffff;font-size:16px;line-height:1.75;margin:0 0 22px;">Hola${nombre ? ` <strong>${nombre}</strong>` : ""},</p>
              <p style="font-family:Georgia,serif;color:#ffffff;font-size:16px;line-height:1.75;margin:0 0 28px;">Estabas armando tu pedido y quedó a mitad de camino. Tranqui — guardamos todo tal cual lo dejaste:</p>

              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;background-color:#0a3f4d;border-radius:6px;">
                <tr><td style="padding:20px 24px;">
                  <table width="100%" cellpadding="0" cellspacing="0" border="0">
                    ${filasItems}
                  </table>
                </td></tr>
              </table>

              ${bloqueSinStock}
              ${bloqueCupon}

              <table cellpadding="0" cellspacing="0" border="0" style="margin:32px auto 8px;">
                <tr><td style="background-color:#eb6f53;border-radius:3px;text-align:center;padding:15px 36px;">
                  <a href="https://corcegacafe.com.ar/tienda-cuenta.html?redirect=${encodeURIComponent("tienda.html?carrito=recuperado")}" style="font-family:'Syncopate',Arial,sans-serif;color:#ffffff;font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;text-decoration:none;">Volver a mi carrito</a>
                </td></tr>
              </table>

              <p style="font-family:Georgia,serif;color:#7fa8b3;font-size:12.5px;line-height:1.6;margin:24px 0 0;text-align:center;">Reservamos el stock por poco tiempo cuando vuelvas a agregarlo al carrito — no te quedes esperando.</p>
            </td>
          </tr>

          <tr>
            <td style="background-color:#f0ebe4;padding:28px 40px;text-align:center;">
              <p style="font-family:Georgia,serif;color:#8a8378;font-size:11.5px;line-height:1.6;margin:0;">
                Recibiste este mail porque tenés una cuenta en Club Córcega.<br>
                ${token ? `Si no querés más recordatorios de este tipo, podés <a href="${unsubscribeUrl}" style="color:#8a8378;text-decoration:underline;">gestionar tus preferencias aquí</a>.` : ""}
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

exports.revisarCarritosAbandonados = onSchedule(
  {
    schedule: "*/15 * * * *", // cada 15 minutos
    timeZone: "America/Argentina/Buenos_Aires",
    secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken],
  },
  async (event) => {
    const configSnap = await db.collection("configuracion").doc("tienda").get();
    const cfg = configSnap.data()?.carritoAbandonado;
    if (!cfg?.habilitado) return;

    const modo = cfg.modo === "xHoras" ? "xHoras" : "mismaHora";
    const horaMin = Number.isFinite(cfg.horaMin) ? cfg.horaMin : 10;
    const horaMax = Number.isFinite(cfg.horaMax) ? cfg.horaMax : 20;
    const xHoras = Number.isFinite(cfg.xHoras) ? cfg.xHoras : 6;

    const proveedor = await _resolverProveedorMail("recordatorioCarritoAbandonado");
    const transporter = proveedor === "zepto" ? null : nodemailer.createTransport({
      service: "gmail",
      auth: { user: emailUser.value(), pass: emailPass.value() },
    });

    const snap = await db.collection("carritos_guardados").get();
    const ahora = new Date();

    for (const docSnap of snap.docs) {
      const uid = docSnap.id;
      const data = docSnap.data();
      const items = data.items || [];
      if (items.length === 0) continue;

      const actualizado = data.actualizado?.toDate ? data.actualizado.toDate() : null;
      if (!actualizado) continue;
      const actualizadoMillis = actualizado.getTime();
      if (data.emailEnviadoPara === actualizadoMillis) continue; // ya se le mandó para este estado del carrito

      const horarioObjetivo = _calcularHorarioEnvioCarrito(actualizado, modo, xHoras, horaMin, horaMax);
      if (ahora < horarioObjetivo) continue; // todavía no le toca

      try {
        // ¿ya compró desde que abandonó el carrito? → se convirtió, no mandamos nada
        const ordenesDesdeAbandono = await db.collection("ordenes")
          .where("cliente.uid", "==", uid)
          .where("timestamp", ">", actualizado)
          .limit(1).get();
        if (!ordenesDesdeAbandono.empty) {
          await docSnap.ref.delete();
          continue;
        }

        // ¿alguna vez compró? define si mostramos el cupón de bienvenida
        const algunaOrden = await db.collection("ordenes").where("cliente.uid", "==", uid).limit(1).get();
        const esPrimeraCompra = algunaOrden.empty;

        const usuarioSnap = await db.collection("usuarios_tienda").doc(uid).get();
        const usuario = usuarioSnap.data();
        if (!usuario?.email) { await docSnap.ref.delete(); continue; }

        const { itemsDisponibles, itemsSinStock } = await _revisarStockCarrito(items);
        if (itemsDisponibles.length === 0) { await docSnap.ref.delete(); continue; }

        const subject = "Algo quedó pendiente acá ☕";
        const html = _buildHtmlCarritoAbandonado({
          nombre: usuario.nombre || "",
          dni: usuario.dni || "",
          items: itemsDisponibles,
          itemsSinStock,
          esPrimeraCompra,
        });

        if (proveedor === "zepto") {
          await sendZeptoMail({ fromKey: "tienda", to: usuario.email, toName: usuario.nombre, subject, htmlbody: html, token: zeptoFunctions.zeptoToken.value() });
        } else {
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: usuario.email, subject, html });
        }

        await docSnap.ref.update({
          emailEnviadoPara: actualizadoMillis,
          emailEnviadoEn: admin.firestore.FieldValue.serverTimestamp(),
        });

        // Registro histórico (para el panel de admin): a diferencia del doc "vivo" en
        // carritos_guardados (que se pisa/borra), este queda para siempre y trackea si
        // el cliente volvió por el link del mail y si terminó comprando.
        await db.collection("carritos_abandonados_log").add({
          uid,
          nombre: usuario.nombre || "",
          email: usuario.email,
          items: itemsDisponibles,
          abandonadoEn: actualizado,
          mailEnviadoEn: admin.firestore.FieldValue.serverTimestamp(),
          recuperado: false,
          recuperadoEn: null,
          convertido: false,
          convertidoEn: null,
          ordenId: null,
        });

        logger.info(`✅ Mail de carrito abandonado enviado a ${usuario.email} (uid ${uid})`);
      } catch (error) {
        logger.error(`❌ Error procesando carrito abandonado de uid ${uid}:`, error);
      }
    }
  }
);

exports.enviarMailAniversario = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken], timeoutSeconds: 540, memory: "512MiB" },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!await verificarAuthAdmin(req, res)) return;
      const { dnisPrueba, esMasivo } = req.body;
      const adminUser = "Admin_Panel";

      const proveedor = await _resolverProveedorMail("enviarMailAniversario");
      const transporter = proveedor === "zepto" ? null : nodemailer.createTransport({
        service: "gmail",
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        auth: {
          user: emailUser.value(),
          pass: emailPass.value(),
        },
      });

      const subjectAniversario = "¡Aniversario Córcega 24/01!";
      const htmlAniversario = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light only" />
    <title>Aniversario Córcega</title>
    <style>
      :root { color-scheme: light only; }
      html, body { background-color: #fdfcf7 !important; margin: 0; padding: 0; }

      @media (prefers-color-scheme: dark) {
        .body-bg { background-color: #fdfcf7 !important; }
      }
    </style>
  </head>
  <body style="margin:0; padding:0; background-color:#fdfcf7;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#fdfcf7;">
      <tr>
        <td align="center" style="padding:20px 12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width:600px; width:100%;">
            <tr>
              <td align="center" style="padding:0;">
                <img
                  src="https://corcegacafe.com.ar/css/img/FlyerAniversario.jpg"
                  alt="Aniversario Córcega"
                  style="display:block; width:100%; max-width:600px; height:auto; border:0;"
                />
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:20px 0;">
                <p style="font-family:Arial, sans-serif; font-size:14px; color:#2b2b2b; margin:0;">
                  Nos vemos en la isla 🏝️<br/>
                  <strong>Equipo Córcega 🐎</strong>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

      let listaEnvio = [];

      try {
        if (dnisPrueba && Array.isArray(dnisPrueba) && dnisPrueba.length > 0) {
          // Modo prueba: enviar solo a DNIs específicos
          for (const dni of dnisPrueba) {
            const docRef = db.collection("clientes").doc(dni.toString().trim());
            const snap = await docRef.get();
            if (snap.exists) {
              const data = snap.data();
              const email = (data.email || data.mail || "").trim();
              if (email && email.includes("@")) {
                listaEnvio.push({
                  dni: dni.toString().trim(),
                  email: email,
                  nombre: data.nombre || "Cliente",
                  yaEnviado: data.mailaniversario === true
                });
              }
            }
          }
        } else if (esMasivo) {
          // Modo masivo: todos los clientes que NO tienen mailaniversario = true
          const snapshot = await db.collection("clientes").get();
          snapshot.forEach(doc => {
            const data = doc.data();
            const email = (data.email || data.mail || "").trim().toLowerCase();
            // Solo agregar si tiene email válido Y no se le envió antes
            if (email && email.includes("@") && data.mailaniversario !== true) {
              listaEnvio.push({
                dni: doc.id,
                email: email,
                nombre: data.nombre || "Cliente",
                yaEnviado: false
              });
            }
          });
        }

        if (listaEnvio.length === 0) {
          return res.status(400).send({ error: "No hay destinatarios válidos o todos ya recibieron el mail." });
        }

        const resultados = { exitosos: 0, fallidos: 0, yaEnviados: 0, errores: [] };

        // Log inicial
        await db.collection("logs").add({
          accion: "inicio_campana_aniversario",
          detalles: `Iniciando envío a ${listaEnvio.length} destinatarios.`,
          usuario: adminUser,
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });

        // Enviamos en lotes (chunks) para no saturar
        const chunkSize = 15;
        for (let i = 0; i < listaEnvio.length; i += chunkSize) {
          const chunk = listaEnvio.slice(i, i + chunkSize);

          await Promise.all(chunk.map(async (target) => {
            // Si ya fue enviado (solo aplica en modo prueba), saltear
            if (target.yaEnviado) {
              resultados.yaEnviados++;
              logger.info(`⚠️ ${target.email} ya recibió el mail anteriormente (DNI: ${target.dni})`);
              return;
            }

            try {
              if (proveedor === "zepto") {
                await sendZeptoMail({ fromKey: "club", to: target.email, toName: target.nombre, subject: subjectAniversario, htmlbody: htmlAniversario, token: zeptoFunctions.zeptoToken.value() });
              } else {
                await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: target.email, subject: subjectAniversario, html: htmlAniversario });
              }

              // Marcar el usuario como que ya recibió el mail
              await db.collection("clientes").doc(target.dni).update({
                mailaniversario: true
              });

              resultados.exitosos++;
              logger.info(`✅ Mail enviado y marcado: ${target.email} (DNI: ${target.dni})`);
            } catch (err) {
              resultados.fallidos++;
              resultados.errores.push({ dni: target.dni, email: target.email, error: err.message });
              logger.error(`❌ Error enviando a ${target.email}:`, err);
            }
          }));

          // Log parcial cada lote
          logger.info(`Progreso: ${Math.min(i + chunk.length, listaEnvio.length)}/${listaEnvio.length}`);
        }

        if (resultados.fallidos > 0) {
          await db.collection("logs").add({
            accion: "mail_aniversario_fallidos",
            detalles: `Emails fallidos (${resultados.fallidos}): ` + resultados.errores.map(e => `${e.dni} - ${e.email} (${e.error})`).join(", ").substring(0, 1500),
            usuario: adminUser,
            timestamp: admin.firestore.FieldValue.serverTimestamp()
          });
        }

        await db.collection("logs").add({
          accion: esMasivo ? "mail_aniversario_masivo_finalizado" : "mail_aniversario_prueba",
          detalles: `FIN CAMPAÑA ANIVERSARIO (vía ${proveedor}). Exitosos: ${resultados.exitosos}, Ya enviados: ${resultados.yaEnviados}, Fallidos: ${resultados.fallidos}. Total procesados: ${listaEnvio.length}`,
          usuario: adminUser,
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });

        res.status(200).send(resultados);
      } catch (error) {
        logger.error("Error en proceso masivo de aniversario:", error);
        res.status(500).send({ error: error.message });
      }
    });
  }
);

exports.uploadMenuToGitHub = require('./upload').uploadMenuToGitHub;
exports.generarTraduccionesPlato = require('./traducciones').generarTraduccionesPlato;

// Campañas en modo "HTML completo": el diseño viene armado desde el admin (con su propio
// logo y pie). Solo se le agrega lo obligatorio: link de baja, pixel de apertura y
// seguimiento de clics en los links http(s).
// Gmail reemplaza cada emoji por un <img>. Si el diseño trae una regla general
// "img { display:block }", los emojis quedan cada uno en su renglón. Se saca el
// display:block de esa regla y se pone en línea en las <img> del diseño.
function _arreglarEmojisGmail(html) {
  const reglaImg = /((?:^|[{};,>])\s*img\s*\{)([^}]*)\}/gi;
  let tocado = false;
  let out = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, abre, css, cierra) => {
    const nuevo = css.replace(reglaImg, (r, sel, cuerpo) => {
      if (!/display\s*:\s*block/i.test(cuerpo)) return r;
      tocado = true;
      return `${sel}${cuerpo.replace(/display\s*:\s*block\s*(!important)?\s*;?/gi, "")}}`;
    });
    return abre + nuevo + cierra;
  });
  if (!tocado) return html;
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const estilo = tag.match(/\bstyle\s*=\s*(["'])([\s\S]*?)\1/i);
    if (!estilo) return tag.replace(/^<img\b/i, '<img style="display:block;"');
    if (/display\s*:/i.test(estilo[2])) return tag;
    return tag.replace(estilo[0], `style=${estilo[1]}display:block;${estilo[2]}${estilo[1]}`);
  });
  return out;
}

// Pide modo claro a los clientes que lo respetan (Mail de iPhone/Mac, Outlook, etc.).
// La app de Gmail lo ignora: para ella el diseño tiene que traer sus propios trucos.
function _pedirModoClaro(html) {
  if (/name\s*=\s*["']color-scheme["']/i.test(html)) return html;
  const metas = '<meta name="color-scheme" content="light only">' +
    '<meta name="supported-color-schemes" content="light only">' +
    '<style>:root{color-scheme:light only;supported-color-schemes:light only;}</style>';
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, (h) => h + metas);
  return metas + html;
}

function _armarHtmlCampanaLibre(html, { unsubscribeUrl, pixelUrl, urlSeguimiento }) {
  let out = _pedirModoClaro(_arreglarEmojisGmail(html));
  if (urlSeguimiento) {
    out = out.replace(/(<a\b[^>]*?\bhref\s*=\s*)(["'])(https?:\/\/[^"']+)\2/gi,
      (m, antes, comilla, url) => `${antes}${comilla}${urlSeguimiento(url.replace(/&amp;/g, "&"))}${comilla}`);
  }
  const pie = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  <tr><td align="center" style="padding:16px 24px 32px;font-family:Arial,sans-serif;font-size:11px;line-height:17px;color:#8a8a8a;">
    Recibís este correo por ser cliente de Córcega Café.<br>
    Si no querés recibir más promociones o novedades por este medio, podés
    <a href="${unsubscribeUrl}" style="color:#8a8a8a;text-decoration:underline;">gestionar tus preferencias acá</a>.
  </td></tr>
</table>
${pixelUrl ? `<img src="${pixelUrl}" width="1" height="1" border="0" style="display:none;" alt="">` : ""}`;
  const cierre = out.search(/<\/body>/i);
  return cierre === -1 ? out + pie : out.slice(0, cierre) + pie + "\n" + out.slice(cierre);
}

exports.enviarMailCampana = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken], timeoutSeconds: 540, memory: "512MiB" },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!await verificarAuthAdmin(req, res)) return;
      const { asunto, cuerpo, imagenUrl, dnisPrueba, esMasivo, campanaId, tipo, html } = req.body;
      const adminUser = "Admin_Panel";
      const esHtml = tipo === "html";
      // La prueba no marca al cliente ni la campaña como enviada: se puede repetir
      // y quien la recibió también recibe el envío masivo.
      const esPrueba = !esMasivo;

      if (esHtml) {
        if (!asunto || !html || !html.trim()) {
          return res.status(400).send({ error: "Asunto y HTML son requeridos." });
        }
        if (/src\s*=\s*["']?data:/i.test(html)) {
          return res.status(400).send({ error: "El HTML tiene imágenes embebidas (data:). Hay que subirlas antes de enviar." });
        }
        // Imágenes que no están en internet (ej. file:///C:/Users/... o rutas relativas): llegarían rotas
        const fotosLocales = (html.match(/<img\b[^>]*\bsrc\s*=\s*(?:"(?!https?:\/\/)|'(?!https?:\/\/)|(?!["']|https?:\/\/))/gi) || []);
        if (fotosLocales.length) {
          return res.status(400).send({ error: `El HTML tiene ${fotosLocales.length} imagen(es) que no están subidas a internet (por ejemplo, rutas de una compu). Volvé a cargar el archivo con las fotos metidas adentro.` });
        }
      } else if (!asunto || !imagenUrl) {
        return res.status(400).send({ error: "Asunto e imagen son requeridos." });
      }

      const proveedor = await _resolverProveedorMail("enviarMailCampana");
      const transporter = proveedor === "zepto" ? null : nodemailer.createTransport({
        service: "gmail",
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        auth: {
          user: emailUser.value(),
          pass: emailPass.value(),
        },
      });

      let listaEnvio = [];

      try {
        if (dnisPrueba && Array.isArray(dnisPrueba) && dnisPrueba.length > 0) {
          for (const dni of dnisPrueba) {
            const snap = await db.collection("clientes").doc(dni.toString().trim()).get();
            if (snap.exists) {
              const data = snap.data();
              const email = (data.email || data.mail || "").trim();
              const noMailing = data.noMailing === true;
              if (email && email.includes("@") && !noMailing) {
                listaEnvio.push({
                  dni: snap.id,
                  email,
                  nombre: data.nombre || "Cliente",
                  yaEnviado: false
                });
              }
            }
          }
        } else if (esMasivo) {
          const snapshot = await db.collection("clientes").get();
          const emailsUnicos = new Set();
          snapshot.forEach(doc => {
            const data = doc.data();
            const email = (data.email || data.mail || "").trim().toLowerCase();
            const yaEnviado = campanaId && data.campanasRecibidas ? data.campanasRecibidas[campanaId] === true : false;
            const noMailing = data.noMailing === true;

            if (email && email.includes("@") && !emailsUnicos.has(email) && !yaEnviado && !noMailing) {
              emailsUnicos.add(email);
              listaEnvio.push({ dni: doc.id, email, nombre: data.nombre || "Cliente", yaEnviado: false });
            }
          });
        }

        if (listaEnvio.length === 0) {
          return res.status(400).send({ error: "No hay destinatarios válidos, ya recibieron esta campaña o tienen deshabilitado el envío." });
        }

        const resultados = { exitosos: 0, fallidos: 0, yaEnviados: 0, errores: [] };

        await db.collection("logs").add({
          accion: "inicio_campana_personalizada",
          detalles: `Campana: ${asunto}${campanaId ? ' (ID: ' + campanaId + ')' : ''}. Destinatarios: ${listaEnvio.length}`,
          usuario: adminUser,
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });

        const chunkSize = 15;
        for (let i = 0; i < listaEnvio.length; i += chunkSize) {
          const chunk = listaEnvio.slice(i, i + chunkSize);

          await Promise.all(chunk.map(async (target) => {
            if (target.yaEnviado) {
              resultados.yaEnviados++;
              return;
            }

            const token = Buffer.from(target.dni).toString("base64");
            const unsubscribeUrl = `https://corcegacafe.com.ar/cancelar.html?id=${token}`;

            // URLs de tracking
            const pixelUrl = campanaId
              ? `https://trackopen-ioo4dzpz2a-uc.a.run.app?c=${campanaId}&u=${encodeURIComponent(target.dni)}`
              : null;
            const clickUrl = campanaId
              ? `https://trackclick-ioo4dzpz2a-uc.a.run.app?c=${campanaId}&u=${encodeURIComponent(target.dni)}&dest=${encodeURIComponent('https://corcegacafe.com.ar')}`
              : imagenUrl;

            const htmlCampana = esHtml
              ? _armarHtmlCampanaLibre(html, {
                  unsubscribeUrl,
                  pixelUrl,
                  urlSeguimiento: campanaId
                    ? (dest) => `https://trackclick-ioo4dzpz2a-uc.a.run.app?c=${campanaId}&amp;u=${encodeURIComponent(target.dni)}&amp;dest=${encodeURIComponent(dest)}`
                    : null,
                })
              : `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light only" />
    <title>${asunto}</title>
    <style>
      :root { color-scheme: light only; }
      html, body { background-color: #fdfcf7 !important; margin: 0; padding: 0; }
      @media (prefers-color-scheme: dark) { .body-bg { background-color: #fdfcf7 !important; } }
    </style>
  </head>
  <body style="margin:0; padding:0; background-color:#fdfcf7; font-family: Arial, sans-serif;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#fdfcf7;">
      <tr>
        <td align="center" style="padding:20px 12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width:600px; width:100%; background-color:#ffffff; border-radius:12px; overflow:hidden; border:1px solid #e0e0e0;">
            <tr>
              <td align="center" style="padding:30px 20px;">
                 ${cuerpo ? `<div style="font-size:16px; line-height:1.6; color:#2b2b2b; text-align:left; margin-bottom:25px;">${cuerpo.replace(/\n/g, "<br>")}</div>` : ""}
                 <a href="${clickUrl}" style="display:block;">
                   <img src="${imagenUrl}" alt="Flyer" style="display:block; width:100%; border-radius:8px;">
                 </a>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:20px; background-color:#f9f9f9;">
                <p style="font-size:14px; color:#666; margin:0;">
                  Gracias por ser parte del Club Córcega 🏝️<br/>
                  <strong>Equipo Córcega 🐎</strong>
                </p>
                <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Córcega" width="60" style="margin-top:15px; opacity:0.8;">
                <div style="margin-top:25px; padding-top:15px; border-top:1px solid #eee;">
                  <p style="font-size:11px; color:#999; line-height:1.4;">
                    Recibís este correo por ser cliente de Córcega Café.<br>
                    Si no deseás recibir más promociones o novedades por este medio, podés
                    <a href="${unsubscribeUrl}" style="color:#d86634; text-decoration:underline;">gestionar tus preferencias aquí</a>.
                  </p>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
    ${pixelUrl ? `<img src="${pixelUrl}" width="1" height="1" border="0" style="display:none;" alt="">` : ''}
  </body>
</html>`;

            try {
              if (proveedor === "zepto") {
                await sendZeptoMail({ fromKey: "club", to: target.email, toName: target.nombre, subject: asunto, htmlbody: htmlCampana, token: zeptoFunctions.zeptoToken.value() });
              } else {
                await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: target.email, subject: asunto, html: htmlCampana });
              }

              if (campanaId && !esPrueba) {
                // Marcar en cliente (comportamiento previo)
                await db.collection("clientes").doc(target.dni).set({
                  campanasRecibidas: { [campanaId]: true },
                  timestamp_campanas: { [campanaId]: admin.firestore.FieldValue.serverTimestamp() }
                }, { merge: true });

                // Guardar destinatario con tracking
                await db.collection("campanas").doc(campanaId)
                  .collection("destinatarios").doc(target.dni).set({
                    email: target.email,
                    nombre: target.nombre,
                    estado: 'enviado',
                    abierto: false,
                    abiertaEn: null,
                    clickeo: false,
                    clickeadoEn: null,
                    enviadoEn: admin.firestore.FieldValue.serverTimestamp()
                  });
              }

              resultados.exitosos++;
            } catch (err) {
              resultados.fallidos++;
              resultados.errores.push({ email: target.email, error: err.message });

              if (campanaId && !esPrueba) {
                await db.collection("campanas").doc(campanaId)
                  .collection("destinatarios").doc(target.dni).set({
                    email: target.email,
                    nombre: target.nombre,
                    estado: 'error',
                    errorMsg: err.message,
                    abierto: false,
                    clickeo: false,
                    enviadoEn: admin.firestore.FieldValue.serverTimestamp()
                  });
              }
            }
          }));
        }

        await db.collection("logs").add({
          accion: "fin_campana_personalizada",
          detalles: `Resultados${campanaId ? ' (ID: ' + campanaId + ')' : ''} (vía ${proveedor}) - Exitosos: ${resultados.exitosos}, Fallidos: ${resultados.fallidos}`,
          usuario: adminUser,
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });

        // Guardar resumen de envío en el documento de campaña
        if (campanaId && !esPrueba) {
          await db.collection("campanas").doc(campanaId).update({
            status: 'sent',
            totalEnviados: resultados.exitosos,
            totalErrores: resultados.fallidos,
            enviadaEn: admin.firestore.FieldValue.serverTimestamp()
          });
        }

        res.status(200).send(resultados);
      } catch (error) {
        logger.error("Error en mail personalizado:", error);
        res.status(500).send({ error: error.message });
      }
    });
  }
);

// ─── TRACKING: Pixel de apertura ───────────────────────────────────────────
const TRANSPARENT_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'
);

exports.trackOpen = onRequest(
  { region: "us-central1", invoker: "public" },
  async (req, res) => {
    const { c: campanaId, u: clientDni } = req.query;
    if (campanaId && clientDni) {
      try {
        const ref = db.collection("campanas").doc(campanaId)
                      .collection("destinatarios").doc(clientDni);
        const snap = await ref.get();
        if (snap.exists && !snap.data().abierto) {
          await ref.update({
            abierto: true,
            abiertaEn: admin.firestore.FieldValue.serverTimestamp()
          });
        }
      } catch (e) { /* silencioso */ }
    }
    res.set('Content-Type', 'image/gif');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(TRANSPARENT_GIF);
  }
);

// ─── TRACKING: Click en links ───────────────────────────────────────────────
exports.trackClick = onRequest(
  { region: "us-central1", invoker: "public" },
  async (req, res) => {
    const { c: campanaId, u: clientDni, dest } = req.query;
    if (campanaId && clientDni) {
      try {
        const ref = db.collection("campanas").doc(campanaId)
                      .collection("destinatarios").doc(clientDni);
        const snap = await ref.get();
        if (snap.exists && !snap.data().clickeo) {
          await ref.update({
            clickeo: true,
            clickeadoEn: admin.firestore.FieldValue.serverTimestamp()
          });
        }
      } catch (e) { /* silencioso */ }
    }
    const destUrl = dest ? decodeURIComponent(dest) : 'https://corcegacafe.com.ar';
    res.redirect(302, destUrl);
  }
);

const { MercadoPagoConfig, Preference } = require("mercadopago");
const mpAccessToken = defineSecret("MP_ACCESS_TOKEN");
// Integrator ID del desarrollador (partner certificado de Mercado Pago). No es secreto ni cambia
// a quién le llega el cobro (eso lo define el access token); va en el header X-Integrator-Id.
const MP_INTEGRATOR_ID = "dev_98501cd1f01511f1a1b07661552ec0d0";

exports.crearPreferenciaMP = onRequest(
  { region: "us-central1", secrets: [mpAccessToken] },
  (req, res) => {
    corsHandler(req, res, async () => {
      try {
        let { items, orderId, successUrl, backUrl } = req.body;

        if (!orderId) {
          return res.status(400).send("Falta orderId");
        }

        // Siempre consultamos la orden: además de completar los items si no vinieron,
        // ahí vive el descuento del cupón (si se aplicó uno) que hay que respetar acá.
        let descuento = 0;
        const orderDoc = await admin.firestore().collection("ordenes").doc(orderId).get();
        if (orderDoc.exists) {
          const orderData = orderDoc.data();
          if (!items) items = orderData.items;
          descuento = Number(orderData.cuponAplicado?.monto) || 0;
        } else if (!items) {
          return res.status(404).send("Orden no encontrada");
        }

        if (!items || items.length === 0) {
          return res.status(400).send("No hay items para esta orden");
        }

        // Medios de pago por producto: si algún producto restringe medios y no incluye
        // Mercado Pago, no generamos la preferencia (el front ya lo filtra, esto es el respaldo).
        const prodIds = [...new Set(items.map(i => i.id).filter(Boolean))];
        const prodDocs = await Promise.all(prodIds.map(id => admin.firestore().collection("productos").doc(id).get()));
        const noPermiteMP = prodDocs.some(d => {
          const m = d.exists ? d.data().mediosPago : null;
          return Array.isArray(m) && m.length > 0 && !m.includes("mercadopago");
        });
        if (noPermiteMP) {
          return res.status(400).send("Algún producto del pedido no admite Mercado Pago");
        }

        const client = new MercadoPagoConfig({ accessToken: mpAccessToken.value(), options: { integratorId: MP_INTEGRATOR_ID } });
        const preference = new Preference(client);

        const subtotal = items.reduce((s, i) => s + Number(i.precio) * i.qty, 0);
        const totalConDescuento = Math.max(0, subtotal - descuento);

        const body = {
          // Si hay más de un item, o hay un descuento por cupón, mandamos una sola línea
          // con el total ya calculado (MP no soporta descuentos por separado).
          items: (items.length > 1 || descuento > 0)
            ? [{
                id: "pedido",
                title: "Pedido Córcega Café",
                quantity: 1,
                unit_price: totalConDescuento,
                currency_id: "ARS",
                picture_url: "https://corcegacafe.com.ar/css/img/logo-corcega-color.png"
              }]
            : items.map(item => ({
                id: item.id || "prod",
                title: item.nombre,
                quantity: item.qty,
                unit_price: Number(item.precio),
                currency_id: "ARS",
                ...(item.imagenUrl && { picture_url: item.imagenUrl })
              })),
          external_reference: orderId,
          back_urls: {
            success: successUrl || "https://corcegacafe.com.ar/success.html",
            failure: backUrl || "https://corcegacafe.com.ar/checkout.html",
            pending: backUrl || "https://corcegacafe.com.ar/checkout.html"
          },
          auto_return: "approved",
          notification_url: `https://us-central1-corcega-loyalty-club.cloudfunctions.net/webhookMP`
        };

        const result = await preference.create({ body });
        
        res.status(200).json({ 
          id: result.id,
          init_point: result.init_point 
        });
      } catch (error) {
        logger.error("Error creando preferencia MP:", error);
        res.status(500).json({ error: error.message });
      }
    });
  }
);

exports.webhookMP = onRequest(
  { region: "us-central1", secrets: [mpAccessToken] },
  (req, res) => {
    // MP envía un POST con el 'id' del pago o la notificación
    corsHandler(req, res, async () => {
      try {
        const { query } = req;
        const topic = query.topic || query.type;
        const id = query.id || (req.body.data && req.body.data.id);

        if (topic === 'payment' && id) {
          logger.info(`Webhook MP: Recibido pago ID ${id}`);

          // Consultar el estado del pago en Mercado Pago
          const client = new MercadoPagoConfig({ accessToken: mpAccessToken.value(), options: { integratorId: MP_INTEGRATOR_ID } });
          const payment = new (require("mercadopago").Payment)(client);
          
          const paymentData = await payment.get({ id });
          const orderId = paymentData.external_reference;
          const status = paymentData.status;

          logger.info(`Pedido ${orderId} - Estado MP: ${status}`);

          // Los cobros de "Pedí y retirá" (retiro_…) los confirma webhookRetiroMP (functions/retiro.js)
          if (String(orderId || "").startsWith("retiro_")) return res.status(200).send("OK");

          if (orderId && (status === 'approved' || status === 'authorized')) {
            // Idempotencia: verificar si el pago ya fue procesado
            const ordenRef = db.collection("ordenes").doc(orderId);
            const ordenDoc = await ordenRef.get();
            if (ordenDoc.exists && ordenDoc.data().mp_payment_id) {
              logger.info(`Webhook duplicado ignorado para orden ${orderId} (pago ${id} ya procesado).`);
            } else {
              await ordenRef.update({
                  estado: 'pagado',
                  mp_payment_id: String(id),
                  pago_detalles: {
                      metodo: paymentData.payment_method_id,
                      tipo: paymentData.payment_type_id,
                      monto: paymentData.transaction_amount,
                      fecha_aprobado: paymentData.date_approved
                  }
              });
              logger.info(`Orden ${orderId} marcada como PAGADA.`);
            }
          }
        }

        res.status(200).send("OK");
      } catch (error) {
        logger.error("Error en webhook MP:", error);
        res.status(200).send("OK con error"); // Siempre 200 para que MP no reintente
      }
    });
  }
);

// --- TRIGGERS PARA HISTORIAL Y MAILS DE ÓRDENES ---

// Etiqueta del medio de pago para avisos internos (Telegram / mail al local)
function _etiquetaMetodoPago(metodo) {
  switch (metodo) {
    case 'efectivo':      return '💵 EFECTIVO (a cobrar en el local)';
    case 'transferencia': return '🏦 TRANSFERENCIA (pendiente de confirmar)';
    default:              return '💳 MercadoPago';
  }
}

exports.onOrderCreated = onDocumentCreated({
    document: "ordenes/{orderId}",
    region: "us-central1",
    secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken, TELEGRAM_BOT_TOKEN],
}, async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;
    const orderData = snapshot.data();
    const orderId = event.params.orderId;

    // 0. Cerrar el círculo del recordatorio de carrito abandonado, si corresponde
    // (no bloquea el resto del flujo de la orden si falla).
    if (orderData.cliente?.uid) {
        try {
            const logSnap = await db.collection("carritos_abandonados_log")
                .where("uid", "==", orderData.cliente.uid)
                .where("convertido", "==", false)
                .orderBy("mailEnviadoEn", "desc")
                .limit(1)
                .get();
            if (!logSnap.empty) {
                await logSnap.docs[0].ref.update({
                    convertido: true,
                    convertidoEn: admin.firestore.FieldValue.serverTimestamp(),
                    ordenId: orderId,
                });
            }
        } catch (e) { logger.warn("No se pudo cerrar el log de carrito abandonado:", e.message); }
    }

    // 1. Obtener número de orden correlativo usando una transacción
    const counterRef = db.collection("metadata").doc("ordenes");
    let orderNumber = "0000";

    try {
        orderNumber = await db.runTransaction(async (t) => {
            const doc = await t.get(counterRef);
            let nextNum = 1;
            if (doc.exists) {
                nextNum = (doc.data().lastNumber || 0) + 1;
            }
            t.set(counterRef, { lastNumber: nextNum }, { merge: true });
            return nextNum.toString().padStart(4, '0');
        });
    } catch (e) {
        logger.error("Error en transacción de número de orden:", e);
        orderNumber = orderId.substring(0, 6).toUpperCase();
    }

    // 2. Descontar Stock si corresponde
    try {
        const batch = db.batch();
        for (const item of orderData.items) {
            const productRef = db.collection("productos").doc(item.id);
            const productDoc = await productRef.get();

            if (productDoc.exists) {
                const pData = productDoc.data();

                if (pData.esCombo && Array.isArray(pData.componentIds) && pData.componentIds.length > 0) {
                    // Combo: descontar stock de cada componente
                    for (const compId of pData.componentIds) {
                        const compRef = db.collection("productos").doc(compId);
                        const compDoc = await compRef.get();
                        if (!compDoc.exists) continue;
                        const compData = compDoc.data();

                        if (compData.tieneVariantes) {
                            // Descontar la variante seleccionada por el cliente
                            const selectedKey = item.comboVariantSelections?.[compId];
                            if (!selectedKey) continue;
                            const varData = compData.variantes?.[selectedKey] || {};
                            if (varData.stockIlimitado === true) continue;
                            const currentStock = varData.stock || 0;
                            const newStock = Math.max(0, currentStock - item.qty);
                            batch.update(compRef, {
                                [`variantes.${selectedKey}.stock`]: newStock,
                                actualizadoEn: admin.firestore.FieldValue.serverTimestamp()
                            });
                            const movRef = compRef.collection("movimientos_stock").doc();
                            batch.set(movRef, {
                                cantidad: item.qty,
                                tipo: 'salida_venta',
                                motivo: `Pedido #${orderNumber} (${orderId}) - Combo: ${item.nombre} (var: ${selectedKey})`,
                                timestamp: admin.firestore.FieldValue.serverTimestamp()
                            });
                            logger.info(`Stock variante combo ${compId}/${selectedKey}: ${currentStock} -> ${newStock}`);
                        } else {
                            if (compData.stockIlimitado === true) continue;
                            const currentStock = compData.stock || 0;
                            const newStock = Math.max(0, currentStock - item.qty);
                            batch.update(compRef, {
                                stock: newStock,
                                actualizadoEn: admin.firestore.FieldValue.serverTimestamp()
                            });
                            const movRef = compRef.collection("movimientos_stock").doc();
                            batch.set(movRef, {
                                cantidad: item.qty,
                                tipo: 'salida_venta',
                                motivo: `Pedido #${orderNumber} (${orderId}) - Combo: ${item.nombre}`,
                                timestamp: admin.firestore.FieldValue.serverTimestamp()
                            });
                            logger.info(`Stock componente combo ${compId}: ${currentStock} -> ${newStock}`);
                        }
                    }
                } else if (pData.tieneVariantes && item.variantKey) {
                    // Descontar stock de la variante específica
                    const varData = pData.variantes?.[item.variantKey] || {};
                    const currentStock = varData.stock || 0;
                    const newStock = Math.max(0, currentStock - item.qty);
                    batch.update(productRef, {
                        [`variantes.${item.variantKey}.stock`]: newStock,
                        actualizadoEn: admin.firestore.FieldValue.serverTimestamp()
                    });
                    const movimientoRef = productRef.collection("movimientos_stock").doc();
                    batch.set(movimientoRef, {
                        cantidad: item.qty,
                        tipo: 'salida_venta',
                        motivo: `Pedido #${orderNumber} (${orderId}) - Variante: ${item.variantKey}`,
                        timestamp: admin.firestore.FieldValue.serverTimestamp()
                    });
                    logger.info(`Stock variante ${item.variantKey} actualizado: ${currentStock} -> ${newStock}`);
                } else if (pData.stockIlimitado !== true) {
                    // Stock global (sin variantes)
                    const currentStock = pData.stock || 0;
                    const newStock = Math.max(0, currentStock - item.qty);
                    batch.update(productRef, {
                        stock: newStock,
                        actualizadoEn: admin.firestore.FieldValue.serverTimestamp()
                    });
                    const movimientoRef = productRef.collection("movimientos_stock").doc();
                    batch.set(movimientoRef, {
                        cantidad: item.qty,
                        tipo: 'salida_venta',
                        motivo: `Pedido #${orderNumber} (${orderId})`,
                        timestamp: admin.firestore.FieldValue.serverTimestamp()
                    });
                    logger.info(`Stock actualizado para ${item.nombre}: ${currentStock} -> ${newStock}`);
                }
            }
        }
        await batch.commit();
    } catch (err) {
        logger.error("Error descontando stock:", err);
    }

    // 3. Inicializar historial y asignar número humano
    await snapshot.ref.update({
        orderNumber: orderNumber,
        historial: [{
            estado: orderData.estado || "recibido",
            fecha: admin.firestore.Timestamp.now()
        }]
    });
    logger.info(`Orden #${orderNumber} inicializada.`);

    // 4. Notificación Telegram
    try {
        const itemsTexto = (orderData.items || [])
            .map(i => `  • ${i.qty}x ${i.nombre}${i.variantLabel ? ` (${i.variantLabel})` : ''}`)
            .join('\n');
        const metodoPago = _etiquetaMetodoPago(orderData.metodoPago);
        const entrega = orderData.metodoEntrega === 'delivery' ? '🛵 Delivery' : '🏠 Retiro en local';
        const total = (orderData.total || 0).toLocaleString('es-AR');
        const horarioLinea = orderData.horario ? `\n📅 Retiro: ${orderData.horario}` : '';
        const tgMsg = `🛒 *Nuevo pedido #${orderNumber}*\n👤 ${orderData.cliente?.nombre || 'Sin nombre'}\n\n${itemsTexto}\n\n💰 $${total}\n${metodoPago} · ${entrega}${horarioLinea}`;

        await Promise.all(TELEGRAM_CHAT_IDS.map(chatId =>
            fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN.value()}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_id: chatId, text: tgMsg, parse_mode: 'Markdown' })
            })
        ));
    } catch (tgErr) {
        logger.warn("Telegram notification failed:", tgErr.message);
    }

    // 5. Preparar detalle de pedido para el Mail
    const itemsHtml = orderData.items.map(item => {
        const masInfoRow = (item.masInfo?.activo && item.masInfo?.texto)
            ? `<tr><td colspan="2" style="padding:0 0 12px; border-bottom:1px solid #f0f0f0;"><span style="font-size:12px;color:#888;line-height:1.5;">${item.masInfo.texto}</span></td></tr>`
            : '';
        return `
        <tr>
            <td style="padding:12px 0 ${masInfoRow ? '4px' : '0'} 0; border-bottom:${masInfoRow ? 'none' : '1px solid #f0f0f0'};">
                <span style="font-weight:bold; color:#d86634;">${item.qty}x</span> ${item.nombre}
                ${item.variantLabel ? `<span style="font-size:11px;color:#999;"> (${item.variantLabel})</span>` : ''}
                ${item.comboVariantLabel ? `<span style="font-size:11px;color:#999;display:block;margin-top:2px;">🎁 ${item.comboVariantLabel}</span>` : ''}
            </td>
            <td style="padding:12px 0 ${masInfoRow ? '4px' : '0'} 0; border-bottom:${masInfoRow ? 'none' : '1px solid #f0f0f0'}; text-align:right;">
                $${(item.precio * item.qty).toLocaleString('es-AR')}
            </td>
        </tr>
        ${masInfoRow}`;
    }).join('');

    // 4. Obtener Configuración de la Tienda para el Mail
    let config = {};
    try {
        const confSnap = await db.collection("configuracion").doc("tienda").get();
        if (confSnap.exists) config = confSnap.data();
    } catch(err) {
        logger.error("Error al leer config para mail:", err);
    }

    // Bloque de Transferencia (si aplica)
    let extraInfoBlock = "";
    if (orderData.metodoPago === 'transferencia' && config.pagos?.transferencia?.habilitado !== false) {
        const transferInfo = config.pagos?.transferencia?.info || "Alias: corcega.cafe.mp\nCBU: 0000003100030588661793\nTitular: Córcega Café";
        const waNumber = config.contacto?.whatsapp || "1136053892";
        const waMsg = encodeURIComponent(`Hola Córcega! Realicé el pedido #${orderNumber}. Te adjunto el comprobante.`);
        
        extraInfoBlock = `
            <div style="background:#f0f7f4; padding:25px; border-radius:18px; margin:25px 0; border:1px solid #cceadd; text-align:left;">
                <h3 style="color:#1e4634; margin:0 0 15px 0; font-size:16px;">💳 Datos para Transferencia</h3>
                <p style="font-size:14px; margin:5px 0; color:#1e4634; white-space: pre-wrap;">${transferInfo}</p>
                
                <a href="https://wa.me/54${waNumber}?text=${waMsg}" target="_blank" style="display:inline-flex; align-items:center; gap:10px; padding:14px 22px; background-color:#25d366; color:white; text-decoration:none; font-weight:bold; border-radius:12px; margin-top:20px; font-size:14px;">
                   <img src="https://corcegacafe.com.ar/icons/whatsapp-white.svg" width="20" height="20" style="vertical-align:middle; margin-right:8px;">
                   ENVIAR COMPROBANTE
                </a>
            </div>
        `;
    } else if (orderData.metodoPago === 'efectivo') {
        const cashInfo = config.pagos?.efectivo?.info || "Pagás al retirar en el local.";
        extraInfoBlock = `
            <div style="background:#fffaf0; padding:25px; border-radius:18px; margin:25px 0; border:1px solid #f2e9d0; text-align:left;">
                <h3 style="color:#4d4430; margin:0 0 15px 0; font-size:16px;">💵 Pago en Efectivo</h3>
                <p style="font-size:14px; margin:5px 0; color:#4d4430; white-space: pre-wrap;">${cashInfo}</p>
            </div>
        `;
    }

    // 5. Enviar Mail
    const proveedorOrden = await _resolverProveedorMail("onOrderCreated");
    const transporter = proveedorOrden === "zepto" ? null : nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: emailUser.value(),
          pass: emailPass.value(),
        },
    });

    const subjectPedido = `🐎 ¡Pedido Recibido! #${orderNumber}`;
    const htmlPedido = `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b; padding:30px; border:1px solid #eee; border-radius:24px;">
            <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="max-width:140px; margin-bottom:30px;">
            
            <h2 style="color:#d86634; margin:0 0 10px 0; font-size:24px;">¡Gracias por tu compra!</h2>
            <p style="font-size:16px; color:#666;">Hola <strong>${orderData.cliente.nombre}</strong>, recibimos tu pedido <strong>#${orderNumber}</strong>.</p>
            
            <table width="100%" cellpadding="0" cellspacing="0" style="margin:25px 0; border-top:2px solid #f0f0f0;">
                ${itemsHtml}
                <tr>
                    <td style="padding:20px 0; font-size:18px; font-weight:800;">TOTAL</td>
                    <td style="padding:20px 0; font-size:18px; font-weight:800; text-align:right; color:#d86634;">$${orderData.total.toLocaleString('es-AR')}</td>
                </tr>
            </table>

            ${renderStepperHtml(orderData.estado || 'recibido')}

            ${extraInfoBlock}

            <div style="margin:30px 0;">
                <a href="https://corcegacafe.com.ar/success.html?orderId=${orderId}" style="display:inline-block; padding:18px 36px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:14px; box-shadow:0 6px 15px rgba(216,102,52,0.2); font-size:16px;">
                   SEGUIR MI PEDIDO
                </a>
            </div>

            <div style="margin-top:50px; padding-top:25px; border-top:1px solid #eee;">
               <p style="font-size:12px; color:#999; margin:0; line-height:1.5;">Nos vemos pronto en la isla.<br><strong>Córcega Café</strong></p>
               <p style="font-size:11px; color:#ccc; margin:16px 0 0 0;">
                 ¿Querés cancelar esta compra? <a href="https://corcegacafe.com.ar/arrepentimiento.html?orden=${orderNumber}" style="color:#d86634; text-decoration:none;">Botón de Arrepentimiento</a> (Ley 24.240)
               </p>
            </div>
          </div>
        `;

    try {
        if (proveedorOrden === "zepto") {
            await sendZeptoMail({ fromKey: "tienda", to: orderData.cliente.email, toName: orderData.cliente.nombre, subject: subjectPedido, htmlbody: htmlPedido, token: zeptoFunctions.zeptoToken.value() });
        } else {
            await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: orderData.cliente.email, subject: subjectPedido, html: htmlPedido });
        }
    } catch (err) {
        logger.error(`Error enviando mail inicial para #${orderNumber}:`, err);
    }

    // 6. Mail interno de nuevo pedido
    try {
        const metodoPagoTxt = _etiquetaMetodoPago(orderData.metodoPago);
        const entregaTxt = orderData.metodoEntrega === 'delivery' ? '🛵 Delivery' : '🏠 Retiro en local';
        const itemsAdminHtml = (orderData.items || []).map(i => `
            <tr>
                <td style="padding:6px 0; border-bottom:1px solid #f0f0f0; font-size:14px;"><strong style="color:#d86634;">${i.qty}x</strong> ${i.nombre}${i.variantLabel ? ` (${i.variantLabel})` : ''}</td>
                <td style="padding:6px 0; border-bottom:1px solid #f0f0f0; text-align:right; font-size:14px;">$${((i.precio||0)*(i.qty||1)).toLocaleString('es-AR')}</td>
            </tr>`).join('');
        const subjectAdmin = `🛒 Nuevo pedido #${orderNumber} — ${orderData.cliente?.nombre || 'Sin nombre'} ($${(orderData.total||0).toLocaleString('es-AR')})`;
        const htmlAdmin = `
              <div style="font-family:sans-serif; max-width:500px; margin:auto; padding:24px; border:1px solid #eee; border-radius:16px;">
                <h2 style="color:#d86634; margin:0 0 16px 0;">🛒 Nuevo pedido #${orderNumber}</h2>
                <table style="width:100%; font-size:14px; border-collapse:collapse;">
                  <tr><td style="padding:6px 0; color:#666; width:40%;">Cliente</td><td><strong>${orderData.cliente?.nombre || 'Sin nombre'}</strong></td></tr>
                  <tr><td style="padding:6px 0; color:#666;">Email</td><td>${orderData.cliente?.email || '—'}</td></tr>
                  <tr><td style="padding:6px 0; color:#666;">Teléfono</td><td>${orderData.cliente?.telefono || '—'}</td></tr>
                  <tr><td style="padding:6px 0; color:#666;">Pago</td><td>${metodoPagoTxt}</td></tr>
                  <tr><td style="padding:6px 0; color:#666;">Entrega</td><td>${entregaTxt}</td></tr>
                  ${orderData.horario ? `<tr><td style="padding:6px 0; color:#666;">Retiro</td><td>${orderData.horario}</td></tr>` : ''}
                </table>
                <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px; border-top:2px solid #f0f0f0;">
                  ${itemsAdminHtml}
                  <tr>
                    <td style="padding:12px 0; font-size:16px; font-weight:800;">TOTAL</td>
                    <td style="padding:12px 0; font-size:16px; font-weight:800; text-align:right; color:#d86634;">$${(orderData.total||0).toLocaleString('es-AR')}</td>
                  </tr>
                </table>
              </div>
            `;
        const adminEmails = ["emilianofilgueira@gmail.com", "lemacafesrl@gmail.com"];
        if (proveedorOrden === "zepto") {
            await sendZeptoMail({ fromKey: "tienda", to: adminEmails, subject: subjectAdmin, htmlbody: htmlAdmin, token: zeptoFunctions.zeptoToken.value() });
        } else {
            await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: adminEmails.join(", "), subject: subjectAdmin, html: htmlAdmin });
        }
    } catch (err) {
        logger.error(`Error enviando mail interno de nuevo pedido #${orderNumber}:`, err);
    }
});

async function _liberarCuponDeOrden(orderId, orden) {
  const codigo = orden.cuponAplicado.codigo;
  const uid = orden.cliente?.uid;
  const ref = db.collection("cupones").doc(codigo);
  const uRef = uid ? db.collection("usuarios_tienda").doc(uid) : null;
  // Todo en una transacción: si el mismo cliente tiene OTRA orden con este cupón,
  // la marca de "cupón usado" de su perfil se mantiene.
  const liberado = await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const uSnap = uRef ? await t.get(uRef) : null;
    if (!snap.exists) return false;
    const usos = snap.data().usos || [];
    const restantes = usos.filter((u) => u.orderId !== orderId);
    if (restantes.length !== usos.length) t.update(ref, { usos: restantes });
    const sigueUsado = restantes.some((u) => u.uid === uid);
    if (uSnap?.exists && uSnap.data().cuponUsadoCodigo === codigo && !sigueUsado) {
      t.update(uRef, {
        cuponUsadoCodigo: admin.firestore.FieldValue.delete(),
        cuponUsadoEn: admin.firestore.FieldValue.delete(),
      });
    }
    return restantes.length !== usos.length;
  });
  if (liberado) logger.info(`Cupón ${codigo} liberado: la orden ${orderId} se canceló.`);
}

exports.onOrderUpdated = onDocumentUpdated(
  {
    document: "ordenes/{orderId}",
    region: "us-central1",
    secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken, CLARUS_API_KEY, CLARUS_ENDPOINT],
  },
  async (event) => {
    const beforeData = event.data.before.data();
    const afterData = event.data.after.data();
    const orderId = event.params.orderId;

    // Solo si el estado cambió
    if (beforeData.estado !== afterData.estado) {
      const nuevoEstado = afterData.estado;

      // 1. Actualizar historial en Firestore
      await event.data.after.ref.update({
        historial: admin.firestore.FieldValue.arrayUnion({
          estado: nuevoEstado,
          fecha: admin.firestore.Timestamp.now()
        })
      });

      // 1b. Pedido cancelado con cupón: devolver el cupón (el canje se registra al
      // crear la orden, antes de pagar; si el pago no se completa no debería perderlo).
      if (nuevoEstado === 'cancelado' && afterData.cuponAplicado?.codigo) {
        try {
          await _liberarCuponDeOrden(orderId, afterData);
        } catch (e) {
          logger.warn(`No se pudo liberar el cupón de la orden ${orderId}:`, e.message);
        }
      }

      // 2. ClarusHub — registrar/revertir ingreso (fire-and-forget para no bloquear mail)
      if (nuevoEstado === 'pagado') {
        const orderRef = event.data.after.ref;
        await orderRef.update({ clarusStatus: 'pending', clarusEnviadoEn: null });
        const updatedSnap = await orderRef.get();
        notifyClarusHub(orderId, updatedSnap.data())
          .then(() => orderRef.update({ clarusStatus: 'synced', clarusError: null, clarusEnviadoEn: admin.firestore.FieldValue.serverTimestamp() }))
          .catch(e => {
            logger.warn('ClarusHub notifyClarusHub falló:', e.message);
            return orderRef.update({ clarusStatus: 'failed', clarusError: e.message });
          });
      } else if (nuevoEstado === 'cancelado') {
        const wasPaid = (afterData.historial || []).some(h => h.estado === 'pagado');
        if (wasPaid) {
          const orderRef = event.data.after.ref;
          reverseClarusHub(orderId, afterData)
            .then(() => orderRef.update({ clarusStatus: 'reversed', clarusError: null }))
            .catch(e => {
              logger.warn('ClarusHub reverseClarusHub falló:', e.message);
              return orderRef.update({ clarusStatus: 'reversal_failed', clarusError: e.message });
            });
        }
      }

      // 3. Enviar Mail de Notificación
      const proveedorEstado = await _resolverProveedorMail("onOrderUpdated");
      const transporter = proveedorEstado === "zepto" ? null : nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: emailUser.value(),
          pass: emailPass.value(),
        },
      });

      let statusMsg = "";
      let emoji = "☕";
      let color = "#d86634";

      switch (nuevoEstado) {
        case 'pagado': 
            statusMsg = "¡Recibimos tu pago!"; 
            emoji = "✅"; 
            break;
        case 'en_preparacion': 
            statusMsg = "¡Estamos preparando tu pedido!"; 
            emoji = "☕"; 
            break;
        case 'listo': 
            statusMsg = "¡Tu pedido está listo para retirar!"; 
            emoji = "🎁"; 
            color = "#25d366";
            break;
        case 'finalizado': 
            statusMsg = "¡Pedido entregado! Gracias por elegirnos."; 
            emoji = "✨"; 
            break;
        case 'rechazado':
            statusMsg = "Hubo un problema con tu pago";
            emoji = "❌";
            color = "#e74c3c";
            break;
        case 'cancelado':
            statusMsg = "Tu pedido fue cancelado";
            emoji = "↩️";
            color = "#888";
            break;
        case 'pendiente_devolucion':
            statusMsg = "Solicitud de cancelación en proceso";
            emoji = "📦";
            color = "#e67e22";
            break;
        default:
            statusMsg = `Tu pedido cambió al estado: ${nuevoEstado}`;
      }

      const subject = `${emoji} ${statusMsg} - #${afterData.orderNumber || orderId.substring(0,8)}`;
      
      const itemsHtml = afterData.items.map(item => `
          <tr>
              <td style="padding:10px 0; border-bottom:1px solid #f0f0f0; font-size:14px;">
                  <span style="font-weight:bold; color:#d86634;">${item.qty}x</span> ${item.nombre}
                  ${item.comboVariantLabel ? `<span style="font-size:11px;color:#999;display:block;margin-top:2px;">🎁 ${item.comboVariantLabel}</span>` : ''}
              </td>
              <td style="padding:10px 0; border-bottom:1px solid #f0f0f0; text-align:right; font-size:14px;">
                  $${(item.precio * item.qty).toLocaleString('es-AR')}
              </td>
          </tr>
      `).join('');

      const htmlEstado = `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b; padding:30px; border:1px solid #eee; border-radius:24px;">
            <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="max-width:140px; margin-bottom:30px;">
            
            <h2 style="color:${color}; margin:0 0 10px 0; font-size:24px;">${statusMsg}</h2>
            <p style="font-size:16px; color:#666;">Hola <strong>${afterData.cliente.nombre}</strong>, tu pedido <strong>#${afterData.orderNumber || orderId.substring(0,8)}</strong> acaba de dar un paso más.</p>
            
            ${renderStepperHtml(nuevoEstado)}

            <div style="background:#fdfcf7; padding:20px; border-radius:18px; margin:25px 0; border:1px solid #f0eee4;">
                <h4 style="margin:0 0 15px 0; font-size:12px; color:#999; text-transform:uppercase; letter-spacing:1px; text-align:left;">Resumen actualizado</h4>
                <table width="100%" cellpadding="0" cellspacing="0" style="text-align:left;">
                    ${itemsHtml}
                    <tr>
                        <td style="padding:15px 0; font-size:16px; font-weight:800;">TOTAL</td>
                        <td style="padding:15px 0; font-size:16px; font-weight:800; text-align:right; color:#d86634;">$${afterData.total.toLocaleString('es-AR')}</td>
                    </tr>
                </table>
            </div>

            <div style="margin:30px 0;">
                <a href="https://corcegacafe.com.ar/success.html?orderId=${orderId}" style="display:inline-block; padding:18px 36px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:14px; box-shadow:0 6px 15px rgba(216,102,52,0.2); font-size:16px;">
                   VER MI PEDIDO
                </a>
            </div>

            <div style="margin-top:50px; padding-top:25px; border-top:1px solid #eee;">
               <p style="font-size:12px; color:#999; margin:0; line-height:1.5;">Nos vemos pronto en la isla.<br><strong>Córcega Café</strong></p>
            </div>
          </div>
        `;

      try {
        if (proveedorEstado === "zepto") {
          await sendZeptoMail({ fromKey: "tienda", to: afterData.cliente.email, toName: afterData.cliente.nombre, subject, htmlbody: htmlEstado, token: zeptoFunctions.zeptoToken.value() });
        } else {
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: afterData.cliente.email, subject, html: htmlEstado });
        }
        logger.info(`Mail enviado por cambio de estado: ${nuevoEstado} (vía ${proveedorEstado})`);
      } catch (err) {
        logger.error("Error enviando mail de estado:", err);
      }
    }
  }
);

/**
 * Obtener estado público de una orden (vía OrderID)
 * Devuelve solo datos no sensibles para el tracking sin login.
 */
exports.getPublicOrder = onRequest(async (req, res) => {
  corsHandler(req, res, async () => {
    const { orderId } = req.body;
    if (!orderId) {
      return res.status(400).send({ error: "Falta orderId" });
    }

    try {
      const doc = await admin.firestore().collection("ordenes").doc(orderId).get();
      if (!doc.exists) {
        return res.status(404).send({ error: "Pedido no encontrado" });
      }

      const data = doc.data();

      // Filtramos solo data pública segura (PII OMITTED)
      const publicData = {
        id: doc.id,
        orderNumber: data.orderNumber || doc.id.substring(0, 8),
        estado: data.estado,
        items: data.items.map(i => ({ nombre: i.nombre, qty: i.qty, precio: i.precio })),
        total: data.total,
        metodoEntrega: data.metodoEntrega,
        metodoPago: data.metodoPago,
        timestamp: data.timestamp,
        horario: data.horario || null,
        historial: (data.historial || []).map(h => ({
          estado: h.estado,
          fecha: h.fecha ? { seconds: h.fecha._seconds || h.fecha.seconds, nanoseconds: 0 } : null
        }))
      };

      res.status(200).send(publicData);
    } catch (error) {
      console.error(error);
      res.status(500).send({ error: "Error interno" });
    }
  });
});

/**
 * Ocupación de la agenda: unidades ya pedidas por día (solo productos con
 * agenda), para colorear el calendario de la tienda y el checkout.
 * Las reglas de Firestore no dejan que el cliente lea órdenes ajenas, así que
 * se calcula acá, sin datos personales, y se guarda en el documento público
 * configuracion/ocupacionAgenda. Ese documento se actualiza solo cada vez que
 * cambia una orden (o un producto pasa a tener o no agenda), y la tienda lo lee
 * directo: no espera a que arranque ninguna función.
 * Solo se miran las órdenes con fechaISO desde hace 2 días (fechaISO existe en
 * todas las órdenes con fecha desde abril 2026).
 */
async function calcularOcupacionAgenda() {
  const db = admin.firestore();
  const desde = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const [agendaSnap, ordersSnap] = await Promise.all([
    db.collection("productos").where("requiereAgenda", "==", true).get(),
    db.collection("ordenes").where("fechaISO", ">=", desde).get(),
  ]);
  const agendaIds = new Set(agendaSnap.docs.map((d) => d.id));
  const orderCountByDate = {};
  ordersSnap.docs.forEach((d) => {
    const data = d.data();
    if (data.estado === "cancelado") return;
    const totalItems = (data.items || [])
      .filter((it) => agendaIds.has(it.id))
      .reduce((s, it) => s + (it.qty || 1), 0);
    if (totalItems > 0) orderCountByDate[data.fechaISO] = (orderCountByDate[data.fechaISO] || 0) + totalItems;
  });
  const resultado = { orderCountByDate, agendaIds: [...agendaIds] };
  await db.collection("configuracion").doc("ocupacionAgenda").set({
    ...resultado,
    actualizado: admin.firestore.FieldValue.serverTimestamp(),
  });
  return resultado;
}

// Respaldo por HTTP (la tienda lo usa solo si el documento no existe); de paso lo refresca
exports.ocupacionAgenda = onRequest(async (req, res) => {
  corsHandler(req, res, async () => {
    try {
      const resultado = await calcularOcupacionAgenda();
      res.set("Cache-Control", "public, max-age=60");
      res.status(200).send(resultado);
    } catch (error) {
      console.error("ocupacionAgenda:", error);
      res.status(500).send({ error: "Error interno" });
    }
  });
});

// Recalcula cuando una orden cambia algo que afecta la ocupación (no, por ejemplo, al marcarla impresa)
exports.ocupacionAgendaPorOrden = onDocumentWritten("ordenes/{orderId}", async (event) => {
  const antes = event.data?.before?.exists ? event.data.before.data() : null;
  const despues = event.data?.after?.exists ? event.data.after.data() : null;
  const conFecha = (o) => !!(o && o.fechaISO);
  if (!conFecha(antes) && !conFecha(despues)) return;
  if (antes && despues) {
    const clave = (o) => JSON.stringify([o.estado === "cancelado", o.fechaISO,
      (o.items || []).map((it) => [it.id, it.qty || 1])]);
    if (clave(antes) === clave(despues)) return;
  }
  try {
    await calcularOcupacionAgenda();
  } catch (error) {
    logger.error("ocupacionAgendaPorOrden:", error);
  }
});

// Recalcula cuando un producto pasa a tener (o deja de tener) agenda
exports.ocupacionAgendaPorProducto = onDocumentWritten("productos/{productoId}", async (event) => {
  const antes = event.data?.before?.exists ? !!event.data.before.data().requiereAgenda : false;
  const despues = event.data?.after?.exists ? !!event.data.after.data().requiereAgenda : false;
  if (antes === despues) return;
  try {
    await calcularOcupacionAgenda();
  } catch (error) {
    logger.error("ocupacionAgendaPorProducto:", error);
  }
});

exports.enviarMailRecupero = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const { email } = req.body;
      if (!email) return res.status(400).send({ error: "Email requerido" });

      try {
        // --- VALIDACIÓN DE EXISTENCIA ---
        const userSnap = await admin.firestore().collection("usuarios_tienda").where("email", "==", email).limit(1).get();
        
        if (userSnap.empty) {
            return res.status(404).send({ error: "usuario_no_encontrado" });
        }

        // 1. Generar el link de reseteo oficial de Firebase
        const actionCodeSettings = {
          url: 'https://corcegacafe.com.ar/tienda-cuenta.html',
        };
        const firebaseLink = await admin.auth().generatePasswordResetLink(email, actionCodeSettings);
        
        // Extraer el código secreto y armar nuestro propio link custom
        const urlObj = new URL(firebaseLink);
        const oobCode = urlObj.searchParams.get('oobCode');
        const customResetLink = `https://corcegacafe.com.ar/recuperar.html?oobCode=${oobCode}`;

        // 2. Enviar el mail con nuestro diseño
        const subjectRecupero = "☕ Recuperar tu contraseña - Córcega Café";
        const htmlRecupero = `
            <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b; padding:40px; border:1px solid #eee; border-radius:30px;">
              <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="max-width:120px; margin-bottom:30px;">
              
              <h2 style="color:#d86634; margin:0 0 15px 0; font-size:22px;">¿Te olvidaste la clave?</h2>
              <p style="font-size:16px; color:#666; line-height:1.5;">No te preocupes, a todos nos pasa. Hacé clic en el siguiente botón para crear una nueva contraseña y volver a disfrutar de tu café favorito.</p>
              
              <div style="margin:40px 0;">
                  <a href="${customResetLink}" style="display:inline-block; padding:18px 36px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:16px; box-shadow:0 6px 15px rgba(216,102,52,0.2); font-size:16px;">
                     RESETEAR CONTRASEÑA
                  </a>
              </div>

              <p style="font-size:12px; color:#999; margin-top:30px;">Si no solicitaste este cambio, podés ignorar este mail tranquilamente.</p>
              
              <div style="margin-top:40px; padding-top:20px; border-top:1px solid #eee;">
                 <p style="font-size:11px; color:#999;">Nos vemos pronto en la isla.<br><strong>Equipo Córcega Café</strong></p>
              </div>
            </div>
          `;

        const proveedorRecupero = await _resolverProveedorMail("enviarMailRecupero");
        if (proveedorRecupero === "zepto") {
          await sendZeptoMail({ fromKey: "tienda", to: email, subject: subjectRecupero, htmlbody: htmlRecupero, token: zeptoFunctions.zeptoToken.value() });
        } else {
          const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: emailUser.value(), pass: emailPass.value() } });
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: email, subject: subjectRecupero, html: htmlRecupero });
        }
        res.status(200).send({ success: true });

      } catch (error) {
        console.error("Error en mail de recupero:", error);
        res.status(500).send({ error: error.message });
      }
    });
  }
);

// ─── BOTÓN DE ARREPENTIMIENTO (Ley 24.240) ───────────────────────────────────

exports.solicitarArrepentimiento = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken, mpAccessToken] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const { nombre, email, numeroOrden, telefono, motivo } = req.body;

      if (!nombre || !email || !numeroOrden) {
        return res.status(400).json({ error: "campos_requeridos", message: "Faltan campos obligatorios." });
      }

      // Buscar la orden por número (orderNumber) — soporta con o sin ceros
      const ordenPad = numeroOrden.toString().replace(/\D/g, '').padStart(4, '0');
      const snap = await db.collection("ordenes")
        .where("orderNumber", "==", ordenPad)
        .limit(1)
        .get();

      if (snap.empty) {
        return res.status(404).json({ error: "orden_no_encontrada" });
      }

      const orderDoc = snap.docs[0];
      const order = orderDoc.data();
      const orderId = orderDoc.id;

      // Verificar email
      if ((order.cliente?.email || "").toLowerCase() !== email.toLowerCase()) {
        return res.status(403).json({ error: "email_no_coincide" });
      }

      // Verificar que ya no esté cancelado o en proceso de devolución
      if (order.estado === 'cancelado') {
        return res.status(400).json({ error: "ya_cancelado" });
      }
      if (order.estado === 'pendiente_devolucion') {
        return res.status(400).json({ error: "ya_en_devolucion" });
      }

      // Verificar plazo de 10 días
      const orderDate = order.timestamp?.toDate ? order.timestamp.toDate() : new Date(0);
      const daysDiff = (Date.now() - orderDate.getTime()) / (1000 * 60 * 60 * 24);
      if (daysDiff > 10) {
        return res.status(400).json({ error: "plazo_vencido" });
      }

      // Si no fue pagado aún, siempre se puede cancelar sin excepciones
      const sinPago = ['pendiente_pago', 'recibido'].includes(order.estado);
      const conPago = ['pagado', 'en_preparacion'].includes(order.estado);

      if (!sinPago && !conPago) {
        return res.status(400).json({ error: "estado_no_cancelable", estado: order.estado });
      }

      // Excepción de producto a pedido solo aplica si ya se cobró el pago
      if (conPago && order.fechaEntrega) {
        return res.status(400).json({ error: "producto_a_pedido" });
      }

      // Generar código de seguimiento
      const codigo = 'ARREP-' + Date.now().toString(36).toUpperCase().slice(-4) +
                     Math.random().toString(36).substring(2, 4).toUpperCase();

      const proveedor = await _resolverProveedorMail("solicitarArrepentimiento");
      const transporter = proveedor === "zepto" ? null : nodemailer.createTransport({
        service: "gmail",
        auth: { user: emailUser.value(), pass: emailPass.value() }
      });

      const _enviarArrep = async (to, toName, subject, html, errCtx) => {
        try {
          if (proveedor === "zepto") {
            await sendZeptoMail({ fromKey: "tienda", to, toName, subject, htmlbody: html, token: zeptoFunctions.zeptoToken.value() });
          } else {
            const toStr = Array.isArray(to) ? to.join(", ") : to;
            await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: toStr, subject, html });
          }
        } catch (err) {
          logger.error(errCtx, err);
        }
      };

      // ══════════════════════════════════════════════════════════════════
      // CAMINO A: SIN PAGO — cancelar directamente, sin devolución física
      // ══════════════════════════════════════════════════════════════════
      if (sinPago) {
        await db.collection("arrepentimientos").add({
          codigo,
          orderId,
          orderNumber: order.orderNumber,
          clienteNombre: nombre,
          clienteEmail: email,
          clienteTelefono: telefono || null,
          motivo: motivo || null,
          metodoPago: order.metodoPago,
          total: order.total,
          mp_payment_id: null,
          estado: 'cancelado_sin_pago',
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });

        await db.collection("ordenes").doc(orderId).update({
          estado: 'cancelado',
          canceladoEn: admin.firestore.FieldValue.serverTimestamp(),
          motivoCancelacion: `Arrepentimiento ${codigo} (sin pago)`
        });

        // Mail al cliente
        await _enviarArrep(email, nombre, `✅ Cancelación confirmada - ${codigo}`, `
            <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b; padding:30px; border:1px solid #eee; border-radius:24px;">
              <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Córcega Café" style="max-width:120px; margin-bottom:24px;">
              <h2 style="color:#d86634; margin:0 0 8px 0;">Pedido cancelado</h2>
              <p style="color:#666; font-size:15px;">Hola <strong>${nombre}</strong>, cancelamos tu pedido <strong>#${order.orderNumber}</strong>.</p>
              <div style="background:#f0f7ff; border:1.5px solid #cce0ff; border-radius:14px; padding:16px; margin:20px 0; display:inline-block;">
                <div style="font-size:11px; color:#666; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:4px;">Código de gestión</div>
                <div style="font-size:1.3rem; font-weight:900; color:#1a4a8a; letter-spacing:0.08em;">${codigo}</div>
              </div>
              <div style="background:#f9f7f2; border-radius:14px; padding:16px; text-align:left; font-size:14px; color:#555; margin-bottom:20px;">
                <p style="margin:0;">Tu pedido fue cancelado. No realizaste ningún pago, así que no hay reembolso pendiente.</p>
              </div>
              <p style="font-size:12px; color:#999; border-top:1px solid #eee; padding-top:20px; margin-top:10px;">
                Conforme Ley 24.240 Art. 34 — Derecho de Revocación<br>
                <strong>Córcega Café</strong>
              </p>
            </div>
          `, "Error mail arrepentimiento sin pago:");

        // Mail al admin
        await _enviarArrep(["emilianofilgueira@gmail.com", "lemacafesrl@gmail.com"], null, `↩️ Cancelación sin pago ${codigo} — Pedido #${order.orderNumber}`, `
            <div style="font-family:sans-serif; max-width:500px; margin:auto; padding:24px; border:1px solid #eee; border-radius:16px;">
              <h2 style="color:#888;">Cancelación sin pago</h2>
              <table style="width:100%; font-size:14px; border-collapse:collapse;">
                <tr><td style="padding:6px 0; color:#666; width:40%;">Código</td><td><strong>${codigo}</strong></td></tr>
                <tr><td style="padding:6px 0; color:#666;">Pedido</td><td><strong>#${order.orderNumber}</strong></td></tr>
                <tr><td style="padding:6px 0; color:#666;">Cliente</td><td>${nombre}</td></tr>
                <tr><td style="padding:6px 0; color:#666;">Email</td><td>${email}</td></tr>
                <tr><td style="padding:6px 0; color:#666;">Motivo</td><td>${motivo || '—'}</td></tr>
              </table>
              <p style="margin-top:16px; font-size:12px; color:#999;">El pedido no tenía pago registrado, fue cancelado directamente.</p>
            </div>
          `, "Error mail admin sin pago:");

        await db.collection("logs").add({
          accion: "arrepentimiento_sin_pago",
          detalles: `Código: ${codigo} — Orden #${order.orderNumber}`,
          usuario: email,
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });

        return res.status(200).json({ success: true, codigo, reembolso: 'sin_pago' });
      }

      // ══════════════════════════════════════════════════════════════════
      // CAMINO B: CON PAGO — registrar y esperar devolución física
      // El reembolso se procesa DESPUÉS cuando el admin confirma la recepción
      // ══════════════════════════════════════════════════════════════════
      await db.collection("arrepentimientos").add({
        codigo,
        orderId,
        orderNumber: order.orderNumber,
        clienteNombre: nombre,
        clienteEmail: email,
        clienteTelefono: telefono || null,
        motivo: motivo || null,
        metodoPago: order.metodoPago,
        total: order.total,
        mp_payment_id: order.mp_payment_id || null,
        estado: 'pendiente_devolucion',
        timestamp: admin.firestore.FieldValue.serverTimestamp()
      });

      await db.collection("ordenes").doc(orderId).update({
        estado: 'pendiente_devolucion',
        arrepentimientoSolicitadoEn: admin.firestore.FieldValue.serverTimestamp(),
        motivoCancelacion: `Arrepentimiento ${codigo}`
      });

      // Mail al cliente — instrucciones de devolución
      await _enviarArrep(email, nombre, `📦 Solicitud registrada — necesitamos que devuelvas el producto (${codigo})`, `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b; padding:30px; border:1px solid #eee; border-radius:24px;">
            <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Córcega Café" style="max-width:120px; margin-bottom:24px;">
            <h2 style="color:#d86634; margin:0 0 8px 0;">Solicitud recibida</h2>
            <p style="color:#666; font-size:15px;">Hola <strong>${nombre}</strong>, registramos tu solicitud de cancelación del pedido <strong>#${order.orderNumber}</strong>.</p>
            <div style="background:#f0f7ff; border:1.5px solid #cce0ff; border-radius:14px; padding:16px; margin:20px 0; display:inline-block;">
              <div style="font-size:11px; color:#666; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:4px;">Código de gestión</div>
              <div style="font-size:1.3rem; font-weight:900; color:#1a4a8a; letter-spacing:0.08em;">${codigo}</div>
            </div>
            <div style="background:#fff8e1; border:1px solid #ffe082; border-radius:14px; padding:20px; text-align:left; font-size:14px; color:#5a4000; margin-bottom:20px;">
              <p style="margin:0 0 12px 0; font-weight:700; font-size:15px;">📦 Próximo paso: devolver el producto</p>
              <p style="margin:0 0 10px 0;">Para completar la cancelación necesitamos que <strong>devuelvas el producto al local</strong>.</p>
              <p style="margin:0; font-size:12px; color:#888; line-height:1.6;">Una vez que lo recibamos, procesaremos el reembolso de <strong>$${(order.total||0).toLocaleString('es-AR')}</strong> y te avisamos por este mail en 3 a 15 días hábiles.</p>
            </div>
            <p style="font-size:12px; color:#999; border-top:1px solid #eee; padding-top:20px; margin-top:10px;">
              Conforme Ley 24.240 Art. 34 — Derecho de Revocación<br>
              <strong>Córcega Café</strong>
            </p>
          </div>
        `, "Error mail arrepentimiento con pago — cliente:");

      // Mail al admin — acción requerida
      await _enviarArrep(["emilianofilgueira@gmail.com", "lemacafesrl@gmail.com"], null, `⚠️ Arrepentimiento pendiente — ${codigo} — Pedido #${order.orderNumber} ($${order.total?.toLocaleString('es-AR')})`, `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; padding:24px; border:1px solid #eee; border-radius:16px;">
            <h2 style="color:#e67e22;">🚨 Arrepentimiento — Devolución pendiente</h2>
            <p style="color:#555; font-size:14px;">El cliente solicita cancelar su pedido. <strong>Esperá la devolución física del producto antes de reembolsar.</strong></p>
            <table style="width:100%; font-size:14px; border-collapse:collapse; margin-top:16px;">
              <tr><td style="padding:6px 0; color:#666; width:40%;">Código</td><td><strong>${codigo}</strong></td></tr>
              <tr><td style="padding:6px 0; color:#666;">Pedido</td><td><strong>#${order.orderNumber}</strong></td></tr>
              <tr><td style="padding:6px 0; color:#666;">Cliente</td><td>${nombre}</td></tr>
              <tr><td style="padding:6px 0; color:#666;">Email</td><td>${email}</td></tr>
              <tr><td style="padding:6px 0; color:#666;">Teléfono</td><td>${telefono || '—'}</td></tr>
              <tr><td style="padding:6px 0; color:#666;">Total</td><td><strong>$${order.total?.toLocaleString('es-AR')}</strong></td></tr>
              <tr><td style="padding:6px 0; color:#666;">Método de pago</td><td>${order.metodoPago}</td></tr>
              <tr><td style="padding:6px 0; color:#666;">Motivo</td><td>${motivo || '—'}</td></tr>
            </table>
            <div style="margin-top:20px; padding:14px; background:#fff8e1; border-radius:12px; border:1px solid #ffe082; font-size:13px; color:#7a5000;">
              <strong>Acción requerida:</strong> Cuando el cliente traiga el producto al local, confirmá la devolución desde el panel de administración para procesar el reembolso.
            </div>
          </div>
        `, "Error mail admin con pago:");

      await db.collection("logs").add({
        accion: "arrepentimiento_pendiente_devolucion",
        detalles: `Código: ${codigo} — Orden #${order.orderNumber} — Pago: ${order.metodoPago}`,
        usuario: email,
        timestamp: admin.firestore.FieldValue.serverTimestamp()
      });

      return res.status(200).json({ success: true, codigo, reembolso: 'pendiente_devolucion' });
    });
  }
);

// ─── PROCESAR DEVOLUCIÓN (admin confirma recepción del producto y dispara reembolso) ─────
exports.procesarDevolucion = onRequest(
  { region: "us-central1", secrets: [emailUser, emailPass, zeptoFunctions.zeptoToken, mpAccessToken] },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!await verificarAuthAdmin(req, res)) return;

      const { arrepentimientoId } = req.body;
      if (!arrepentimientoId) {
        return res.status(400).json({ error: "Falta arrepentimientoId" });
      }

      const arrepDoc = await db.collection("arrepentimientos").doc(arrepentimientoId).get();
      if (!arrepDoc.exists) {
        return res.status(404).json({ error: "arrepentimiento_no_encontrado" });
      }

      const arrep = arrepDoc.data();

      if (arrep.estado !== 'pendiente_devolucion') {
        return res.status(400).json({ error: "estado_invalido", estado: arrep.estado });
      }

      const { orderId, mp_payment_id, metodoPago, codigo, orderNumber,
              clienteNombre, clienteEmail, total } = arrep;

      // Procesar reembolso MP si aplica
      let reembolsoEstado = 'sin_pago';
      if (metodoPago === 'mercadopago' && mp_payment_id) {
        try {
          const { MercadoPagoConfig, PaymentRefund } = require("mercadopago");
          const mpClient = new MercadoPagoConfig({ accessToken: mpAccessToken.value(), options: { integratorId: MP_INTEGRATOR_ID } });
          const refundClient = new PaymentRefund(mpClient);
          await refundClient.create({ payment_id: String(mp_payment_id), body: {} });
          reembolsoEstado = 'procesado';
          logger.info(`Reembolso MP procesado — arrepentimiento ${codigo} (pago ${mp_payment_id})`);
        } catch (mpErr) {
          logger.error(`Error reembolso MP — arrepentimiento ${codigo}:`, mpErr);
          return res.status(500).json({ error: "reembolso_fallido", message: mpErr.message });
        }
      } else if (metodoPago === 'transferencia') {
        reembolsoEstado = 'manual';
      }

      // Cancelar la orden
      await db.collection("ordenes").doc(orderId).update({
        estado: 'cancelado',
        canceladoEn: admin.firestore.FieldValue.serverTimestamp()
      });

      // Actualizar el arrepentimiento
      const nuevoEstadoArrep = reembolsoEstado === 'procesado'
        ? 'reembolso_procesado'
        : reembolsoEstado === 'manual'
        ? 'reembolso_manual_pendiente'
        : 'cancelado_sin_pago';

      await arrepDoc.ref.update({
        estado: nuevoEstadoArrep,
        procesadoEn: admin.firestore.FieldValue.serverTimestamp(),
        reembolso_mp: reembolsoEstado === 'procesado'
      });

      // Mail de confirmación al cliente
      const proveedorDevolucion = await _resolverProveedorMail("procesarDevolucion");
      const transporter = proveedorDevolucion === "zepto" ? null : nodemailer.createTransport({
        service: "gmail",
        auth: { user: emailUser.value(), pass: emailPass.value() }
      });

      const reembolsoMsgCliente = reembolsoEstado === 'procesado'
        ? `<p style="margin:0;">💳 El <strong>reembolso fue procesado</strong> en Mercado Pago. El dinero aparece en tu cuenta en 3 a 15 días hábiles según tu banco o billetera virtual.</p>`
        : reembolsoEstado === 'manual'
        ? `<p style="margin:0;">🏦 Pagaste por transferencia. Nos comunicaremos con vos dentro de las 24 hs para coordinar la devolución del dinero.</p>`
        : `<p style="margin:0;">Tu pedido fue cancelado. Si tenés dudas, contactanos por WhatsApp.</p>`;

      const subjectDevolucion = `✅ Devolución confirmada — ${codigo}`;
      const htmlDevolucion = `
          <div style="font-family:sans-serif; max-width:500px; margin:auto; text-align:center; color:#2b2b2b; padding:30px; border:1px solid #eee; border-radius:24px;">
            <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Córcega Café" style="max-width:120px; margin-bottom:24px;">
            <h2 style="color:#25a244; margin:0 0 8px 0;">¡Devolución recibida!</h2>
            <p style="color:#666; font-size:15px;">Hola <strong>${clienteNombre}</strong>, recibimos el producto del pedido <strong>#${orderNumber}</strong>.</p>
            <div style="background:#f0f7ff; border:1.5px solid #cce0ff; border-radius:14px; padding:16px; margin:20px 0; display:inline-block;">
              <div style="font-size:11px; color:#666; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:4px;">Código de gestión</div>
              <div style="font-size:1.3rem; font-weight:900; color:#1a4a8a; letter-spacing:0.08em;">${codigo}</div>
            </div>
            <div style="background:#f0fff4; border:1px solid #b7f5c5; border-radius:14px; padding:16px; text-align:left; font-size:14px; color:#1a4d2e; margin-bottom:20px;">
              ${reembolsoMsgCliente}
            </div>
            <p style="font-size:12px; color:#999; border-top:1px solid #eee; padding-top:20px; margin-top:10px;">
              Conforme Ley 24.240 Art. 34 — Derecho de Revocación<br>
              <strong>Córcega Café</strong>
            </p>
          </div>
        `;

      try {
        if (proveedorDevolucion === "zepto") {
          await sendZeptoMail({ fromKey: "tienda", to: clienteEmail, toName: clienteNombre, subject: subjectDevolucion, htmlbody: htmlDevolucion, token: zeptoFunctions.zeptoToken.value() });
        } else {
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: clienteEmail, subject: subjectDevolucion, html: htmlDevolucion });
        }
      } catch (err) {
        logger.error("Error mail confirmación devolución:", err);
      }

      await db.collection("logs").add({
        accion: "devolucion_procesada",
        detalles: `Código: ${codigo} — Orden #${orderNumber} — Reembolso: ${reembolsoEstado}`,
        usuario: "admin",
        timestamp: admin.firestore.FieldValue.serverTimestamp()
      });

      return res.status(200).json({ success: true, reembolso: reembolsoEstado });
    });
  }
);

// ─── CLARUS HUB — helpers de integración ─────────────────────────────────────

async function notifyClarusHub(orderId, orderData) {
  const endpoint = CLARUS_ENDPOINT.value();
  const apiKey = CLARUS_API_KEY.value();
  // Cada salida sin enviar lanza error: si no, la orden queda "✓ Enviado" sin haber llegado
  if (!endpoint || !apiKey) {
    throw new Error('ClarusHub no configurado (CLARUS_ENDPOINT / CLARUS_API_KEY vacíos)');
  }

  const [configSnap, categoriasSnap] = await Promise.all([
    db.collection('configuracion').doc('clarus-integration').get(),
    db.collection('categorias').get(),
  ]);

  const config = configSnap.data() || {};
  // Mapeo categoría Córcega → categoría ClarusHub. Fuente principal: configuracion/clarus-integration;
  // el campo clarusCategoryId de cada categoría queda como respaldo (se perdió en nov 2026).
  const mapeo = {};
  categoriasSnap.docs.forEach(d => { if (d.data().clarusCategoryId) mapeo[d.id] = d.data().clarusCategoryId; });
  Object.entries(config.categorias || {}).forEach(([id, clarusId]) => { if (clarusId) mapeo[id] = clarusId; });
  // Lo que no tiene categoría o no está mapeado va a "A reasignar" para corregirlo desde ClarusHub
  const categoriaFallback = config.categoriaFallback || '';

  const metodoPago = orderData.metodoPago || 'mercadopago';
  const accountId = config.pagos?.[metodoPago]?.clarusAccountId;
  if (!accountId) {
    throw new Error(`Sin cuenta de ClarusHub para el medio de pago "${metodoPago}"`);
  }

  // Fecha de pago confirmada desde el historial
  const pagadoEntry = (orderData.historial || []).find(h => h.estado === 'pagado');
  const paymentDate = pagadoEntry?.fecha?.toDate
    ? pagadoEntry.fecha.toDate().toISOString().split('T')[0]
    : new Date().toISOString().split('T')[0];

  const items = [];
  const sinMapeo = [];
  for (const item of (orderData.items || [])) {
    const categoriaId = item.categoria || '';
    const mapeada = mapeo[categoriaId];
    if (!mapeada) sinMapeo.push(`${item.nombre} (${categoriaId || 'sin categoría'})`);
    const categoryId = mapeada || categoriaFallback;
    if (!categoryId) continue;
    items.push({
      amount: (item.precio || 0) * (item.qty || 1),
      categoryId,
      pendingCategory: !mapeada,
      description: `Tienda #${orderData.orderNumber} — ${item.nombre} (${orderData.cliente?.nombre || ''})`,
      externalRef: `${orderId}_${item._cartKey || item.id || item.nombre}`,
    });
  }

  if (sinMapeo.length) {
    if (!categoriaFallback) {
      throw new Error(`Sin categoría de ClarusHub para: ${sinMapeo.join(', ')}. Mapeala o elegí la categoría "A reasignar" en el admin.`);
    }
    logger.info(`ClarusHub: orden ${orderId} con ítems a reasignar: ${sinMapeo.join(', ')}`);
  }

  if (!items.length) {
    throw new Error('La orden no tiene ítems para enviar a ClarusHub');
  }

  const resp = await fetch(`${endpoint}/receiveExternalIncome`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({
      items,
      accountId,
      date: paymentDate,
      orderId,
      orderNumber: orderData.orderNumber || '',
      clientName: orderData.cliente?.nombre || '',
    }),
  });

  const result = await resp.json().catch(() => ({}));
  if (!resp.ok || !result.success) throw new Error(result.error || `ClarusHub receiveExternalIncome respondió ${resp.status}`);
  logger.info(`ClarusHub: ${result.transactionIds?.length || 0} transacciones creadas para orden ${orderId}`);
}

async function reverseClarusHub(orderId, orderData) {
  const endpoint = CLARUS_ENDPOINT.value();
  const apiKey = CLARUS_API_KEY.value();
  if (!endpoint || !apiKey) throw new Error('ClarusHub no configurado (CLARUS_ENDPOINT / CLARUS_API_KEY vacíos)');

  const resp = await fetch(`${endpoint}/reverseExternalIncome`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({
      orderId,
      reason: `Cancelación pedido #${orderData.orderNumber || orderId}`,
    }),
  });

  const result = await resp.json().catch(() => ({}));
  if (!resp.ok || !result.success) throw new Error(result.error || `ClarusHub reverseExternalIncome respondió ${resp.status}`);
  logger.info(`ClarusHub: ${result.reversedCount || 0} reversales para orden ${orderId}`);
}

// Proxy para el panel admin — llama a getClarusConfig de ClarusHub sin exponer la key al browser
exports.getClarusConfigProxy = onRequest(
  { region: 'us-central1', secrets: [CLARUS_API_KEY, CLARUS_ENDPOINT] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const authed = await verificarAuthAdmin(req, res);
      if (!authed) return;

      const endpoint = CLARUS_ENDPOINT.value();
      const apiKey = CLARUS_API_KEY.value();
      if (!endpoint || !apiKey) {
        return res.status(503).json({ error: 'ClarusHub no configurado' });
      }

      try {
        const r = await fetch(`${endpoint}/getClarusConfig`, {
          headers: { 'x-api-key': apiKey },
        });
        if (!r.ok) return res.status(502).json({ error: 'ClarusHub no respondió' });
        res.json(await r.json());
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });
  }
);

// Reenvío manual de una orden a ClarusHub (o de todas las no sincronizadas)
exports.reenviarAClarusHub = onRequest(
  { region: 'us-central1', secrets: [CLARUS_API_KEY, CLARUS_ENDPOINT] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const authed = await verificarAuthAdmin(req, res);
      if (!authed) return;

      const { orderId } = req.body;
      if (!orderId) return res.status(400).json({ error: 'orderId requerido' });

      const orderRef = db.collection('ordenes').doc(orderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) return res.status(404).json({ error: 'Orden no encontrada' });

      const orderData = orderSnap.data();
      // Permitir reenvío si la orden alguna vez estuvo pagada (puede estar en entregado, etc.)
      const fuePagado = orderData.estado === 'pagado' ||
        (orderData.historial || []).some(h => h.estado === 'pagado');
      if (!fuePagado) {
        return res.status(400).json({ error: 'La orden nunca fue pagada' });
      }

      try {
        await orderRef.update({ clarusStatus: 'pending', clarusError: null, clarusEnviadoEn: null });
        await notifyClarusHub(orderId, orderData);
        await orderRef.update({ clarusStatus: 'synced', clarusError: null, clarusEnviadoEn: admin.firestore.FieldValue.serverTimestamp() });
        res.json({ ok: true });
      } catch (e) {
        await orderRef.update({ clarusStatus: 'failed', clarusError: e.message });
        res.status(500).json({ error: e.message });
      }
    });
  }
);

// ─── STOCKOS — proxy para no exponer la API key en el frontend ───────────────
exports.getStockosPrice = onRequest(
  { region: "us-central1", secrets: [STOCKOS_API_KEY] },
  (req, res) => {
    corsHandler(req, res, async () => {
      const authed = await verificarAuthAdmin(req, res);
      if (!authed) return;

      const recipeId = req.query.recipeId || req.body?.recipeId || null;
      const tipo     = req.query.tipo     || null; // 'final' | 'promo' | 'all'
      const apiKey   = STOCKOS_API_KEY.value();

      try {
        if (recipeId) {
          const r = await fetch(
            `https://apigetrecipe-pw75n3yyma-uc.a.run.app?id=${encodeURIComponent(recipeId)}`,
            { headers: { "x-api-key": apiKey } }
          );
          if (!r.ok) { res.status(502).json({ ok: false, error: "StockOS no respondió." }); return; }
          res.json(await r.json());
        } else {
          const stockosUrl = new URL("https://apigetrecipes-pw75n3yyma-uc.a.run.app");
          if (tipo) stockosUrl.searchParams.set('tipo', tipo);
          const r = await fetch(stockosUrl.toString(), { headers: { "x-api-key": apiKey } });
          if (!r.ok) { res.status(502).json({ ok: false, error: "StockOS no respondió." }); return; }
          res.json(await r.json());
        }
      } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
      }
    });
  }
);

// Sincronización masiva de todos los socios a Zoho Campaigns
exports.sincronizarSociosZoho = onRequest(
  { region: "us-central1", secrets: [ZOHO_CAMPAIGNS_REFRESH_TOKEN, ZOHO_CAMPAIGNS_CLIENT_ID, ZOHO_CAMPAIGNS_CLIENT_SECRET, TELEGRAM_BOT_TOKEN], timeoutSeconds: 540 },
  async (req, res) => {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    if (req.method === "OPTIONS") { res.status(204).send(""); return; }

    const autorizado = await verificarAuthAdmin(req, res);
    if (!autorizado) return;

    logger.info("Zoho sync: auth ok, leyendo clientes...");
    const { emailPrueba, loteIndex = 0, loteSize = 100 } = req.body;
    const snapshot = await db.collection("clientes").get();
    let contactos = snapshot.docs.map(doc => ({ dni: doc.id, ...doc.data() }));
    if (emailPrueba) {
      contactos = contactos.filter(c => c.email === emailPrueba);
      logger.info(`Zoho sync: modo prueba para ${emailPrueba}`);
    }
    const totalGlobal = contactos.length;
    const lote = contactos.slice(loteIndex * loteSize, (loteIndex + 1) * loteSize);
    const hasMore = (loteIndex + 1) * loteSize < totalGlobal;
    logger.info(`Zoho sync: lote ${loteIndex} — ${lote.length} de ${totalGlobal} clientes`);

    const { sincronizarTodosAZohoCampaigns } = require("./campaigns");
    const resultado = await sincronizarTodosAZohoCampaigns(lote, {
      clientId: ZOHO_CAMPAIGNS_CLIENT_ID.value(),
      clientSecret: ZOHO_CAMPAIGNS_CLIENT_SECRET.value(),
      refreshToken: ZOHO_CAMPAIGNS_REFRESH_TOKEN.value(),
    });

    logger.info("Zoho sync lote resultado:", JSON.stringify(resultado));

    const desde = loteIndex * loteSize + 1;
    const hasta = Math.min((loteIndex + 1) * loteSize, totalGlobal);
    let msg = `📣 Zoho sync lote ${loteIndex + 1}\n${desde}-${hasta} de ${totalGlobal}\n✅ ${resultado.ok} ok · ❌ ${resultado.errores} errores · ⚠️ ${resultado.sinEmail} sin email`;
    if (resultado.listaErrores?.length) {
      msg += `\n\nErrores:\n` + resultado.listaErrores.map(e => `• ${e.email}`).join('\n');
    }
    if (resultado.listaSinEmail?.length) {
      msg += `\n\nSin email:\n` + resultado.listaSinEmail.join(', ');
    }
    if (!hasMore) msg += '\n\n🏁 Sync completo!';
    try {
      await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN.value()}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: msg }),
      });
    } catch (tgErr) {
      logger.warn("Telegram notify failed:", tgErr.message);
    }

    res.json({ ...resultado, totalGlobal, loteIndex, hasMore });
  }
);

// Sync automático a Zoho Campaigns cuando se actualiza un cliente
exports.onClienteCreated = onDocumentCreated(
  { document: "clientes/{dni}", secrets: [ZOHO_CAMPAIGNS_REFRESH_TOKEN, ZOHO_CAMPAIGNS_CLIENT_ID, ZOHO_CAMPAIGNS_CLIENT_SECRET] },
  async (event) => {
    const data = event.data.data();
    if (!data.email) return;
    logger.info(`Zoho sync (nuevo cliente): ${data.email} (DNI ${event.params.dni})`);
    try {
      await agregarAZohoCampaigns(
        { ...data, dni: event.params.dni },
        {
          clientId: ZOHO_CAMPAIGNS_CLIENT_ID.value(),
          clientSecret: ZOHO_CAMPAIGNS_CLIENT_SECRET.value(),
          refreshToken: ZOHO_CAMPAIGNS_REFRESH_TOKEN.value(),
        }
      );
      logger.info(`Zoho sync ok (nuevo): ${data.email}`);
    } catch (e) {
      logger.warn("Zoho sync on create error:", e.message);
    }
  }
);

exports.onClienteUpdated = onDocumentUpdated(
  { document: "clientes/{dni}", secrets: [ZOHO_CAMPAIGNS_REFRESH_TOKEN, ZOHO_CAMPAIGNS_CLIENT_ID, ZOHO_CAMPAIGNS_CLIENT_SECRET] },
  async (event) => {
    const data = event.data.after.data();
    if (!data.email) return;
    logger.info(`Zoho sync trigger: ${data.email} (DNI ${event.params.dni})`);
    try {
      await agregarAZohoCampaigns(
        { ...data, dni: event.params.dni },
        {
          clientId: ZOHO_CAMPAIGNS_CLIENT_ID.value(),
          clientSecret: ZOHO_CAMPAIGNS_CLIENT_SECRET.value(),
          refreshToken: ZOHO_CAMPAIGNS_REFRESH_TOKEN.value(),
        }
      );
      logger.info(`Zoho sync ok: ${data.email}`);
    } catch (e) {
      logger.warn("Zoho sync on update error:", e.message);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// REVIEWS GOOGLE — AGENTE IA (Claude)
// Fase 2: generación de respuestas con manual de marca + análisis de reviews.
// Fase 3 conectará la colección "google_reviews" con la Business Profile API.
// ═══════════════════════════════════════════════════════════════════════════

const Anthropic = require("@anthropic-ai/sdk");
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
const GBP_CLIENT_ID = defineSecret("GBP_CLIENT_ID");
const GBP_CLIENT_SECRET = defineSecret("GBP_CLIENT_SECRET");
const GBP_REFRESH_TOKEN = defineSecret("GBP_REFRESH_TOKEN");

const REVIEWS_MODEL = "claude-opus-4-8";
const REVIEWS_NOTIFY = ["emilianofilgueira@gmail.com", "lemacafesrl@gmail.com"];

// Identidad verbal extraída del manual de marca de Córcega.
// Puede sobreescribirse sin deploy editando el doc Firestore config/manual_marca (campo "texto").
const MANUAL_MARCA_DEFAULT = `IDENTIDAD DE MARCA — CÓRCEGA, REBELDÍA CAFETERA
Córcega es una cafetería de especialidad inspirada en una isla salvaje y paradisíaca.
Su símbolo es el caballo corso que corre por costas vírgenes hacia un norte claro: la libertad.
Promesa: café de especialidad cuidadosamente seleccionado y tostado, pastelería fresca y casera,
brunch y almuerzos, servido por un equipo cálido, conversador, presente y atento.
Tagline: "Rebeldía Cafetera" — somos rebeldes con una gran causa: la cafetera.

VOZ DE MARCA: desinhibida, espontánea y alegre. Habla SIEMPRE en primera persona del plural
(nosotros), representando a un colectivo que busca contagiar su rebeldía cafetera.
TONO: de bienvenida y de arenga, aguerrido y valiente, buscando adhesión entre los futuros fieles.
ATRIBUTOS: sociable, curiosa, despreocupada, cálida, botánica.
LÉXICO DE MARCA (usar con naturalidad, nunca forzado): rebeldía cafetera, reglas propias,
bandera, conquista, valentía, honestidad, caballo corso, libertad, mar, isla, costa, orilla.
REGISTRO: español rioplatense (vos / ustedes).`;

const REGLAS_RESPUESTA = `
REGLAS PARA RESPONDER RESEÑAS DE GOOGLE:
1. Saludá a la persona por su primer nombre.
2. Reseñas positivas (4-5 estrellas): agradecé con alegría, mencioná algo ESPECÍFICO de su reseña,
   invitala a volver. Podés usar 0 a 2 emojis.
3. Reseñas neutras (3 estrellas): agradecé y reconocé el punto de mejora con honestidad.
4. Reseñas negativas (1-2 estrellas): tono sobrio y empático, SIN emojis festivos.
   Disculpas honestas y sin excusas, reconociendo el problema puntual. Invitá a seguir la
   conversación por mensaje directo de Instagram @corcegacafe.
   NUNCA prometas reembolsos, regalos ni compensaciones.
5. Nunca discutas con el cliente ni culpes al equipo o a otros clientes.
6. Nunca inventes datos (horarios, precios, promociones, direcciones).
7. Máximo 60 palabras.
Respondé ÚNICAMENTE con el texto de la respuesta, sin comillas ni explicaciones.`;

// Configuración editable del prompt (doc config/reviews_prompt: manual, reglas, extra).
// Cada campo vacío cae al original del código. Compatibilidad: config/manual_marca (legacy).
const getPromptConfig = async () => {
  const cfg = { manual: MANUAL_MARCA_DEFAULT, reglas: REGLAS_RESPUESTA, extra: "" };
  try {
    const snap = await db.doc("config/reviews_prompt").get();
    if (snap.exists) {
      const d = snap.data();
      if (d.manual && d.manual.trim()) cfg.manual = d.manual;
      if (d.reglas && d.reglas.trim()) cfg.reglas = d.reglas;
      if (d.extra && d.extra.trim()) cfg.extra = d.extra.trim();
      return cfg;
    }
    const legacy = await db.doc("config/manual_marca").get();
    if (legacy.exists && legacy.data().texto) cfg.manual = legacy.data().texto;
  } catch (e) {
    logger.warn("No se pudo leer config del prompt de reviews, uso default:", e.message);
  }
  return cfg;
};

const armarSystemReviews = (cfg) => {
  let sys = cfg.manual + "\n" + cfg.reglas;
  if (cfg.extra) {
    sys += "\n\nINSTRUCCIONES ADICIONALES DEL EQUIPO (tienen prioridad sobre el tono, estilo y largo de las reglas anteriores; " +
      "nunca inventes datos ni prometas compensaciones que no estén indicadas acá):\n" + cfg.extra;
  }
  return sys;
};

const generarBorradorReview = async (apiKey, cfg, review, previas = []) => {
  const client = new Anthropic({ apiKey });
  let pedido = `Escribí la respuesta oficial de Córcega a esta reseña de Google:\n` +
    `Autor: ${review.autor}\nEstrellas: ${review.rating} de 5\nReseña: "${review.texto}"`;
  if (previas.length) {
    pedido += `\n\nYa se generaron estas versiones; escribí una alternativa DISTINTA en enfoque o tono:\n` +
      previas.map((p, i) => `${i + 1}. ${p}`).join("\n");
  }
  const response = await client.messages.create({
    model: REVIEWS_MODEL,
    max_tokens: 600,
    system: armarSystemReviews(cfg),
    messages: [{ role: "user", content: pedido }],
  });
  const texto = response.content.find((b) => b.type === "text")?.text?.trim();
  if (!texto) throw new Error("Claude no devolvió texto");
  return texto;
};

// Devuelve los textos originales del prompt (para "Restaurar original" en el admin).
exports.promptReviewsDefaults = onRequest(
  { region: "us-central1" },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!(await verificarAuthAdmin(req, res))) return;
      res.json({ manual: MANUAL_MARCA_DEFAULT, reglas: REGLAS_RESPUESTA });
    });
  }
);

// Genera (o regenera) la respuesta sugerida para una review. La llama el admin.
exports.generarRespuestaReview = onRequest(
  { region: "us-central1", secrets: [ANTHROPIC_API_KEY] },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!(await verificarAuthAdmin(req, res))) return;
      const { autor, rating, texto, previas } = req.body || {};
      if (!autor || !rating || !texto) {
        res.status(400).json({ error: "Faltan datos de la review (autor, rating, texto)." });
        return;
      }
      try {
        const cfg = await getPromptConfig();
        // Permite probar textos sin guardar (botón "Probar" del admin)
        const o = req.body?.config;
        if (o && typeof o === "object") {
          if (typeof o.manual === "string" && o.manual.trim()) cfg.manual = o.manual;
          if (typeof o.reglas === "string" && o.reglas.trim()) cfg.reglas = o.reglas;
          if (typeof o.extra === "string") cfg.extra = o.extra.trim();
        }
        const respuesta = await generarBorradorReview(
          ANTHROPIC_API_KEY.value(), cfg,
          { autor, rating, texto },
          Array.isArray(previas) ? previas.slice(0, 5) : []
        );
        res.json({ respuesta });
      } catch (e) {
        logger.error("generarRespuestaReview:", e);
        res.status(500).json({ error: "No se pudo generar la respuesta." });
      }
    });
  }
);

// Analiza un lote de reviews: ventajas, desventajas y citas. La llama el admin
// (Fase 2 le manda las reviews; en Fase 3 podrá leer "google_reviews" si no recibe lote).
exports.analizarReviews = onRequest(
  { region: "us-central1", secrets: [ANTHROPIC_API_KEY] },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!(await verificarAuthAdmin(req, res))) return;
      let reviews = Array.isArray(req.body?.reviews) ? req.body.reviews : null;
      if (!reviews) {
        const snap = await db.collection("google_reviews").orderBy("fecha", "desc").limit(200).get();
        reviews = snap.docs.map((d) => d.data());
      }
      if (!reviews.length) {
        res.status(400).json({ error: "No hay reviews para analizar." });
        return;
      }
      try {
        const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value() });
        const itemSchema = {
          type: "object",
          properties: {
            tema: { type: "string" },
            menciones: { type: "integer" },
            cita: { type: "string", description: "Cita textual breve de una reseña que ilustra el tema" },
          },
          required: ["tema", "menciones", "cita"],
          additionalProperties: false,
        };
        const response = await client.messages.create({
          model: REVIEWS_MODEL,
          max_tokens: 4000,
          thinking: { type: "adaptive" },
          system: "Sos un analista de experiencia de cliente para Córcega Café (cafetería de especialidad). " +
            "Analizá las reseñas de Google y extraé los temas recurrentes, positivos y negativos, " +
            "ordenados por cantidad de menciones. Escribí los temas en español rioplatense.",
          messages: [{
            role: "user",
            content: "Reseñas a analizar (JSON):\n" + JSON.stringify(
              reviews.map((r) => ({ rating: r.rating, texto: r.texto, fecha: r.fecha }))
            ),
          }],
          output_config: {
            format: {
              type: "json_schema",
              schema: {
                type: "object",
                properties: {
                  ventajas: { type: "array", items: itemSchema },
                  desventajas: { type: "array", items: itemSchema },
                },
                required: ["ventajas", "desventajas"],
                additionalProperties: false,
              },
            },
          },
        });
        const texto = response.content.find((b) => b.type === "text")?.text;
        const analisis = JSON.parse(texto);
        await db.doc("config/reviews_insights").set({
          ...analisis,
          totalReviews: reviews.length,
          generadoEl: admin.firestore.FieldValue.serverTimestamp(),
        });
        res.json(analisis);
      } catch (e) {
        logger.error("analizarReviews:", e);
        res.status(500).json({ error: "No se pudo analizar las reviews." });
      }
    });
  }
);

// Agente programado: cada 6 horas busca reviews sin responder y sin borrador,
// genera la respuesta sugerida y avisa por mail. Hasta que la Fase 3 sincronice
// "google_reviews" desde la Business Profile API, la colección estará vacía y sale sin hacer nada.
exports.agenteReviews = onSchedule(
  { schedule: "every 6 hours", region: "us-central1", secrets: [ANTHROPIC_API_KEY, emailUser, emailPass, zeptoFunctions.zeptoToken] },
  async () => {
    const snap = await db.collection("google_reviews")
      .where("respondida", "==", false).get();
    // Solo redactamos para reviews del último año: negativas primero, después las más recientes
    const cutoff = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    const pendientes = snap.docs
      .filter((d) => !d.data().borrador && (d.data().fecha || "") >= cutoff)
      .sort((a, b) => {
        const ra = a.data(); const rb = b.data();
        const negA = ra.rating <= 2 ? 0 : 1;
        const negB = rb.rating <= 2 ? 0 : 1;
        if (negA !== negB) return negA - negB;
        return (rb.fecha || "").localeCompare(ra.fecha || "");
      });
    if (!pendientes.length) {
      logger.info("agenteReviews: sin reviews pendientes de borrador.");
      return;
    }

    const manual = await getPromptConfig();
    const generadas = [];
    for (const doc of pendientes.slice(0, 10)) {
      const r = doc.data();
      try {
        const borrador = await generarBorradorReview(ANTHROPIC_API_KEY.value(), manual, r);
        await doc.ref.update({
          borrador,
          borradorGeneradoEl: admin.firestore.FieldValue.serverTimestamp(),
        });
        generadas.push({ ...r, borrador });
      } catch (e) {
        logger.error(`agenteReviews: falló review ${doc.id}:`, e.message);
      }
    }
    if (!generadas.length) return;

    const filas = generadas.map((g) =>
      `<li style="margin-bottom:14px;"><strong>${g.autor}</strong> (${g.rating}★): "${(g.texto || "").slice(0, 120)}..."<br>
       <em style="color:#2d6a4f;">Respuesta sugerida: ${g.borrador}</em></li>`).join("");
    const subjectReviews = `🤖 ${generadas.length} respuesta(s) de reviews listas para aprobar`;
    const htmlReviews = `<div style="font-family:sans-serif; max-width:560px; margin:auto; color:#2b2b2b;">
        <h2>☕ El agente preparó ${generadas.length} respuesta(s)</h2>
        <ul style="padding-left:18px;">${filas}</ul>
        <p><a href="https://corcegacafe.com.ar/admin-new.html#reviews" style="display:inline-block; padding:12px 24px; background:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px;">Revisar y publicar</a></p>
      </div>`;

    const proveedorReviews = await _resolverProveedorMail("agenteReviews");
    if (proveedorReviews === "zepto") {
      await sendZeptoMail({ fromKey: "hola", to: REVIEWS_NOTIFY, subject: subjectReviews, htmlbody: htmlReviews, token: zeptoFunctions.zeptoToken.value() });
    } else {
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: { user: emailUser.value(), pass: emailPass.value() },
      });
      await transporter.sendMail({
        from: `Agente de Reviews Córcega <${emailUser.value()}>`,
        to: REVIEWS_NOTIFY.join(","),
        subject: subjectReviews,
        html: htmlReviews,
      });
    }
    logger.info(`agenteReviews: ${generadas.length} borradores generados y notificados (vía ${proveedorReviews}).`);
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// GBP REVIEWS — Sincronización y publicación de respuestas
// ─────────────────────────────────────────────────────────────────────────────

const getGbpAccessToken = (clientId, clientSecret, refreshToken) =>
  new Promise((resolve, reject) => {
    const body = querystring.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    const req = https.request(
      {
        hostname: "oauth2.googleapis.com",
        path: "/token",
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (d) => (data += d));
        res.on("end", () => {
          const json = JSON.parse(data);
          if (json.access_token) resolve(json.access_token);
          else reject(new Error("GBP token error: " + JSON.stringify(json)));
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });

const gbpGet = (hostname, path, token) =>
  new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname,
        path,
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      },
      (res) => {
        let data = "";
        res.on("data", (d) => (data += d));
        res.on("end", () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      }
    );
    req.on("error", reject);
    req.end();
  });

const gbpPut = (hostname, path, token, payload) =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      {
        hostname,
        path,
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (d) => (data += d));
        res.on("end", () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });

// Lee el locationName de Firestore config o lo descubre automáticamente desde la API
const getLocationName = async (token) => {
  const cfgSnap = await db.doc("config/gbp_config").get();
  const cached = cfgSnap.exists ? cfgSnap.data() : null;
  // Solo usamos el caché si el locationName ya tiene el formato completo accounts/.../locations/...
  if (cached?.locationName?.startsWith("accounts/")) return cached.locationName;

  const acctRes = await gbpGet("mybusinessaccountmanagement.googleapis.com", "/v1/accounts", token);
  if (!acctRes.body.accounts?.length) throw new Error("No GBP accounts found");
  const accountName = acctRes.body.accounts[0].name;

  const locRes = await gbpGet(
    "mybusinessbusinessinformation.googleapis.com",
    `/v1/${accountName}/locations?readMask=name,title&pageSize=100`,
    token
  );
  const locations = locRes.body.locations || [];
  if (!locations.length) throw new Error("No GBP locations found");
  const corcega = locations.find((l) => l.title && /c[oó]rcega/i.test(l.title)) || locations[0];
  // Business Information API devuelve name = "locations/{id}" sin el account prefix.
  // Reviews API necesita "accounts/{accountId}/locations/{locationId}".
  const locationId = corcega.name.split("/").pop();
  const locationName = `${accountName}/locations/${locationId}`;
  await db.doc("config/gbp_config").set({ accountName, locationName, title: corcega.title || "" }, { merge: true });
  logger.info(`GBP location descubierta: ${locationName}`);
  return locationName;
};

const STAR_MAP = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

// GBP adjunta la traducción automática al comentario. Nos quedamos solo con el
// texto original: si viene "(Translated by Google) ... (Original) ...", tomamos
// lo que sigue a (Original); si viene "original (Translated by Google) ...",
// cortamos antes del marcador.
const limpiarComentario = (c) => {
  if (!c) return "";
  const original = c.match(/\(Original\)\s*([\s\S]*)/);
  if (original) return original[1].trim();
  return c.split(/\(Translated by Google\)/)[0].trim();
};

const mapReview = (rev) => ({
  reviewId: rev.name.split("/").pop(),
  reviewName: rev.name,
  autor: rev.reviewer?.displayName || "Anónimo",
  rating: STAR_MAP[rev.starRating] ?? 0,
  texto: limpiarComentario(rev.comment),
  fecha: rev.createTime ? rev.createTime.split("T")[0] : "",
  updateTime: rev.updateTime || rev.createTime || "",
  respondida: !!rev.reviewReply?.comment,
  respuesta: limpiarComentario(rev.reviewReply?.comment) || null,
  sincronizadoEl: admin.firestore.FieldValue.serverTimestamp(),
});

// Trae TODAS las reviews de GBP (paginado de a 50) y las graba en Firestore.
// Compartido por la función HTTP y la programada.
const sincronizarReviewsCore = async () => {
  const token = await getGbpAccessToken(
    GBP_CLIENT_ID.value(), GBP_CLIENT_SECRET.value(), GBP_REFRESH_TOKEN.value()
  );
  const locationName = await getLocationName(token);
  // mybusiness.googleapis.com/v4 es la API de reviews que funciona con el acceso GBP actual
  const locId = locationName.split("/").pop();
  const acctId = locationName.split("/")[1];

  const reviews = [];
  let pageToken = "";
  let paginas = 0;
  do {
    const path = `/v4/accounts/${acctId}/locations/${locId}/reviews?pageSize=50&orderBy=updateTime%20desc` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
    const revRes = await gbpGet("mybusiness.googleapis.com", path, token);
    const lote = revRes.body.reviews || [];
    if (!lote.length && !paginas) {
      logger.warn("sincronizarReviews: body =", JSON.stringify(revRes.body).slice(0, 500));
    }
    reviews.push(...lote);
    pageToken = revRes.body.nextPageToken || "";
    paginas++;
  } while (pageToken && paginas < 60);

  const existentes = new Set(
    (await db.collection("google_reviews").select().get()).docs.map((d) => d.id)
  );
  let nuevas = 0;
  // Firestore admite hasta 500 operaciones por batch
  for (let i = 0; i < reviews.length; i += 450) {
    const batch = db.batch();
    for (const rev of reviews.slice(i, i + 450)) {
      const data = mapReview(rev);
      if (!existentes.has(data.reviewId)) nuevas++;
      batch.set(db.collection("google_reviews").doc(data.reviewId), data, { merge: true });
    }
    await batch.commit();
  }
  logger.info(`sincronizarReviews: ${reviews.length} reviews en ${paginas} páginas, ${nuevas} nuevas`);
  return { total: reviews.length, nuevas };
};

// Sincroniza reviews GBP → Firestore (llamado manual desde el admin)
exports.sincronizarReviews = onRequest(
  { region: "us-central1", timeoutSeconds: 300, secrets: [GBP_CLIENT_ID, GBP_CLIENT_SECRET, GBP_REFRESH_TOKEN] },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!(await verificarAuthAdmin(req, res))) return;
      try {
        const { total, nuevas } = await sincronizarReviewsCore();
        res.json({ ok: true, total, nuevas });
      } catch (e) {
        logger.error("sincronizarReviews:", e);
        res.status(500).json({ error: e.message });
      }
    });
  }
);

// Sincronización programada cada 2 horas
exports.sincronizarReviewsScheduled = onSchedule(
  { schedule: "every 2 hours", region: "us-central1", timeoutSeconds: 300, secrets: [GBP_CLIENT_ID, GBP_CLIENT_SECRET, GBP_REFRESH_TOKEN] },
  async () => {
    try {
      await sincronizarReviewsCore();
    } catch (e) {
      logger.error("sincronizarReviewsScheduled:", e);
    }
  }
);

// Publica una respuesta en Google Business Profile y actualiza Firestore
exports.publicarRespuesta = onRequest(
  { region: "us-central1", secrets: [GBP_CLIENT_ID, GBP_CLIENT_SECRET, GBP_REFRESH_TOKEN] },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (!(await verificarAuthAdmin(req, res))) return;
      const { reviewId, texto } = req.body || {};
      if (!reviewId || !texto?.trim()) {
        res.status(400).json({ error: "Faltan reviewId o texto" });
        return;
      }
      try {
        const token = await getGbpAccessToken(
          GBP_CLIENT_ID.value(), GBP_CLIENT_SECRET.value(), GBP_REFRESH_TOKEN.value()
        );
        const docRef = db.collection("google_reviews").doc(reviewId);
        const snap = await docRef.get();
        if (!snap.exists) { res.status(404).json({ error: "Review no encontrada" }); return; }

        const gbpRes = await gbpPut(
          "mybusiness.googleapis.com",
          `/v4/${snap.data().reviewName}/reply`,
          token,
          { comment: texto.trim() }
        );
        if (gbpRes.status !== 200) {
          logger.error("publicarRespuesta GBP error:", gbpRes.body);
          res.status(502).json({ error: "GBP API error", detail: gbpRes.body });
          return;
        }
        await docRef.update({
          respondida: true,
          respuesta: texto.trim(),
          respondidaEl: admin.firestore.FieldValue.serverTimestamp(),
          borrador: admin.firestore.FieldValue.delete(),
        });
        res.json({ ok: true });
      } catch (e) {
        logger.error("publicarRespuesta:", e);
        res.status(500).json({ error: e.message });
      }
    });
  }
);

// SEO: sitemap automático, productos y carta en texto ya escritos en el HTML (ver functions/seo.js)
const seo = require("./seo");
exports.sitemapXml = seo.sitemapXml;
exports.paginaProducto = seo.paginaProducto;
exports.paginaMenu = seo.paginaMenu;

// Fotos de producto desde el CDN de Hosting en vez de Storage directo (ver functions/imagenes.js)
exports.imagenProducto = require("./imagenes").imagenProducto;

// Contador de shares — las reglas de Firestore exigen login para escribir en
// carta_plato_stats, pero compartir no requiere login: se incrementa server-side
exports.contarShare = onRequest({ region: "us-central1" }, (req, res) => {
  corsHandler(req, res, async () => {
    const platoId = (req.body?.platoId || req.query.platoId || "").toString();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(platoId)) {
      res.status(400).json({ ok: false, error: "platoId inválido" });
      return;
    }
    try {
      await db.collection("carta_plato_stats").doc(platoId)
        .set({ shareCount: admin.firestore.FieldValue.increment(1) }, { merge: true });
      res.json({ ok: true });
    } catch (e) {
      logger.error("contarShare:", e);
      res.status(500).json({ ok: false });
    }
  });
});

// Contador de vistas de plato (clickCount) — mismo motivo que contarShare:
// abrir el modal de un plato no requiere login, así que el increment va server-side
exports.contarClick = onRequest({ region: "us-central1" }, (req, res) => {
  corsHandler(req, res, async () => {
    const platoId = (req.body?.platoId || req.query.platoId || "").toString();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(platoId)) {
      res.status(400).json({ ok: false, error: "platoId inválido" });
      return;
    }
    try {
      await db.collection("carta_plato_stats").doc(platoId)
        .set({ clickCount: admin.firestore.FieldValue.increment(1) }, { merge: true });
      res.json({ ok: true });
    } catch (e) {
      logger.error("contarClick:", e);
      res.status(500).json({ ok: false });
    }
  });
});

// Contador de aperturas del botón "Ver Menú" en el home — mismo motivo que contarClick
exports.contarAperturaMenu = onRequest({ region: "us-central1" }, (req, res) => {
  corsHandler(req, res, async () => {
    try {
      await db.collection("carta_stats").doc("general")
        .set({ menuAperturas: admin.firestore.FieldValue.increment(1) }, { merge: true });
      res.json({ ok: true });
    } catch (e) {
      logger.error("contarAperturaMenu:", e);
      res.status(500).json({ ok: false });
    }
  });
});

// Compartir plato — sirve OG tags con la foto del plato (WhatsApp/redes no ejecutan JS,
// así que la preview necesita HTML server-side) y redirige a la carta
exports.sharePlato = onRequest({ region: "us-central1" }, async (req, res) => {
  // Acepta /p/<id> (vía rewrite de Hosting) o ?p=<id> (URL directa de la función)
  const pathMatch = req.path.match(/^\/p\/([^/]+)/);
  const id = (pathMatch?.[1] || req.query.p || "").toString();
  const cartaUrl = id
    ? `https://corcegacafe.com.ar/carta?plato=${encodeURIComponent(id)}`
    : "https://corcegacafe.com.ar/carta";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));

  let titulo = "Carta y Menú | Córcega Café";
  let desc   = "Cafés de especialidad, pastelería artesanal y brunch en Caballito, Buenos Aires.";
  let imagen = "https://corcegacafe.com.ar/css/img/og-imagen.jpg";

  if (id) {
    try {
      const snap = await db.collection("carta_platos").doc(id).get();
      if (snap.exists) {
        const p = snap.data();
        const precio = p.precio != null ? ` — $${Number(p.precio).toLocaleString("es-AR")}` : "";
        titulo = `${p.nombre}${precio} | Córcega Café`;
        if (p.descripcion) desc = p.descripcion;
        const f = (p.fotos ?? [])[0];
        const foto = typeof f === "string" ? f : (f?.medium ?? f?.full ?? f?.thumb ?? null);
        if (foto) imagen = foto;
      }
    } catch (e) {
      logger.error("sharePlato:", e);
    }
  }

  res.set("Cache-Control", "public, max-age=600");
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>${esc(titulo)}</title>
<meta property="og:type" content="website">
<meta property="og:site_name" content="Córcega Café">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(imagen)}">
<meta property="og:url" content="${esc(cartaUrl)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(titulo)}">
<meta name="twitter:image" content="${esc(imagen)}">
<meta http-equiv="refresh" content="0;url=${esc(cartaUrl)}">
</head>
<body>
<p>Redirigiendo a <a href="${esc(cartaUrl)}">la carta de Córcega</a>…</p>
<script>location.replace(${JSON.stringify(cartaUrl)});</script>
</body>
</html>`);
});

// ZeptoMail — infraestructura nueva (todavía convive con Gmail)
exports.testZeptoMail = zeptoFunctions.testZeptoMail;
exports.gestionarAdmins = require('./admins').gestionarAdmins;

// ═══════════════════════════════════════════════════════════════════════════
// MAIL DE BIENVENIDA AUTOMÁTICO — registro en Carta o Tienda (vía ZeptoMail)
// Apagado por defecto: solo manda si configuracion/tienda.mails.bienvenidaHabilitado === true
// ═══════════════════════════════════════════════════════════════════════════

function _descuentoTexto(cupon) {
  if (!cupon) return "";
  const tieneCondiciones = !!cupon.topeDescuento || (cupon.vencimientoTipo && cupon.vencimientoTipo !== "ninguno");
  const asterisco = tieneCondiciones ? "*" : "";
  if (cupon.tipo === "porcentaje") {
    return `Disfrutá de un ${cupon.valor}% de descuento en tu primera compra${asterisco}`;
  }
  return `Disfrutá de $${Number(cupon.valor).toLocaleString("es-AR")} de descuento en tu primera compra${asterisco}`;
}

function _condicionesFootnote(cupon) {
  if (!cupon) return "";
  const partes = [];
  if (cupon.topeDescuento) {
    partes.push(`Descuento máximo de $${Number(cupon.topeDescuento).toLocaleString("es-AR")}.`);
  }
  if (cupon.vencimientoTipo === "fecha" && cupon.vencimientoFecha?.toDate) {
    partes.push(`Válido hasta el ${cupon.vencimientoFecha.toDate().toLocaleDateString("es-AR")}.`);
  } else if (cupon.vencimientoTipo === "diasRegistro" && cupon.vencimientoDias) {
    partes.push(`Válido por ${cupon.vencimientoDias} días desde tu registro.`);
  }
  if (partes.length === 0) return "";
  return `<div style="font-size:11px; color:#6b87ad; margin-top:6px;">*${partes.join(" ")}</div>`;
}

function _htmlBienvenidaCartaConCupon(nombre, cupon) {
  return `
    <div style="font-family:sans-serif; max-width:480px; margin:auto; text-align:center; color:#2b2b2b;">
      <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="max-width:110px; margin-bottom:20px;">
      <h2 style="margin:0 0 8px; color:#2b2b2b;">¡Bienvenido/a a Córcega, ${nombre}! 🐎</h2>
      <p style="margin:0 0 20px; color:#666; font-size:15px; line-height:1.6;">Gracias por sumarte y explorar nuestra carta. Si todavía no conocés nuestra <strong>tienda online</strong>, te dejamos un empujoncito.</p>

      <div style="background:#f0f7ff; border:1.5px solid #cce0ff; border-radius:14px; padding:20px; margin:0 0 22px;">
        <div style="font-size:11px; color:#666; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px;">Tu código para la primera compra</div>
        <div style="font-size:1.6rem; font-weight:900; color:#1a4a8a; letter-spacing:0.05em; margin-bottom:6px;">${cupon.codigo}</div>
        <div style="font-size:13px; color:#1a4a8a;">${_descuentoTexto(cupon)}</div>
        ${_condicionesFootnote(cupon)}
      </div>

      <a href="https://corcegacafe.com.ar/tienda.html" style="display:inline-block; padding:12px 26px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px; font-size:15px;">
        Ir a la tienda
      </a>

      <p style="margin-top:26px; color:#999; font-size:13px;">Café en grano, pastelería, merch y experiencias — con la misma rebeldía cafetera de siempre.</p>

      <hr style="margin:26px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
      <p style="margin: 0;">Seguinos en Instagram</p>
      <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; justify-content:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
        <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
        @corcegacafe
      </a>
    </div>
  `;
}

function _htmlBienvenidaTienda(nombre, cupon) {
  const bloqueCupon = cupon ? `
      <div style="background:#f0f7ff; border:1.5px solid #cce0ff; border-radius:14px; padding:20px; margin:0 0 22px;">
        <div style="font-size:11px; color:#666; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px;">Tu código para la primera compra</div>
        <div style="font-size:1.6rem; font-weight:900; color:#1a4a8a; letter-spacing:0.05em; margin-bottom:6px;">${cupon.codigo}</div>
        <div style="font-size:13px; color:#1a4a8a;">${_descuentoTexto(cupon)}</div>
        ${_condicionesFootnote(cupon)}
      </div>
  ` : "";
  return `
    <div style="font-family:sans-serif; max-width:480px; margin:auto; text-align:center; color:#2b2b2b;">
      <img src="https://corcegacafe.com.ar/css/img/logo-corcega-color.png" alt="Logo Córcega" style="max-width:110px; margin-bottom:20px;">
      <h2 style="margin:0 0 8px; color:#2b2b2b;">¡Bienvenido/a, ${nombre}! 🛒</h2>
      <p style="margin:0 0 20px; color:#666; font-size:15px; line-height:1.6;">Ya tenés tu cuenta lista en la tienda de Córcega — café en grano, pastelería, merch y experiencias, a un click.${cupon ? " Para arrancar con el pie derecho, tenés esto:" : ""}</p>

      ${bloqueCupon}

      <a href="https://corcegacafe.com.ar/tienda.html" style="display:inline-block; padding:12px 26px; background-color:#d86634; color:white; text-decoration:none; font-weight:bold; border-radius:8px; font-size:15px;">
        Empezar a comprar
      </a>

      <div style="margin-top:26px; padding-top:18px; border-top:1px dashed #eee; font-size:12.5px; color:#999;">
        PD: con esta misma cuenta también podés guardar tus platos favoritos en nuestra <a href="https://corcegacafe.com.ar/carta.html" style="color:#d86634; font-weight:700; text-decoration:none;">carta digital</a> 🐎.
      </div>

      <hr style="margin:26px auto; max-width:80%; border:none; border-top:1px solid #ccc;" />
      <p style="margin: 0;">Seguinos en Instagram</p>
      <a href="https://www.instagram.com/corcegacafe" target="_blank" style="display:inline-flex; align-items:center; justify-content:center; color:#d86634; font-weight:bold; text-decoration:none; margin-top:5px;">
        <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Instagram_icon.png" alt="Instagram" width="20" height="20" style="margin-right:8px;">
        @corcegacafe
      </a>
    </div>
  `;
}

exports.onUsuarioTiendaCreated = onDocumentCreated(
  {
    document: "usuarios_tienda/{uid}",
    region: "us-central1",
    secrets: [zeptoFunctions.zeptoToken, emailUser, emailPass, TELEGRAM_BOT_TOKEN],
    timeoutSeconds: 540,
  },
  async (event) => {
    const data = event.data.data();
    const uid = event.params.uid;
    const origen = data.origen === "carta" || data.origen === "tienda" ? data.origen : null;

    if (!data.email || !origen) {
      logger.info(`onUsuarioTiendaCreated: sin email u origen reconocible (uid ${uid}), no se hace nada.`);
      return;
    }

    // Aviso a Telegram inmediato (no espera el delay del mail de bienvenida).
    // Después se edita el mismo mensaje con el resultado del mail.
    const origenTxt = origen === "carta" ? "la Carta" : "la Tienda";
    const avisoBase = `🎉 *Nuevo registro en ${origenTxt}*\n👤 ${_tgSeguro(data.nombre || "Sin nombre")}\n✉️ ${_tgSeguro(data.email)}${data.dni ? `\n🪪 DNI ${_tgSeguro(data.dni)}` : ""}`;
    const tgRefs = await _notificarTelegram(
      `${avisoBase}\n\n📨 Mail de bienvenida: ⏳ ${origen === "carta" ? "sale en 5 min" : "enviando…"}`
    );
    const avisarMail = (estado) => _editarTelegram(tgRefs, `${avisoBase}\n\n📨 Mail de bienvenida: ${estado}`);

    // Delay intencional solo para carta: que primero termine de leerla tranquilo.
    // El de tienda sale al toque — ahí no hay nada que "interrumpir".
    if (origen === "carta") {
      await new Promise((resolve) => setTimeout(resolve, 5 * 60 * 1000));
    }

    // Feature flag global — apagado por defecto.
    const confSnap = await db.collection("configuracion").doc("tienda").get();
    const config = confSnap.exists ? confSnap.data() : {};
    if (config.mails?.bienvenidaHabilitado !== true) {
      logger.info(`Mail de bienvenida (${origen}) desactivado por flag — no se envía a ${data.email}.`);
      await avisarMail("⚠️ NO salió — está apagado (mails.bienvenidaHabilitado)");
      return;
    }

    // Buscar el único cupón público + solo-primera-compra activo (si el sistema de cupones está encendido).
    let cupon = null;
    if (config.cupones?.habilitado === true) {
      try {
        const qCupon = await db.collection("cupones")
          .where("alcance", "==", "publico")
          .where("soloPrimeraCompra", "==", true)
          .where("activo", "==", true)
          .limit(1)
          .get();
        if (!qCupon.empty) {
          const d = qCupon.docs[0];
          const cData = d.data();
          const vencida = cData.vencimientoTipo === "fecha" && cData.vencimientoFecha?.toDate && cData.vencimientoFecha.toDate() < new Date();
          if (!vencida) cupon = { codigo: d.id, ...cData };
        }
      } catch (e) {
        logger.warn("Error buscando cupón de bienvenida:", e.message);
      }
    }

    // El mail de carta solo tiene sentido si hay un cupón para ofrecer.
    if (origen === "carta" && !cupon) {
      logger.info(`Registro de carta sin cupón de bienvenida activo — no se manda mail a ${data.email}.`);
      await avisarMail("➖ no corresponde (no hay cupón de bienvenida activo)");
      return;
    }

    const nombre = data.nombre || "vos";
    const fromKey = origen === "carta" ? "hola" : "tienda";
    const subject = origen === "carta"
      ? "¡Bienvenido/a a Córcega! 🐎 Un regalo para tu primera compra en la tienda"
      : cupon
        ? "¡Bienvenido/a a la tienda Córcega! 🛒 Tenés un regalo para tu primera compra"
        : "¡Bienvenido/a a la tienda Córcega! 🛒";
    const html = origen === "carta"
      ? _htmlBienvenidaCartaConCupon(nombre, cupon)
      : _htmlBienvenidaTienda(nombre, cupon);

    try {
      const proveedor = await _resolverProveedorMail("onUsuarioTiendaCreated");
      if (proveedor === "zepto") {
        await sendZeptoMail({
          fromKey,
          to: data.email,
          toName: nombre,
          subject,
          htmlbody: html,
          token: zeptoFunctions.zeptoToken.value(),
        });
      } else {
        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: { user: emailUser.value(), pass: emailPass.value() },
        });
        await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: data.email, subject, html });
      }
      await db.collection("logs").add({
        accion: `mail_bienvenida_${origen}${cupon ? "_con_cupon" : ""}`,
        detalles: `${nombre} - ${data.email} (uid: ${uid}) (vía ${proveedor})`,
        usuario: "Mail_Bienvenida_Auto",
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
      });
      // cuponBienvenidaCodigo: el checkout lo usa para aplicarlo solo, y el
      // recordatorio de vencimiento para saber qué cupón tiene cada uno.
      await db.collection("usuarios_tienda").doc(uid).set({
        mailBienvenidaEnviadoEn: admin.firestore.FieldValue.serverTimestamp(),
        ...(cupon ? { cuponBienvenidaCodigo: cupon.codigo } : {}),
      }, { merge: true });
      logger.info(`Mail de bienvenida (${origen}) enviado a ${data.email} (vía ${proveedor}).`);
      await avisarMail(`✅ OK${cupon ? ` (cupón ${_tgSeguro(cupon.codigo)})` : ""} — vía ${proveedor === "zepto" ? "Zoho" : "Gmail"}`);
    } catch (err) {
      logger.error(`Error enviando mail de bienvenida (${origen}) a ${data.email}:`, err);
      await avisarMail(`❌ ERROR — ${_tgSeguro(err.message)}`);
    }
  }
);

// Recordatorio de vencimiento del cupón de bienvenida: una vez por cupón, cuando
// faltan 7 días o menos y no lo usó. Apagado salvo configuracion/tienda
// .mails.recordatorioCuponHabilitado === true (se edita a mano en Firestore).
exports.recordatorioCuponBienvenida = onSchedule(
  {
    schedule: "0 11 * * *",
    timeZone: "America/Argentina/Buenos_Aires",
    secrets: [zeptoFunctions.zeptoToken, emailUser, emailPass, TELEGRAM_BOT_TOKEN],
    timeoutSeconds: 540,
  },
  async () => {
    const config = (await db.collection("configuracion").doc("tienda").get()).data() || {};
    if (config.mails?.recordatorioCuponHabilitado !== true) {
      logger.info("Recordatorio de cupón desactivado por flag (mails.recordatorioCuponHabilitado).");
      return;
    }
    if (config.cupones?.habilitado !== true) {
      logger.info("Cupones apagados en la tienda — no se mandan recordatorios.");
      return;
    }

    const rc = require("./recordatorio-cupon");
    const candidatos = await rc.buscarCandidatos(db, admin.auth());
    if (!candidatos.length) {
      logger.info("Recordatorio de cupón: nadie para avisar hoy.");
      return;
    }

    const proveedor = await _resolverProveedorMail("recordatorioCuponBienvenida");
    const transporter = proveedor === "zepto" ? null : nodemailer.createTransport({
      service: "gmail",
      auth: { user: emailUser.value(), pass: emailPass.value() },
    });

    const ok = [];
    const fallidos = [];
    for (const c of candidatos) {
      const subject = rc.asuntoRecordatorio(c);
      const html = rc.htmlRecordatorio(c);
      try {
        if (proveedor === "zepto") {
          await sendZeptoMail({ fromKey: "tienda", to: c.email, toName: c.nombre || c.email, subject, htmlbody: html, token: zeptoFunctions.zeptoToken.value() });
        } else {
          await transporter.sendMail({ from: `Córcega Café <${emailUser.value()}>`, to: c.email, subject, html });
        }
        await db.collection("usuarios_tienda").doc(c.uid).set({
          cuponRecordatorioEnviado: { [c.codigo]: admin.firestore.FieldValue.serverTimestamp() },
        }, { merge: true });
        await db.collection("logs").add({
          accion: "mail_recordatorio_cupon",
          detalles: `${c.nombre} - ${c.email} (uid: ${c.uid}) — ${c.codigo}, vence en ${c.diasRestantes} días (vía ${proveedor})`,
          usuario: "Recordatorio_Cupon_Auto",
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });
        ok.push(c);
      } catch (e) {
        logger.error(`Error mandando recordatorio de cupón a ${c.email}:`, e);
        fallidos.push({ c, error: e.message });
      }
    }

    const linea = (c) => `• ${_tgSeguro(c.nombre || c.email)} — ${_tgSeguro(c.codigo)}, vence en ${c.diasRestantes} d`;
    let msg = `⏰ *Recordatorios de cupón*\n✅ Enviados: ${ok.length}`;
    if (ok.length) msg += `\n${ok.map(linea).join("\n")}`;
    if (fallidos.length) msg += `\n❌ Con error: ${fallidos.length}\n${fallidos.map((f) => `${linea(f.c)} (${_tgSeguro(f.error)})`).join("\n")}`;
    await _notificarTelegram(msg);
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// MÁS NOTIFICACIONES A TELEGRAM — reviews nuevas y actividad social en la carta
// (el registro se avisa arriba, en onUsuarioTiendaCreated; los pedidos ya
// tenían su propio aviso desde antes y no se tocó)
// ═══════════════════════════════════════════════════════════════════════════

// Devuelve [{ chatId, messageId }] de los mensajes enviados, para poder editarlos después.
async function _notificarTelegram(msg) {
  try {
    const resps = await Promise.all(TELEGRAM_CHAT_IDS.map(async (chatId) => {
      const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN.value()}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: msg, parse_mode: "Markdown" }),
      });
      const j = await r.json().catch(() => ({}));
      return j.ok ? { chatId, messageId: j.result.message_id } : null;
    }));
    return resps.filter(Boolean);
  } catch (e) {
    logger.warn("Telegram notify failed:", e.message);
    return [];
  }
}

// Reemplaza el texto de mensajes ya enviados (ej: sumarle al aviso de registro cómo salió el mail).
async function _editarTelegram(refs, msg) {
  if (!refs?.length) return;
  try {
    await Promise.all(refs.map(({ chatId, messageId }) =>
      fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN.value()}/editMessageText`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, message_id: messageId, text: msg, parse_mode: "Markdown" }),
      })
    ));
  } catch (e) {
    logger.warn("Telegram edit failed:", e.message);
  }
}

// Para meter texto libre (nombres, mails, errores) sin romper el Markdown de Telegram.
function _tgSeguro(txt) {
  return String(txt || "").slice(0, 300).replace(/([_*`\[])/g, "\\$1");
}

// Nueva review de Google (se dispara solo cuando el doc se crea por primera vez,
// no en cada sync de las ya existentes)
exports.onGoogleReviewCreated = onDocumentCreated(
  { document: "google_reviews/{reviewId}", region: "us-central1", secrets: [TELEGRAM_BOT_TOKEN] },
  async (event) => {
    const r = event.data.data();
    const estrellas = "⭐".repeat(r.rating || 0) || "Sin calificación";
    const texto = r.texto ? `\n"${r.texto.slice(0, 300)}"` : "";
    await _notificarTelegram(`🌟 *Nueva review de Google*\n👤 ${r.autor || "Anónimo"}\n${estrellas}${texto}`);
  }
);

// Actividad social en la carta: like, quiero probar, ya probé.
// NO incluye apertura/vista de plato a propósito — solo estas 3 acciones.
// Cada doc guarda platoIds como array completo (no arrayUnion), así que
// comparamos antes/después para detectar qué se agregó — ignora remociones.
function _crearListenerCartaSocial(coleccion, emoji, verbo) {
  return onDocumentWritten(
    { document: `${coleccion}/{uid}`, region: "us-central1", secrets: [TELEGRAM_BOT_TOKEN] },
    async (event) => {
      const antes = new Set(event.data?.before?.data()?.platoIds || []);
      const despues = new Set(event.data?.after?.data()?.platoIds || []);
      const nuevos = [...despues].filter((id) => !antes.has(id));
      if (nuevos.length === 0) return;

      const uid = event.params.uid;
      let nombreCliente = "Alguien";
      try {
        const uSnap = await db.collection("usuarios_tienda").doc(uid).get();
        if (uSnap.exists) nombreCliente = uSnap.data().nombre || nombreCliente;
      } catch (e) { /* si falla, seguimos con "Alguien" */ }

      for (const platoId of nuevos) {
        let nombrePlato = platoId;
        try {
          const pSnap = await db.collection("carta_platos").doc(platoId).get();
          if (pSnap.exists) nombrePlato = pSnap.data().nombre || platoId;
        } catch (e) { /* si falla, mostramos el id */ }
        await _notificarTelegram(`${emoji} *${nombreCliente}* ${verbo} _${nombrePlato}_`);
      }
    }
  );
}

exports.onCartaFavoritoEscrito = _crearListenerCartaSocial("carta_favoritos", "❤️", "le dio like a");
exports.onCartaQuieroProbarEscrito = _crearListenerCartaSocial("carta_quiero_probar", "🔖", "quiere probar");
exports.onCartaProbadoEscrito = _crearListenerCartaSocial("carta_probados", "✅", "ya probó");

// Cafés servidos, para los indicadores de ClarusHub (solo lectura, IAM)
exports.getCoffeeEvents = require("./coffee-events").getCoffeeEvents;

// Pedí y retirá: pedidos para pasar a retirar (ver functions/retiro.js)
Object.assign(exports, require("./retiro")({
  db,
  sendZeptoMail,
  zeptoToken: zeptoFunctions.zeptoToken,
  TELEGRAM_BOT_TOKEN,
  notificarTelegram: _notificarTelegram,
  mpAccessToken,
  MP_INTEGRATOR_ID,
}));
