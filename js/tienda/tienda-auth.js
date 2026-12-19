import { app, db, auth } from '../firebase-config.js';
import { prepararBotonGoogle, urlConCarritoTienda } from '../app-interna.js?v=3';
import { 
    signInWithEmailAndPassword, 
    createUserWithEmailAndPassword, 
    signInWithPopup, 
    GoogleAuthProvider,
    onAuthStateChanged,
    signOut,
    sendPasswordResetEmail
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { doc, getDoc, setDoc, getDocs, query, collection, where, orderBy, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { LoaderManager } from './loader-manager.js';

// --- ELEMENTS ---
const authView = document.getElementById('auth-view');
const profileView = document.getElementById('profile-view');
const ordersList = document.getElementById('orders-list');
const userName = document.getElementById('user-name');

// --- BUTTONS ---
const btnLogin = document.getElementById('btn-login');
const btnRegister = document.getElementById('btn-register');
const btnGoogle = document.getElementById('btn-google');

const googleProvider = new GoogleAuthProvider();

// Si venimos de un link externo (ej. mail de carrito abandonado) con ?redirect=,
// lo guardamos para que dispare apenas se loguee — o de inmediato si ya está logueado.
const _redirectParam = new URLSearchParams(window.location.search).get('redirect');
if (_redirectParam) sessionStorage.setItem('redirectAfterLogin', _redirectParam);

// Mientras se crea una cuenta, el listener de sesión no redirige: si lo hace,
// la página se va antes de guardar usuarios_tienda (y sin esa ficha no sale el
// mail de bienvenida, ni el aviso, ni el cupón). handleRegister redirige al terminar.
let registrando = false;

// --- INITIALIZATION ---
onAuthStateChanged(auth, async (user) => {
    if (user && registrando) return;
    if (user) {
        // Redirección inmediata si venimos del checkout
        const redirect = sessionStorage.getItem('redirectAfterLogin');
        if (redirect) {
            sessionStorage.removeItem('redirectAfterLogin');
            window.location.href = redirect;
            return;
        }
        showProfile(user);
    } else {
        // User logged out
        authView.style.display = 'block';
        profileView.style.display = 'none';
        localStorage.removeItem('corcega_tienda_dni');

        updateCartBadge(); // <-- Added this

        // Detectar si queremos mostrar Registro directamente
        if (window.location.hash === '#register') {
            toggleAuth('register');
        }
    }
});

if (btnLogin) btnLogin.onclick = handleLogin;
if (btnRegister) btnRegister.onclick = handleRegister;
if (btnGoogle) btnGoogle.onclick = handleGoogleLogin;
// En Instagram/Facebook/TikTok Google no deja loguear: aviso para abrir en el navegador (con el carrito)
prepararBotonGoogle(btnGoogle, { obtenerUrl: urlConCarritoTienda });

const btnResetPass = document.getElementById('btn-reset-pass');
if (btnResetPass) btnResetPass.onclick = handleResetPassword;

// --- LOGIC ---
async function handleLogin() {
    const email = document.getElementById('login-email').value.trim();
    const pass = document.getElementById('login-pass').value.trim();

    if (!email || !pass) return alert("Completá email y clave.");

    try {
        await signInWithEmailAndPassword(auth, email, pass);
    } catch (err) {
        console.error(err);
        alert("Error: Usuario o contraseña incorrectos.");
    }
}

async function handleGoogleLogin() {
    try {
        await signInWithPopup(auth, googleProvider);
    } catch (err) {
        console.error(err);
        alert("Error al ingresar con Google.");
    }
}

async function handleRegister() {
    const nombre = document.getElementById('reg-nombre').value.trim();
    const dni = document.getElementById('reg-dni').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const tel = document.getElementById('reg-tel').value.trim();
    const pass = document.getElementById('reg-pass').value.trim();
    const pass2 = document.getElementById('reg-pass2').value.trim();

    if (!nombre || !dni || !email || !pass || !pass2) return alert("Por favor completá los campos obligatorios.");
    if (pass.length < 6) return alert("La clave debe tener al menos 6 caracteres.");
    if (pass !== pass2) return alert("Las contraseñas no coinciden.");

    try {
        // 0. Un DNI no puede estar asociado a más de un email
        const clienteExistente = await getDoc(doc(db, "clientes", dni));
        if (clienteExistente.exists() && (clienteExistente.data().email || "").toLowerCase() !== email.toLowerCase()) {
            return alert("Ese DNI ya está registrado con otro email. Si es tuyo, iniciá sesión con ese email o contactanos.");
        }

        // 1. Crear usuario en Firebase Auth
        registrando = true;
        const cred = await createUserWithEmailAndPassword(auth, email, pass);
        const user = cred.user;

        // 2. Guardar datos extras en Firestore
        await setDoc(doc(db, "usuarios_tienda", user.uid), {
            uid: user.uid,
            dni, nombre, email, whatsapp: tel,
            origen: 'tienda',
            creado: serverTimestamp()
        });

        // 3. Vincular con Cafecitos
        const loyaltyRef = doc(db, "clientes", dni);
        const loyaltySnap = await getDoc(loyaltyRef);
        if (!loyaltySnap.exists()) {
            await setDoc(loyaltyRef, {
                dni, nombre, email, cafes: 0,
                tienda_uid: user.uid,
                creado: serverTimestamp()
            });
        }

        // 4. Volver a la tienda (o al checkout, si venía de ahí) en vez de quedarse en "Mi Cuenta"
        const redirect = sessionStorage.getItem('redirectAfterLogin');
        if (redirect) {
            sessionStorage.removeItem('redirectAfterLogin');
            window.location.href = redirect;
        } else {
            window.location.href = 'tienda.html';
        }

    } catch (err) {
        registrando = false;
        console.error(err);
        if (err.code === 'auth/email-already-in-use') {
            // Ya tiene cuenta: lo llevamos a iniciar sesión con el mail cargado
            // y un aviso con el estilo de la página (no el cartel del sistema)
            avisoCuentaExistente(email);
            return;
        }
        const mensajes = {
            'auth/invalid-email': "Ese email no parece válido. Revisá que esté bien escrito.",
            'auth/weak-password': "La clave es muy débil: usá al menos 6 caracteres.",
            'auth/network-request-failed': "No hay conexión. Revisá tu internet y probá de nuevo.",
            'auth/too-many-requests': "Hubo demasiados intentos. Esperá unos minutos y probá de nuevo."
        };
        alert(mensajes[err.code] || "No pudimos crear tu cuenta. Probá de nuevo en un ratito o escribinos por WhatsApp.");
    }
}

// Aviso arriba del login cuando alguien intenta registrarse con un mail que ya tiene cuenta
function avisoCuentaExistente(email) {
    const form = document.getElementById('login-form');
    const loginEmail = document.getElementById('login-email');
    if (loginEmail) loginEmail.value = email;
    if (typeof window.toggleAuth === 'function') window.toggleAuth('login');
    if (!form) return;

    form.querySelector('.aviso-cuenta-existente')?.remove();
    const aviso = document.createElement('div');
    aviso.className = 'aviso-cuenta-existente';
    aviso.setAttribute('role', 'status');
    aviso.style.cssText = 'display:flex;flex-direction:column;gap:6px;background:#fff4e5;color:#8a4b00;' +
        'border-radius:12px;padding:14px;margin-bottom:16px;font-size:.84rem;line-height:1.45;text-align:left;';
    aviso.innerHTML = `
        <b style="font-size:.95rem">¡Ya tenés cuenta con este mail! 🙌</b>
        <span>Poné tu clave y tocá <b>Entrar</b>. Si te habías registrado con Google, usá ese botón.</span>
        <a href="#" style="color:var(--naranja-accent,#d86634);font-weight:700;text-decoration:none;">No me acuerdo la clave →</a>`;
    aviso.querySelector('a').addEventListener('click', (e) => {
        e.preventDefault();
        const forgotEmail = document.getElementById('forgot-email');
        if (forgotEmail) forgotEmail.value = email;
        window.toggleAuth?.('forgot');
    });
    const bajada = form.querySelector('p');
    if (bajada) bajada.after(aviso); else form.prepend(aviso);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    document.getElementById('login-pass')?.focus({ preventScroll: true });
}

async function handleResetPassword() {
    const email = document.getElementById('forgot-email').value.trim();
    if (!email) return alert("Por favor, ingresá tu email.");

    const btn = document.getElementById('btn-reset-pass');
    const originalText = btn.innerText;
    btn.innerText = "Enviando... ⏳";
    btn.disabled = true;

    try {
        // --- NUEVA LÓGICA: TODO EN EL SERVIDOR ---
        const response = await fetch('https://enviarmailrecupero-ioo4dzpz2a-uc.a.run.app', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });
        
        if (response.status === 404) {
            alert("No encontramos ninguna cuenta asociada a ese email. Verificá que esté bien escrito.");
            return;
        }

        if (!response.ok) throw new Error("Error en la respuesta del servidor");

        alert("¡Mail enviado! Revisá tu bandeja de entrada (y la de spam por las dudas, aunque ahora llega mejor).");
        toggleAuth('login');
    } catch (err) {
        console.error(err);
        alert("Error: No pudimos enviar el mail. Verificá que el email sea correcto.");
    } finally {
        if (btn) {
            btn.innerText = originalText;
            btn.disabled = false;
        }
    }
}

async function showProfile(user) {
    authView.style.display = 'none';
    profileView.style.display = 'block';

    // Los pedidos se piden ya, en paralelo con los datos de la cuenta
    fetchOrders(user.uid, user.email);

    // Traer datos extras de Firestore
    const snap = await getDoc(doc(db, "usuarios_tienda", user.uid));
    let nombreActual = snap.exists() ? snap.data().nombre : (user.displayName || "");
    let dni = "";
    let whatsapp = "";
    let diaRec = "";
    let mesRec = "";

    if (snap.exists()) {
        const data = snap.data();
        let displayNombre = data.nombre || user.displayName || user.email.split('@')[0];
        displayNombre = displayNombre.charAt(0).toUpperCase() + displayNombre.slice(1);
        
        if (userName) userName.innerText = `¡Hola, ${displayNombre}!`;
        dni = data.dni;
        whatsapp = data.whatsapp || "";
        diaRec = data.nacimiento_dia || "";
        mesRec = data.nacimiento_mes || "";
        
        const dniSection = document.getElementById('dni-link-section');
        if (dniSection) dniSection.style.display = data.dni ? 'none' : 'block';
        
        if (dni) {
            localStorage.setItem('corcega_tienda_dni', dni);
            localStorage.setItem('corcega_tienda_nombre', data.nombre);
        }
    } else {
        if (userName) userName.innerText = `¡Hola!`;
        const dniSection = document.getElementById('dni-link-section');
        if (dniSection) dniSection.style.display = 'block';
    }

    // --- AUTOPRELOAD FROM LOYALTY ---
    if (dni) {
        const loyaltySnap = await getDoc(doc(db, "clientes", dni));
        if (loyaltySnap.exists()) {
            const loyData = loyaltySnap.data();
            // Sync optional data if missing in usuarios_tienda
            if (!whatsapp) whatsapp = loyData.telefono || loyData.whatsapp || "";
            if (!diaRec && loyData.cumple_dia) diaRec = loyData.cumple_dia;
            if (!mesRec && loyData.cumple_mes) mesRec = loyData.cumple_mes;
        }
    }

    // Populate fields
    if (document.getElementById('user-name-input')) document.getElementById('user-name-input').value = nombreActual;
    if (document.getElementById('user-tel-input')) document.getElementById('user-tel-input').value = whatsapp;

    // DNI — read-only si está vinculado a cafecitos
    const dniGroup   = document.getElementById('datos-dni-group');
    const dniDisplay = document.getElementById('user-dni-display');
    if (dniGroup && dniDisplay) {
        if (dni) {
            dniDisplay.value = dni;
            dniGroup.style.display = 'block';
        } else {
            dniGroup.style.display = 'none';
        }
    }
    if (document.getElementById('user-nac-dia')) document.getElementById('user-nac-dia').value = diaRec;
    if (document.getElementById('user-nac-mes')) document.getElementById('user-nac-mes').value = mesRec;

    loadAddresses(user.uid);

    // Hash routing: tienda-cuenta.html#datos → abre ese tab
    const hash = window.location.hash.replace('#', '');
    if (['pedidos', 'datos', 'direcciones'].includes(hash)) {
        window.showTab(hash);
    }
}

function updateCartBadge() {
    try {
        const cart = JSON.parse(localStorage.getItem('corcega_cart')) || [];
        const totalItems = cart.reduce((sum, item) => sum + item.qty, 0);
        const badges = document.querySelectorAll('.cart-count, #cart-count');
        badges.forEach(b => {
            b.innerText = totalItems;
            b.style.display = totalItems > 0 ? 'flex' : 'none';
        });
    } catch (e) { console.error("Error updating cart badge:", e); }
}

// --- SAVE DATA ---
const btnSaveData = document.getElementById('btn-save-data');
if (btnSaveData) {
    btnSaveData.onclick = async () => {
        const user = auth.currentUser;
        if (!user) return;

        const nombre = document.getElementById('user-name-input').value.trim();
        const whatsapp = document.getElementById('user-tel-input').value.trim();
        const dia = document.getElementById('user-nac-dia').value.trim();
        const mes = document.getElementById('user-nac-mes').value.trim();

        if (!nombre) return alert("El nombre no puede estar vacío.");

        try {
            await setDoc(doc(db, "usuarios_tienda", user.uid), {
                nombre,
                whatsapp,
                nacimiento_dia: dia,
                nacimiento_mes: mes,
                actualizado: serverTimestamp()
            }, { merge: true });

            // Actualizar UI instantáneamente (Capitalizando el primer nombre)
            let primerNombre = nombre.split(' ')[0];
            primerNombre = primerNombre.charAt(0).toUpperCase() + primerNombre.slice(1);
            if (userName) userName.innerText = `¡Hola, ${primerNombre}!`;
            
            // También actualizar en Clientes (Fidelidad) si tiene DNI
            const sessionDni = localStorage.getItem('corcega_tienda_dni');
            const userEmail = user.email;

            if (sessionDni) {
                await setDoc(doc(db, "clientes", sessionDni), {
                    nombre,
                    whatsapp, // Sync phone too
                    actualizado: serverTimestamp()
                }, { merge: true });
            }

            // --- PROPAGACIÓN A PEDIDOS ---
            // Actualizamos el nombre en todos los pedidos de este mail para que los mails de seguimiento salgan bien
            const qOrders = query(collection(db, "ordenes"), where("cliente.email", "==", userEmail));
            const ordersSnap = await getDocs(qOrders);
            
            const batchPromises = [];
            ordersSnap.forEach(orderDoc => {
                batchPromises.push(setDoc(doc(db, "ordenes", orderDoc.id), {
                    cliente: {
                        nombre: nombre
                    }
                }, { merge: true }));
            });

            if (batchPromises.length > 0) {
                await Promise.all(batchPromises);
                console.log(`Nombre propagado a ${batchPromises.length} pedidos.`);
            }

            alert("¡Datos guardados correctamente!");
        } catch (err) {
            console.error(err);
            alert("Error al guardar datos.");
        }
    };
}

// --- ADDRESSES LOGIC ---
window.showAddAddressForm = () => {
    document.getElementById('address-form').style.display = 'block';
};

const btnSaveAddress = document.getElementById('btn-save-address');
if (btnSaveAddress) {
    btnSaveAddress.onclick = async () => {
        const user = auth.currentUser;
        if (!user) return;

        const alias = document.getElementById('addr-alias').value.trim();
        const calle = document.getElementById('addr-calle').value.trim();
        const num = document.getElementById('addr-num').value.trim();
        const piso = document.getElementById('addr-piso').value.trim();
        const nota = document.getElementById('addr-nota').value.trim();

        if (!alias || !calle || !num) return alert("Completá alias, calle y número.");

        try {
            const userRef = doc(db, "usuarios_tienda", user.uid);
            const userSnap = await getDoc(userRef);
            let addresses = [];
            if (userSnap.exists()) {
                addresses = userSnap.data().direcciones || [];
            }
            
            const newAddr = { id: Date.now(), alias, calle, num, piso, nota };
            addresses.push(newAddr);

            await setDoc(userRef, { direcciones: addresses }, { merge: true });
            
            alert("Dirección guardada.");
            document.getElementById('address-form').style.display = 'none';
            loadAddresses(user.uid);
        } catch (err) {
            console.error(err);
            alert("Error al guardar dirección.");
        }
    };
}

async function loadAddresses(uid) {
    const addressesList = document.getElementById('addresses-list');
    const snap = await getDoc(doc(db, "usuarios_tienda", uid));
    if (snap.exists() && snap.data().direcciones && snap.data().direcciones.length > 0) {
        addressesList.innerHTML = snap.data().direcciones.map(addr => `
            <div class="address-card">
                <div>
                    <strong style="font-size: 13px;">${addr.alias.toUpperCase()}</strong><br>
                    <span style="font-size: 12px; opacity: 0.8;">${addr.calle} ${addr.num} ${addr.piso ? '('+addr.piso+')' : ''}</span>
                    ${addr.nota ? `<br><small style="font-style:italic; opacity:0.6;">${addr.nota}</small>` : ''}
                </div>
                <button onclick="deleteAddress(${addr.id})" style="background:none; border:none; color:red; cursor:pointer;"><i class="fas fa-trash"></i></button>
            </div>
        `).join('');
    } else {
        addressesList.innerHTML = '<p style="font-size:12px; opacity:0.6; text-align:center;">No tenés direcciones guardadas.</p>';
    }
}

window.deleteAddress = async (id) => {
    const user = auth.currentUser;
    if (!user) return;
    if (!confirm("¿Borrar esta dirección?")) return;

    try {
        const userRef = doc(db, "usuarios_tienda", user.uid);
        const snap = await getDoc(userRef);
        const addresses = (snap.data().direcciones || []).filter(a => a.id !== id);
        await setDoc(userRef, { direcciones: addresses }, { merge: true });
        loadAddresses(user.uid);
    } catch (err) {
        console.error(err);
    }
}

// Botón para vincular DNI después de entrar con Google
const btnLinkDni = document.getElementById('btn-link-dni');
if (btnLinkDni) {
    btnLinkDni.onclick = async () => {
        const dni = document.getElementById('link-dni-input').value.trim();
        if (!dni) return alert("Ingresá tu DNI.");
        
        const user = auth.currentUser;
        if (!user) return;

        try {
            await setDoc(doc(db, "usuarios_tienda", user.uid), {
                uid: user.uid,
                email: user.email,
                nombre: user.displayName || user.email.split('@')[0],
                dni: dni,
                whatsapp: "",
                direcciones: [],
                actualizado: serverTimestamp()
            }, { merge: true });
            
            alert("¡DNI vinculado! Cargando tus datos...");
            showProfile(user);
        } catch (err) {
            console.error(err);
            alert("Error al vincular DNI.");
        }
    };
}

// Si los pedidos no llegan (pasa con mala señal o dentro de Instagram), en vez
// de quedarse cargando para siempre se ofrece reintentar sin recargar la página.
const LIMITE_PEDIDOS_MS = 15000;
let intentoPedidos = 0;

function errorPedidos(uid, email, texto) {
    ordersList.innerHTML = `
        <div class="order-card" style="text-align:center;">
            <p style="font-size:13px; margin:0 0 12px;">${texto}</p>
            <button type="button" class="btn-reintentar-pedidos" style="background:var(--naranja-accent); border:none; color:white; padding:8px 18px; border-radius:50px; font-size:11px; font-weight:800; cursor:pointer;">REINTENTAR</button>
        </div>`;
    ordersList.querySelector('.btn-reintentar-pedidos').onclick = () => fetchOrders(uid, email);
}

async function fetchOrders(uid, email) {
    const intento = ++intentoPedidos;
    ordersList.innerHTML = LoaderManager.getHTML("Cargando tus pedidos...");

    const demora = setTimeout(() => {
        if (intento === intentoPedidos) errorPedidos(uid, email, "Tus pedidos están tardando más de lo normal.");
    }, LIMITE_PEDIDOS_MS);

    try {
        // 1. Pedidos hechos con esta cuenta. Ya no se busca por DNI: el DNI lo
        // carga el propio usuario y las reglas no dejan ver pedidos ajenos.
        // 2. Pedidos hechos con su email (ej. como invitado).
        // Las dos consultas van juntas; si una falla, se muestra lo de la otra.
        const consultas = [];
        if (uid) consultas.push(getDocs(query(collection(db, "ordenes"), where("cliente.uid", "==", uid))));
        if (email) consultas.push(getDocs(query(
            collection(db, "ordenes"),
            where("cliente.email", "==", email),
            orderBy("timestamp", "desc")
        )));
        const resultados = await Promise.allSettled(consultas);
        clearTimeout(demora);
        if (intento !== intentoPedidos) return;   // ya hay un intento más nuevo

        const fallidas = resultados.filter(r => r.status === 'rejected');
        fallidas.forEach(r => console.error("Error al cargar pedidos:", r.reason));
        const orders = [];
        resultados.forEach(r => {
            if (r.status !== 'fulfilled') return;
            r.value.forEach(doc => {
                // Evitar duplicados (un pedido puede aparecer en las dos consultas)
                if (!orders.find(o => o.id === doc.id)) orders.push({ id: doc.id, ...doc.data() });
            });
        });

        // Si alguna consulta falló y no hay nada para mostrar, no decimos "no tenés pedidos"
        if (orders.length === 0 && fallidas.length) throw fallidas[0].reason;
        if (orders.length === 0) {
            ordersList.innerHTML = '<div class="order-card" style="text-align:center; opacity:0.6;">Aún no tenés pedidos registrados.</div>';
            return;
        }

        // Ordenar por fecha (ya que combinamos dos queries)
        orders.sort((a,b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));

        // Número de WhatsApp desde Firestore
        let waContactNumber = '5491136053892';
        try {
            const confSnap = await getDoc(doc(db, 'configuracion', 'tienda'));
            if (confSnap.exists()) waContactNumber = confSnap.data().contacto?.whatsapp || waContactNumber;
        } catch(e) {}

        ordersList.innerHTML = orders.map(order => {
            const date = order.timestamp ? order.timestamp.toDate().toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';
            const statusLabel = formatStatus(order.estado);

            const itemsHTML = (order.items || []).map(item => `
                <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:5px; font-size:13px; gap:10px;">
                    <span><span style="font-weight:700; color:var(--naranja-oscuro);">${item.qty}x</span> ${item.nombre}${item.variantLabel ? `<br><span style="font-size:10px; color:#aaa;">${item.variantLabel}</span>` : ''}</span>
                    <span style="font-weight:600; white-space:nowrap;">$${((item.precio || 0) * (item.qty || 1)).toLocaleString('es-AR')}</span>
                </div>`).join('');

            return `
                <div class="order-card">
                    <div class="order-header">
                        <div style="display:flex; flex-direction:column; gap:2px;">
                            <span style="font-size: 10px; font-weight: 700; opacity: 0.5;">ORDEN</span>
                            <span style="font-weight: 800; font-family: var(--font-base); font-size: 15px;">#${order.orderNumber || order.id.substring(0,8).toUpperCase()}</span>
                        </div>
                        <span class="order-status status-${order.estado || 'pendiente_pago'}">${statusLabel}</span>
                    </div>

                    <div style="font-size: 11px; font-weight: 500; color: var(--texto-muted); display:flex; flex-direction:column; gap:4px; margin-top:5px; margin-bottom:12px;">
                        <span>Pedido el ${date}</span>
                        ${order.horario ? `<span style="color:var(--naranja-oscuro); font-weight:700; font-size:12px;"><i class="fas fa-calendar-day" style="margin-right:4px;"></i> Para retirar el ${order.horario}</span>` : ''}
                    </div>

                    <div style="border-top:1px dashed #eee; padding-top:12px; margin-bottom:10px;">
                        ${itemsHTML}
                        <div style="display:flex; justify-content:space-between; border-top:1px dashed #eee; margin-top:8px; padding-top:8px; font-weight:800; font-size:15px;">
                            <span>Total</span>
                            <span>$${(order.total || 0).toLocaleString('es-AR')}</span>
                        </div>
                    </div>

                    <div class="order-footer" style="justify-content:flex-end;">
                        <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end;">
                            ${order.estado === 'pendiente_pago' 
                                ? (order.metodoPago === 'transferencia' 
                                    ? `<a href="https://wa.me/${waContactNumber}?text=${encodeURIComponent(`Hola Córcega! Soy ${(order.cliente?.nombre || '').split(' ')[0]}, adjunto comprobante del pedido #${order.orderNumber || order.id.substring(0,8).toUpperCase()}`)}" target="_blank" style="background:#25d366; border:none; color:white; padding:6px 14px; border-radius:50px; font-size:10px; font-weight:800; cursor:pointer; text-decoration:none; display:flex; align-items:center; gap:5px;"><img src="https://upload.wikimedia.org/wikipedia/commons/6/6b/WhatsApp.svg" style="width:12px; height:12px;"> COMPROBANTE</a>
                                       <button onclick="payOrder('${order.id}', this)" style="background:var(--naranja-accent); border:none; color:white; padding:6px 14px; border-radius:50px; font-size:10px; font-weight:800; cursor:pointer;">PAGAR CON MP</button>`
                                    : (order.metodoPago === 'efectivo'
                                        ? ''
                                        : `<button onclick="payOrder('${order.id}', this)" style="background:var(--naranja-accent); border:none; color:white; padding:6px 14px; border-radius:50px; font-size:10px; font-weight:800; cursor:pointer;">PAGAR CON MERCADOPAGO</button>`))
                                : ''}
                            <button onclick="window.location.href='success.html?orderId=${order.id}'" style="background:none; border:1px solid var(--naranja-accent); color:var(--naranja-accent); padding:6px 14px; border-radius:50px; font-size:10px; font-weight:800; cursor:pointer;">VER SEGUIMIENTO</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

    } catch (err) {
        clearTimeout(demora);
        console.error(err);
        if (intento === intentoPedidos) errorPedidos(uid, email, "No pudimos cargar tus pedidos.");
    }
}

window.payOrder = async (orderId, btn) => {
    const originalText = btn.innerText;
    btn.innerText = "Redirigiendo... ⏳";
    btn.disabled = true;

    try {
        const successUrl = window.location.origin + "/success.html?orderId=" + orderId;
        const response = await fetch('https://crearpreferenciamp-ioo4dzpz2a-uc.a.run.app', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId, successUrl })
        });
        
        const data = await response.json();
        if (data.init_point) {
            window.location.href = data.init_point;
        } else {
            alert("No pudimos generar el link de pago.");
            btn.innerText = originalText;
            btn.disabled = false;
        }
    } catch (err) {
        console.error(err);
        alert("Error al conectar con Mercado Pago.");
        btn.innerText = originalText;
        btn.disabled = false;
    }
};

function formatStatus(status) {
    const map = {
        'pendiente_pago': '🕒 Pendiente',
        'pagado': '💰 Pagado',
        'en_preparacion': '☕ Preparando',
        'listo': '📦 Listo',
        'en_camino': '🛵 En camino',
        'entregado': '✅ Entregado',
        'cancelado': '❌ Cancelado',
        'rechazado': '🚫 Rechazado'
    };
    return map[status] || '🕒 Pendiente';
}

// Interfaz de Navegación de Solapas (Tabs)
window.showTab = (tabName) => {
    document.querySelectorAll('.tab-content').forEach(t => t.style.display = 'none');
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    
    document.getElementById(`tab-${tabName}`).style.display = 'block';
    document.querySelector(`[onclick="showTab('${tabName}')"]`).classList.add('active');
};

window.logout = () => {
    signOut(auth);
};
