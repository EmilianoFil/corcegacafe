import { urlConCarritoTienda, prepararBotonGoogle } from '../app-interna.js?v=3';
import { db, auth } from '../firebase-config.js';
console.log("=== CHECKOUT V4 ACTIVE (NO ALERT) ===");
import { onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { collection, addDoc, serverTimestamp, doc, getDoc, getDocs, query, where, limit, updateDoc, setDoc, deleteDoc, arrayUnion } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { deleteAllSessionReservas } from './cart-reservas.js';
import { computeAgendaMeta, fetchOrderCounts, buildCalendarConfig, isDateSelectable, getFechaRetiro, saveFechaRetiro, clearFechaRetiro, parseHorarioToISO, isoFromDate, dateFromISO } from './agenda-disponibilidad.js';

// --- STATE ---
let cart = JSON.parse(localStorage.getItem('corcega_cart')) || [];
let deliveryMethod = 'pickup';
let userProfile = null;
let processing = false;
let authUser = null;
let cuponesHabilitadosGlobal = false;
let cuponAplicado = null; // { codigo, tipo, valor, monto }
let cuponAutoIntentado = false; // el de bienvenida se intenta aplicar una sola vez (si lo quita, no vuelve)

// --- ELEMENTS ---
const checkoutItems = document.getElementById('checkout-items');
const checkoutTotal = document.getElementById('checkout-total');
const methodCards = document.querySelectorAll('.method-card');
const deliveryGroup = document.getElementById('delivery-address-group');
const paymentMethod = document.getElementById('payment-method');
const transferInfo = document.getElementById('transfer-info');
const btnFinalizar = document.getElementById('btn-finalizar-pedido');
let pagoBloqueado = false; // true si ningún medio de pago sirve para todos los productos del carrito

// --- INITIALIZATION ---
function init() {
    if (cart.length === 0) {
        alert("Tu carrito está vacío.");
        window.location.href = 'tienda.html';
        return;
    }

    // 1. Fallback de seguridad (Si en 3.5s no cargó, mostramos igual)
    setTimeout(showContent, 3500);

    // 2. Auth Listener (Autofill) - Esto suele ser lo que más tarda
    onAuthStateChanged(auth, async (user) => {
        authUser = user;
        // Si se pierde la sesión (logout), el cupón ya no es válido
        if (!user && cuponAplicado) window.quitarCupon();
        updateCuponUI();

        const loginModal = document.getElementById('login-mini-modal');
        try {
            if (user) {
                if (loginModal) loginModal.style.display = 'none';
                const snap = await getDoc(doc(db, "usuarios_tienda", user.uid));
                if (snap.exists()) {
                    userProfile = snap.data();
                    autofillData(userProfile);
                    intentarCuponBienvenida();
                } else {
                    // Logueado pero sin perfil: cambiar botón a "Editar mis datos"
                    const loginBtn = document.getElementById('btn-login-toggle');
                    if (loginBtn) {
                        loginBtn.innerHTML = '<i class="fas fa-edit"></i> Editar mis datos';
                        loginBtn.onclick = () => window.location.href = 'tienda-cuenta.html#datos';
                    }
                    validateForm();
                }
            }
        } catch (err) {
            console.error("Error in auth listener:", err);
        } finally {
            showContent();
        }
    });

    // 3. Cargar Configuración y Renderizar (Async sin bloquear el hilo principal)
    loadAsyncData();
}

async function loadAsyncData() {
    try {
        await applyStoreConfig();
        renderSummary();
        setupEventListeners();
    } catch (err) {
        console.error("Error loading async data:", err);
    } finally {
        showContent();
    }
}

function showContent() {
    const container = document.getElementById('checkout-main-container');
    if (container && !container.classList.contains('ready')) {
        container.classList.add('ready');
        console.log("Checkout ready.");
    }
}

async function applyStoreConfig() {
    try {
        const snap = await getDoc(doc(db, "configuracion", "tienda"));
        if (!snap.exists()) return;
        const config = snap.data();

        // 1. Delivery
        if (config.delivery?.habilitado === false) {
            const deliveryCard = document.querySelector('.method-card[data-method="delivery"]');
            if (deliveryCard) deliveryCard.style.display = 'none';
            deliveryMethod = 'pickup';
        }

        // 2. Pagos
        const mpEnabled = config.pagos?.mercadopago !== false;
        const transferEnabled = config.pagos?.transferencia?.habilitado !== false;
        const cashEnabled = config.pagos?.efectivo?.habilitado === true;

        // Medios habilitados en la tienda ∩ medios que acepta cada producto del carrito
        // (producto sin mediosPago = acepta todos los habilitados)
        let disponibles = [];
        if (mpEnabled) disponibles.push('mercadopago');
        if (transferEnabled) disponibles.push('transferencia');
        if (cashEnabled) disponibles.push('efectivo');

        const ids = [...new Set(cart.map(i => i.id).filter(Boolean))];
        const prodSnaps = await Promise.all(ids.map(id => getDoc(doc(db, "productos", id)).catch(() => null)));
        prodSnaps.forEach(ps => {
            const permitidos = ps?.exists() ? ps.data().mediosPago : null;
            if (Array.isArray(permitidos) && permitidos.length > 0) {
                disponibles = disponibles.filter(m => permitidos.includes(m));
            }
        });

        const labels = {
            mercadopago: 'Mercado Pago',
            transferencia: 'Transferencia Bancaria',
            efectivo: 'Efectivo / En Local'
        };
        const paymentOptionsHTML = disponibles.map(m => `<option value="${m}">${labels[m]}</option>`).join('');
        pagoBloqueado = disponibles.length === 0;

        if (paymentMethod) {
            paymentMethod.innerHTML = paymentOptionsHTML;
            if (pagoBloqueado) {
                const aviso = document.createElement('div');
                aviso.style.cssText = "padding: 12px 15px; background: #fff3f0; border: 1px solid #f5c6bd; border-radius: 12px; font-size: 13px; color: #8a2b1a; margin-top: 10px;";
                aviso.textContent = "Los productos de tu carrito no comparten un medio de pago. Hacé la compra por separado (o escribinos por WhatsApp) para poder continuar.";
                paymentMethod.parentNode.insertBefore(aviso, paymentMethod.nextSibling);
            }
            // Texto inicial del botón según método por defecto
            updateFinalizarBtnLabel(paymentMethod.value);
        }

        // 3. Info de pagos
        if (config.pagos?.transferencia?.info) {
             if (transferInfo) {
                 transferInfo.innerHTML = `
                    <p style="margin-top:0"><strong>Datos para transferir:</strong></p>
                    <p style="white-space: pre-wrap; font-family: 'Inter', sans-serif;">${config.pagos.transferencia.info}</p>
                    <p style="margin-bottom:0; font-size:11px; opacity:0.8;">* Una vez realizado el pedido, enviá el comprobante por WhatsApp.</p>
                 `;
             }
        }

        if (config.pagos?.efectivo?.info) {
            const cashInfoEl = document.createElement('div');
            cashInfoEl.id = 'cash-info';
            cashInfoEl.style.cssText = "display: none; padding: 15px; background: #fdfaf0; border-radius: 12px; border: 1px solid #f2e9d0; font-size: 13px; color: #4d4430; margin-top: 10px;";
            cashInfoEl.innerHTML = `<p style="margin:0; white-space: pre-wrap;">${config.pagos.efectivo.info}</p>`;
            transferInfo.parentNode.insertBefore(cashInfoEl, transferInfo.nextSibling);
        }

        // 4. Agenda
        await initAgendaPicker(config.agenda, config.agenda?.pedidosMaximosDia || 0);

        // 5. Cupones (feature flag global)
        cuponesHabilitadosGlobal = config.cupones?.habilitado || false;
        updateCuponUI();
        intentarCuponBienvenida();

    } catch (err) {
        console.error("Error applying config:", err);
    }
}

// --- CUPONES DE DESCUENTO ---
// Si la cuenta tiene un cupón de bienvenida sin usar, se aplica solo. Hace
// falta saber la config (cupones encendidos) y el perfil: se llama desde los
// dos lados y corre la primera vez que están las dos cosas.
function intentarCuponBienvenida() {
    if (cuponAutoIntentado || cuponAplicado || !authUser || !cuponesHabilitadosGlobal || !userProfile) return;
    cuponAutoIntentado = true;
    const codigo = userProfile.cuponBienvenidaCodigo;
    if (!codigo || userProfile.cuponUsadoCodigo === codigo) return;
    window.aplicarCupon(codigo, { silencioso: true });
}

function updateCuponUI() {
    const box = document.getElementById('cupon-box');
    if (!box) return;

    if (!cuponesHabilitadosGlobal) { box.style.display = 'none'; return; }
    box.style.display = 'block';

    const loginMsg = document.getElementById('cupon-login-required');
    const inputRow = document.getElementById('cupon-input-row');
    const aplicadoRow = document.getElementById('cupon-aplicado-row');

    if (!authUser) {
        loginMsg.style.display = 'block';
        inputRow.style.display = 'none';
        aplicadoRow.style.display = 'none';
        return;
    }

    loginMsg.style.display = 'none';
    if (cuponAplicado) {
        inputRow.style.display = 'none';
        aplicadoRow.style.display = 'flex';
    } else {
        inputRow.style.display = 'flex';
        aplicadoRow.style.display = 'none';
    }
}

// codigoAuto/silencioso: lo usa el checkout para aplicar solo el cupón de
// bienvenida; si no corresponde no muestra ningún error.
window.aplicarCupon = async function(codigoAuto, { silencioso = false } = {}) {
    const input = document.getElementById('cupon-codigo-input');
    const feedback = document.getElementById('cupon-feedback');
    const btn = document.querySelector('#cupon-input-row button');
    const codigo = String(codigoAuto || input.value).trim().toUpperCase();
    const fallar = (msg) => { if (!silencioso) feedback.textContent = msg; };

    feedback.style.color = '#c0392b';
    feedback.textContent = '';

    if (!codigo) { fallar('Ingresá un código.'); return; }
    if (!authUser) { fallar('Iniciá sesión para usar un cupón.'); return; }

    btn.disabled = true;
    btn.textContent = 'Validando...';

    try {
        const snap = await getDoc(doc(db, 'cupones', codigo));
        if (!snap.exists()) { fallar('Ese cupón no existe.'); return; }

        const c = snap.data();
        const subtotal = cart.reduce((s, i) => s + (i.precio * i.qty), 0);

        if (c.activo === false) { fallar('Ese cupón ya no está disponible.'); return; }
        if (c.vencimientoTipo === 'fecha' && c.vencimientoFecha?.toDate && c.vencimientoFecha.toDate() < new Date()) {
            fallar('Ese cupón está vencido.'); return;
        }
        if (c.vencimientoTipo === 'diasRegistro' && c.vencimientoDias && authUser.metadata?.creationTime) {
            const registro = new Date(authUser.metadata.creationTime);
            const limite = new Date(registro.getTime() + c.vencimientoDias * 24 * 60 * 60 * 1000);
            if (limite < new Date()) {
                fallar(`Este cupón era válido solo los primeros ${c.vencimientoDias} días desde tu registro.`);
                return;
            }
        }
        if (c.alcance !== 'publico' && !(c.uids || []).includes(authUser.uid)) { fallar('Ese cupón no está asignado a tu cuenta.'); return; }
        if (c.minimoCompra && subtotal < c.minimoCompra) { fallar(`Este cupón requiere una compra mínima de $${c.minimoCompra.toLocaleString('es-AR')}.`); return; }

        const misUsos = (c.usos || []).filter(u => u.uid === authUser.uid).length;
        if (misUsos >= (c.usoMaximoPorUsuario || 1)) { fallar('Ya usaste este cupón antes.'); return; }
        if (c.usoMaximoTotal && (c.usos || []).length >= c.usoMaximoTotal) { fallar('Este cupón alcanzó su límite de usos.'); return; }

        if (c.soloPrimeraCompra) {
            // Los pedidos cancelados (ej: pago que no se completó) no cuentan como compra
            const qPrev = query(collection(db, 'ordenes'), where('cliente.uid', '==', authUser.uid));
            const prevSnap = await getDocs(qPrev);
            if (prevSnap.docs.some(d => d.data().estado !== 'cancelado')) { fallar('Este cupón es solo para tu primera compra.'); return; }
        }

        const monto = c.tipo === 'porcentaje'
            ? Math.min(Math.round(subtotal * (c.valor / 100)), c.topeDescuento || Infinity, subtotal)
            : Math.min(c.valor, subtotal);

        cuponAplicado = { codigo, tipo: c.tipo, valor: c.valor, monto };

        feedback.textContent = '';
        if (codigoAuto) {
            input.value = codigo;
            feedback.style.color = '#1a6b3a';
            feedback.textContent = '🎁 Te aplicamos tu cupón de bienvenida.';
        }
        document.getElementById('cupon-aplicado-label').textContent = `🎟️ ${codigo} aplicado`;
        updateCuponUI();
        renderSummary();
    } catch (err) {
        console.error('Error validando cupón:', err);
        fallar('Error al validar el cupón. Probá de nuevo.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Aplicar';
    }
};

window.quitarCupon = function() {
    cuponAplicado = null;
    const input = document.getElementById('cupon-codigo-input');
    if (input) input.value = '';
    const feedback = document.getElementById('cupon-feedback');
    if (feedback) feedback.textContent = '';
    updateCuponUI();
    renderSummary();
};

async function initAgendaPicker(agendaConfig, pedidosMaximosDia) {
    // La ocupación por día tarda: se pide ya, en paralelo con los productos
    if (pedidosMaximosDia > 0 && cart.some(i => i.requiereAgenda !== false)) fetchOrderCounts().catch(() => {});

    // 1. Find the most restrictive agenda config across all cart products
    const meta = await computeAgendaMeta(cart, agendaConfig);

    // If no product requires agenda, hide the calendar and exit
    const scheduleGroup = document.getElementById('schedule-group');
    if (!meta.anyRequiresAgenda) {
        if (scheduleGroup) scheduleGroup.style.display = 'none';
        return;
    }
    if (scheduleGroup) scheduleGroup.style.display = 'block';

    // 2. Show/hide agenda message
    const msgEl = document.getElementById('agenda-mensaje');
    if (msgEl) {
        msgEl.innerText = meta.mensajeAgenda || '';
        msgEl.style.display = meta.mensajeAgenda ? 'block' : 'none';
    }

    // 3. Calculate min date
    const minDate = new Date();
    minDate.setHours(0, 0, 0, 0);
    minDate.setDate(minDate.getDate() + meta.maxDias);

    const blockedDates = agendaConfig?.fechasBloqueadas || [];
    const workingDays = agendaConfig?.diasSemana || [0, 1, 2, 3, 4, 5, 6];

    // 4. Fetch order counts per day for calendar coloring
    let orderCountByDate = {};
    let cartAgendaQty = 0;
    if (pedidosMaximosDia > 0) {
        try {
            ({ orderCountByDate } = await fetchOrderCounts());

            // Cuántos ítems de agenda trae el carrito actual (usa agendaCartIds del step 1)
            cartAgendaQty = cart
                .filter(it => meta.agendaCartIds.has(it.id))
                .reduce((s, it) => s + (it.qty || 1), 0);

            // Show legend
            const leyenda = document.getElementById('agenda-leyenda');
            if (leyenda) leyenda.style.display = 'flex';
        } catch (err) {
            console.error("Error fetching order counts for calendar:", err);
        }
    }

    // 5. Init flatpickr
    const rules = { minDate, workingDays, blockedDates, pedidosMaximosDia, orderCountByDate, extraQty: cartAgendaQty };
    const config = buildCalendarConfig(rules);
    // Mantener sincronizada la fecha guardada si la cambia acá
    config.onChange = (dates, dStr) => {
        if (dates[0]) saveFechaRetiro(isoFromDate(dates[0]), dStr);
    };
    const fp = flatpickr("#order-schedule", config);

    // 6. Prefill: fecha elegida desde la página de producto o el carrito
    const stored = getFechaRetiro();
    if (stored) {
        if (isDateSelectable(stored.iso, rules)) {
            fp.setDate(dateFromISO(stored.iso), true);
        } else {
            clearFechaRetiro();
        }
    }
}

function lockField(id, value) {
    const el = document.getElementById(id);
    if (!el || !value) return;
    el.value = value;
    el.readOnly = true;
    el.style.background = '#f0f0f0';
    el.style.color = '#888';
    el.style.cursor = 'not-allowed';
}

function autofillData(profile) {
    lockField('client-name',  profile.nombre);
    lockField('client-phone', profile.whatsapp);
    lockField('client-dni',   profile.dni);
    lockField('client-email', profile.email || auth.currentUser?.email);

    // Transformar botón login → "Editar mis datos"
    const loginBtn = document.getElementById('btn-login-toggle');
    if (loginBtn) {
        loginBtn.innerHTML = '<i class="fas fa-edit"></i> Editar mis datos';
        loginBtn.onclick = () => window.location.href = 'tienda-cuenta.html#datos';
        loginBtn.style.display = 'flex';
    }
    const loginModal = document.getElementById('login-mini-modal');
    if (loginModal) loginModal.style.display = 'none';

    validateForm();

    // Si tiene direcciones, agregar un selector opcional
    if (profile.direcciones && profile.direcciones.length > 0) {
        let addrContainer = document.getElementById('delivery-address-group');
        let selectorHTML = `
            <div class="form-group" style="margin-bottom: 15px;">
                <label>Tus Direcciones Guardadas</label>
                <select id="saved-addresses-select" class="form-control" style="background:#f8f9fa;">
                    <option value="">-- Seleccionar una o escribir abajo --</option>
                    ${profile.direcciones.map(a => `<option value="${a.calle} ${a.num} ${a.piso || ''} ${a.nota || ''}">${a.alias.toUpperCase()}: ${a.calle} ${a.num}</option>`).join('')}
                </select>
            </div>
        `;
        addrContainer.insertAdjacentHTML('afterbegin', selectorHTML);
        
        const selector = document.getElementById('saved-addresses-select');
        selector.onchange = (e) => {
            if (e.target.value) {
                document.getElementById('client-address').value = e.target.value;
            }
        };
    }
}

function renderSummary() {
    // GA4: begin_checkout
    if (typeof gtag === 'function' && cart.length > 0) {
        const total = cart.reduce((s, i) => s + (i.precio * i.qty), 0);
        gtag('event', 'begin_checkout', {
            currency: 'ARS',
            value: total,
            items: cart.map(i => ({ item_id: i.id, item_name: i.nombre, item_variant: i.variantLabel || undefined, price: i.precio, quantity: i.qty }))
        });
    }

    if (typeof fbq === 'function' && cart.length > 0) {
        const totalFbq = cart.reduce((s, i) => s + (i.precio * i.qty), 0);
        fbq('track', 'InitiateCheckout', {
            content_ids: cart.map(i => i.id),
            content_type: 'product',
            currency: 'ARS',
            value: totalFbq,
            num_items: cart.reduce((s, i) => s + i.qty, 0)
        });
    }

    checkoutItems.innerHTML = cart.map(item => `
        <div class="order-summary-item">
            <span>
                <span class="order-item-qty">${item.qty}x</span> ${item.nombre}
                ${item.variantLabel ? `<br><span style="font-size:0.72rem; color:var(--naranja-accent); font-weight:600;">${item.variantLabel}</span>` : ''}
                ${item.comboVariantLabel ? `<br><span style="font-size:0.72rem; color:var(--naranja-accent); font-weight:600;">🎁 ${item.comboVariantLabel}</span>` : ''}
            </span>
            <span>$${(item.precio * item.qty).toLocaleString('es-AR')}</span>
        </div>
    `).join('');

    // Mensaje de entrega: solo si TODOS los items comparten la misma condición
    const entregaEl = document.getElementById('checkout-entrega-info');
    if (entregaEl && cart.length > 0) {
        const todosRetiro = cart.every(i => i.retiroInmediato);
        const todosTiempo = !todosRetiro && cart.every(i => i.tiempoMinimo && i.textoTiempoMinimo);
        if (todosRetiro) {
            const texto = cart[0].textoRetiroInmediato || 'Disponible poco tiempo después de tu compra.';
            entregaEl.innerHTML = `<div style="margin-top:10px; display:inline-flex; align-items:center; gap:6px; background:#e8f9ee; color:#1a6b3a; border-radius:12px; padding:7px 14px; font-size:0.82rem; font-weight:700;">⚡ ${texto}</div>`;
            entregaEl.style.display = 'block';
        } else if (todosTiempo) {
            const texto = cart[0].textoTiempoMinimo;
            entregaEl.innerHTML = `<div style="margin-top:10px; display:inline-flex; align-items:center; gap:6px; background:#fff8e6; color:#7a5800; border-radius:12px; padding:7px 14px; font-size:0.82rem; font-weight:700;">🕐 ${texto}</div>`;
            entregaEl.style.display = 'block';
        } else {
            entregaEl.style.display = 'none';
        }
    }

    const subtotal = cart.reduce((acc, item) => acc + (item.precio * item.qty), 0);
    const descuentoLinea = document.getElementById('cupon-descuento-linea');
    const descuentoMonto = document.getElementById('cupon-descuento-monto');
    let total = subtotal;
    if (cuponAplicado) {
        total = Math.max(0, subtotal - cuponAplicado.monto);
        if (descuentoLinea) descuentoLinea.style.display = 'flex';
        if (descuentoMonto) descuentoMonto.textContent = `-$${cuponAplicado.monto.toLocaleString('es-AR')}`;
    } else if (descuentoLinea) {
        descuentoLinea.style.display = 'none';
    }
    checkoutTotal.innerText = `$${total.toLocaleString('es-AR')}`;
}

function setupEventListeners() {
    // Delivery Method Toggles
    methodCards.forEach(card => {
        card.onclick = () => {
            methodCards.forEach(c => c.classList.remove('active'));
            card.classList.add('active');
            deliveryMethod = card.dataset.method;
            deliveryGroup.style.display = (deliveryMethod === 'delivery') ? 'block' : 'none';
            validateForm();
        };
    });

    // Payment Method Toggles
    paymentMethod.onchange = (e) => {
        const val = e.target.value;
        const cInfo = document.getElementById('cash-info');
        if (transferInfo) transferInfo.style.display = (val === 'transferencia') ? 'block' : 'none';
        if (cInfo) cInfo.style.display = (val === 'efectivo') ? 'block' : 'none';
        updateFinalizarBtnLabel(val);
    };

    // Input listeners para validación en tiempo real
    ['client-name', 'client-email', 'client-phone', 'client-dni', 'client-address'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', validateForm);
    });
    document.getElementById('order-schedule')?.addEventListener('change', validateForm);

    // Final Action
    btnFinalizar.onclick = handleOrderSubmission;

    validateForm();
}

function updateFinalizarBtnLabel(metodoPago) {
    if (!btnFinalizar || processing) return;
    btnFinalizar.textContent = metodoPago === 'mercadopago' ? 'PAGAR CON MERCADO PAGO' : 'GENERAR PEDIDO';
}

function validateForm() {
    const nombre   = document.getElementById('client-name')?.value.trim();
    const email    = document.getElementById('client-email')?.value.trim();
    const whatsapp = document.getElementById('client-phone')?.value.trim();
    const dni      = document.getElementById('client-dni')?.value.trim();
    const scheduleGroup = document.getElementById('schedule-group');
    const scheduleVisible = scheduleGroup && scheduleGroup.style.display !== 'none';
    const horario  = document.getElementById('order-schedule')?.value;

    let valid = !!(nombre && email && whatsapp && dni);
    if (scheduleVisible && !horario) valid = false;
    if (deliveryMethod === 'delivery') {
        const direccion = document.getElementById('client-address')?.value.trim();
        if (!direccion) valid = false;
    }

    if (pagoBloqueado) valid = false;
    btnFinalizar.disabled = !valid;
    if (valid) updateFinalizarBtnLabel(paymentMethod?.value);
}

async function handleOrderSubmission() {
    const nombre = document.getElementById('client-name').value.trim();
    const email = document.getElementById('client-email').value.trim();
    const whatsapp = document.getElementById('client-phone').value.trim();
    const dni = document.getElementById('client-dni').value.trim();
    const notas = document.getElementById('client-note').value.trim();
    const direccion = document.getElementById('client-address').value.trim();
    const horario = document.getElementById('order-schedule').value;
    const metodoPago = paymentMethod.value;

    // Validation
    if (pagoBloqueado || !metodoPago) {
        alert("No hay un medio de pago disponible para todos los productos del carrito.");
        return;
    }
    if (!nombre || !whatsapp || !email) {
        alert("Por favor completá tu nombre, email y WhatsApp para que podamos contactarte y enviarte el seguimiento.");
        return;
    }

    if (deliveryMethod === 'delivery' && !direccion) {
        alert("Por favor ingresá una dirección de envío.");
        return;
    }

    processing = true;
    btnFinalizar.disabled = true;
    btnFinalizar.innerText = "Procesando pedido... ⏳";

    try {
        const subtotal = cart.reduce((acc, item) => acc + (item.precio * item.qty), 0);
        const total = cuponAplicado ? Math.max(0, subtotal - cuponAplicado.monto) : subtotal;
        const rawDni = localStorage.getItem('corcega_tienda_dni');
        const sessionDni = (rawDni && /^\d{7,8}$/.test(rawDni.trim())) ? rawDni.trim() : null;

        const orderData = {
            cliente: {
                nombre,
                email,
                whatsapp,
                dni: dni || sessionDni || null,
                uid: auth.currentUser?.uid || null,
                direccion: deliveryMethod === 'delivery' ? direccion : 'Retiro en local'
            },
            items: cart,
            total,
            ...(cuponAplicado ? { cuponAplicado } : {}),
            metodoEntrega: deliveryMethod,
            horario,
            fechaISO: parseHorarioToISO(horario),
            metodoPago,
            notas,
            estado: 'pendiente_pago',
            impreso: false,
            timestamp: serverTimestamp()
        };

        // 1. Guardar en Firestore
        const docRef = await addDoc(collection(db, "ordenes"), orderData);
        const orderId = docRef.id;

        // 1b. Registrar el canje del cupón (si corresponde)
        if (cuponAplicado) {
            try {
                await updateDoc(doc(db, "cupones", cuponAplicado.codigo), {
                    usos: arrayUnion({ uid: auth.currentUser.uid, orderId, monto: cuponAplicado.monto, fecha: Date.now() })
                });
                await setDoc(doc(db, "usuarios_tienda", auth.currentUser.uid), {
                    cuponUsadoCodigo: cuponAplicado.codigo,
                    cuponUsadoEn: serverTimestamp()
                }, { merge: true });
            } catch (e) { console.warn('Error registrando canje de cupón:', e); }
        }

        // 2. Limpiar reservas de sesión y fecha de retiro elegida
        try { await deleteAllSessionReservas(); } catch(e) { console.warn('Error clearing reservas:', e); }
        try { clearFechaRetiro(); } catch(e) { console.warn('Error clearing fecha retiro:', e); }
        // 2b. Borrar el carrito guardado en la nube: ya se convirtió en orden,
        // no tiene sentido mandar un recordatorio de "carrito abandonado".
        if (auth.currentUser) {
            try { await deleteDoc(doc(db, 'carritos_guardados', auth.currentUser.uid)); } catch(e) { console.warn('Error borrando carrito guardado:', e); }
        }

        // NOTA: el evento purchase/Purchase (GA4 + Meta Pixel) NO se dispara acá.
        // Acá el cliente recién hizo click en "Finalizar compra" — todavía no sabemos
        // si Mercado Pago va a aprobar el pago, ni si la transferencia se va a completar.
        // Se dispara en success.html, cuando el estado real de la orden en Firestore
        // pasa a 'pagado' (confirmado por webhook de MP o por un admin en caso de transferencia).

        // 3. Lógica según método de pago
        if (metodoPago !== 'mercadopago') {
            // Transferencia / efectivo: no hay pasarela. Limpiar carrito y redirigir a éxito directamente
            localStorage.removeItem('corcega_cart');
            window.location.href = `success.html?orderId=${orderId}`;
        } else {
            // Mercado Pago FLOW REAL
            try {
                const successUrl = window.location.origin + window.location.pathname.replace('checkout.html', 'success.html') + "?orderId=" + orderId;
                const response = await fetch("https://crearpreferenciamp-ioo4dzpz2a-uc.a.run.app", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        items: cart,
                        orderId: orderId,
                        successUrl: successUrl,
                        backUrl: successUrl // Si falla o vuelve, que vaya al seguimiento de esa orden
                    })
                });

                const pref = await response.json();
                
                if (pref.init_point) {
                    window.location.href = pref.init_point;
                } else {
                    throw new Error("No se pudo obtener el link de pago");
                }
            } catch (err) {
                console.error("Error redirecting to MP:", err);
                alert("Error al conectar con Mercado Pago. Pero tu pedido fue registrado. Envianos un mensaje.");
                window.location.href = "success.html?orderId=" + orderId;
            }
        }

    } catch (err) {
        console.error(err);
        alert("Hubo un error al procesar tu pedido. Por favor intentá de nuevo.");
        processing = false;
        validateForm();
    }
}

function toggleLoginModal() {
    const modal = document.getElementById('login-mini-modal');
    if (modal) modal.style.display = modal.style.display === 'none' ? 'block' : 'none';
}
window.toggleLoginModal = toggleLoginModal;

async function loginConGoogle() {
    try {
        await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err) {
        if (err.code !== 'auth/popup-closed-by-user') {
            console.error('Error al iniciar sesión:', err);
        }
    }
}
window.loginConGoogle = loginConGoogle;
// En Instagram/Facebook/TikTok Google no deja loguear: aviso para abrir en el navegador (con el carrito)
prepararBotonGoogle(document.querySelector('#login-mini-modal button[onclick*="loginConGoogle"]'), { obtenerUrl: urlConCarritoTienda });

async function loginConEmail() {
    const email = document.getElementById('co-login-email').value.trim();
    const pass  = document.getElementById('co-login-pass').value;
    if (!email || !pass) return alert('Completá email y clave.');
    try {
        await signInWithEmailAndPassword(auth, email, pass);
    } catch (err) {
        alert(['auth/wrong-password','auth/user-not-found','auth/invalid-credential'].includes(err.code)
            ? 'Email o clave incorrectos.' : 'Error al iniciar sesión.');
    }
}
window.loginConEmail = loginConEmail;

init();
