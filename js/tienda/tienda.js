import { db } from '../firebase-config.js';
import { collection, getDocs, getDoc, doc, query, where, orderBy } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { auth } from '../firebase-config.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { fetchReservedByOthers, getSessionId, writeReserva } from './cart-reservas.js';
import { cart, initCart, openCart, closeCart, saveAndRefresh, showToast, setMaxUnidadesPorPedido } from './cart-component.js';
import { initComboPicker } from './combo-picker.js';
import { ordenarProductos } from './orden-productos.js';

// --- STATE ---
let products = [];
let categories = [];
let destacadosTodos = null; // { activo, porCategoria } — vitrina de la vista "Todos"
let activeCategory = 'todos';
let reservedByOthers = {};
let maxUnidadesPorPedido = 0;
let isAdminPreview = false;

// --- ELEMENTS ---
const productsGrid = document.getElementById('products-container');
const catsNav = document.getElementById('categories-nav');

// Función global propia — no depende de window.tienda para evitar sobreescrituras.
// Todas las categorías están en la misma página: elegir una solo desplaza hasta ella.
window.setTiendaCategory = function(catId, behavior = 'smooth') {
    const seccion = document.getElementById(`sec-${catId}`);
    if (!seccion && catId !== 'todos') return;
    marcarCategoria(catId);
    const alturaBarra = document.querySelector('.top-bar')?.offsetHeight || 0;
    const top = catId === 'todos' ? 0 : seccion.getBoundingClientRect().top + window.scrollY - alturaBarra - 8;
    // Mientras dura el desplazamiento no se va marcando cada sección que pasa
    ignorarScrollHasta = Date.now() + (behavior === 'smooth' ? 900 : 100);
    window.scrollTo({ top, behavior });
};

function marcarCategoria(catId) {
    if (!catId || catId === activeCategory && document.querySelector('.desktop-cat-chip.active')?.dataset.cat === catId) return;
    activeCategory = catId;
    document.querySelectorAll('.category-chip, .desktop-cat-chip').forEach(c => c.classList.toggle('active', c.dataset.cat === catId));
    document.querySelectorAll('.mobile-menu-subitem').forEach(b => b.classList.toggle('active-cat', b.dataset.cat === catId));
    // En la barra horizontal, dejar a la vista la categoría marcada
    const barra = document.getElementById('desktop-cats');
    const chip = barra?.querySelector('.desktop-cat-chip.active');
    if (chip) barra.scrollTo({ left: chip.offsetLeft - barra.clientWidth / 2 + chip.offsetWidth / 2, behavior: 'smooth' });
}

// Marca en la barra la categoría que se está viendo
let ignorarScrollHasta = 0;
let scrollPendiente = false;
window.addEventListener('scroll', () => {
    if (scrollPendiente) return;
    scrollPendiente = true;
    requestAnimationFrame(() => {
        scrollPendiente = false;
        if (Date.now() < ignorarScrollHasta) return;
        const secciones = [...document.querySelectorAll('.cat-section')];
        if (!secciones.length) return;
        const limite = (document.querySelector('.top-bar')?.offsetHeight || 0) + 80;
        const alFinal = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
        const actual = alFinal
            ? secciones[secciones.length - 1]
            : secciones.filter(s => s.getBoundingClientRect().top <= limite).pop() || secciones[0];
        marcarCategoria(actual.id.replace('sec-', ''));
    });
}, { passive: true });

window.tienda = {
    toggleCart: () => {
        if (document.getElementById('cart-drawer')?.classList.contains('active')) closeCart();
        else openCart();
    },
    setCategory: window.setTiendaCategory
};

// --- INITIALIZATION ---
async function init() {
    initCart();

    const urlParams = new URLSearchParams(window.location.search);
    const catFromUrl = urlParams.get('cat');
    if (catFromUrl) activeCategory = catFromUrl;

    // Admin preview: validar antes del fetch para que el primer query ya traiga inactivos
    if (urlParams.get('adminPreview') === '1') {
        const ADMIN_EMAILS = ['emilianofilgueira@gmail.com', 'lemacafesrl@gmail.com'];
        await new Promise(resolve => {
            const unsub = onAuthStateChanged(auth, async (user) => {
                unsub();
                if (user) {
                    let esAdmin = ADMIN_EMAILS.includes(user.email);
                    if (!esAdmin) {
                        try {
                            const snap = await getDoc(doc(db, 'admins', user.uid));
                            esAdmin = snap.exists();
                        } catch(e) {}
                    }
                    if (esAdmin) {
                        isAdminPreview = true;
                        showAdminBanner();
                    }
                }
                resolve();
            });
        });
    }

    await Promise.all([
        fetchCategories(),
        fetchProducts(),
        fetchReservedByOthers().then(map => { reservedByOthers = map; }).catch(err => { console.warn('fetchReservedByOthers error:', err); }),
        getDoc(doc(db, "configuracion", "tienda-destacados")).then(snap => {
            destacadosTodos = snap.exists() ? snap.data() : null;
        }).catch(() => {}),
        getDoc(doc(db, "configuracion", "tienda")).then(snap => {
            if (snap.exists()) {
                maxUnidadesPorPedido = snap.data().agenda?.pedidosMaximosDia || 0;
                setMaxUnidadesPorPedido(maxUnidadesPorPedido);
            }
        }).catch(() => {})
    ]);
    renderCategories();
    renderProducts();

    initComboPicker({
        getProducts: () => products,
        getReservedByOthers: () => reservedByOthers,
        cart,
        onAddToCart: saveAndRefresh,
        openCartFn: openCart
    });

    // Si hay categoría en la URL, ir directo a su sección
    if (catFromUrl) requestAnimationFrame(() => window.setTiendaCategory(catFromUrl, 'instant'));
}

// --- DATA FETCHING ---
async function fetchCategories() {
    try {
        const snap = await getDocs(query(collection(db, "categorias"), orderBy("orden", "asc")));
        categories = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (err) {
        console.error("Error fetching categories:", err);
        categories = [];
    }
}

async function fetchProducts() {
    try {
        const productsRef = collection(db, "productos");
        const q = isAdminPreview
            ? query(productsRef, orderBy("creadoEn", "desc"))
            : query(productsRef, where("activo", "==", true), orderBy("creadoEn", "desc"));
        const snap = await getDocs(q);
        products = ordenarProductos(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    } catch (err) {
        console.error("Error fetching products:", err);
        if (productsGrid) productsGrid.innerHTML = `<div style="grid-column: 1/-1; color: var(--texto-muted);">Error al cargar productos.</div>`;
    }
}

// --- RENDERING ---
const hayDestacados = () => !!destacadosTodos && destacadosTodos.activo !== false;

function renderCategories() {
    const conProductos = categories.filter(c => products.some(p => p.categoria === c.id));
    const items = [
        ...(hayDestacados() ? [{ id: 'todos', nombre: 'Destacados' }] : []),
        ...conProductos
    ];
    if (!items.some(c => c.id === activeCategory)) activeCategory = items[0]?.id || 'todos';

    // Chips mobile (DOM oculto, usado por header-component)
    if (catsNav) {
        catsNav.innerHTML = items.map(c => `
            <div class="category-chip ${activeCategory === c.id ? 'active' : ''}" data-cat="${c.id}">${c.nombre}</div>
        `).join('');
        document.querySelectorAll('.category-chip').forEach(chip => {
            chip.addEventListener('click', () => window.setTiendaCategory(chip.dataset.cat));
        });
    }

    // Barra de chips desktop — onclick inline para evitar problemas con ES modules
    const desktopCats = document.getElementById('desktop-cats');
    if (desktopCats) {
        desktopCats.innerHTML = items.map(c => `
            <button class="desktop-cat-chip ${activeCategory === c.id ? 'active' : ''}"
                    data-cat="${c.id}"
                    onclick="window.setTiendaCategory('${c.id}')">${c.nombre}</button>
        `).join('');
    }
}

// ── Fotos rápidas ────────────────────────────────────────────────────────────
// Las fotos de productos de Storage se piden por /img/... (functions/imagenes.js):
// mismo archivo, pero desde el CDN y guardado en caché. Si eso falla, vuelve a la
// URL original. Al abrir se baja solo la primera foto de cada tarjeta; las otras
// del carrusel se bajan cuando la persona toca o desliza esa tarjeta.
// Con ?w= la función la entrega en WebP a 480 u 800 px; el navegador elige según la
// pantalla (srcset + sizes, que acompaña al ancho de las tarjetas de .products-grid).
const RX_FOTO_STORAGE = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/(productos%2F[\w.%-]+)\?/;
function fotoRapida(url) {
    const m = RX_FOTO_STORAGE.exec(url || '');
    // Solo donde existe la ruta /img (el sitio publicado o un canal de prueba de Hosting)
    const sitio = /^(corcegacafe\.com\.ar|corcega-web(--[a-z0-9-]+)?\.web\.app)$/.test(location.hostname);
    return m && sitio ? `/img/${decodeURIComponent(m[1])}` : url;
}
const PRIMERAS_PRIORITARIAS = 2; // tarjetas de arriba de todo: se piden primero
let tarjetasArmadas = 0;

const TAMANIO_TARJETA = '(max-width: 600px) calc(100vw - 80px), 340px';

function atributosFoto(url, esPrimera, prioritaria) {
    const rapida = fotoRapida(url);
    const prioridad = prioritaria ? 'fetchpriority="high"' : 'loading="lazy"';
    if (rapida === url) return esPrimera ? `src="${url}" ${prioridad}` : `data-src="${url}"`;
    const volver = ` data-orig="${url}" onerror="window._fotoOriginal(this)" sizes="${TAMANIO_TARJETA}"`;
    const src = `${rapida}?w=800`;
    const srcset = `${rapida}?w=480 480w, ${rapida}?w=800 800w`;
    if (!esPrimera) return `data-src="${src}" data-srcset="${srcset}"${volver}`;
    return `srcset="${srcset}" src="${src}" ${prioridad}${volver}`;
}
window._fotoOriginal = (img) => {
    if (!img.dataset.orig || img.src === img.dataset.orig) return;
    img.removeAttribute('srcset');
    img.src = img.dataset.orig;
};
function cargarFotosDe(carousel) {
    carousel?.querySelectorAll('img[data-src]').forEach(img => {
        if (img.dataset.srcset) img.srcset = img.dataset.srcset;
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
        img.removeAttribute('data-srcset');
    });
}

// `zona` distingue las dos tarjetas de un producto destacado (arriba y en su categoría)
function buildProductCard(p, index, zona = '') {
    const prioritaria = tarjetasArmadas++ < PRIMERAS_PRIORITARIAS;
    let imagenes = [];
    if (p.imagenUrl) imagenes.push(p.imagenUrl);
    if (p.imagenes && Array.isArray(p.imagenes)) {
        imagenes = [...imagenes, ...p.imagenes];
    }
    if (imagenes.length === 0) imagenes.push('https://placehold.co/400x400/fdfcf7/01323f?text=Córcega');

    let isAgotado;
    if (p.tieneVariantes) {
        const stocks = Object.entries(p.variantes || {});
        isAgotado = stocks.length > 0 && stocks.every(([key, v]) => {
            if (v.stockIlimitado) return false;
            const reservaKey = `${p.id}_${key}`;
            const reserved = reservedByOthers[reservaKey] || 0;
            return (v.stock || 0) - reserved <= 0;
        });
    } else if (p.esCombo && p.componentIds?.length) {
        const minStock = Math.min(...p.componentIds.map(cid => getCompStockAvailable(cid)));
        isAgotado = minStock <= 0;
    } else {
        if (p.stockIlimitado === true) {
            isAgotado = false;
        } else {
            const reservaKey = `${p.id}_base`;
            const reserved = reservedByOthers[reservaKey] || 0;
            isAgotado = (p.stock || 0) - reserved <= 0;
        }
    }

    const inactivo = p.activo === false;
    const catNombre = categories.find(c => c.id === p.categoria)?.nombre || '';

    return `
        <div class="product-card ${isAgotado ? 'agotado' : ''}" data-id="${p.id}" style="animation-delay: ${Math.min(index, 8) * 0.05}s${inactivo ? '; opacity:0.55; outline:2px dashed #f59e0b; outline-offset:2px;' : ''}">
            <div class="product-img-container" onclick="window.location.href='producto?id=${p.id}'">
                ${catNombre ? `<span class="badge-categoria">${catNombre}</span>` : ''}
                ${inactivo ? '<div style="position:absolute;top:8px;right:8px;z-index:5;background:#f59e0b;color:white;font-size:0.65rem;font-weight:800;padding:3px 8px;border-radius:20px;letter-spacing:0.05em;">INACTIVO</div>' : ''}
                ${isAgotado ? '<div class="badge-agotado">AGOTADO</div>' : ''}
                <div class="card-carousel" id="carousel-${zona}${p.id}">
                    ${imagenes.map((img, i) => `
                        <img ${atributosFoto(img, i === 0, prioritaria)} class="${i === 0 ? 'active' : ''}" alt="${p.nombre}" onload="this.classList.add('img-loaded'); if(${i===0}) this.closest('.product-img-container')?.classList.add('img-loaded');">
                    `).join('')}
                </div>
                ${imagenes.length > 1 ? `
                    <button class="card-carousel-btn prev" onclick="event.stopPropagation(); window.moveGridCarousel('${zona}${p.id}', -1)">&#8249;</button>
                    <button class="card-carousel-btn next" onclick="event.stopPropagation(); window.moveGridCarousel('${zona}${p.id}', 1)">&#8250;</button>
                ` : ''}
            </div>
            <div class="product-info" onclick="window.location.href='producto?id=${p.id}'">
                <h3 class="product-title">
                    <a href="producto?id=${p.id}" style="color:inherit;text-decoration:none;">${p.nombre}</a>
                    ${p.retiroInmediato ? `<span class="badge-retiro" onmouseenter="window._showRetiroTip(event,'${(p.textoRetiroInmediato || 'Disponible poco tiempo después de tu compra.').replace(/'/g, '&#39;')}')" onmouseleave="window._hideRetiroTip()">⚡ Retiro rápido</span>` : ''}
                </h3>
                <p class="product-desc">${p.descripcion || ''}</p>
                <div class="product-footer">
                    <span class="product-price">$${p.precio.toLocaleString('es-AR')}</span>
                    <button class="btn-add-cart" onclick="event.stopPropagation(); window.addToCart('${p.id}')" ${isAgotado ? 'disabled' : ''}>
                        ${isAgotado
                            ? '<i class="fas fa-times"></i>'
                            : '<span class="cart-plus-icon"><i class="fas fa-shopping-cart"></i><i class="fas fa-plus"></i></span>'
                        }
                    </button>
                </div>
            </div>
        </div>
    `;
}

function renderProducts() {
    if (!productsGrid) return;
    productsGrid.className = 'products-sections';
    tarjetasArmadas = 0;

    const seccion = (id, titulo, prods, zona = '') => `
        <section class="cat-section" id="sec-${id}">
            <div class="cat-section-header">
                <h2 class="cat-section-title">${titulo}</h2>
            </div>
            <div class="products-grid">${prods.map((p, i) => buildProductCard(p, i, zona)).join('')}</div>
        </section>`;

    let html = '';

    // Destacados: 1 producto por categoría, elegido en el admin
    if (hayDestacados()) {
        const sel = destacadosTodos.porCategoria || {};
        const picks = categories.map(cat => {
            const delCat = products.filter(p => p.categoria === cat.id);
            return delCat.find(p => p.id === sel[cat.id]) || delCat[0];
        }).filter(Boolean);
        if (picks.length) html += seccion('todos', 'Destacados', picks, 'dest-');
    }

    // Y debajo, el catálogo completo en el orden de las categorías
    categories.forEach(cat => {
        const prods = products.filter(p => p.categoria === cat.id);
        if (prods.length) html += seccion(cat.id, cat.nombre, prods);
    });

    // Productos sin categoría conocida al final
    const sinCat = products.filter(p => !categories.find(c => c.id === p.categoria));
    if (sinCat.length) html += seccion('otros', 'Otros', sinCat);

    productsGrid.innerHTML = html
        || '<div style="padding: 40px; color: var(--texto-muted); text-align:center;">No hay productos disponibles.</div>';
    afterRender(products);
}

function afterRender(list) {
    // GA4
    if (typeof gtag === 'function') {
        gtag('event', 'view_item_list', {
            item_list_name: 'Tienda',
            items: list.map((p, i) => ({
                item_id: p.id,
                item_name: p.nombre,
                item_category: p.categoria || '',
                price: p.precio,
                index: i
            }))
        });
    }
    // Imágenes ya cacheadas
    productsGrid.querySelectorAll('.card-carousel img.active').forEach(img => {
        if (img.complete && img.naturalHeight !== 0) {
            img.classList.add('img-loaded');
            img.closest('.product-img-container')?.classList.add('img-loaded');
        }
    });
    setupSwipeOnCarousels();
}

// --- HELPERS ---
function getCompStockAvailable(cid) {
    const comp = products.find(x => x.id === cid);
    if (!comp) return 0;
    if (comp.tieneVariantes && comp.variantes) {
        return Object.entries(comp.variantes).reduce((sum, [key, v]) => {
            if (v.stockIlimitado) return sum + 9999;
            const reserved = reservedByOthers[`${comp.id}_${key}`] || 0;
            return sum + Math.max(0, (v.stock || 0) - reserved);
        }, 0);
    }
    if (comp.stockIlimitado) return Infinity;
    const reserved = reservedByOthers[`${comp.id}_base`] || 0;
    return Math.max(0, (comp.stock || 0) - reserved);
}

// --- CART INTERACTIVITY ---
window.addToCart = function(id) {
    const p = products.find(item => item.id === id);
    if (!p) return;

    // Si es combo, abrir el picker del combo (tenga o no variantes en componentes)
    if (p.esCombo && p.componentIds?.length) {
        openComboPicker(p);
        return;
    }

    // If product has variants, open the variant picker modal
    if (p.tieneVariantes && p.atributosVariantes?.length) {
        openVariantPicker(p);
        return;
    }

    // Validación de Stock
    if (p.stockIlimitado !== true) {
        const reservaKey = `${p.id}_base`;
        const reserved = reservedByOthers[reservaKey] || 0;
        const stockDisponible = Math.max(0, (p.stock || 0) - reserved);
        const inCart = (cart.find(item => item.id === id)?.qty || 0);
        if (inCart >= stockDisponible) {
            alert(`¡Lo sentimos! Solo quedan ${stockDisponible} unidades de este producto.`);
            return;
        }
    }

    const existing = cart.find(item => item.id === id);
    if (maxUnidadesPorPedido > 0 && p.requiereAgenda) {
        const totalAgenda = cart.filter(i => i.requiereAgenda !== false).reduce((s, i) => s + i.qty, 0);
        if (totalAgenda + 1 > maxUnidadesPorPedido) {
            showToast(`Máximo ${maxUnidadesPorPedido} unidades por pedido. Para cantidades mayores, ¡escribinos!`, 'warning');
            return;
        }
    }
    if (existing) {
        existing.qty++;
        if (p.stockIlimitado !== true) {
            try { writeReserva(id, null, existing.qty, p.nombre); } catch(e) { console.warn('writeReserva error:', e); }
        }
    } else {
        cart.push({ ...p, qty: 1, reservadoEn: Date.now() });
        if (p.stockIlimitado !== true) {
            try { writeReserva(id, null, 1, p.nombre); } catch(e) { console.warn('writeReserva error:', e); }
        }
    }

    if (typeof gtag === 'function') {
        gtag('event', 'add_to_cart', {
            currency: 'ARS',
            value: p.precio,
            items: [{ item_id: p.id, item_name: p.nombre, item_category: p.categoria || '', price: p.precio, quantity: 1 }]
        });
    }

    if (typeof fbq === 'function') {
        fbq('track', 'AddToCart', {
            content_ids: [p.id],
            content_name: p.nombre,
            content_type: 'product',
            currency: 'ARS',
            value: p.precio
        });
    }

    saveAndRefresh();
    openCart();
};

// --- COMBO PICKER (módulo compartido) ---
function openComboPicker(p) { window.openComboPicker(p); }

// --- VARIANT PICKER ---
let _vpmProduct = null;
let _vpmSelections = {};
let _vpmQty = 1;

function openVariantPicker(p) {
    _vpmProduct = p;
    _vpmSelections = {};
    _vpmQty = 1;

    document.getElementById('vpm-nombre').innerText = p.nombre;
    document.getElementById('vpm-img').src = p.imagenUrl || 'https://placehold.co/60x60';
    document.getElementById('vpm-precio-display').innerText = `$${p.precio.toLocaleString('es-AR')}`;
    document.getElementById('vpm-qty').innerText = '1';
    document.getElementById('vpm-stock-display').innerText = '';

    // Deshabilitar "Agregar" hasta que estén seleccionadas todas las variantes
    const vpmBtn = document.getElementById('vpm-add-btn');
    if (vpmBtn) {
        vpmBtn.disabled = true;
        vpmBtn.style.background = '#bbb';
        vpmBtn.innerHTML = '<i class="fas fa-hand-point-up"></i> Elegí las opciones';
    }

    const attrContainer = document.getElementById('vpm-atributos');
    attrContainer.innerHTML = p.atributosVariantes.map((attr, attrIdx) => `
        <div>
            <p style="font-weight:700; font-size:0.85rem; margin:0 0 8px; color:var(--panel-oscuro);">${attr.nombre}</p>
            <div style="display:flex; flex-wrap:wrap; gap:8px;">
                ${attr.opciones.map(op => {
                    // Check if this option has ANY combination with stock > 0
                    const hasStock = Object.entries(p.variantes || {}).some(([key, v]) => {
                        const parts = key.split('|');
                        if (parts[attrIdx] !== op) return false;
                        if (v.stockIlimitado) return true;
                        const reservaKey = `${p.id}_${key}`;
                        const reserved = reservedByOthers[reservaKey] || 0;
                        return (v.stock || 0) - reserved > 0;
                    });
                    return hasStock
                        ? `<button type="button" class="vpm-option-btn"
                                data-attr="${attr.nombre}" data-val="${op}"
                                onclick="window.vpmSelectOption('${attr.nombre}', '${op}', this)"
                                style="padding:8px 16px; border:2px solid #eee; border-radius:10px; background:white; cursor:pointer; font-size:0.85rem; font-weight:600; transition:all 0.15s; color:var(--panel-oscuro);">
                                ${op}
                           </button>`
                        : `<button type="button" disabled
                                style="padding:8px 16px; border:2px solid #f0f0f0; border-radius:10px; background:#fafafa; cursor:not-allowed; font-size:0.85rem; font-weight:600; color:#ccc; text-decoration:line-through;">
                                ${op}
                           </button>`;
                }).join('')}
            </div>
        </div>
    `).join('');

    document.getElementById('variant-picker-modal').style.display = 'flex';
}

window.vpmSelectOption = function(attrName, value, btn) {
    _vpmSelections[attrName] = value;

    // Update button styles for this attribute
    document.querySelectorAll(`[data-attr="${attrName}"]`).forEach(b => {
        b.style.borderColor = '#eee';
        b.style.background = 'white';
        b.style.color = 'var(--panel-oscuro)';
    });
    btn.style.borderColor = 'var(--naranja-accent)';
    btn.style.background = 'rgba(237,112,83,0.08)';
    btn.style.color = 'var(--naranja-accent)';

    // Update price and stock display if all selected
    if (!_vpmProduct) return;
    const allSelected = _vpmProduct.atributosVariantes.every(a => _vpmSelections[a.nombre]);
    if (allSelected) {
        const key = _vpmProduct.atributosVariantes.map(a => _vpmSelections[a.nombre]).join('|');
        const varData = _vpmProduct.variantes?.[key];
        const precio = varData?.precio ?? _vpmProduct.precio;
        const rawStock = varData?.stock ?? 0;
        const ilimitado = varData?.stockIlimitado ?? false;
        const reservaKey = `${_vpmProduct.id}_${key}`;
        const reserved = reservedByOthers[reservaKey] || 0;
        const cartKey = `${_vpmProduct.id}__${key}`;
        const inCart = cart.find(item => item._cartKey === cartKey)?.qty || 0;
        const stock = ilimitado ? rawStock : Math.max(0, rawStock - reserved - inCart);

        document.getElementById('vpm-precio-display').innerText = `$${precio.toLocaleString('es-AR')}`;

        // Swap picker image if variant has its own photo
        if (varData?.imagenUrl) {
            const pickerImg = document.getElementById('vpm-img');
            if (pickerImg) {
                pickerImg.style.transition = 'opacity 0.2s';
                pickerImg.style.opacity = '0';
                setTimeout(() => {
                    pickerImg.onload = null;
                    pickerImg.onload = () => {
                        pickerImg.style.opacity = '1';
                        pickerImg.onload = null;
                    };
                    pickerImg.src = varData.imagenUrl;
                    if (pickerImg.complete && pickerImg.naturalWidth > 0) {
                        pickerImg.style.opacity = '1';
                    }
                }, 220);
            }
        }

        const stockEl = document.getElementById('vpm-stock-display');
        if (ilimitado) {
            stockEl.innerText = '';
            stockEl.style.color = '#aaa';
        } else if (inCart > 0 && stock === 0) {
            stockEl.innerHTML = `🛒 Ya tenés <strong>${inCart}</strong> reservado${inCart > 1 ? 's' : ''} en tu carrito`;
            stockEl.style.color = '#22c55e';
        } else if (inCart > 0 && stock > 0) {
            stockEl.innerHTML = `🛒 Tenés <strong>${inCart}</strong> en el carrito · queda${stock > 1 ? 'n' : ''} <strong>${stock}</strong> más`;
            stockEl.style.color = '#f59e0b';
        } else if (stock === 0) {
            stockEl.innerText = '⚠️ Sin stock';
            stockEl.style.color = 'var(--error, #e74c3c)';
        } else if (_vpmProduct.avisoStock && stock <= _vpmProduct.avisoStock) {
            stockEl.innerHTML = `⚡ ¡Solo quedan <strong>${stock}</strong>, no te quedes sin el tuyo!`;
            stockEl.style.color = '#e65100';
        } else {
            stockEl.innerText = `${stock} disponibles`;
            stockEl.style.color = '#999';
        }
        const sinStock = !ilimitado && stock === 0;
        const btn = document.getElementById('vpm-add-btn');
        btn.disabled = sinStock;
        btn.style.background = sinStock ? '#ccc' : 'var(--panel-oscuro)';
        btn.innerHTML = sinStock
            ? '<i class="fas fa-times"></i> Sin stock'
            : '<i class="fas fa-shopping-cart"></i> AGREGAR AL CARRITO';
        _vpmQty = 1;
        document.getElementById('vpm-qty').innerText = '1';
    }
};

window.vpmAdjustQty = function(delta) {
    if (!_vpmProduct) return;
    const allSelected = _vpmProduct.atributosVariantes.every(a => _vpmSelections[a.nombre]);
    if (!allSelected) return;
    const key = _vpmProduct.atributosVariantes.map(a => _vpmSelections[a.nombre]).join('|');
    const varData = _vpmProduct.variantes?.[key];
    const rawStock = varData?.stock ?? 0;
    const ilimitado = varData?.stockIlimitado ?? false;
    const cartKey = `${_vpmProduct.id}__${key}`;
    const inCart = cart.find(item => item._cartKey === cartKey)?.qty || 0;
    const reservaKey = `${_vpmProduct.id}_${key}`;
    const reserved = reservedByOthers[reservaKey] || 0;
    const effectiveStock = ilimitado ? Infinity : Math.max(0, rawStock - reserved);
    const maxQty = ilimitado ? Infinity : Math.max(0, effectiveStock - inCart);
    _vpmQty = Math.min(maxQty, Math.max(1, _vpmQty + delta));
    document.getElementById('vpm-qty').innerText = _vpmQty;
};

window.vpmConfirm = function() {
    if (!_vpmProduct) return;
    const allSelected = _vpmProduct.atributosVariantes.every(a => _vpmSelections[a.nombre]);
    if (!allSelected) {
        alert('Por favor seleccioná todas las opciones antes de agregar.');
        return;
    }
    const key = _vpmProduct.atributosVariantes.map(a => _vpmSelections[a.nombre]).join('|');
    const varData = _vpmProduct.variantes?.[key];
    const precio = varData?.precio ?? _vpmProduct.precio;
    const rawStock = varData?.stock ?? 0;
    const ilimitado = varData?.stockIlimitado ?? false;
    const reservaKey = `${_vpmProduct.id}_${key}`;
    const reserved = reservedByOthers[reservaKey] || 0;
    const stock = ilimitado ? rawStock : Math.max(0, rawStock - reserved);
    const label = _vpmProduct.atributosVariantes.map(a => `${a.nombre}: ${_vpmSelections[a.nombre]}`).join(' / ');

    if (!ilimitado && stock === 0) {
        alert('Esta combinación no tiene stock disponible.');
        return;
    }

    // Check existing in cart (same product + same variant)
    const cartKey = `${_vpmProduct.id}__${key}`;
    const existing = cart.find(item => item._cartKey === cartKey);
    if (maxUnidadesPorPedido > 0 && _vpmProduct.requiereAgenda) {
        const totalAgenda = cart.filter(i => i.requiereAgenda !== false).reduce((s, i) => s + i.qty, 0);
        if (totalAgenda + _vpmQty > maxUnidadesPorPedido) {
            showToast(`Máximo ${maxUnidadesPorPedido} unidades por pedido. Para cantidades mayores, ¡escribinos!`, 'warning');
            return;
        }
    }
    if (existing) {
        if (!ilimitado && existing.qty + _vpmQty > stock) {
            alert(`Solo quedan ${stock} unidades de esta variante.`);
            return;
        }
        existing.qty += _vpmQty;
        if (!ilimitado) {
            const totalQty = existing.qty;
            try { writeReserva(_vpmProduct.id, key, totalQty, _vpmProduct.nombre + ' - ' + label); } catch(e) { console.warn('writeReserva error:', e); }
        }
    } else {
        cart.push({
            _cartKey: cartKey,
            id: _vpmProduct.id,
            nombre: _vpmProduct.nombre,
            precio: precio,
            imagenUrl: _vpmProduct.imagenUrl,
            qty: _vpmQty,
            stock: rawStock,
            stockIlimitado: ilimitado,
            variantKey: key,
            variantLabel: label,
            reservadoEn: Date.now()
        });
        if (!ilimitado) {
            try { writeReserva(_vpmProduct.id, key, _vpmQty, _vpmProduct.nombre + ' - ' + label); } catch(e) { console.warn('writeReserva error:', e); }
        }
    }

    if (typeof gtag === 'function') {
        gtag('event', 'add_to_cart', {
            currency: 'ARS',
            value: precio * _vpmQty,
            items: [{ item_id: _vpmProduct.id, item_name: _vpmProduct.nombre, item_variant: label, item_category: _vpmProduct.categoria || '', price: precio, quantity: _vpmQty }]
        });
    }

    if (typeof fbq === 'function') {
        fbq('track', 'AddToCart', {
            content_ids: [_vpmProduct.id],
            content_name: _vpmProduct.nombre,
            content_type: 'product',
            currency: 'ARS',
            value: precio * _vpmQty
        });
    }
    saveAndRefresh();
    document.getElementById('variant-picker-modal').style.display = 'none';
    openCart();
};

// Touch swipe en carruseles de la grilla
function setupSwipeOnCarousels() {
    productsGrid.querySelectorAll('.card-carousel').forEach(carousel => {
        // Evitar doble-bind si ya se inicializó
        if (carousel.dataset.swipeInit) return;
        carousel.dataset.swipeInit = '1';

        let startX = 0;
        let startY = 0;
        let swipeOccurred = false;

        // Al primer toque (o al pasar el mouse) se bajan las otras fotos de esta tarjeta
        carousel.addEventListener('mouseenter', () => cargarFotosDe(carousel), { once: true });
        carousel.addEventListener('touchstart', e => {
            cargarFotosDe(carousel);
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            swipeOccurred = false;
        }, { passive: true });

        carousel.addEventListener('touchmove', e => {
            const dx = Math.abs(e.touches[0].clientX - startX);
            const dy = Math.abs(e.touches[0].clientY - startY);
            // Solo swipe horizontal pronunciado
            if (dx > dy && dx > 12) swipeOccurred = true;
        }, { passive: true });

        carousel.addEventListener('touchend', e => {
            if (!swipeOccurred) return;
            const dx = e.changedTouches[0].clientX - startX;
            if (Math.abs(dx) < 40) return;
            const id = carousel.id.replace('carousel-', '');
            window.moveGridCarousel(id, dx < 0 ? 1 : -1);
            // Bloquear el click sintético para no navegar al producto al swipear
            carousel.closest('.product-img-container')?.addEventListener('click', blockOnce, true);
        });
    });
}

function blockOnce(e) {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.removeEventListener('click', blockOnce, true);
}

// Carousel Nav in Grid
window.moveGridCarousel = function(id, delta) {
    const container = document.getElementById(`carousel-${id}`);
    if (!container) return;
    cargarFotosDe(container);
    const imgs = container.querySelectorAll('img');
    let activeIdx = Array.from(imgs).findIndex(img => img.classList.contains('active'));

    imgs[activeIdx].classList.remove('active');
    activeIdx = (activeIdx + delta + imgs.length) % imgs.length;
    const nextImg = imgs[activeIdx];
    nextImg.classList.add('active');
    // If already loaded, ensure img-loaded class is present so the image is visible
    if (nextImg.complete && nextImg.naturalHeight !== 0) {
        nextImg.classList.add('img-loaded');
    }
};

init();

// --- RETIRO TOOLTIP ---
(function() {
    const tip = document.createElement('div');
    tip.id = 'retiro-tooltip-global';
    document.body.appendChild(tip);
    window._showRetiroTip = function(e, texto) {
        tip.textContent = texto;
        tip.style.opacity = '0';
        requestAnimationFrame(() => {
            const r = e.target.getBoundingClientRect();
            tip.style.left = Math.max(4, r.left + r.width / 2 - tip.offsetWidth / 2) + 'px';
            tip.style.top = (r.top - tip.offsetHeight - 6) + 'px';
            tip.style.opacity = '1';
        });
    };
    window._hideRetiroTip = function() { tip.style.opacity = '0'; };
})();

function showAdminBanner() {
    if (document.getElementById('admin-preview-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'admin-preview-banner';
    banner.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:8000;background:#f59e0b;color:white;text-align:center;padding:8px 16px;font-size:0.82rem;font-weight:700;letter-spacing:0.02em;';
    banner.innerHTML = '👁️ Modo preview admin — estás viendo todos los productos, incluidos los <span style="text-decoration:underline">inactivos</span>.';
    document.body.appendChild(banner);
}
