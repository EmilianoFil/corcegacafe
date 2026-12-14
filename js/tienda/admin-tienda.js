import { db, storage, auth } from '../firebase-config.js';
import {
    collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp, getDoc, query, orderBy, setDoc, onSnapshot, limit, where, Timestamp, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import {
    ref, uploadBytes, getDownloadURL
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js';
import { ordenarProductos } from './orden-productos.js';

let productosData = [];
let categoriasData = [];
let _sortableProductos = null;
let imagenesGaleria = []; // Para manejar las fotos extra en el formulario

// ============================================
// CROPPER LOGIC
// ============================================
let _cropperInstance = null;
let _cropCallback = null;
let _cropQueue = [];
let _cropQueueIndex = 0;
let _cropQueueDoneCallback = null;

function openCropModal(file, callback) {
    _cropCallback = callback;
    const reader = new FileReader();
    reader.onload = (e) => {
        const img = document.getElementById('crop-target-img');
        if (!img) { callback(file); return; }
        img.src = e.target.result;

        if (_cropperInstance) { _cropperInstance.destroy(); _cropperInstance = null; }

        const modal = document.getElementById('crop-modal');
        modal.style.display = 'flex';

        // Needs a tick so the image is visible in the DOM before Cropper init
        setTimeout(() => {
            _cropperInstance = new Cropper(img, {
                aspectRatio: 1,
                viewMode: 1,
                dragMode: 'move',
                autoCropArea: 1,
                restore: false,
                guides: false,
                center: true,
                highlight: false,
                cropBoxMovable: false,
                cropBoxResizable: false,
                toggleDragModeOnDblclick: false,
            });
        }, 120);
    };
    reader.readAsDataURL(file);
}

export function confirmCrop() {
    if (!_cropperInstance) return;
    const btn = document.getElementById('btn-crop-confirm');
    if (btn) { btn.disabled = true; btn.innerText = 'Procesando...'; }

    _cropperInstance.getCroppedCanvas({ width: 800, height: 800 })
        .toBlob((blob) => {
            document.getElementById('crop-modal').style.display = 'none';
            _cropperInstance.destroy();
            _cropperInstance = null;
            if (btn) { btn.disabled = false; btn.innerText = '✅ Usar esta imagen'; }
            if (_cropCallback) { const cb = _cropCallback; _cropCallback = null; cb(blob); }
        }, 'image/jpeg', 0.85);
}

export function cancelCrop() {
    if (_cropperInstance) { _cropperInstance.destroy(); _cropperInstance = null; }
    const modal = document.getElementById('crop-modal');
    if (modal) modal.style.display = 'none';
    _cropCallback = null;
    _cropQueue = [];
    _cropQueueIndex = 0;
    // Reset file inputs so they can be used again
    ['prod-imagen-file', 'prod-gallery-file'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
}

// ============================================
// UI FORMS
// ============================================

export async function mostrarFormularioProducto() {
    document.getElementById('form-producto-container').style.display = 'block';
    document.getElementById('form-producto-title').innerText = 'Nuevo Producto';
    document.getElementById('form-producto').reset();
    document.getElementById('prod-id').value = '';
    document.getElementById('prod-imagen-url').value = '';
    document.getElementById('prod-preview-container').style.display = 'none';
    document.getElementById('prod-imagen-preview').src = '';
    
    // Reset Galería
    imagenesGaleria = [];
    renderGalleryPreviews();

    // Asegurar que las categorías estén cargadas
    await fetchCategoriasParaForm();
    
    document.getElementById('prod-stock').disabled = false;
    document.getElementById('prod-stock-ilimitado').checked = false;

    // Reset medios de pago
    cargarMediosPagoForm(null);
    aplicarDisponibilidadPagosForm();

    // Reset Combo
    if (document.getElementById('prod-es-combo')) {
        document.getElementById('prod-es-combo').checked = false;
        document.getElementById('combo-editor').style.display = 'none';
        document.getElementById('combo-componentes-list').innerHTML = '';
        document.getElementById('prod-tiene-variantes').disabled = false;
        document.getElementById('prod-aviso-stock').closest('.input-group').style.display = 'block';
    }

    // Reset Variantes
    document.getElementById('prod-tiene-variantes').checked = false;
    document.getElementById('variantes-editor').style.display = 'none';
    document.getElementById('combinaciones-section').style.display = 'none';
    document.getElementById('atributos-list').innerHTML = '';
    document.getElementById('combinaciones-tbody').innerHTML = '';
    document.getElementById('stock-global-group').style.display = 'block';
    document.getElementById('stock-variantes-group').style.display = 'none';
    document.getElementById('prod-aviso-stock').value = 0;
    window._variantesAtributos = [];

    // Reset masInfo fields
    if (document.getElementById('prod-tiene-masinfo')) {
        document.getElementById('prod-tiene-masinfo').checked = false;
        document.getElementById('masinfo-config-section').style.display = 'none';
        document.getElementById('prod-masinfo-texto').value = '';
    }

    // Reset parametría fields
    if (document.getElementById('prod-requiere-agenda')) {
        document.getElementById('prod-requiere-agenda').checked = false;
        document.getElementById('agenda-config-section').style.display = 'none';
        document.getElementById('prod-dias-anticipacion').value = 0;
        document.getElementById('prod-horario-corte').value = '14:00';
        document.getElementById('prod-mensaje-agenda').value = '';
    }
    if (document.getElementById('prod-retiro-inmediato')) {
        document.getElementById('prod-retiro-inmediato').checked = false;
        document.getElementById('retiro-config-section').style.display = 'none';
        document.getElementById('prod-texto-retiro').value = 'Disponible poco tiempo después de tu compra.';
    }
    if (document.getElementById('prod-tiempo-minimo')) {
        document.getElementById('prod-tiempo-minimo').checked = false;
        document.getElementById('tiempo-minimo-config-section').style.display = 'none';
        document.getElementById('prod-texto-tiempo-minimo').value = '';
    }

    // Reset relacionados
    window._productosRelacionados = [];

    // Reset to first tab
    document.querySelectorAll('.prod-tab-pane').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.prod-tab-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('tab-general')?.classList.add('active');
    document.querySelector('.prod-tab-btn')?.classList.add('active');

    // Scroll hacia el formulario
    document.getElementById('form-producto-container').scrollIntoView({ behavior: 'smooth' });
}

async function fetchCategoriasParaForm() {
    try {
        const q = query(collection(db, "categorias"), orderBy("nombre", "asc"));
        const snap = await getDocs(q);
        const cats = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        const select = document.getElementById('prod-categoria');
        if (select) {
            select.innerHTML = cats.map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');
        }
    } catch (err) {
        console.error("Error fetching categories for form:", err);
    }
}

export function ocultarFormularioProducto() {
    document.getElementById('form-producto-container').style.display = 'none';
    document.getElementById('form-producto').reset();
}

export function handleProductImageUpload(input) {
    const file = input.files[0];
    if (!file) return;
    input.value = '';

    openCropModal(file, async (blob) => {
        const btn = document.getElementById('btn-select-prod-img');
        const preview = document.getElementById('prod-imagen-preview');
        const previewContainer = document.getElementById('prod-preview-container');
        btn.disabled = true;
        btn.innerHTML = "Subiendo... ⏳";
        try {
            const fileName = `productos/${Date.now()}_main.jpg`;
            const storageRef = ref(storage, fileName);
            await uploadBytes(storageRef, blob);
            const url = await getDownloadURL(storageRef);
            document.getElementById('prod-imagen-url').value = url;
            preview.src = url;
            previewContainer.style.display = "block";
            btn.innerHTML = "📸 ¡Cambiar Foto!";
        } catch (err) {
            console.error(err);
            alert("Error al subir imagen");
            btn.innerHTML = "📸 Seleccionar Foto Principal";
        } finally {
            btn.disabled = false;
        }
    });
}

export function agregarAFotosGaleria(input) {
    const files = Array.from(input.files);
    if (!files.length) return;
    input.value = '';

    const status = document.getElementById('gallery-status');
    const total = files.length;
    let processed = 0;

    status.innerText = `0/${total} procesadas...`;

    function processNext() {
        if (processed >= total) {
            status.innerText = `✅ ${total} foto${total > 1 ? 's' : ''} agregada${total > 1 ? 's' : ''}!`;
            setTimeout(() => status.innerText = '', 3000);
            return;
        }
        const file = files[processed];
        openCropModal(file, async (blob) => {
            try {
                const fileName = `productos/galeria/${Date.now()}_${processed}.jpg`;
                const storageRef = ref(storage, fileName);
                await uploadBytes(storageRef, blob);
                const url = await getDownloadURL(storageRef);
                imagenesGaleria.push(url);
                renderGalleryPreviews();
                processed++;
                status.innerText = `${processed}/${total} procesadas...`;
                processNext();
            } catch (err) {
                console.error(err);
                status.innerText = `Error en foto ${processed + 1} ❌`;
            }
        });
    }

    processNext();
}

function renderGalleryPreviews() {
    const container = document.getElementById('gallery-previews');
    container.innerHTML = imagenesGaleria.map((url, index) => `
        <div style="position: relative;">
            <img src="${url}" style="width: 60px; height: 60px; object-fit: cover; border-radius: 8px;">
            <button type="button" onclick="window.tiendaAdmin.eliminarDeGaleria(${index})" style="position: absolute; top: -5px; right: -5px; background: #e74c3c; color: white; border: none; border-radius: 50%; width: 20px; height: 20px; cursor: pointer; font-size: 10px;">×</button>
        </div>
    `).join('');
}

export function eliminarDeGaleria(index) {
    imagenesGaleria.splice(index, 1);
    renderGalleryPreviews();
}

// ============================================
// PRODUCT CRUD
// ============================================

export async function loadProductosTable() {
    const tbody = document.querySelector('#tablaProductosDash tbody');
    if (!productosData.length) tbody.innerHTML = _filaMensaje('Cargando productos…');
    try {
        const [snap, cats] = await Promise.all([
            getDocs(query(collection(db, "productos"), orderBy("nombre", "asc"))),
            _fetchCatsOrdered()
        ]);
        productosData = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        categoriasData = cats;
        _cargarOpcionesFiltroCategoria();
        renderProductosTable();
    } catch (err) {
        console.error("Error loading products:", err);
        tbody.innerHTML = _filaMensaje('No se pudieron cargar los productos. Revisá la conexión y volvé a entrar.');
    }
}

function _filaMensaje(texto) {
    return `<tr><td colspan="9" style="text-align:center; padding:30px; color:#999;">${texto}</td></tr>`;
}

function _cargarOpcionesFiltroCategoria() {
    const select = document.getElementById('filtro-prod-categoria');
    if (!select) return;
    const elegida = select.value;
    select.innerHTML = '<option value="">Todas las categorías</option>'
        + categoriasData.map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');
    select.value = categoriasData.some(c => c.id === elegida) ? elegida : '';
}

const _normalizar = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function _stockTotal(p) {
    if (p.tieneVariantes) {
        const variantes = Object.values(p.variantes || {});
        if (variantes.some(v => v.stockIlimitado)) return Infinity;
        return variantes.reduce((s, v) => s + (v.stock || 0), 0);
    }
    return p.stockIlimitado ? Infinity : (p.stock || 0);
}

function _leerFiltros() {
    const valor = id => document.getElementById(id)?.value || '';
    return {
        texto: _normalizar(valor('filtro-prod-texto').trim()),
        categoria: valor('filtro-prod-categoria'),
        estado: valor('filtro-prod-estado'),
        stock: valor('filtro-prod-stock')
    };
}

function _productosVisibles(f) {
    const filtrados = productosData.filter(p => {
        if (f.texto && !_normalizar(p.nombre).includes(f.texto)) return false;
        if (f.categoria && p.categoria !== f.categoria) return false;
        if (f.estado === 'activos' && p.activo === false) return false;
        if (f.estado === 'ocultos' && p.activo !== false) return false;
        const stock = p.esCombo ? Infinity : _stockTotal(p);
        if (f.stock === 'sin' && stock > 0) return false;
        if (f.stock === 'bajo' && !(stock > 0 && stock <= 5)) return false;
        return true;
    });
    // Mismo orden que ve el cliente: por categoría y, dentro de ella, el elegido
    const posCategoria = p => {
        const i = categoriasData.findIndex(c => c.id === p.categoria);
        return i === -1 ? categoriasData.length : i;
    };
    return ordenarProductos(filtrados).sort((a, b) => posCategoria(a) - posCategoria(b));
}

export function limpiarFiltrosProductos() {
    ['filtro-prod-texto', 'filtro-prod-categoria', 'filtro-prod-estado', 'filtro-prod-stock']
        .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    renderProductosTable();
}

export function renderProductosTable() {
        const tbody = document.querySelector('#tablaProductosDash tbody');
        const filtros = _leerFiltros();
        const visibles = _productosVisibles(filtros);
        // Ordenar solo tiene sentido viendo una categoría completa
        const puedeOrdenar = !!filtros.categoria && !filtros.texto && !filtros.estado && !filtros.stock;

        const ayuda = document.getElementById('filtro-prod-ayuda');
        if (ayuda) {
            ayuda.textContent = `${visibles.length} de ${productosData.length} productos · ` + (puedeOrdenar
                ? 'Arrastrá ☰ o usá las flechas para elegir el orden en la tienda.'
                : 'Para cambiar el orden, elegí una categoría (sin otros filtros).');
        }

        tbody.innerHTML = visibles.map((p, i) => {
             let stockDisplay;
             if (p.tieneVariantes) {
                 const totalStock = Object.values(p.variantes || {}).reduce((s, v) => s + (v.stock || 0), 0);
                 const nCombos = Object.keys(p.variantes || {}).length;
                 stockDisplay = `<span style="color:var(--secondary); font-weight:700;">${totalStock}</span><span style="font-size:0.7rem; color:#aaa; margin-left:4px;">(${nCombos} var.)</span>`;
             } else if (p.stockIlimitado) {
                 stockDisplay = '<span style="color:#aaa; font-style:italic;">∞ Ilimitado</span>';
             } else {
                 stockDisplay = `<span style="color:${p.stock <= 5 ? 'var(--error)' : '#333'}; font-weight:700;">${p.stock}</span>`;
             }

             const nombreCategoria = categoriasData.find(c => c.id === p.categoria)?.nombre || p.categoria || 'Sin Cat';

             return `
                <tr data-id="${p.id}">
                    <td style="padding: 8px; border-bottom: 1px solid #f5f5f5; white-space:nowrap;">
                        ${puedeOrdenar ? `
                            <span class="orden-agarre" title="Arrastrar">☰</span>
                            <button type="button" class="orden-flecha" aria-label="Subir" ${i === 0 ? 'disabled' : ''} onclick="window.tiendaAdmin.moverProducto('${p.id}', -1)">▲</button>
                            <button type="button" class="orden-flecha" aria-label="Bajar" ${i === visibles.length - 1 ? 'disabled' : ''} onclick="window.tiendaAdmin.moverProducto('${p.id}', 1)">▼</button>
                        ` : ''}
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        <img src="${p.imagenUrl || 'https://placehold.co/50x50'}" style="width: 45px; height: 45px; border-radius: 10px; object-fit: cover; box-shadow: 0 2px 5px rgba(0,0,0,0.05);">
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        <div style="font-weight:700; color:var(--secondary);">${p.nombre}</div>
                        <div style="font-size: 0.7rem; color: #999;">ID: ${p.id.substring(0,6)}</div>
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; font-weight:800; color:var(--primary); font-size: 1rem;">
                        $${p.precio.toLocaleString('es-AR')}
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        <div style="display:flex; align-items:center; gap:8px;">
                            ${stockDisplay}
                            ${p.tieneVariantes ? `
                                <button onclick="window.tiendaAdmin.verStockVariantesProd('${p.id}', '${p.nombre.replace(/'/g, "\\'")}')" style="background:#e8f4fd; color:#1890ff; border:none; border-radius:6px; cursor:pointer; padding:3px 8px; font-size:11px; font-weight:700;" title="Ver stock e historial por variante">📊 Ver</button>
                            ` : !p.stockIlimitado ? `
                                <button onclick="window.tiendaAdmin.ajustarStockRapido('${p.id}', '${p.nombre.replace(/'/g, "\\'")}')" style="background:#f0f0f0; border:none; border-radius:4px; cursor:pointer; padding:2px 6px; font-size:12px; font-weight:bold;" title="Ajustar Stock">+/-</button>
                                <button onclick="window.tiendaAdmin.verHistorialStock('${p.id}', '${p.nombre.replace(/'/g, "\\'")}')" style="background:none; border:none; cursor:pointer; font-size:12px; opacity:0.5;">📜</button>
                            ` : ''}
                        </div>
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        <span style="background:rgba(13, 43, 55, 0.05); color:var(--secondary); padding:4px 10px; border-radius:8px; font-size:0.7rem; font-weight:700; text-transform:uppercase;">${nombreCategoria}</span>
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        <button onclick="window.tiendaAdmin.abrirMediosPago('${p.id}')" title="Editar medios de pago" style="background:#f0f0f0; border:none; border-radius:8px; cursor:pointer; padding:5px 10px; font-size:0.72rem; font-weight:700; color:var(--secondary); white-space:nowrap;">💳 ${resumenMediosPago(p.mediosPago)}</button>
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        ${p.activo !== false ? '<span style="color:var(--success); font-weight:700;"><span style="font-size:1.2rem; vertical-align:middle;">•</span> Activo</span>' : '<span style="color:#aaa; font-weight:700;"><span style="font-size:1.2rem; vertical-align:middle;">•</span> Oculto</span>'}
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; text-align: right;">
                        <button class="btn-secondary" onclick="window.tiendaAdmin.editarProducto('${p.id}')" style="padding:6px 12px; font-size:0.75rem; font-weight:600; margin:0; width:auto;">Editar</button>
                        <button class="btn-secondary" onclick="window.tiendaAdmin.eliminarProducto('${p.id}')" style="padding:6px 12px; font-size:0.75rem; font-weight:600; color:var(--error); border-color:#ffebeb; margin:0; width:auto;">Borrar</button>
                    </td>
                </tr>
            `;
        }).join('') || _filaMensaje(productosData.length ? 'Ningún producto coincide con los filtros.' : 'Todavía no hay productos.');

        _sortableProductos?.destroy();
        _sortableProductos = puedeOrdenar && window.Sortable
            ? window.Sortable.create(tbody, {
                handle: '.orden-agarre',
                animation: 150,
                onEnd: () => _guardarOrdenProductos([...tbody.querySelectorAll('tr[data-id]')].map(tr => tr.dataset.id))
            })
            : null;
}

export function moverProducto(id, delta) {
    const ids = _productosVisibles(_leerFiltros()).map(p => p.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i === -1 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    _guardarOrdenProductos(ids);
}

async function _guardarOrdenProductos(ids) {
    const anterior = new Map(productosData.map(p => [p.id, p.orden]));
    ids.forEach((id, orden) => {
        const p = productosData.find(x => x.id === id);
        if (p) p.orden = orden;
    });
    renderProductosTable();
    try {
        const batch = writeBatch(db);
        ids.forEach((id, orden) => batch.update(doc(db, "productos", id), { orden }));
        await batch.commit();
    } catch (err) {
        console.error("Error guardando el orden:", err);
        productosData.forEach(p => { p.orden = anterior.get(p.id); });
        renderProductosTable();
        alert("No se pudo guardar el orden. Probá de nuevo.");
    }
}

export async function guardarProducto(e) {
    if (e) e.preventDefault();
    
    const id = document.getElementById('prod-id').value;
    const btn = document.getElementById('btn-save-producto');
    
    const stockIlimitado = document.getElementById('prod-stock-ilimitado').checked;
    const stockActual = parseInt(document.getElementById('prod-stock').value) || 0;

    const productData = {
        nombre: document.getElementById('prod-nombre').value,
        descripcion: document.getElementById('prod-descripcion').value,
        descripcion_larga: document.getElementById('prod-descripcion-larga').value,
        precio: parseFloat(document.getElementById('prod-precio').value),
        stock: stockActual,
        stockIlimitado: stockIlimitado,
        categoria: document.getElementById('prod-categoria').value,
        activo: document.getElementById('prod-activo').checked,
        imagenUrl: document.getElementById('prod-imagen-url').value,
        imagenes: imagenesGaleria,
        actualizadoEn: serverTimestamp(),
        avisoStock: parseInt(document.getElementById('prod-aviso-stock').value) || 0,
        masInfo: {
            activo: document.getElementById('prod-tiene-masinfo')?.checked || false,
            texto: document.getElementById('prod-masinfo-texto')?.value.trim() || '',
        },
        requiereAgenda: document.getElementById('prod-requiere-agenda')?.checked || false,
        diasAnticipacion: parseInt(document.getElementById('prod-dias-anticipacion')?.value) || 0,
        horarioCorte: document.getElementById('prod-horario-corte')?.value || null,
        mensajeAgenda: document.getElementById('prod-mensaje-agenda')?.value.trim() || null,
        retiroInmediato: document.getElementById('prod-retiro-inmediato')?.checked || false,
        textoRetiroInmediato: document.getElementById('prod-texto-retiro')?.value.trim() || 'Disponible poco tiempo después de tu compra.',
        tiempoMinimo: document.getElementById('prod-tiempo-minimo')?.checked || false,
        textoTiempoMinimo: document.getElementById('prod-texto-tiempo-minimo')?.value.trim() || '',
        tieneVariantes: document.getElementById('prod-tiene-variantes').checked,
        atributosVariantes: document.getElementById('prod-tiene-variantes').checked
            ? (window._variantesAtributos || [])
            : [],
        variantes: document.getElementById('prod-tiene-variantes').checked
            ? collectVariantesData()
            : {},
        productosRelacionados: window._productosRelacionados || [],
        mediosPago: leerMediosPagoForm(),
        esCombo: document.getElementById('prod-es-combo')?.checked || false,
        componentIds: document.getElementById('prod-es-combo')?.checked ? getComboComponentIds() : [],
    };

    if (productData.mediosPago.length > 0 && window._pagosHabilitados &&
        !productData.mediosPago.some(m => window._pagosHabilitados.includes(m))) {
        alert('Los medios de pago elegidos están apagados en Configuración de Tienda. Elegí al menos uno encendido, o dejá "Todos".');
        return;
    }
    if (document.getElementById('prod-pagos-todos') && !document.getElementById('prod-pagos-todos').checked && productData.mediosPago.length === 0) {
        alert('Elegí al menos un medio de pago, o dejá "Todos".');
        return;
    }

    btn.disabled = true;
    btn.innerText = "Guardando... ⏳";

    try {
        if (id) {
            // Verificar si el stock cambió para registrar movimiento
            const pOld = productosData.find(p => p.id === id);
            if (pOld && (pOld.stock !== productData.stock || pOld.stockIlimitado !== productData.stockIlimitado)) {
                await registrarMovimientoStock(id, productData.stock, 'ajuste', 'Ajuste manual desde edición');
            }
            await updateDoc(doc(db, "productos", id), productData);
        } else {
            productData.creadoEn = serverTimestamp();
            const docRef = await addDoc(collection(db, "productos"), productData);
            await registrarMovimientoStock(docRef.id, productData.stock, 'entrada', 'Stock inicial al crear producto');
        }
        ocultarFormularioProducto();
        window._variantesAtributos = [];
        window._variantesData = {};
        loadProductosTable();
        alert("¡Producto guardado!");
    } catch (err) {
        console.error(err);
        alert("Error al guardar producto");
    } finally {
        btn.disabled = false;
        btn.innerText = "Guardar Producto";
    }
}

export async function editarProducto(id) {
    const p = productosData.find(item => item.id === id);
    if (!p) return;

    await fetchCategoriasParaForm(); // Asegurar categorías actuales

    document.getElementById('form-producto-container').style.display = 'block';
    document.getElementById('form-producto-title').innerText = 'Editar Producto';
    document.getElementById('prod-id').value = p.id;
    document.getElementById('prod-nombre').value = p.nombre;
    document.getElementById('prod-descripcion').value = p.descripcion || '';
    document.getElementById('prod-descripcion-larga').value = p.descripcion_larga || '';
    document.getElementById('prod-precio').value = p.precio;
    document.getElementById('prod-stock').value = p.stock || 0;
    document.getElementById('prod-stock-ilimitado').checked = p.stockIlimitado || false;
    document.getElementById('prod-aviso-stock').value = p.avisoStock || 0;
    document.getElementById('prod-stock').disabled = p.stockIlimitado || false;
    document.getElementById('prod-categoria').value = p.categoria || '';
    document.getElementById('prod-activo').checked = p.activo !== false;
    document.getElementById('prod-imagen-url').value = p.imagenUrl || '';
    
    if (p.imagenUrl) {
        document.getElementById('prod-imagen-preview').src = p.imagenUrl;
        document.getElementById('prod-preview-container').style.display = 'block';
    }

    imagenesGaleria = p.imagenes || [];
    renderGalleryPreviews();

    // Cargar variantes si tiene
    const tienVarCheck = document.getElementById('prod-tiene-variantes');
    const varEditor = document.getElementById('variantes-editor');
    const combSection = document.getElementById('combinaciones-section');
    const atribList = document.getElementById('atributos-list');
    const combTbody = document.getElementById('combinaciones-tbody');

    tienVarCheck.checked = p.tieneVariantes || false;
    varEditor.style.display = p.tieneVariantes ? 'block' : 'none';
    document.getElementById('stock-global-group').style.display = p.tieneVariantes ? 'none' : 'block';
    document.getElementById('stock-variantes-group').style.display = p.tieneVariantes ? 'block' : 'none';
    window._variantesAtributos = p.atributosVariantes ? JSON.parse(JSON.stringify(p.atributosVariantes)) : [];
    window._variantesData = p.variantes ? { ...p.variantes } : {};

    if (p.tieneVariantes && p.atributosVariantes?.length) {
        renderAtributosList();
        renderCombinacionesTable(p.variantes || {});
        combSection.style.display = 'block';
    } else {
        atribList.innerHTML = '';
        combTbody.innerHTML = '';
        combSection.style.display = 'none';
    }

    cargarMediosPagoForm(p.mediosPago);
    aplicarDisponibilidadPagosForm();

    // Load combo fields
    if (document.getElementById('prod-es-combo')) {
        const esCombo = p.esCombo || false;
        document.getElementById('prod-es-combo').checked = esCombo;
        document.getElementById('combo-editor').style.display = esCombo ? 'block' : 'none';
        document.getElementById('prod-tiene-variantes').disabled = esCombo;
        document.getElementById('stock-global-group').style.display = (esCombo || p.tieneVariantes) ? 'none' : 'block';
        document.getElementById('prod-aviso-stock').closest('.input-group').style.display = esCombo ? 'none' : 'block';
        if (esCombo && p.componentIds?.length) {
            renderComboComponentes(p.componentIds);
        } else {
            document.getElementById('combo-componentes-list').innerHTML = '';
        }
    }

    // Load masInfo fields
    if (document.getElementById('prod-tiene-masinfo')) {
        const masInfo = p.masInfo || {};
        document.getElementById('prod-tiene-masinfo').checked = masInfo.activo || false;
        document.getElementById('masinfo-config-section').style.display = masInfo.activo ? 'block' : 'none';
        document.getElementById('prod-masinfo-texto').value = masInfo.texto || '';
    }

    // Load parametría fields (agenda / retiro / tiempoMinimo)
    if (document.getElementById('prod-requiere-agenda')) {
        const req = p.requiereAgenda || false;
        document.getElementById('prod-requiere-agenda').checked = req;
        document.getElementById('agenda-config-section').style.display = req ? 'flex' : 'none';
        document.getElementById('prod-dias-anticipacion').value = p.diasAnticipacion || 0;
        document.getElementById('prod-horario-corte').value = p.horarioCorte || '14:00';
        document.getElementById('prod-mensaje-agenda').value = p.mensajeAgenda || '';
    }
    if (document.getElementById('prod-retiro-inmediato')) {
        const ret = p.retiroInmediato || false;
        document.getElementById('prod-retiro-inmediato').checked = ret;
        document.getElementById('retiro-config-section').style.display = ret ? 'block' : 'none';
        document.getElementById('prod-texto-retiro').value = p.textoRetiroInmediato || 'Disponible poco tiempo después de tu compra.';
    }
    if (document.getElementById('prod-tiempo-minimo')) {
        const tm = p.tiempoMinimo || false;
        document.getElementById('prod-tiempo-minimo').checked = tm;
        document.getElementById('tiempo-minimo-config-section').style.display = tm ? 'block' : 'none';
        document.getElementById('prod-texto-tiempo-minimo').value = p.textoTiempoMinimo || '';
    }

    // Cargar relacionados existentes
    window._productosRelacionados = Array.isArray(p.productosRelacionados)
        ? [...p.productosRelacionados]
        : [];

    // Switch to first tab
    document.querySelectorAll('.prod-tab-pane').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.prod-tab-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('tab-general')?.classList.add('active');
    document.querySelector('.prod-tab-btn')?.classList.add('active');

    document.getElementById('form-producto-container').scrollIntoView({ behavior: 'smooth' });
}


// ============================================
// MEDIOS DE PAGO POR PRODUCTO
// mediosPago ausente o vacío = acepta todos los medios habilitados en la tienda
// ============================================
const MEDIOS_PAGO = {
    mercadopago: 'Mercado Pago',
    transferencia: 'Transferencia',
    efectivo: 'Efectivo'
};

// Medios encendidos en Configuración de Tienda (mismos defaults que el checkout)
async function getPagosHabilitados() {
    try {
        const snap = await getDoc(doc(db, "configuracion", "tienda"));
        const pagos = snap.exists() ? (snap.data().pagos || {}) : {};
        const hab = [];
        if (pagos.mercadopago !== false) hab.push('mercadopago');
        if (pagos.transferencia?.habilitado !== false) hab.push('transferencia');
        if (pagos.efectivo?.habilitado === true) hab.push('efectivo');
        return hab;
    } catch (e) {
        console.warn('No se pudo leer la config de pagos:', e);
        return Object.keys(MEDIOS_PAGO);
    }
}

const aceptaMedio = (p, m) => !Array.isArray(p.mediosPago) || p.mediosPago.length === 0 || p.mediosPago.includes(m);

// Deshabilita en el formulario de producto los medios apagados en Configuración
async function aplicarDisponibilidadPagosForm() {
    const hab = await getPagosHabilitados();
    window._pagosHabilitados = hab;
    document.querySelectorAll('.prod-pago-chk').forEach(c => {
        const off = !hab.includes(c.value);
        c.disabled = off;
        const lbl = c.closest('label');
        lbl.style.opacity = off ? '0.5' : '1';
        lbl.querySelector('.pago-off-tag')?.remove();
        if (off) lbl.insertAdjacentHTML('beforeend', ' <span class="pago-off-tag" style="font-size:0.7rem; color:#c0392b;">(apagado en Configuración)</span>');
    });
}

function resumenMediosPago(medios) {
    if (!Array.isArray(medios) || medios.length === 0) return 'Todos';
    return medios.map(m => MEDIOS_PAGO[m] || m).join(' + ');
}

function cargarMediosPagoForm(medios) {
    const todos = document.getElementById('prod-pagos-todos');
    if (!todos) return;
    const especificos = Array.isArray(medios) && medios.length > 0;
    todos.checked = !especificos;
    document.getElementById('prod-pagos-lista').style.display = especificos ? 'flex' : 'none';
    document.querySelectorAll('.prod-pago-chk').forEach(c => { c.checked = especificos && medios.includes(c.value); });
}

function leerMediosPagoForm() {
    const todos = document.getElementById('prod-pagos-todos');
    if (!todos || todos.checked) return [];
    return Array.from(document.querySelectorAll('.prod-pago-chk')).filter(c => c.checked).map(c => c.value);
}

// Modal chico reutilizado para un producto (desde la lista) o para todos (masivo)
function mostrarModalMediosPago({ titulo, medios, habilitados, onGuardar }) {
    document.getElementById('modal-medios-pago')?.remove();
    const especificos = Array.isArray(medios) && medios.length > 0;
    const modal = document.createElement('div');
    modal.id = 'modal-medios-pago';
    modal.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.5); z-index:12000; display:flex; align-items:center; justify-content:center; padding:20px;';
    modal.innerHTML = `
        <div style="background:white; border-radius:20px; padding:28px; width:100%; max-width:380px; position:relative;">
            <h3 style="margin:0 0 6px; color:var(--secondary);">💳 Medios de pago</h3>
            <p style="margin:0 0 16px; font-size:0.8rem; color:#888;">${titulo}</p>
            <label style="display:flex; align-items:center; gap:10px; font-weight:600; margin-bottom:12px;">
                <input type="checkbox" id="mmp-todos" ${especificos ? '' : 'checked'} style="width:auto;"> Todos los medios habilitados en la tienda
            </label>
            <div id="mmp-lista" style="display:${especificos ? 'flex' : 'none'}; flex-direction:column; gap:8px; margin-bottom:12px;">
                ${Object.entries(MEDIOS_PAGO).map(([k, label]) => {
                    const off = !habilitados.includes(k);
                    return `<label style="display:flex; align-items:center; gap:10px; ${off ? 'opacity:0.5;' : ''}">
                        <input type="checkbox" class="mmp-chk" value="${k}" ${especificos && medios.includes(k) ? 'checked' : ''} ${off ? 'disabled' : ''} style="width:auto;"> ${label}${off ? ' <span style="font-size:0.7rem; color:#c0392b;">(apagado en Configuración)</span>' : ''}
                    </label>`;
                }).join('')}
            </div>
            <div style="display:flex; gap:10px; justify-content:flex-end; margin-top:18px;">
                <button type="button" id="mmp-cancelar" class="btn-secondary" style="margin:0; width:auto; padding:8px 16px;">Cancelar</button>
                <button type="button" id="mmp-guardar" class="btn-primary" style="margin:0; width:auto; padding:8px 16px; height:auto;">Guardar</button>
            </div>
        </div>`;
    document.body.appendChild(modal);
    const todos = modal.querySelector('#mmp-todos');
    todos.onchange = () => { modal.querySelector('#mmp-lista').style.display = todos.checked ? 'none' : 'flex'; };
    modal.querySelector('#mmp-cancelar').onclick = () => modal.remove();
    modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
    modal.querySelector('#mmp-guardar').onclick = async () => {
        const sel = todos.checked ? [] : Array.from(modal.querySelectorAll('.mmp-chk')).filter(c => c.checked).map(c => c.value); // los apagados conservan su estado
        if (!todos.checked && !sel.some(m => habilitados.includes(m))) {
            alert('Elegí al menos un medio de pago, o dejá "Todos".');
            return;
        }
        const btn = modal.querySelector('#mmp-guardar');
        btn.disabled = true; btn.innerText = 'Guardando...';
        try {
            await onGuardar(sel);
            modal.remove();
            loadProductosTable();
        } catch (err) {
            console.error(err);
            alert('Error al guardar los medios de pago');
            btn.disabled = false; btn.innerText = 'Guardar';
        }
    };
}

export async function abrirMediosPago(id) {
    const p = productosData.find(item => item.id === id);
    if (!p) return;
    mostrarModalMediosPago({
        titulo: p.nombre,
        medios: p.mediosPago,
        habilitados: await getPagosHabilitados(),
        onGuardar: (sel) => updateDoc(doc(db, "productos", id), { mediosPago: sel, actualizadoEn: serverTimestamp() })
    });
}

export async function abrirMediosPagoMasivo() {
    mostrarModalMediosPago({
        habilitados: await getPagosHabilitados(),
        titulo: `Se va a aplicar a los ${productosData.length} productos de la lista (combos incluidos). Reemplaza lo que tengan configurado.`,
        medios: [],
        onGuardar: async (sel) => {
            const docs = productosData.map(p => p.id);
            for (let i = 0; i < docs.length; i += 400) {
                const batch = writeBatch(db);
                docs.slice(i, i + 400).forEach(pid => batch.update(doc(db, "productos", pid), { mediosPago: sel }));
                await batch.commit();
            }
        }
    });
}

export async function eliminarProducto(id) {
    if (!confirm("¿Seguro que querés borrar este producto?")) return;
    try {
        await deleteDoc(doc(db, "productos", id));
        loadProductosTable();
    } catch (err) {
        console.error(err);
    }
}

// ============================================
// CATEGORIES MANAGEMENT
// ============================================

async function _fetchCatsOrdered() {
    try {
        const q = query(collection(db, "categorias"), orderBy("orden", "asc"));
        const snap = await getDocs(q);
        return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch {
        const q = query(collection(db, "categorias"), orderBy("nombre", "asc"));
        const snap = await getDocs(q);
        return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    }
}

export async function loadCategoriasTable() {
    try {
        const cats = await _fetchCatsOrdered();
        const tbody = document.getElementById('lista-categorias-body');
        if (!tbody) return;

        tbody.innerHTML = cats.map((c, i) => `
            <tr>
                <td style="padding: 10px 15px; border-bottom: 1px solid #f5f5f5; width:44px;">
                    <div style="display:flex; flex-direction:column; gap:2px;">
                        <button onclick="window.tiendaAdmin.moverCategoria('${c.id}', -1)"
                            ${i === 0 ? 'disabled' : ''}
                            style="background:none; border:1px solid #ddd; border-radius:6px; cursor:pointer; font-size:11px; padding:2px 7px; line-height:1.4; color:${i === 0 ? '#ccc' : 'var(--primary)'};">▲</button>
                        <button onclick="window.tiendaAdmin.moverCategoria('${c.id}', 1)"
                            ${i === cats.length - 1 ? 'disabled' : ''}
                            style="background:none; border:1px solid #ddd; border-radius:6px; cursor:pointer; font-size:11px; padding:2px 7px; line-height:1.4; color:${i === cats.length - 1 ? '#ccc' : 'var(--primary)'};">▼</button>
                    </div>
                </td>
                <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                    <span style="font-weight:700; color:var(--secondary);">${c.nombre}</span>
                </td>
                <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; color:#999; font-size:0.8rem; font-family:monospace;">
                    ${c.id}
                </td>
                <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; text-align: right;">
                    <button class="btn-secondary" onclick="window.tiendaAdmin.eliminarCategoria('${c.id}', '${c.nombre}')" style="padding:5px 12px; font-size:0.75rem; color:var(--error); border-color:#ffebeb; background:#fff5f5; margin:0; width:auto;">
                        🗑️ Eliminar
                    </button>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        console.error("Error loading categories:", err);
    }
}

export async function moverCategoria(id, delta) {
    try {
        const cats = await _fetchCatsOrdered();
        const idx = cats.findIndex(c => c.id === id);
        const swapIdx = idx + delta;
        if (swapIdx < 0 || swapIdx >= cats.length) return;

        const withOrden = cats.map((c, i) => ({ id: c.id, orden: i }));
        const temp = withOrden[idx].orden;
        withOrden[idx].orden = withOrden[swapIdx].orden;
        withOrden[swapIdx].orden = temp;

        await Promise.all([
            updateDoc(doc(db, "categorias", withOrden[idx].id), { orden: withOrden[idx].orden }),
            updateDoc(doc(db, "categorias", withOrden[swapIdx].id), { orden: withOrden[swapIdx].orden }),
        ]);

        loadCategoriasTable();
    } catch (err) {
        console.error("Error reordenando categoría:", err);
    }
}

export async function guardarCategoria() {
    const input = document.getElementById('cat-nombre');
    const nombre = input.value.trim();

    if (!nombre) return alert("Por favor, ingresá un nombre para la categoría.");

    const slug = nombre.toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // remove accents
        .replace(/[^a-z0-9]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");

    try {
        const snap = await getDocs(collection(db, "categorias"));
        const maxOrden = snap.docs.reduce((max, d) => {
            const o = d.data().orden ?? -1;
            return o > max ? o : max;
        }, -1);

        await setDoc(doc(db, "categorias", slug), {
            nombre: nombre,
            orden: maxOrden + 1,
            creadoEn: serverTimestamp()
        });

        input.value = "";
        loadCategoriasTable();
        alert("✅ Categoría guardada!");
    } catch (err) {
        console.error(err);
        alert("Error al guardar!");
    }
}

export async function eliminarCategoria(id, nombre) {
    if (!confirm(`¿Estás seguro de eliminar "${nombre}"?`)) return;

    try {
        await deleteDoc(doc(db, "categorias", id));
        loadCategoriasTable();
    } catch (err) {
        console.error(err);
    }
}

// ============================================
// ORDERS LOGIC (Existing)
// ============================================

// Listener activo de órdenes — se cancela al salir de la sección
let _unsubOrdenes = null;
let _ordenesCache = null;      // últimas 150 órdenes del snapshot
let _filtroOrdenes = 'todos';
let _busquedaOrdenes = '';

const ORD_ESTADOS = [
    ['pendiente_pago', 'Pendiente pago'],
    ['pagado', 'Pagado'],
    ['en_preparacion', 'En preparación'],
    ['listo', 'Listo / para retirar'],
    ['en_camino', 'En camino'],
    ['entregado', 'Entregado'],
    ['cancelado', 'Cancelado'],
];
const ORD_FILTROS = [
    ['todos', 'Todos'],
    ['pendiente_pago', 'Pendiente pago'],
    ['pagado', 'Pagado'],
    ['en_preparacion', 'En preparación'],
    ['listo', 'Listo'],
    ['en_camino', 'En camino'],
    ['entregado', 'Entregado'],
    ['cancelado', 'Cancelado'],
    ['pendiente_devolucion', 'Devolución'],
];

const _esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const _pesos = (n) => '$' + Number(n || 0).toLocaleString('es-AR');

// Medio de pago legible. Las órdenes viejas sin metodoPago fueron por Mercado Pago (igual que en functions).
const MP_TIPOS = {
    credit_card: 'Tarjeta de crédito',
    debit_card: 'Tarjeta de débito',
    prepaid_card: 'Tarjeta prepaga',
    account_money: 'Dinero en cuenta',
    digital_currency: 'Cuotas sin tarjeta',
    ticket: 'Efectivo (Rapipago/Pago Fácil)',
    bank_transfer: 'Transferencia',
    atm: 'Cajero',
};
function _medioPago(o) {
    const m = o.metodoPago || 'mercadopago';
    if (m === 'transferencia') return { cls: 'transferencia', ico: '🏦', nom: 'Transferencia', det: o.estado === 'pendiente_pago' ? 'A confirmar' : '' };
    if (m === 'efectivo') return { cls: 'efectivo', ico: '💵', nom: 'Efectivo', det: 'En el local' };
    const tipo = o.pago_detalles?.tipo;
    return { cls: 'mp', ico: '💳', nom: 'Mercado Pago', det: tipo ? (MP_TIPOS[tipo] || tipo.replace(/_/g, ' ')) : (o.estado === 'pendiente_pago' ? 'Sin pagar' : '') };
}

// "Jueves 24/12/2026" → etiqueta Hoy / Mañana si corresponde
function _etiquetaDia(horario) {
    const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(horario || '');
    if (!m) return '';
    const d = new Date(+m[3], +m[2] - 1, +m[1]);
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const dif = Math.round((d - hoy) / 86400000);
    if (dif === 0) return '<span class="ord-tag ord-tag-hoy">HOY</span>';
    if (dif === 1) return '<span class="ord-tag ord-tag-man">MAÑANA</span>';
    return '';
}

function _filaOrden(o) {
    const fecha = o.timestamp?.toDate ? o.timestamp.toDate() : (o.fecha?.toDate ? o.fecha.toDate() : null);
    const fechaTxt = fecha
        ? fecha.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }).replace('.', '') + ' · ' + fecha.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })
        : '—';
    const num = o.orderNumber || o.id.substring(0, 8).toUpperCase();
    const pago = _medioPago(o);
    const entrega = o.metodoEntrega === 'delivery' ? '🛵 Envío' : '🏠 Retiro';
    const estado = o.estado || 'pendiente_pago';
    const apagada = estado === 'cancelado' || estado === 'entregado' || estado === 'finalizado';
    const rowCls = [
        apagada ? 'ord-apagada' : '',
        estado === 'cancelado' ? 'ord-cancelada' : '',
        estado === 'pendiente_pago' || estado === 'transferencia' || estado === 'pendiente_devolucion' ? 'ord-atencion' : '',
        estado === 'pagado' || estado === 'en_preparacion' ? 'ord-preparar' : '',
    ].join(' ').trim();

    let estadoHtml;
    if (estado === 'pendiente_devolucion') {
        estadoHtml = '<span class="ord-pill est-pendiente_devolucion">Devolución pendiente</span>';
    } else if (estado === 'cancelado') {
        estadoHtml = '<span class="ord-pill est-cancelado">Cancelado</span>';
    } else {
        const conocido = ORD_ESTADOS.some(([v]) => v === estado);
        estadoHtml = `<select class="ord-estado est-${_esc(estado)}" aria-label="Estado del pedido #${_esc(num)}" onchange="window.tiendaAdmin.cambiarEstadoOrden('${o.id}', this.value)">
            ${conocido ? '' : `<option value="${_esc(estado)}" selected>${_esc(estado.replace(/_/g, ' '))}</option>`}
            ${ORD_ESTADOS.map(([v, l]) => `<option value="${v}" ${v === estado ? 'selected' : ''}>${l}</option>`).join('')}
        </select>`;
    }

    return `
        <tr class="${rowCls}">
            <td class="c-num"><div class="ord-num">#${_esc(num)}</div><div class="ord-meta">${fechaTxt}</div></td>
            <td class="c-cli"><div class="ord-cliente" title="${_esc(o.cliente?.nombre)}">${_esc(o.cliente?.nombre || 'Sin nombre')}</div>${o.cliente?.email ? `<div class="ord-meta">${_esc(o.cliente.email)}</div>` : ''}</td>
            <td class="c-ent"><div class="ord-entrega">
                <span class="ord-dia">${o.horario ? _esc(o.horario) : '<span class="ord-sin">Sin día</span>'}</span>
                <span class="ord-meta">${entrega} ${_etiquetaDia(o.horario)}</span>
            </div></td>
            <td class="c-pago"><span class="ord-pago ord-p-${pago.cls}">
                <span class="ord-pago-ico" aria-hidden="true">${pago.ico}</span>
                <span><div class="ord-pago-nom">${pago.nom}</div>${pago.det ? `<div class="ord-pago-det">${_esc(pago.det)}</div>` : ''}</span>
            </span></td>
            <td class="c-tot num"><span class="ord-total">${_pesos(o.total)}</span>${o.cuponAplicado ? `<div class="ord-meta" title="${_esc(o.cuponAplicado.codigo || '')}">Con cupón</div>` : ''}</td>
            <td class="c-est">${estadoHtml}</td>
            <td class="c-cl">${_clarusStatusBadge(o)}</td>
            <td class="c-ver ord-fin"><button type="button" class="ord-ver" onclick="window.tiendaAdmin.verDetalleOrden('${o.id}')">Ver</button></td>
        </tr>`;
}

function _renderOrdenes() {
    const tbody = document.querySelector('#tablaOrdenesDash tbody');
    if (!tbody || !_ordenesCache) return;
    const todas = _ordenesCache;

    // Contadores por estado (sobre las 150 cargadas)
    const cuenta = { todos: todas.length };
    todas.forEach(o => { cuenta[o.estado] = (cuenta[o.estado] || 0) + 1; });

    const filtros = document.getElementById('ord-filtros');
    if (filtros) {
        filtros.innerHTML = ORD_FILTROS
            .filter(([v]) => v !== 'pendiente_devolucion' || cuenta[v] || _filtroOrdenes === v)
            .map(([v, l]) => {
                const n = cuenta[v] || 0;
                return `<button type="button" aria-pressed="${v === _filtroOrdenes}" class="${n ? '' : 'ord-cero'}" onclick="window.tiendaAdmin.filtrarOrdenes('${v}')">
                    ${v === 'todos' ? '' : `<span class="ord-dot est-${v}"></span>`}${l}<span class="ord-cnt">${n}</span></button>`;
            }).join('');
    }

    const resumen = document.getElementById('ord-resumen');
    if (resumen) {
        const porCobrar = (cuenta.pendiente_pago || 0) + (cuenta.transferencia || 0);
        const porPreparar = (cuenta.pagado || 0) + (cuenta.en_preparacion || 0);
        const partes = [`${todas.length} pedidos recientes`];
        if (porPreparar) partes.push(`<b>${porPreparar}</b> por preparar`);
        if (porCobrar) partes.push(`<b>${porCobrar}</b> sin pagar`);
        resumen.innerHTML = partes.join(' · ');
    }

    let lista = _filtroOrdenes === 'todos' ? todas : todas.filter(o => o.estado === _filtroOrdenes);
    const q = _busquedaOrdenes.trim().toLowerCase().replace(/^#/, '');
    if (q) {
        lista = lista.filter(o =>
            String(o.orderNumber || o.id).toLowerCase().includes(q) ||
            (o.cliente?.nombre || '').toLowerCase().includes(q) ||
            (o.cliente?.email || '').toLowerCase().includes(q) ||
            String(o.cliente?.whatsapp || '').includes(q));
    }

    tbody.innerHTML = lista.map(_filaOrden).join('');

    const vacio = document.getElementById('ord-vacio');
    if (vacio) {
        vacio.hidden = lista.length > 0;
        vacio.innerHTML = q
            ? `<b>Sin resultados</b>No hay pedidos que coincidan con “${_esc(_busquedaOrdenes)}”.`
            : todas.length ? '<b>Nada por acá</b>No hay pedidos en este estado.' : '<b>Todavía no hay pedidos</b>Cuando entre uno, aparece acá al instante.';
    }
}

// Sin argumento conserva el filtro actual (antes volvía a "Todos" después de cada cambio de estado)
export function loadOrdenesTable(filtro) {
    if (filtro) _filtroOrdenes = filtro;
    if (_unsubOrdenes) { _renderOrdenes(); return; } // ya escuchando: solo repintar

    const q = query(collection(db, "ordenes"), orderBy("timestamp", "desc"), limit(150));
    _unsubOrdenes = onSnapshot(q, (snap) => {
        _ordenesCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        _renderOrdenes();
    }, (err) => {
        console.error("Error en listener de órdenes:", err);
        const tbody = document.querySelector('#tablaOrdenesDash tbody');
        if (tbody) tbody.innerHTML = '';
        const vacio = document.getElementById('ord-vacio');
        if (vacio) { vacio.hidden = false; vacio.innerHTML = '<b>No se pudieron cargar los pedidos</b>Revisá la conexión y recargá la página.'; }
    });
}

export function filtrarOrdenes(estado) {
    _filtroOrdenes = estado || 'todos';
    _renderOrdenes();
}

export function buscarOrdenes(texto) {
    _busquedaOrdenes = texto || '';
    _renderOrdenes();
}

// Detener el listener cuando el admin navega a otra sección
export function detenerListenerOrdenes() {
    if (_unsubOrdenes) { _unsubOrdenes(); _unsubOrdenes = null; }
}

export async function verDetalleOrden(id) {
    try {
        const docSnap = await getDoc(doc(db, "ordenes", id));
        if (!docSnap.exists()) return;
        const orden = docSnap.data();

        const estadoLabels = {
            pendiente_pago: 'PENDIENTE PAGO',
            recibido: 'RECIBIDO',
            pagado: 'PAGADO',
            en_preparacion: 'EN PREPARACIÓN',
            listo: 'LISTO PARA RETIRAR',
            en_camino: 'EN CAMINO',
            entregado: 'ENTREGADO',
            finalizado: 'FINALIZADO',
            cancelado: 'CANCELADO',
            pendiente_devolucion: '📦 DEVOLUCIÓN PENDIENTE'
        };
        const estadoLabel = estadoLabels[orden.estado] || orden.estado.toUpperCase().replace(/_/g, ' ');

        const devolucionBanner = orden.estado === 'pendiente_devolucion' ? `
            <div style="background:#fff8e1; border:1.5px solid #ffe082; border-radius:14px; padding:16px 18px; margin-bottom:20px;">
                <div style="font-weight:700; font-size:14px; color:#7a5000; margin-bottom:6px;">📦 Solicitud de arrepentimiento activa</div>
                <div style="font-size:13px; color:#888; margin-bottom:14px; line-height:1.5;">El cliente solicitó cancelar este pedido. Cuando traiga el producto al local, confirmá la devolución para procesar el reembolso.</div>
                <button onclick="window.confirmarDevolucionPorOrden('${id}', '${orden.orderNumber || id.substring(0,6)}')"
                    style="width:100%; background:#25a244; color:white; border:none; border-radius:10px; padding:12px; font-weight:800; font-size:14px; cursor:pointer; letter-spacing:0.5px;">
                    ✅ Confirmar devolución y reembolsar
                </button>
            </div>` : '';

        const modalHtml = `
            <div id="modal-detalle-orden" class="modal-overlay" style="display:flex; align-items:center; justify-content:center; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:12000; padding:20px;">
                <div class="card" style="width:100%; max-width:550px; position:relative; max-height:90vh; overflow-y:auto; padding:30px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
                        <h3 style="margin:0; font-size:1.4rem;">Orden #${orden.orderNumber || id.substring(0,6)}</h3>
                        <span class="badge-status status-${orden.estado}">${estadoLabel}</span>
                    </div>
                    ${devolucionBanner}

                    <div style="background:#fdfcf7; padding:20px; border-radius:16px; margin-bottom:20px; border:1px solid #eee;">
                        <p style="margin:0 0 10px; font-weight:700;">Cliente:</p>
                        <p style="margin:0; font-size:0.9rem;">
                            <b>${orden.cliente.nombre}</b><br>
                            ${orden.cliente.email}<br>
                            WhatsApp: ${orden.cliente.whatsapp}<br>
                            ${orden.cliente.direccion ? `Entrega: ${orden.cliente.direccion}` : ''}
                        </p>
                    </div>

                    <div style="background:var(--panel-oscuro); color:white; padding:15px 20px; border-radius:16px; margin-bottom:20px;">
                        <p style="margin:0; font-size:0.7rem; font-weight:800; text-transform:uppercase; letter-spacing:1px; opacity:0.7;">PARA CUÁNDO LO QUIERE:</p>
                        <p style="margin:5px 0 0; font-size:1.1rem; font-weight:800; font-family:var(--font-accent); color:var(--naranja-accent);">${orden.horario || 'Lo antes posible'}</p>
                    </div>

                    <div style="margin-bottom:20px;">
                        <p style="font-weight:700; margin-bottom:10px;">Productos:</p>
                        ${orden.items.map(i => `
                            <div style="display:flex; justify-content:space-between; font-size:0.9rem; padding:8px 0; border-bottom:1px solid #f9f9f9;">
                                <span>
                                    ${i.qty}x ${i.nombre}
                                    ${i.variantLabel ? `<br><span style="font-size:0.75rem; color:var(--primary); font-weight:600;">${i.variantLabel}</span>` : ''}
                                    ${i.comboVariantLabel ? `<br><span style="font-size:0.75rem; color:var(--secondary); font-weight:600;">🎁 ${i.comboVariantLabel}</span>` : ''}
                                </span>
                                <span style="font-weight:700;">$${(i.precio * i.qty).toLocaleString('es-AR')}</span>
                            </div>
                        `).join('')}
                        <div style="display:flex; justify-content:space-between; margin-top:15px; font-size:1.1rem; font-weight:800; color:var(--primary);">
                            <span>TOTAL</span>
                            <span>$${orden.total.toLocaleString('es-AR')}</span>
                        </div>
                    </div>

                    ${(() => {
                        const ESTADOS_LABELS = {
                            recibido:             'Pedido recibido',
                            pendiente_pago:       'Pendiente de pago',
                            transferencia:        'Pago por transferencia',
                            pagado:               'Pago confirmado',
                            en_preparacion:       'En preparación',
                            listo:                'Listo para retirar',
                            en_camino:            'En camino',
                            entregado:            'Entregado',
                            cancelado:            'Cancelado',
                            pendiente_devolucion: 'Devolución pendiente',
                        };
                        const ESTADOS_COLORS = {
                            recibido: '#aaa', pendiente_pago: '#f59e0b', transferencia: '#f59e0b',
                            pagado: '#22c55e', en_preparacion: '#d86634', listo: '#d86634',
                            en_camino: '#d86634', entregado: '#22c55e',
                            cancelado: '#ef4444', pendiente_devolucion: '#f59e0b',
                        };
                        const hist = (orden.historial || [])
                            .slice()
                            .sort((a, b) => (a.fecha?.seconds || 0) - (b.fecha?.seconds || 0));
                        if (!hist.length) return '';
                        const rows = hist.map(h => {
                            const d = h.fecha?.toDate ? h.fecha.toDate() : new Date((h.fecha?.seconds || 0) * 1000);
                            const fecha = d.toLocaleDateString('es-AR', { day:'2-digit', month:'short', year:'numeric' });
                            const hora  = d.toLocaleTimeString('es-AR', { hour:'2-digit', minute:'2-digit' });
                            const label = ESTADOS_LABELS[h.estado] || h.estado;
                            const color = ESTADOS_COLORS[h.estado] || '#888';
                            return `<div style="display:flex; align-items:center; gap:10px; padding:7px 0; border-bottom:1px dashed #f0ede6;">
                                <div style="width:8px; height:8px; min-width:8px; border-radius:50%; background:${color};"></div>
                                <span style="font-size:12px; font-weight:700; flex:1;">${label}</span>
                                <span style="font-size:11px; color:#999; white-space:nowrap;">${fecha} · ${hora}</span>
                            </div>`;
                        }).join('');
                        return `<div style="margin-bottom:20px;">
                            <p style="font-weight:700; margin-bottom:10px; font-size:13px; text-transform:uppercase; letter-spacing:0.5px; color:#aaa;">Historial de estados</p>
                            <div style="background:#fdfcf7; border-radius:14px; padding:12px 16px; border:1px solid #f0ede6;">
                                ${rows}
                            </div>
                        </div>`;
                    })()}

                    <button onclick="window.tiendaAdmin.notificarWhatsApp('${id}')" class="btn-primary" style="width:100%; background:#25d366; margin-bottom:15px; border:none; display:flex; align-items:center; justify-content:center; gap:8px;">
                        <i class="fab fa-whatsapp"></i> Notificar Cliente por WhatsApp
                    </button>

                    <button onclick="document.getElementById('modal-detalle-orden').remove()" class="btn-primary" style="width:100%;">Cerrar</button>
                </div>
            </div>
        `;

        document.body.insertAdjacentHTML('beforeend', modalHtml);
    } catch (error) {
        console.error(error);
    }
}

export async function notificarWhatsApp(id) {
    try {
        const docSnap = await getDoc(doc(db, "ordenes", id));
        if (!docSnap.exists()) return;
        const orden = docSnap.data();

        const statusTexts = {
            'pagado': '¡Recibimos tu pago correctamente! Ya estamos procesando tu pedido.',
            'en_preparacion': '¡Tu pedido ya está en preparación! ☕🔥',
            'listo': '¡Tu pedido ya está listo para retirar! Te esperamos en Córcega. 🏝️',
            'en_camino': '¡Tu pedido ya va en camino a tu domicilio! 🛵💨',
            'entregado': '¡Gracias por tu compra! Que disfrutes tu pedido. 😉'
        };

        const msg = statusTexts[orden.estado] || '¡Hola! Te escribimos por tu pedido en Córcega Café.';
        const text = encodeURIComponent(`Hola ${orden.cliente.nombre}! ${msg}\n\nPedido: #${id.substring(0,6)}`);
        const url = `https://wa.me/549${orden.cliente.whatsapp}?text=${text}`;
        window.open(url, '_blank');
    } catch (error) {
        console.error(error);
    }
}

export async function cambiarEstadoOrden(id, nuevoEstado) {
    if (!confirm(`¿Estás seguro de cambiar el estado a "${nuevoEstado.toUpperCase().replace('_', ' ')}"?`)) {
        loadOrdenesTable(); // Revert selection in UI
        return;
    }

    try {
        await updateDoc(doc(db, "ordenes", id), {
            estado: nuevoEstado,
            actualizadoEn: serverTimestamp()
        });
        
        console.log(`Orden ${id} cambiada a ${nuevoEstado}`);
        loadOrdenesTable();
    } catch (err) {
        console.error("Error al cambiar estado:", err);
        alert("No se pudo cambiar el estado de la orden.");
    }
}

// ============================================
// CONFIGURACION TIENDA
// ============================================


// ============================================
// ASIGNACIÓN DE PRODUCTOS DESDE CONFIGURACIÓN DE TIENDA
// Los datos viven en cada producto (mediosPago); acá se editan "por medio de pago".
// ============================================
const CONF_PAY_SWITCH = { mercadopago: 'conf-pay-mp', transferencia: 'conf-pay-transfer', efectivo: 'conf-pay-cash' };

function renderAsignacionPagos() {
    Object.keys(MEDIOS_PAGO).forEach(m => {
        const cont = document.getElementById(`conf-pay-asig-${m}`);
        if (!cont) return;
        const aceptan = productosData.filter(p => aceptaMedio(p, m));
        const todos = productosData.length > 0 && aceptan.length === productosData.length;
        cont.innerHTML = `
            <div style="margin-top:12px; padding-top:12px; border-top:1px dashed #e5e5e5;">
                <label style="font-size:10px; font-weight:800; color:#aaa; text-transform:uppercase; letter-spacing:0.5px;">Disponible en</label>
                <div style="display:flex; flex-direction:column; gap:6px; margin:6px 0;">
                    <label style="display:flex; align-items:center; gap:8px; font-size:13px; margin:0;"><input type="radio" name="asig-${m}" value="todos" ${todos ? 'checked' : ''} style="width:auto;"> Todos los productos</label>
                    <label style="display:flex; align-items:center; gap:8px; font-size:13px; margin:0;"><input type="radio" name="asig-${m}" value="elegidos" ${todos ? '' : 'checked'} style="width:auto;"> Solo los que elija <span style="color:#aaa;">(${aceptan.length} de ${productosData.length})</span></label>
                </div>
                <div id="asig-lista-${m}" style="display:${todos ? 'none' : 'block'};">
                    <div style="display:flex; gap:12px; margin-bottom:6px; font-size:12px;">
                        <a href="#" data-asig-all="${m}" style="color:var(--primary);">Marcar todos</a>
                        <a href="#" data-asig-none="${m}" style="color:var(--primary);">Ninguno</a>
                    </div>
                    <div style="max-height:170px; overflow-y:auto; border:1px solid #eee; border-radius:8px; padding:8px 10px; display:flex; flex-direction:column; gap:5px;">
                        ${productosData.map(p => `<label style="display:flex; align-items:center; gap:8px; font-size:12.5px; margin:0;"><input type="checkbox" class="asig-chk-${m}" value="${p.id}" ${aceptaMedio(p, m) ? 'checked' : ''} style="width:auto;"> ${p.nombre}</label>`).join('')}
                    </div>
                </div>
                <small id="asig-off-${m}" style="display:none; color:#c0392b; font-size:11px;">Encendé este medio para poder asignarlo a productos.</small>
            </div>`;
        cont.querySelectorAll(`input[name="asig-${m}"]`).forEach(r => r.onchange = () => {
            document.getElementById(`asig-lista-${m}`).style.display = r.value === 'elegidos' && r.checked ? 'block' : 'none';
        });
        cont.querySelector(`[data-asig-all="${m}"]`).onclick = (e) => { e.preventDefault(); cont.querySelectorAll(`.asig-chk-${m}`).forEach(c => c.checked = true); };
        cont.querySelector(`[data-asig-none="${m}"]`).onclick = (e) => { e.preventDefault(); cont.querySelectorAll(`.asig-chk-${m}`).forEach(c => c.checked = false); };
        const sw = document.getElementById(CONF_PAY_SWITCH[m]);
        if (sw) sw.onchange = () => actualizarEstadoAsignacion(m);
        actualizarEstadoAsignacion(m);
    });
}

// Medio apagado => no se puede asignar a productos
function actualizarEstadoAsignacion(m) {
    const cont = document.getElementById(`conf-pay-asig-${m}`);
    if (!cont) return;
    const on = document.getElementById(CONF_PAY_SWITCH[m])?.checked;
    cont.querySelectorAll('input').forEach(i => { i.disabled = !on; });
    cont.style.opacity = on ? '1' : '0.5';
    const note = document.getElementById(`asig-off-${m}`);
    if (note) note.style.display = on ? 'none' : 'block';
}

// Calcula los cambios de mediosPago por producto según lo marcado en la config.
// Devuelve { cambios: [{id, mediosPago}], sinMedio: [nombres] }
function planificarAsignacionPagos() {
    const habilitados = Object.keys(MEDIOS_PAGO).filter(m => document.getElementById(CONF_PAY_SWITCH[m])?.checked);
    const quiere = {}; // m -> Set de ids (o 'todos')
    habilitados.forEach(m => {
        const modo = document.querySelector(`input[name="asig-${m}"]:checked`)?.value;
        if (!modo) { quiere[m] = null; return; } // UI no renderizada: no tocar
        quiere[m] = modo === 'todos' ? 'todos' : new Set(Array.from(document.querySelectorAll(`.asig-chk-${m}`)).filter(c => c.checked).map(c => c.value));
    });
    const cambios = [], sinMedio = [];
    productosData.forEach(p => {
        const actual = Array.isArray(p.mediosPago) ? p.mediosPago : [];
        const efectivoActual = habilitados.filter(m => aceptaMedio(p, m));
        const deseado = habilitados.filter(m => quiere[m] === null ? aceptaMedio(p, m) : (quiere[m] === 'todos' || quiere[m].has(p.id)));
        if (deseado.length === efectivoActual.length && deseado.every(m => efectivoActual.includes(m))) return;
        if (deseado.length === 0) { sinMedio.push(p.nombre); return; }
        const apagadosConservados = actual.filter(m => !habilitados.includes(m));
        const todosLosHabilitados = deseado.length === habilitados.length;
        cambios.push({ id: p.id, mediosPago: todosLosHabilitados && apagadosConservados.length === 0 ? [] : [...deseado, ...apagadosConservados] });
    });
    return { cambios, sinMedio };
}

async function aplicarAsignacionPagos(cambios) {
    for (let i = 0; i < cambios.length; i += 400) {
        const batch = writeBatch(db);
        cambios.slice(i, i + 400).forEach(c => batch.update(doc(db, "productos", c.id), { mediosPago: c.mediosPago }));
        await batch.commit();
    }
}

async function cargarProductosParaConfig() {
    const snap = await getDocs(query(collection(db, "productos"), orderBy("nombre", "asc")));
    productosData = snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function loadConfigStore() {
    try {
        const snap = await getDoc(doc(db, "configuracion", "tienda"));
        if (snap.exists()) {
            const data = snap.data();
            
            // Delivery
            if (document.getElementById('conf-delivery-enabled'))
                document.getElementById('conf-delivery-enabled').checked = data.delivery?.habilitado || false;
            if (document.getElementById('conf-delivery-cost'))
                document.getElementById('conf-delivery-cost').value = data.delivery?.costo || 0;
            if (document.getElementById('conf-delivery-min'))
                document.getElementById('conf-delivery-min').value = data.delivery?.minimo || 0;
            
            // Pagos
            if (document.getElementById('conf-pay-mp'))
                document.getElementById('conf-pay-mp').checked = data.pagos?.mercadopago || false;
            if (document.getElementById('conf-pay-transfer'))
                document.getElementById('conf-pay-transfer').checked = data.pagos?.transferencia?.habilitado || false;
            if (document.getElementById('conf-pay-transfer-info'))
                document.getElementById('conf-pay-transfer-info').value = data.pagos?.transferencia?.info || "";
            if (document.getElementById('conf-pay-cash'))
                document.getElementById('conf-pay-cash').checked = data.pagos?.efectivo?.habilitado || false;
            if (document.getElementById('conf-pay-cash-info'))
                document.getElementById('conf-pay-cash-info').value = data.pagos?.efectivo?.info || "";
            try {
                await cargarProductosParaConfig();
                renderAsignacionPagos();
            } catch (e) { console.warn('No se pudo cargar la asignación de pagos:', e); }
            
            // Contacto
            if (document.getElementById('conf-contact-wa'))
                document.getElementById('conf-contact-wa').value = data.contacto?.whatsapp || "";
            if (document.getElementById('conf-contact-ig'))
                document.getElementById('conf-contact-ig').value = data.contacto?.instagram || "";
            if (document.getElementById('conf-wa-boton-activo'))
                document.getElementById('conf-wa-boton-activo').checked = data.contacto?.botonActivo !== false;
            if (document.getElementById('conf-wa-boton-texto'))
                document.getElementById('conf-wa-boton-texto').value = data.contacto?.botonTexto || "";
            if (document.getElementById('conf-wa-boton-mensaje'))
                document.getElementById('conf-wa-boton-mensaje').value = data.contacto?.botonMensaje || "";

            // Agenda
            if (document.getElementById('conf-agenda-min'))
                document.getElementById('conf-agenda-min').value = data.agenda?.minAnticipacion || 0;
            if (document.getElementById('conf-agenda-blocked'))
                document.getElementById('conf-agenda-blocked').value = (data.agenda?.fechasBloqueadas || []).join(", ");
            if (document.getElementById('conf-pedidos-max'))
                document.getElementById('conf-pedidos-max').value = data.agenda?.pedidosMaximosDia || 0;

            for (let i = 0; i <= 6; i++) {
                const el = document.getElementById(`conf-day-${i}`);
                if (el) el.checked = data.agenda?.diasSemana?.includes(i) ?? true;
            }

            // Info & Redes
            if (document.getElementById('conf-direccion'))
                document.getElementById('conf-direccion').value = data.info?.direccion || '';
            if (document.getElementById('conf-maps-url'))
                document.getElementById('conf-maps-url').value = data.info?.googleMapsUrl || '';
            if (document.getElementById('conf-whatsapp'))
                document.getElementById('conf-whatsapp').value = data.info?.whatsapp || '';

            const redes = data.redes || {};
            ['instagram', 'facebook', 'tiktok', 'twitter'].forEach(red => {
                const el = document.getElementById(`conf-red-${red}`);
                const urlEl = document.getElementById(`conf-red-${red}-url`);
                if (el) el.checked = redes[red]?.activo || false;
                if (urlEl) urlEl.value = redes[red]?.url || '';
            });
        }
    } catch (err) {
        console.error("Error loading config:", err);
    }
}

export async function guardarConfigStore() {
    const btn = event.currentTarget;
    const originalText = btn.innerText;
    btn.disabled = true;
    btn.innerText = "Guardando... ⏳";

    const diasSemana = [];
    for (let i = 0; i <= 6; i++) {
        if (document.getElementById(`conf-day-${i}`)?.checked) diasSemana.push(i);
    }

    const configData = {
        delivery: {
            habilitado: document.getElementById('conf-delivery-enabled').checked,
            costo: parseFloat(document.getElementById('conf-delivery-cost').value) || 0,
            minimo: parseFloat(document.getElementById('conf-delivery-min').value) || 0
        },
        pagos: {
            mercadopago: document.getElementById('conf-pay-mp').checked,
            transferencia: {
                habilitado: document.getElementById('conf-pay-transfer').checked,
                info: document.getElementById('conf-pay-transfer-info').value.trim()
            },
            efectivo: {
                habilitado: document.getElementById('conf-pay-cash').checked,
                info: document.getElementById('conf-pay-cash-info').value.trim()
            }
        },
        contacto: {
            whatsapp: document.getElementById('conf-contact-wa').value.trim(),
            instagram: document.getElementById('conf-contact-ig').value.trim(),
            botonActivo: document.getElementById('conf-wa-boton-activo')?.checked ?? true,
            botonTexto: document.getElementById('conf-wa-boton-texto')?.value.trim() || '',
            botonMensaje: document.getElementById('conf-wa-boton-mensaje')?.value.trim() || ''
        },
        agenda: {
            minAnticipacion: parseInt(document.getElementById('conf-agenda-min').value) || 0,
            fechasBloqueadas: document.getElementById('conf-agenda-blocked').value.split(',').map(s => s.trim()).filter(s => s !== ""),
            diasSemana: diasSemana,
            pedidosMaximosDia: parseInt(document.getElementById('conf-pedidos-max')?.value) || 0,
        },
        info: {
            direccion: document.getElementById('conf-direccion')?.value.trim() || '',
            googleMapsUrl: document.getElementById('conf-maps-url')?.value.trim() || '',
            whatsapp: document.getElementById('conf-whatsapp')?.value.trim() || '',
        },
        redes: {
            instagram: { activo: document.getElementById('conf-red-instagram')?.checked || false, url: document.getElementById('conf-red-instagram-url')?.value.trim() || '' },
            facebook:  { activo: document.getElementById('conf-red-facebook')?.checked  || false, url: document.getElementById('conf-red-facebook-url')?.value.trim()  || '' },
            tiktok:    { activo: document.getElementById('conf-red-tiktok')?.checked    || false, url: document.getElementById('conf-red-tiktok-url')?.value.trim()    || '' },
            twitter:   { activo: document.getElementById('conf-red-twitter')?.checked   || false, url: document.getElementById('conf-red-twitter-url')?.value.trim()   || '' },
        },
        actualizadoEn: serverTimestamp()
    };

    // Asignación de medios de pago a productos (se valida antes de guardar nada)
    const plan = planificarAsignacionPagos();
    if (plan.sinMedio.length > 0) {
        alert('Estos productos quedarían sin ningún medio de pago encendido:\n\n• ' + plan.sinMedio.slice(0, 15).join('\n• ') + (plan.sinMedio.length > 15 ? '\n• …' : '') + '\n\nAsignales al menos un medio (o encendé otro) y volvé a guardar.');
        btn.disabled = false;
        btn.innerText = originalText;
        return;
    }

    try {
        // merge: el doc también guarda flags que no están en este formulario
        // (mails.bienvenidaHabilitado, cupones, carritoAbandonado…): sin merge se borraban.
        await setDoc(doc(db, "configuracion", "tienda"), configData, { merge: true });
        if (plan.cambios.length > 0) {
            await aplicarAsignacionPagos(plan.cambios);
            await cargarProductosParaConfig();
            renderAsignacionPagos();
        }
        alert("¡Configuración guardada correctamente! ✅");
    } catch (err) {
        console.error("Error saving config:", err);
        alert("Error al guardar la configuración.");
    } finally {
        btn.disabled = false;
        btn.innerText = originalText;
    }
}
// ============================================
// STOCK MANAGEMENT
// ============================================

export async function registrarMovimientoStock(prodId, cantidad, tipo, motivo) {
    // tipo: 'entrada' (suma), 'salida_venta' (resta), 'ajuste' (set exacto)
    try {
        await addDoc(collection(db, "productos", prodId, "movimientos_stock"), {
            cantidad: cantidad,
            tipo: tipo,
            motivo: motivo,
            timestamp: serverTimestamp()
        });
    } catch (err) {
        console.error("Error al registrar movimiento de stock:", err);
    }
}

export async function ajustarStockRapido(id, nombre) {
    const p = productosData.find(item => item.id === id);
    if (!p) return;

    const sumaString = prompt(`¿Qué ajuste querés hacer en "${nombre}"?\nUsa números positivos para sumar (ej: 10) o negativos para restar (ej: -5).\nStock Actual: ${p.stock}`, "10");
    if (sumaString === null) return;
    
    const suma = parseInt(sumaString);
    if (isNaN(suma) || suma === 0) {
        alert("Ingresá un número válido distinto de 0.");
        return;
    }

    const nuevoStock = Math.max(0, (p.stock || 0) + suma);
    const tipo = suma > 0 ? 'entrada' : 'salida_ajuste';
    const motivo = suma > 0 ? 'Agregado rápido desde tabla' : 'Disminución rápida desde tabla';

    try {
        await updateDoc(doc(db, "productos", id), {
            stock: nuevoStock,
            actualizadoEn: serverTimestamp()
        });
        await registrarMovimientoStock(id, Math.abs(suma), tipo, motivo);
        alert(`Stock actualizado: ${nuevoStock} unidades.`);
        loadProductosTable();
    } catch (err) {
        console.error(err);
        alert("Error al actualizar stock.");
    }
}

export async function verHistorialStock(id, nombre) {
    const modal = document.getElementById('modal-stock-history');
    const list = document.getElementById('stock-history-list');
    const title = document.getElementById('stock-history-prod-name');
    
    modal.style.display = 'flex';
    title.innerText = nombre;
    list.innerHTML = '<div style="text-align:center; padding:20px; color:#aaa;">Cargando historial...</div>';

    try {
        const q = query(
            collection(db, "productos", id, "movimientos_stock"),
            orderBy("timestamp", "desc")
        );
        const snap = await getDocs(q);
        
        if (snap.empty) {
            list.innerHTML = '<div style="text-align:center; padding:20px; color:#aaa;">No hay movimientos registrados.</div>';
            return;
        }

        list.innerHTML = snap.docs.map(doc => {
            const m = doc.data();
            const fecha = m.timestamp?.toDate ? m.timestamp.toDate().toLocaleString('es-AR') : '—';
            const color = m.tipo === 'entrada' ? 'var(--success)' : (m.tipo === 'salida_venta' ? 'var(--error)' : 'var(--secondary)');
            const prefijo = m.tipo === 'entrada' ? '+' : (m.tipo === 'salida_venta' ? '-' : '=');
            
            return `
                <div style="background:#fdfcf7; padding:12px; border-radius:10px; border:1px solid var(--border); display:flex; justify-content:space-between; align-items:center;">
                    <div>
                        <div style="font-weight:700; font-size:0.8rem; color:${color}; text-transform:uppercase;">${m.tipo.replace('_', ' ')}</div>
                        <div style="font-size:0.75rem; color:var(--text-muted);">${m.motivo || 'Sin motivo'}</div>
                        <div style="font-size:0.65rem; color:#aaa; margin-top:4px;">${fecha}</div>
                    </div>
                    <div style="font-weight:800; font-size:1.1rem; color:${color};">
                        ${prefijo}${m.cantidad}
                    </div>
                </div>
            `;
        }).join('');

    } catch (err) {
        console.error("Error fetching stock history:", err);
        list.innerHTML = '<div style="text-align:center; padding:20px; color:var(--error);">Error al cargar el historial.</div>';
    }
}

// ============================================
// CALENDAR LOGIC
// ============================================

let currentCalendarDate = new Date();

export async function mostrarCalendarioPedidos() {
    const modal = document.getElementById('modal-calendario-pedidos');
    modal.style.display = 'flex';
    renderCalendar();
}

export async function renderCalendar() {
    const grid = document.getElementById('calendar-grid-container');
    const nav = document.getElementById('calendar-header-nav');
    
    // Header navigation
    const monthNames = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    nav.innerHTML = `
        <button onclick="window.tiendaAdmin.changeMonth(-1)" style="background:none; border:none; cursor:pointer; font-size:1.2rem;">◀️</button>
        <span style="font-weight:800; font-size:1.1rem; min-width:150px; text-align:center;">${monthNames[currentCalendarDate.getMonth()]} ${currentCalendarDate.getFullYear()}</span>
        <button onclick="window.tiendaAdmin.changeMonth(1)" style="background:none; border:none; cursor:pointer; font-size:1.2rem;">▶️</button>
    `;

    // Fetch all relevant orders
    const q = query(collection(db, "ordenes"), orderBy("timestamp", "desc"));
    const snap = await getDocs(q);
    const orders = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Clear previous days (keep headers)
    const headers = Array.from(grid.children).slice(0, 7);
    grid.innerHTML = '';
    headers.forEach(h => grid.appendChild(h));

    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();
    const firstDay = new Date(year, month, 1).getDay(); // 0 is Sunday
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Padding for first week
    for (let i = 0; i < firstDay; i++) {
        const empty = document.createElement('div');
        empty.style.background = "#fafafa";
        empty.style.height = "120px";
        empty.style.border = "1px solid #eee";
        grid.appendChild(empty);
    }

    // Days
    for (let d = 1; d <= daysInMonth; d++) {
        const dayBox = document.createElement('div');
        dayBox.style.cssText = "background:white; min-height:120px; border:1px solid #eee; padding:5px; position:relative; overflow-y:auto;";
        dayBox.innerHTML = `<span style="font-weight:800; font-size:0.75rem; color:#ccc;">${d}</span>`;
        
        // Find orders for this day
        // Flatpickr format "l d/m/Y" -> e.g. "Sábado 20/04/2026"
        const dayStr = d.toString().padStart(2, '0');
        const monthStr = (month + 1).toString().padStart(2, '0');
        const targetDatePart = `${dayStr}/${monthStr}/${year}`;

        const dailyOrders = orders.filter(o => o.horario && o.horario.includes(targetDatePart));

        dailyOrders.forEach(o => {
            const item = document.createElement('div');
            item.style.cssText = `font-size: 10px; margin-top:2px; padding:3px 6px; border-radius:4px; background:${getOrderStatusBg(o.estado)}; color:${getOrderStatusColor(o.estado)}; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; cursor:pointer;`;
            item.innerText = `${o.cliente.nombre.split(' ')[0]}: #${o.id.substring(0,4)}`;
            item.title = `${o.cliente.nombre} - ${o.horario}`;
            item.onclick = (e) => {
                e.stopPropagation();
                window.tiendaAdmin.verDetalleOrden(o.id);
            };
            dayBox.appendChild(item);
        });

        grid.appendChild(dayBox);
    }
}

function getOrderStatusBg(status) {
    const bgs = {
        'pendiente_pago': '#fff2f0',
        'pagado': '#f6ffed',
        'en_preparacion': '#e6f7ff',
        'listo': '#f9f0ff',
        'entregado': '#fafafa',
        'cancelado': '#fdf5f5',
        'pendiente_devolucion': '#fffdf0'
    };
    return bgs[status] || '#f5f5f5';
}

function getOrderStatusColor(status) {
    const colors = {
        'pendiente_pago': '#ff4d4f',
        'pagado': '#52c41a',
        'en_preparacion': '#1890ff',
        'listo': '#722ed1',
        'entregado': '#999',
        'cancelado': '#a33',
        'pendiente_devolucion': '#7a5000'
    };
    return colors[status] || '#666';
}

export function changeMonth(delta) {
    currentCalendarDate.setMonth(currentCalendarDate.getMonth() + delta);
    renderCalendar();
}

// ============================================
// VARIANTS MANAGEMENT
// ============================================

export function toggleVariantesSection(checked) {
    document.getElementById('variantes-editor').style.display = checked ? 'block' : 'none';
    document.getElementById('stock-global-group').style.display = checked ? 'none' : 'block';
    document.getElementById('stock-variantes-group').style.display = checked ? 'block' : 'none';
    if (checked && (!window._variantesAtributos || window._variantesAtributos.length === 0)) {
        window._variantesAtributos = [];
        window._variantesData = {};
        addAtributo();
    }
}

// ============================================
// COMBO MANAGEMENT
// ============================================

export function toggleComboSection(checked) {
    document.getElementById('combo-editor').style.display = checked ? 'block' : 'none';
    // Ocultar campos de stock propio cuando es combo
    document.getElementById('stock-global-group').style.display = checked ? 'none' : 'block';
    document.getElementById('prod-aviso-stock').closest('.input-group').style.display = checked ? 'none' : 'block';
    // Deshabilitar variantes si es combo
    const varCheck = document.getElementById('prod-tiene-variantes');
    if (checked) {
        varCheck.checked = false;
        toggleVariantesSection(false);
        varCheck.disabled = true;
    } else {
        varCheck.disabled = false;
    }
    if (checked && document.getElementById('combo-componentes-list').children.length === 0) {
        agregarComponenteCombo();
        agregarComponenteCombo();
    }
}

export function agregarComponenteCombo() {
    const list = document.getElementById('combo-componentes-list');
    const idx = list.children.length;
    const opts = productosData.map(p => `<option value="${p.id}">${p.nombre}</option>`).join('');
    const row = document.createElement('div');
    row.style.cssText = 'display:flex; gap:8px; align-items:center;';
    row.innerHTML = `
        <select class="combo-comp-select" style="flex:1; padding:8px 12px; border:1px solid var(--border); border-radius:10px; font-size:0.85rem;">
            <option value="">— Seleccioná un producto —</option>
            ${opts}
        </select>
        <button type="button" onclick="this.parentElement.remove()" style="background:#fee2e2; color:#dc2626; border:none; border-radius:8px; padding:6px 10px; cursor:pointer; font-size:0.85rem;">✕</button>
    `;
    list.appendChild(row);
}

function getComboComponentIds() {
    return Array.from(document.querySelectorAll('.combo-comp-select'))
        .map(s => s.value)
        .filter(v => v !== '');
}

function renderComboComponentes(ids) {
    const list = document.getElementById('combo-componentes-list');
    list.innerHTML = '';
    ids.forEach(id => {
        const opts = productosData.map(p => `<option value="${p.id}" ${p.id === id ? 'selected' : ''}>${p.nombre}</option>`).join('');
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; gap:8px; align-items:center;';
        row.innerHTML = `
            <select class="combo-comp-select" style="flex:1; padding:8px 12px; border:1px solid var(--border); border-radius:10px; font-size:0.85rem;">
                <option value="">— Seleccioná un producto —</option>
                ${opts}
            </select>
            <button type="button" onclick="this.parentElement.remove()" style="background:#fee2e2; color:#dc2626; border:none; border-radius:8px; padding:6px 10px; cursor:pointer; font-size:0.85rem;">✕</button>
        `;
        list.appendChild(row);
    });
}

export function addAtributo() {
    if (!window._variantesAtributos) window._variantesAtributos = [];
    window._variantesAtributos.push({ nombre: '', opciones: [] });
    renderAtributosList();
}

export function removeAtributo(index) {
    window._variantesAtributos.splice(index, 1);
    renderAtributosList();
    if (window._variantesAtributos.length === 0) {
        document.getElementById('combinaciones-section').style.display = 'none';
    }
}

export function renderAtributosList() {
    const container = document.getElementById('atributos-list');
    container.innerHTML = (window._variantesAtributos || []).map((attr, index) => `
        <div style="background:white; padding:15px; border-radius:12px; border:1px solid #eee; display:flex; gap:10px; align-items:flex-start;">
            <div style="flex:1; display:flex; flex-direction:column; gap:8px;">
                <input type="text" placeholder="Nombre del atributo (ej: Color, Talle)"
                    value="${attr.nombre}"
                    onchange="window.tiendaAdmin.updateAtributoNombre(${index}, this.value)"
                    style="border:1px solid #eee; border-radius:8px; padding:8px 12px; font-size:0.85rem; font-family:inherit;">
                <input type="text" placeholder="Opciones separadas por coma (ej: Rojo, Azul, Verde)"
                    value="${attr.opciones.join(', ')}"
                    onchange="window.tiendaAdmin.updateAtributoOpciones(${index}, this.value)"
                    style="border:1px solid #eee; border-radius:8px; padding:8px 12px; font-size:0.85rem; font-family:inherit;">
            </div>
            <div style="display:flex; flex-direction:column; gap:5px;">
                <button type="button" onclick="window.tiendaAdmin.generarCombinaciones()"
                    style="background:var(--primary); color:white; border:none; border-radius:8px; padding:8px 12px; font-size:0.75rem; font-weight:700; cursor:pointer; white-space:nowrap;">
                    ✓ Generar
                </button>
                <button type="button" onclick="window.tiendaAdmin.removeAtributo(${index})"
                    style="background:#ffebeb; color:var(--error); border:none; border-radius:8px; padding:8px 12px; font-size:0.75rem; font-weight:700; cursor:pointer;">
                    × Quitar
                </button>
            </div>
        </div>
    `).join('');
}

export function updateAtributoNombre(index, value) {
    if (!window._variantesAtributos) return;
    window._variantesAtributos[index].nombre = value.trim();
}

export function updateAtributoOpciones(index, value) {
    if (!window._variantesAtributos) return;
    window._variantesAtributos[index].opciones = value.split(',').map(s => s.trim()).filter(s => s);
}

export function generarCombinaciones() {
    const atributos = window._variantesAtributos || [];
    if (atributos.length === 0 || atributos.some(a => !a.nombre || a.opciones.length === 0)) {
        alert("Completá el nombre y al menos una opción por atributo antes de generar.");
        return;
    }

    // Generate all combinations (cartesian product)
    const existingData = window._variantesData || {};
    const combos = atributos.reduce((acc, attr) => {
        if (acc.length === 0) return attr.opciones.map(o => [o]);
        return acc.flatMap(combo => attr.opciones.map(o => [...combo, o]));
    }, []);

    window._combosKeys = combos.map(c => c.join('|'));
    renderCombinacionesTable(existingData);
    document.getElementById('combinaciones-section').style.display = 'block';
}

export function renderCombinacionesTable(existingData) {
    const atributos = window._variantesAtributos || [];
    if (atributos.length === 0) return;

    const combos = atributos.reduce((acc, attr) => {
        if (acc.length === 0) return attr.opciones.map(o => [o]);
        return acc.flatMap(combo => attr.opciones.map(o => [...combo, o]));
    }, []);

    const tbody = document.getElementById('combinaciones-tbody');
    if (!tbody) return;

    // Merge existingData into _variantesData so images are preserved
    if (existingData) {
        if (!window._variantesData) window._variantesData = {};
        Object.entries(existingData).forEach(([k, v]) => {
            if (!window._variantesData[k]) window._variantesData[k] = { ...v };
            else if (v.imagenUrl && !window._variantesData[k].imagenUrl) {
                window._variantesData[k].imagenUrl = v.imagenUrl;
            }
        });
    }

    tbody.innerHTML = combos.map(combo => {
        const key = combo.join('|');
        const safeKey = key.replace(/\|/g, '_').replace(/[^a-zA-Z0-9_\-]/g, '');
        const label = atributos.map((a, i) => `${a.nombre}: ${combo[i]}`).join(' / ');
        const existing = window._variantesData?.[key] || existingData?.[key] || {};
        const stockVal = existing.stock !== undefined ? existing.stock : '';
        const precioVal = existing.precio !== null && existing.precio !== undefined ? existing.precio : '';
        const imgUrl = existing.imagenUrl || '';
        const imgCell = imgUrl
            ? `<img src="${imgUrl}" style="width:40px;height:40px;object-fit:cover;border-radius:6px;cursor:pointer;display:block;"
                    onclick="document.getElementById('var-img-${safeKey}').click()" title="Cambiar foto">`
            : `<button type="button" onclick="document.getElementById('var-img-${safeKey}').click()"
                    style="background:#f0f4ff;border:1px dashed #aaa;border-radius:8px;padding:5px 8px;font-size:0.72rem;cursor:pointer;color:#666;white-space:nowrap;">+foto</button>`;
        return `
            <tr style="border-bottom:1px solid #f0f0f0;">
                <td style="padding:10px 12px; font-weight:600; color:var(--secondary); font-size:0.82rem;">${label}</td>
                <td style="padding:10px 12px; text-align:center;">
                    <div style="display:flex; align-items:center; justify-content:center; gap:6px;">
                        <input type="number" min="0" value="${stockVal}" placeholder="0"
                            data-variant-key="${key}" data-field="stock"
                            ${existing.stockIlimitado ? 'disabled' : ''}
                            style="width:60px; border:1px solid #eee; border-radius:8px; padding:6px; text-align:center; font-size:0.85rem; opacity:${existing.stockIlimitado ? '0.35' : '1'};">
                        <label title="Stock ilimitado" style="cursor:pointer; display:flex; align-items:center; gap:2px; font-size:14px; font-weight:700; color:#aaa; user-select:none;">
                            <input type="checkbox" data-variant-key="${key}" data-field="stockIlimitado"
                                ${existing.stockIlimitado ? 'checked' : ''}
                                style="accent-color:var(--secondary); width:14px; height:14px; cursor:pointer;"
                                onchange="(function(cb){ const row = cb.closest('tr'); const si = row.querySelector('input[data-field=stock]'); si.disabled = cb.checked; si.style.opacity = cb.checked ? '0.35' : '1'; })(this)">
                            ∞
                        </label>
                    </div>
                </td>
                <td style="padding:10px 12px; text-align:center;">
                    <input type="number" min="0" value="${precioVal}" placeholder="Base"
                        data-variant-key="${key}" data-field="precio"
                        style="width:100px; border:1px solid #eee; border-radius:8px; padding:6px; text-align:center; font-size:0.85rem;">
                </td>
                <td style="padding:10px 12px; text-align:center;">
                    <input type="file" id="var-img-${safeKey}" accept="image/*" style="display:none;"
                        data-variant-key="${key}"
                        onchange="window.tiendaAdmin.handleVariantImageUpload(this, '${key}')">
                    ${imgCell}
                </td>
            </tr>
        `;
    }).join('');
}

export function collectVariantesData() {
    const result = {};
    document.querySelectorAll('#combinaciones-tbody input[data-variant-key]').forEach(input => {
        const key = input.dataset.variantKey;
        const field = input.dataset.field;
        if (!field) return; // skip file inputs
        if (!result[key]) {
            // Preserve imagenUrl from _variantesData
            const saved = window._variantesData?.[key] || {};
            result[key] = { stock: 0, stockIlimitado: false, precio: null, imagenUrl: saved.imagenUrl || null };
        }
        if (field === 'stock') {
            result[key].stock = parseInt(input.value) || 0;
        } else if (field === 'precio') {
            result[key].precio = input.value.trim() !== '' ? parseFloat(input.value) : null;
        } else if (field === 'stockIlimitado') {
            result[key].stockIlimitado = input.checked;
        }
    });
    return result;
}

export function handleVariantImageUpload(input, variantKey) {
    const file = input.files[0];
    if (!file) return;
    input.value = '';

    openCropModal(file, async (blob) => {
        try {
            const safeName = variantKey.replace(/\|/g, '_').replace(/[^a-zA-Z0-9_\-]/g, '');
            const fileName = `productos/variantes/${Date.now()}_${safeName}.jpg`;
            const storageRef = ref(storage, fileName);
            await uploadBytes(storageRef, blob);
            const url = await getDownloadURL(storageRef);

            // Store in _variantesData
            if (!window._variantesData) window._variantesData = {};
            if (!window._variantesData[variantKey]) window._variantesData[variantKey] = { stock: 0, precio: null };
            window._variantesData[variantKey].imagenUrl = url;

            // Update the cell preview: find by data-variant-key on the file input
            const fileInput = document.querySelector(`#combinaciones-tbody input[type="file"][data-variant-key="${variantKey}"]`);
            if (fileInput) {
                const cell = fileInput.parentElement;
                // Keep the file input, replace preview
                const oldBtn = cell.querySelector('button');
                const oldImg = cell.querySelector('img');
                if (oldBtn) oldBtn.remove();
                if (oldImg) oldImg.remove();
                const newImg = document.createElement('img');
                newImg.src = url;
                newImg.style.cssText = 'width:40px;height:40px;object-fit:cover;border-radius:6px;cursor:pointer;display:block;';
                newImg.title = 'Cambiar foto';
                newImg.onclick = () => fileInput.click();
                cell.appendChild(newImg);
            }
        } catch (err) {
            console.error(err);
            alert('Error al subir la foto de la variante');
        }
    });
}

// Modal de stock + historial por variante (desde la tabla de productos)
export async function verStockVariantesProd(id, nombre) {
    const p = productosData.find(item => item.id === id);
    if (!p || !p.tieneVariantes) return;

    // Fetch historial
    const histSnap = await getDocs(query(
        collection(db, "productos", id, "movimientos_stock"),
        orderBy("timestamp", "desc")
    ));
    const movimientos = histSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    const atributos = p.atributosVariantes || [];
    const variantes = p.variantes || {};

    // Build combinations rows
    const combos = atributos.reduce((acc, attr) => {
        if (acc.length === 0) return attr.opciones.map(o => [o]);
        return acc.flatMap(combo => attr.opciones.map(o => [...combo, o]));
    }, []);

    const stockRows = combos.map(combo => {
        const key = combo.join('|');
        const label = atributos.map((a, i) => `${a.nombre}: ${combo[i]}`).join(' / ');
        const stock = variantes[key]?.stock ?? 0;
        const precio = variantes[key]?.precio;
        const stockColor = stock === 0 ? 'var(--error)' : stock <= 3 ? 'orange' : 'var(--success)';
        return `
            <tr style="border-bottom:1px solid #f9f9f9;">
                <td style="padding:10px 12px; font-weight:600; font-size:0.85rem;">${label}</td>
                <td style="padding:10px 12px; text-align:center; font-weight:800; color:${stockColor};">${stock}</td>
                <td style="padding:10px 12px; text-align:center; color:#999; font-size:0.8rem;">${precio != null ? '$' + precio.toLocaleString('es-AR') : '<span style="color:#ccc">Base</span>'}</td>
            </tr>
        `;
    }).join('');

    // Build history rows
    const histRows = movimientos.length === 0
        ? '<div style="text-align:center; padding:20px; color:#aaa; font-size:0.85rem;">Sin movimientos registrados.</div>'
        : movimientos.map(m => {
            const fecha = m.timestamp?.toDate ? m.timestamp.toDate().toLocaleString('es-AR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : '—';
            const color = m.tipo === 'entrada' ? 'var(--success)' : m.tipo === 'salida_venta' ? 'var(--error)' : 'var(--secondary)';
            const prefijo = m.tipo === 'entrada' ? '+' : (m.tipo?.startsWith('salida') ? '-' : '=');
            // Extract variant key from motivo if present
            const varMatch = m.motivo?.match(/Variante: (.+?)(?:\)|$)/);
            const varTag = varMatch ? `<span style="background:#f0f4ff; color:#666; border-radius:4px; padding:1px 6px; font-size:0.7rem; margin-left:4px;">${varMatch[1]}</span>` : '';
            return `
                <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 12px; border-bottom:1px solid #f5f5f5; font-size:0.8rem;">
                    <div>
                        <span style="font-weight:700; color:${color}; text-transform:uppercase; font-size:0.7rem;">${(m.tipo || '').replace('_', ' ')}</span>${varTag}
                        <div style="color:#999; margin-top:2px;">${m.motivo || ''}</div>
                        <div style="color:#ccc; font-size:0.7rem;">${fecha}</div>
                    </div>
                    <div style="font-weight:800; font-size:1rem; color:${color}; white-space:nowrap;">${prefijo}${m.cantidad}</div>
                </div>
            `;
        }).join('');

    const modalHtml = `
        <div id="modal-variantes-stock" style="display:flex; align-items:center; justify-content:center; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:12000; padding:20px;">
            <div class="card" style="width:100%; max-width:580px; max-height:90vh; overflow-y:auto; padding:30px; position:relative;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
                    <h3 style="margin:0; font-size:1.2rem;">📊 Stock por variante</h3>
                    <button onclick="document.getElementById('modal-variantes-stock').remove()" style="background:none; border:none; font-size:1.4rem; cursor:pointer; color:#999; line-height:1;">×</button>
                </div>
                <p style="color:#666; font-size:0.85rem; margin:0 0 15px; font-weight:600;">${nombre}</p>

                <table style="width:100%; border-collapse:collapse; margin-bottom:25px; font-size:0.85rem;">
                    <thead>
                        <tr style="background:#fdfcf7;">
                            <th style="padding:10px 12px; text-align:left; font-size:0.75rem; color:#999; font-weight:700; text-transform:uppercase;">Variante</th>
                            <th style="padding:10px 12px; text-align:center; font-size:0.75rem; color:#999; font-weight:700; text-transform:uppercase;">Stock</th>
                            <th style="padding:10px 12px; text-align:center; font-size:0.75rem; color:#999; font-weight:700; text-transform:uppercase;">Precio</th>
                        </tr>
                    </thead>
                    <tbody>${stockRows}</tbody>
                </table>

                <p style="font-weight:700; font-size:0.85rem; margin:0 0 10px; color:var(--secondary);">Historial de movimientos</p>
                <div style="background:#fdfcf7; border-radius:12px; border:1px solid #eee; max-height:250px; overflow-y:auto;">
                    ${histRows}
                </div>

                <button onclick="document.getElementById('modal-variantes-stock').remove()" class="btn-primary" style="width:100%; margin-top:20px;">Cerrar</button>
            </div>
        </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);
}

// Tab switching for product form
export function switchProductTab(tabName, btn) {
    document.querySelectorAll('.prod-tab-pane').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.prod-tab-btn').forEach(b => b.classList.remove('active'));
    document.getElementById(`tab-${tabName}`)?.classList.add('active');
    if (btn) btn.classList.add('active');

    // Renderizar picker al entrar al tab de relacionados (lazy)
    if (tabName === 'relacionados') {
        renderRelacionadosPicker(window._productosRelacionados || []);
    }
}

// ── Relacionados ──────────────────────────────────────────────────────────────

export function renderRelacionadosPicker(selectedIds) {
    const picker  = document.getElementById('relacionados-picker');
    const counter = document.getElementById('relacionados-count');
    if (!picker) return;

    const currentId = document.getElementById('prod-id').value;
    const available = productosData.filter(p => p.id !== currentId && p.activo !== false);

    if (counter) counter.innerText = `${selectedIds.length} / 3 seleccionados`;

    if (available.length === 0) {
        picker.innerHTML = `<p style="color:#aaa; font-style:italic; font-size:0.85rem; grid-column:1/-1;">No hay otros productos disponibles.</p>`;
        return;
    }

    picker.innerHTML = available.map(p => {
        const sel = selectedIds.includes(p.id);
        return `
        <div onclick="window.tiendaAdmin.toggleRelacionado('${p.id}')"
             style="cursor:pointer; border-radius:12px; border:2px solid ${sel ? 'var(--primary)' : 'var(--border)'};
                    background:${sel ? 'var(--primary-light)' : 'white'}; overflow:hidden; position:relative; transition:border-color 0.15s, background 0.15s;">
            ${sel ? `<div style="position:absolute; top:6px; right:6px; background:var(--primary); color:white; width:20px; height:20px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:11px; font-weight:800; z-index:2; pointer-events:none;">✓</div>` : ''}
            <img src="${p.imagenUrl || 'https://placehold.co/120x120/fdfcf7/ccc?text=📦'}"
                 style="width:100%; aspect-ratio:1/1; object-fit:cover; display:block;">
            <div style="padding:8px 10px;">
                <p style="margin:0; font-size:0.73rem; font-weight:700; color:var(--secondary); line-height:1.2; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical;">${p.nombre}</p>
                <p style="margin:3px 0 0; font-size:0.7rem; color:var(--primary); font-weight:700;">$${p.precio.toLocaleString('es-AR')}</p>
            </div>
        </div>`;
    }).join('');
}

export function toggleRelacionado(id) {
    if (!window._productosRelacionados) window._productosRelacionados = [];
    const idx = window._productosRelacionados.indexOf(id);
    if (idx > -1) {
        window._productosRelacionados.splice(idx, 1);
    } else {
        if (window._productosRelacionados.length >= 3) {
            alert('Podés elegir hasta 3 productos relacionados.');
            return;
        }
        window._productosRelacionados.push(id);
    }
    renderRelacionadosPicker(window._productosRelacionados);
}

export function toggleMasInfoSection(checked) {
    const section = document.getElementById('masinfo-config-section');
    if (section) section.style.display = checked ? 'block' : 'none';
}

export function toggleAgendaSection(checked) {
    const section = document.getElementById('agenda-config-section');
    if (section) section.style.display = checked ? 'flex' : 'none';
}

// Maneja exclusión mutua entre las tres opciones de parametría
export function onParametriaChange(tipo, checked) {
    if (checked) {
        // Desmarcar las otras dos y ocultar sus secciones
        const others = { agenda: ['prod-retiro-inmediato', 'prod-tiempo-minimo'], retiro: ['prod-requiere-agenda', 'prod-tiempo-minimo'], tiempoMinimo: ['prod-requiere-agenda', 'prod-retiro-inmediato'] };
        const secciones = { 'prod-requiere-agenda': 'agenda-config-section', 'prod-retiro-inmediato': 'retiro-config-section', 'prod-tiempo-minimo': 'tiempo-minimo-config-section' };
        (others[tipo] || []).forEach(id => {
            const el = document.getElementById(id);
            if (el) el.checked = false;
            const secId = secciones[id];
            if (secId) { const sec = document.getElementById(secId); if (sec) sec.style.display = 'none'; }
        });
    }
    // Mostrar/ocultar la sección del tipo activado
    if (tipo === 'agenda') {
        const section = document.getElementById('agenda-config-section');
        if (section) section.style.display = checked ? 'flex' : 'none';
    } else if (tipo === 'retiro') {
        const section = document.getElementById('retiro-config-section');
        if (section) section.style.display = checked ? 'block' : 'none';
    } else if (tipo === 'tiempoMinimo') {
        const section = document.getElementById('tiempo-minimo-config-section');
        if (section) section.style.display = checked ? 'block' : 'none';
    }
}

// Botón del formulario: muestra stock actual de la variante que se está editando
export function verStockVariantesForm() {
    const id = document.getElementById('prod-id').value;
    const nombre = document.getElementById('prod-nombre').value || 'Producto';
    if (id) {
        verStockVariantesProd(id, nombre);
    } else {
        alert('Guardá el producto primero para ver el historial de stock.');
    }
}

// ─── CLARUS HUB — estado de sincronización en tabla de órdenes ───────────────

const CLARUS_REENVIAR_URL = 'https://us-central1-corcega-loyalty-club.cloudfunctions.net/reenviarAClarusHub';

function _clarusStatusBadge(orden) {
    const status = orden.clarusStatus;
    // Una orden es candidata si alguna vez estuvo pagada (estado actual o en historial)
    const fuePagado = orden.estado === 'pagado' ||
        (orden.historial || []).some(h => h.estado === 'pagado');

    // "Enviado OK" solo si ClarusHub confirmó el envío (clarusEnviadoEn). Las "synced" sin esa fecha
    // son de antes de dic 2026, cuando se marcaba Enviado aunque no llegara: se tratan como error.
    if (status === 'synced' && orden.clarusEnviadoEn) {
        return `<span class="ord-cl ord-cl-ok">✓ Enviado</span>`;
    }
    if (status === 'reversed') {
        return `<span class="ord-cl ord-cl-gris">↩ Revertido</span>`;
    }
    if (status === 'pending') {
        return `<span class="ord-cl ord-cl-warn">⏳ Enviando…</span>`;
    }
    if (!fuePagado) {
        return `<span class="ord-cl ord-cl-gris" aria-label="No corresponde">—</span>`;
    }
    // failed, reversal_failed, synced sin confirmar, o sin campo (históricas que nunca se enviaron)
    const esError = status === 'failed' || status === 'reversal_failed' || status === 'synced';
    const label = status === 'reversal_failed' ? '✗ Error al revertir' : esError ? '✗ Error' : 'No enviado';
    const motivo = status === 'synced' ? 'No hay confirmación de ClarusHub: reenviala' : (orden.clarusError || '');
    return `
        <span class="ord-cl">
            <span class="${esError ? 'ord-cl-err' : 'ord-cl-gris'}" title="${_esc(motivo)}">${label}</span>
            <button type="button" class="ord-cl-reenviar" onclick="window.tiendaAdmin.reenviarOrdenAClarus('${orden.id}')">Reenviar</button>
        </span>`;
}

export async function reenviarOrdenAClarus(orderId) {
    const token = await auth.currentUser?.getIdToken();
    if (!token) { alert('No autenticado'); return; }

    // Feedback inmediato: el badge cambia a "Enviando…" via Firestore listener (onSnapshot ya lo actualiza)
    try {
        const resp = await fetch(CLARUS_REENVIAR_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ orderId }),
        });
        const result = await resp.json();
        if (!resp.ok) throw new Error(result.error || 'Error al reenviar');
        // El onSnapshot de la tabla va a reflejar el nuevo clarusStatus automáticamente
    } catch (e) {
        alert('Error al reenviar a ClarusHub: ' + e.message);
    }
}

// ─── CLARUS HUB — configuración de integración ────────────────────────────────

const CLARUS_PROXY_URL = 'https://us-central1-corcega-loyalty-club.cloudfunctions.net/getClarusConfigProxy';

let _clarusConfig = null; // { accounts, categories }
let _corcegaCategorias = []; // docs de la colección categorias

function _setClarusStatus(msg, isError = false) {
    const el = document.getElementById('clarus-status-banner');
    if (!el) return;
    el.style.display = msg ? 'block' : 'none';
    el.style.cssText = `display:${msg ? 'block' : 'none'}; padding:12px 18px; border-radius:10px; margin-bottom:20px; font-size:0.87rem;
        background:${isError ? '#ffeaea' : '#eafff1'}; border:1px solid ${isError ? '#f5c6cb' : '#b2dfdb'}; color:${isError ? '#c0392b' : '#1b7a50'};`;
    el.textContent = msg;
}

function _populateClarusAccountSelects(accounts) {
    const methods = ['mercadopago', 'transferencia', 'efectivo'];
    methods.forEach(m => {
        const sel = document.getElementById(`clarus-account-${m}`);
        if (!sel) return;
        const current = sel.value;
        sel.innerHTML = '<option value="">— sin asignar —</option>';
        accounts.forEach(a => {
            const opt = document.createElement('option');
            opt.value = a.id;
            opt.textContent = `${a.name} (${a.type})`;
            if (a.id === current) opt.selected = true;
            sel.appendChild(opt);
        });
    });
}

// Subcategorías (nivel 2) del grupo "Tienda Online" de ClarusHub. Si el grupo no existe, todas las de nivel 2.
// Una categoría ya guardada que esté fuera del grupo se sigue mostrando, para no perderla al guardar.
function _clarusTiendaCats(clarusCategories, savedIds = []) {
    const norm = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '').toLowerCase();
    const grupo = clarusCategories.find(c => c.level === 1 && norm(c.name) === 'tiendaonline');
    const leafCats = clarusCategories.filter(c => c.level === 2);
    if (!grupo) return leafCats;
    return leafCats.filter(c => c.parentId === grupo.id || savedIds.includes(c.id));
}

function _buildClarusCategoryRows(corcegaCats, clarusCategories, savedMappings) {
    const container = document.getElementById('clarus-category-rows');
    if (!container) return;

    const leafCats = _clarusTiendaCats(clarusCategories, Object.values(savedMappings));

    if (!corcegaCats.length) {
        container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">No hay categorías en Corcega.</p>';
        return;
    }

    container.innerHTML = corcegaCats.map(cat => `
        <div class="input-group">
            <label style="text-transform:capitalize;">🏷️ ${cat.id}</label>
            <select id="clarus-cat-${cat.id}" data-corcega-cat="${cat.id}">
                <option value="">— sin asignar —</option>
                ${leafCats.map(c => `<option value="${c.id}" ${savedMappings[cat.id] === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
            </select>
        </div>
    `).join('');
}

// Categoría de ClarusHub para ítems sin categoría o sin mapear (ej. "A reasignar")
function _populateClarusFallbackSelect(clarusCategories, savedId) {
    const sel = document.getElementById('clarus-category-fallback');
    if (!sel) return;
    const leafCats = _clarusTiendaCats(clarusCategories, [savedId]);
    sel.innerHTML = '<option value="">— sin asignar (la orden da error) —</option>' +
        leafCats.map(c => `<option value="${c.id}" ${savedId === c.id ? 'selected' : ''}>${c.name}</option>`).join('');
}

export async function loadClarusConfig() {
    const statusEl = document.getElementById('clarus-load-status');
    if (statusEl) statusEl.textContent = 'Cargando…';
    _setClarusStatus('');

    try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) throw new Error('No autenticado');

        const [clarusResp, corcegaSnap] = await Promise.all([
            fetch(CLARUS_PROXY_URL, { headers: { Authorization: `Bearer ${token}` } }),
            getDocs(collection(db, 'categorias')),
        ]);

        if (!clarusResp.ok) throw new Error(`Error ${clarusResp.status} al consultar ClarusHub`);

        _clarusConfig = await clarusResp.json();
        _corcegaCategorias = corcegaSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Cargar mapeo guardado
        const integSnap = await getDoc(doc(db, 'configuracion', 'clarus-integration'));
        const saved = integSnap.data() || {};
        const savedPagos = saved.pagos || {};
        const savedCats = saved.categorias || {};

        _populateClarusAccountSelects(_clarusConfig.accounts);

        // Pre-seleccionar cuentas guardadas
        ['mercadopago', 'transferencia', 'efectivo'].forEach(m => {
            const sel = document.getElementById(`clarus-account-${m}`);
            if (sel && savedPagos[m]?.clarusAccountId) sel.value = savedPagos[m].clarusAccountId;
        });

        _buildClarusCategoryRows(_corcegaCategorias, _clarusConfig.categories, savedCats);
        _populateClarusFallbackSelect(_clarusConfig.categories, saved.categoriaFallback || '');

        if (statusEl) statusEl.textContent = `✓ ${_clarusConfig.accounts.length} cuentas, ${_clarusConfig.categories.length} categorías cargadas`;
        _setClarusStatus('Datos de ClarusHub cargados correctamente.');
    } catch (err) {
        console.error('loadClarusConfig:', err);
        if (statusEl) statusEl.textContent = '✗ Error al cargar';
        _setClarusStatus('Error al cargar datos de ClarusHub: ' + err.message, true);
    }
}

export async function guardarClarusConfig() {
    _setClarusStatus('');
    if (!_clarusConfig) {
        _setClarusStatus('Primero tocá "Cargar cuentas y categorías de ClarusHub": si no, se guardaría todo vacío.', true);
        return;
    }
    try {
        const pagos = {};
        ['mercadopago', 'transferencia', 'efectivo'].forEach(m => {
            const sel = document.getElementById(`clarus-account-${m}`);
            pagos[m] = { clarusAccountId: sel?.value || '' };
        });

        // Guardar en configuracion/clarus-integration
        const fallbackSel = document.getElementById('clarus-category-fallback');
        const integracion = { pagos };
        // Solo si se cargaron las categorías: si no, el select está vacío y borraría la guardada
        if (fallbackSel) integracion.categoriaFallback = fallbackSel.value || '';
        await setDoc(doc(db, 'configuracion', 'clarus-integration'), integracion, { merge: true });

        // Guardar clarusCategoryId en cada doc de categorias (merge para no perder otros campos)
        const catSelects = document.querySelectorAll('[data-corcega-cat]');
        const catPromises = [];
        const catMapping = {};
        catSelects.forEach(sel => {
            const catId = sel.dataset.corcegaCat;
            const clarusCategoryId = sel.value || '';
            catMapping[catId] = clarusCategoryId;
            catPromises.push(
                updateDoc(doc(db, 'categorias', catId), { clarusCategoryId })
            );
        });

        // Guardar snapshot del mapping en configuracion/clarus-integration también
        await Promise.all([
            ...catPromises,
            setDoc(doc(db, 'configuracion', 'clarus-integration'), { categorias: catMapping }, { merge: true }),
        ]);

        _setClarusStatus('¡Integración guardada! Los nuevos pedidos pagados se registrarán en ClarusHub automáticamente.');
    } catch (err) {
        console.error('guardarClarusConfig:', err);
        _setClarusStatus('Error al guardar: ' + err.message, true);
    }
}

// ============================================
// CUPONES DE DESCUENTO
// ============================================
let cuponesData = [];
let clientesTiendaCache = null; // [{uid, nombre, email}]
let cuponClientesSeleccionados = []; // clientes elegidos en el form (individual/masivo)

export async function loadCuponesConfig() {
    try {
        const snap = await getDoc(doc(db, 'configuracion', 'tienda'));
        const habilitado = snap.exists() ? (snap.data().cupones?.habilitado || false) : false;
        const toggle = document.getElementById('cup-global-toggle');
        if (toggle) toggle.checked = habilitado;
    } catch (err) {
        console.error('Error loading cupones config:', err);
    }
}

export async function toggleCuponesGlobal(checked) {
    try {
        await updateDoc(doc(db, 'configuracion', 'tienda'), { 'cupones.habilitado': checked });
    } catch (err) {
        console.error('Error toggling cupones global:', err);
        alert('Error al guardar. Probá de nuevo.');
    }
}

function _estadoCupon(c) {
    if (c.activo === false) return { label: 'Pausado', color: '#aaa' };
    if (c.vencimientoTipo === 'fecha' && c.vencimientoFecha?.toDate && c.vencimientoFecha.toDate() < new Date()) return { label: 'Vencido', color: 'var(--error)' };
    if (c.usoMaximoTotal && (c.usos || []).length >= c.usoMaximoTotal) return { label: 'Agotado', color: 'var(--error)' };
    return { label: 'Activo', color: 'var(--success)' };
}

export async function loadCuponesTable() {
    try {
        const snap = await getDocs(query(collection(db, 'cupones'), orderBy('creado', 'desc')));
        cuponesData = snap.docs.map(d => ({ id: d.id, ...d.data() }));

        const tbody = document.getElementById('lista-cupones-body');
        if (!tbody) return;

        if (cuponesData.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="padding:20px; text-align:center; color:#999;">Todavía no creaste ningún cupón.</td></tr>`;
            return;
        }

        tbody.innerHTML = cuponesData.map(c => {
            const estado = _estadoCupon(c);
            const alcanceLabel = { publico: 'Público', individual: 'Individual', masivo: `Masivo (${(c.uids || []).length})` }[c.alcance] || c.alcance;
            const descuentoLabel = c.tipo === 'porcentaje'
                ? `${c.valor}%${c.topeDescuento ? ` (tope $${Number(c.topeDescuento).toLocaleString('es-AR')})` : ''}`
                : `$${Number(c.valor).toLocaleString('es-AR')}`;
            const vencLabel = c.vencimientoTipo === 'fecha' && c.vencimientoFecha?.toDate
                ? c.vencimientoFecha.toDate().toLocaleDateString('es-AR')
                : c.vencimientoTipo === 'diasRegistro'
                    ? `${c.vencimientoDias} días desde registro`
                    : 'Sin vencimiento';
            const usosLabel = `${(c.usos || []).length}${c.usoMaximoTotal ? ' / ' + c.usoMaximoTotal : ''}`;

            return `
                <tr>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        <div style="font-weight:800; font-family:monospace; letter-spacing:0.03em; color:var(--secondary);">${c.id}</div>
                        ${c.soloPrimeraCompra ? '<div style="font-size:0.68rem; color:var(--naranja-accent, #d86634); font-weight:700;">1ERA COMPRA</div>' : ''}
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; font-weight:800; color:var(--primary);">${descuentoLabel}</td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">${alcanceLabel}</td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; font-size:0.82rem;">${vencLabel}</td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; font-size:0.82rem;">${usosLabel}</td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5;">
                        <span style="color:${estado.color}; font-weight:700;"><span style="font-size:1.2rem; vertical-align:middle;">•</span> ${estado.label}</span>
                    </td>
                    <td style="padding: 12px 15px; border-bottom: 1px solid #f5f5f5; text-align: right;">
                        <button class="btn-secondary" onclick="window.tiendaAdmin.editarCupon('${c.id}')" style="padding:6px 12px; font-size:0.75rem; font-weight:600; margin:0; width:auto;">Editar</button>
                        <button class="btn-secondary" onclick="window.tiendaAdmin.toggleCuponActivo('${c.id}', ${c.activo === false})" style="padding:6px 12px; font-size:0.75rem; font-weight:600; margin:0; width:auto;">${c.activo === false ? 'Activar' : 'Pausar'}</button>
                        <button class="btn-secondary" onclick="window.tiendaAdmin.eliminarCupon('${c.id}')" style="padding:6px 12px; font-size:0.75rem; font-weight:600; color:var(--error); border-color:#ffebeb; margin:0; width:auto;">Borrar</button>
                    </td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        console.error('Error loading cupones:', err);
    }
}

export function mostrarFormularioCupon() {
    document.getElementById('form-cupon-container').style.display = 'block';
    document.getElementById('form-cupon-title').innerText = 'Nuevo Cupón';
    document.getElementById('cup-id-original').value = '';
    document.getElementById('cup-codigo').value = '';
    document.getElementById('cup-codigo').disabled = false;
    document.getElementById('cup-tipo').value = 'porcentaje';
    document.getElementById('cup-valor').value = '';
    document.getElementById('cup-tope').value = '';
    onTipoCuponChange('porcentaje');
    document.getElementById('cup-alcance').value = 'publico';
    document.getElementById('cup-vencimiento-tipo').value = 'ninguno';
    document.getElementById('cup-vencimiento-fecha').value = '';
    document.getElementById('cup-vencimiento-dias').value = '';
    onVencimientoTipoChange('ninguno');
    document.getElementById('cup-minimo').value = '';
    document.getElementById('cup-uso-max-usuario').value = '1';
    document.getElementById('cup-uso-max-total').value = '';
    document.getElementById('cup-solo-primera').checked = false;
    document.getElementById('cup-nota').value = '';
    document.getElementById('cup-activo').checked = true;
    document.getElementById('cup-buscar-cliente').value = '';
    document.getElementById('cup-clientes-resultados').innerHTML = '';
    cuponClientesSeleccionados = [];
    renderClientesSeleccionados();
    onAlcanceCuponChange('publico');
    document.getElementById('form-cupon-container').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function ocultarFormularioCupon() {
    document.getElementById('form-cupon-container').style.display = 'none';
}

export function onAlcanceCuponChange(alcance) {
    const block = document.getElementById('cup-clientes-block');
    block.style.display = alcance === 'publico' ? 'none' : 'block';
    document.getElementById('btn-cup-todos-clientes').style.display = alcance === 'masivo' ? 'inline-block' : 'none';
}

export function onVencimientoTipoChange(tipo) {
    document.getElementById('cup-vencimiento-fecha-group').style.display = tipo === 'fecha' ? 'block' : 'none';
    document.getElementById('cup-vencimiento-dias-group').style.display = tipo === 'diasRegistro' ? 'block' : 'none';
}

export function onTipoCuponChange(tipo) {
    // El tope solo tiene sentido para porcentaje: en "fijo" el valor ya es el tope.
    document.getElementById('cup-tope-group').style.display = tipo === 'porcentaje' ? 'block' : 'none';
}

// ── Vitrina de "Todos" (1 producto por categoría) ─────────────────────────
export async function loadDestacadosTodos() {
    const cont = document.getElementById('dest-selects');
    if (!cont) return;
    cont.innerHTML = '<span style="color:#999; font-size:0.85rem;">Cargando…</span>';
    try {
        const [cats, prodSnap, cfgSnap] = await Promise.all([
            _fetchCatsOrdered(),
            getDocs(query(collection(db, 'productos'), orderBy('nombre', 'asc'))),
            getDoc(doc(db, 'configuracion', 'tienda-destacados'))
        ]);
        const prods = prodSnap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.activo !== false);
        const cfg = cfgSnap.exists() ? cfgSnap.data() : {};
        const sel = cfg.porCategoria || {};
        document.getElementById('dest-activo').checked = cfg.activo !== false;
        cont.innerHTML = cats.map(c => {
            const opts = prods.filter(p => p.categoria === c.id)
                .map(p => `<option value="${_escTC(p.id)}" ${sel[c.id] === p.id ? 'selected' : ''}>${_escTC(p.nombre)}</option>`).join('');
            return `<div class="input-group">
                <label>${_escTC(c.nombre)}</label>
                <select class="form-control dest-select" data-cat="${_escTC(c.id)}">
                    <option value="">— Primero de la categoría —</option>${opts}
                </select>
            </div>`;
        }).join('') || '<span style="color:#999; font-size:0.85rem;">No hay categorías.</span>';
    } catch (e) {
        console.error('Error cargando vitrina:', e);
        cont.innerHTML = '<span style="color:#c0392b; font-size:0.85rem;">No se pudieron cargar los destacados.</span>';
    }
}

export async function guardarDestacadosTodos(btn) {
    const original = btn.innerText;
    btn.disabled = true; btn.innerText = 'Guardando…';
    try {
        const porCategoria = {};
        document.querySelectorAll('.dest-select').forEach(s => { if (s.value) porCategoria[s.dataset.cat] = s.value; });
        await setDoc(doc(db, 'configuracion', 'tienda-destacados'), {
            activo: document.getElementById('dest-activo').checked,
            porCategoria,
            actualizadoEn: serverTimestamp()
        });
        alert('¡Destacados guardados! ✅');
    } catch (e) {
        console.error('Error guardando vitrina:', e);
        alert('No se pudieron guardar los destacados.');
    } finally {
        btn.disabled = false; btn.innerText = original;
    }
}

// ── Clientes registrados en la tienda ────────────────────────────────────
let clientesTiendaLista = [];

function _escTC(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function _renderClientesTienda(lista) {
    const tbody = document.getElementById('lista-clientes-tienda-body');
    const contador = document.getElementById('tc-contador');
    if (!tbody) return;
    if (contador) contador.textContent = `${lista.length} de ${clientesTiendaLista.length} clientes`;
    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="padding:20px; text-align:center; color:#999;">No hay clientes para mostrar.</td></tr>`;
        return;
    }
    const td = 'padding:12px 15px; border-bottom:1px solid #f3f3f3;';
    tbody.innerHTML = lista.map(c => `
        <tr>
            <td style="${td} font-weight:600;">${_escTC(c.nombre) || '<span style="color:#bbb;">(sin nombre)</span>'}</td>
            <td style="${td}">${_escTC(c.email)}</td>
            <td style="${td}">${_escTC(c.dni)}</td>
            <td style="${td}">${_escTC(c.whatsapp)}</td>
            <td style="${td}">${_escTC(c.origen)}</td>
            <td style="${td}">${c.fecha ? c.fecha.toLocaleDateString('es-AR') : '—'}</td>
            <td style="${td} text-align:right;">${c.dni ? `<a href="cliente.html?dni=${encodeURIComponent(c.dni)}" target="_blank" style="color:var(--secondary); font-weight:600; text-decoration:none;">Ver →</a>` : ''}</td>
        </tr>`).join('');
}

export async function loadClientesTienda() {
    const tbody = document.getElementById('lista-clientes-tienda-body');
    if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="padding:20px; text-align:center; color:#999;">Cargando…</td></tr>`;
    try {
        const snap = await getDocs(collection(db, 'usuarios_tienda'));
        clientesTiendaLista = snap.docs.map(d => {
            const x = d.data();
            const f = x.creado?.toDate ? x.creado.toDate() : null;
            return { uid: d.id, nombre: x.nombre || '', email: x.email || '', dni: x.dni || '', whatsapp: x.whatsapp || x.telefono || '', origen: x.origen || '', fecha: f };
        }).sort((a, b) => (b.fecha?.getTime() || 0) - (a.fecha?.getTime() || 0));
        const buscador = document.getElementById('tc-buscar');
        filtrarClientesTienda(buscador ? buscador.value : '');
    } catch (e) {
        console.error('Error cargando clientes de tienda:', e);
        if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="padding:20px; text-align:center; color:#c0392b;">No se pudieron cargar los clientes.</td></tr>`;
    }
}

export function filtrarClientesTienda(texto) {
    const t = (texto || '').trim().toLowerCase();
    const lista = !t ? clientesTiendaLista : clientesTiendaLista.filter(c =>
        [c.nombre, c.email, c.dni, c.whatsapp].some(v => String(v).toLowerCase().includes(t)));
    _renderClientesTienda(lista);
}

async function _fetchClientesTienda() {
    if (clientesTiendaCache) return clientesTiendaCache;
    const snap = await getDocs(collection(db, 'usuarios_tienda'));
    clientesTiendaCache = snap.docs.map(d => ({ uid: d.id, nombre: d.data().nombre || '', email: d.data().email || '' }));
    return clientesTiendaCache;
}

export async function buscarClientesCupon(texto) {
    const resultsEl = document.getElementById('cup-clientes-resultados');
    const term = texto.trim().toLowerCase();
    if (!term) { resultsEl.innerHTML = ''; return; }

    const clientes = await _fetchClientesTienda();
    const matches = clientes.filter(c =>
        (c.nombre.toLowerCase().includes(term) || c.email.toLowerCase().includes(term)) &&
        !cuponClientesSeleccionados.find(s => s.uid === c.uid)
    ).slice(0, 8);

    resultsEl.innerHTML = matches.map(c => `
        <div onclick="window.tiendaAdmin.agregarClienteCupon('${c.uid}')" style="padding:8px 10px; cursor:pointer; border-radius:8px; font-size:0.85rem;" onmouseenter="this.style.background='#f0f0f0'" onmouseleave="this.style.background='transparent'">
            <strong>${c.nombre || '(sin nombre)'}</strong> <span style="color:#999;">${c.email}</span>
        </div>
    `).join('') || '<div style="padding:8px; color:#999; font-size:0.82rem;">Sin resultados.</div>';
}

export function agregarClienteCupon(uid) {
    const c = clientesTiendaCache?.find(x => x.uid === uid);
    if (!c) return;

    const alcance = document.getElementById('cup-alcance').value;
    if (alcance === 'individual') cuponClientesSeleccionados = [c];
    else if (!cuponClientesSeleccionados.find(s => s.uid === uid)) cuponClientesSeleccionados.push(c);

    document.getElementById('cup-buscar-cliente').value = '';
    document.getElementById('cup-clientes-resultados').innerHTML = '';
    renderClientesSeleccionados();
}

export function quitarClienteCupon(uid) {
    cuponClientesSeleccionados = cuponClientesSeleccionados.filter(c => c.uid !== uid);
    renderClientesSeleccionados();
}

export async function seleccionarTodosClientes() {
    cuponClientesSeleccionados = await _fetchClientesTienda();
    renderClientesSeleccionados();
}

function renderClientesSeleccionados() {
    const el = document.getElementById('cup-clientes-seleccionados');
    if (!el) return;
    el.innerHTML = cuponClientesSeleccionados.map(c => `
        <span style="display:inline-flex; align-items:center; gap:6px; background:rgba(13,43,55,0.06); border-radius:20px; padding:5px 6px 5px 12px; font-size:0.78rem; font-weight:600;">
            ${c.nombre || c.email}
            <button type="button" onclick="window.tiendaAdmin.quitarClienteCupon('${c.uid}')" style="background:none; border:none; cursor:pointer; color:#c0392b; font-weight:800; padding:0 4px;">&times;</button>
        </span>
    `).join('');
}

export async function guardarCupon() {
    const idOriginal = document.getElementById('cup-id-original').value;
    const codigo = document.getElementById('cup-codigo').value.trim().toUpperCase();
    const tipo = document.getElementById('cup-tipo').value;
    const valor = Number(document.getElementById('cup-valor').value);
    const topeDescuento = Number(document.getElementById('cup-tope').value) || null;
    const alcance = document.getElementById('cup-alcance').value;
    const vencimientoTipo = document.getElementById('cup-vencimiento-tipo').value;
    const vencimientoFechaStr = document.getElementById('cup-vencimiento-fecha').value;
    const vencimientoDias = Number(document.getElementById('cup-vencimiento-dias').value) || null;
    const minimoCompra = Number(document.getElementById('cup-minimo').value) || 0;
    const usoMaximoPorUsuario = Number(document.getElementById('cup-uso-max-usuario').value) || 1;
    const usoMaximoTotalStr = document.getElementById('cup-uso-max-total').value;
    const soloPrimeraCompra = document.getElementById('cup-solo-primera').checked;
    const nota = document.getElementById('cup-nota').value.trim();
    const activo = document.getElementById('cup-activo').checked;

    if (!codigo) return alert('Ingresá un código para el cupón.');
    if (!valor || valor <= 0) return alert('Ingresá un valor de descuento mayor a 0.');
    if (tipo === 'porcentaje' && valor > 100) return alert('El porcentaje no puede ser mayor a 100.');
    if ((alcance === 'individual' || alcance === 'masivo') && cuponClientesSeleccionados.length === 0) {
        return alert('Seleccioná al menos un cliente para este alcance.');
    }
    if (vencimientoTipo === 'fecha' && !vencimientoFechaStr) return alert('Elegí una fecha de vencimiento.');
    if (vencimientoTipo === 'diasRegistro' && !vencimientoDias) return alert('Ingresá la cantidad de días desde el registro.');

    // Solo puede haber UN cupón público + solo-primera-compra activo a la vez
    // (es el que se usa como cupón de bienvenida automático — no puede haber ambigüedad).
    if (alcance === 'publico' && soloPrimeraCompra && activo) {
        const qUnico = query(
            collection(db, 'cupones'),
            where('alcance', '==', 'publico'),
            where('soloPrimeraCompra', '==', true),
            where('activo', '==', true)
        );
        const snapUnico = await getDocs(qUnico);
        const otroActivo = snapUnico.docs.find(d => d.id !== (idOriginal || codigo));
        if (otroActivo) {
            return alert(`Ya tenés un cupón público de "solo primera compra" activo: ${otroActivo.id}. Pausalo primero — solo puede haber uno a la vez (es el que usa el mail de bienvenida automático).`);
        }
    }

    if (!idOriginal) {
        const existe = await getDoc(doc(db, 'cupones', codigo));
        if (existe.exists()) return alert('Ya existe un cupón con ese código.');
    } else if (idOriginal !== codigo) {
        return alert('El código no se puede editar una vez creado. Creá un cupón nuevo si necesitás otro código.');
    }

    const data = {
        codigo,
        tipo,
        valor,
        topeDescuento: tipo === 'porcentaje' ? topeDescuento : null,
        activo,
        alcance,
        uids: alcance === 'publico' ? [] : cuponClientesSeleccionados.map(c => c.uid),
        soloPrimeraCompra,
        vencimientoTipo,
        vencimientoFecha: vencimientoTipo === 'fecha' ? Timestamp.fromDate(new Date(vencimientoFechaStr + 'T23:59:59')) : null,
        vencimientoDias: vencimientoTipo === 'diasRegistro' ? vencimientoDias : null,
        minimoCompra,
        usoMaximoPorUsuario,
        usoMaximoTotal: usoMaximoTotalStr ? Number(usoMaximoTotalStr) : null,
        nota,
        actualizado: serverTimestamp(),
        actualizadoPor: auth.currentUser?.email || '',
    };

    try {
        if (idOriginal) {
            await updateDoc(doc(db, 'cupones', idOriginal), data);
        } else {
            await setDoc(doc(db, 'cupones', codigo), {
                ...data,
                usos: [],
                creado: serverTimestamp(),
                creadoPor: auth.currentUser?.email || '',
            });
        }
        ocultarFormularioCupon();
        loadCuponesTable();
        alert('✅ Cupón guardado!');
    } catch (err) {
        console.error('Error guardando cupón:', err);
        alert('Error al guardar el cupón.');
    }
}

export async function editarCupon(id) {
    let c = cuponesData.find(x => x.id === id);
    if (!c) {
        const snap = await getDoc(doc(db, 'cupones', id));
        if (!snap.exists()) return;
        c = { id, ...snap.data() };
    }

    document.getElementById('form-cupon-container').style.display = 'block';
    document.getElementById('form-cupon-title').innerText = `Editar Cupón — ${id}`;
    document.getElementById('cup-id-original').value = id;
    document.getElementById('cup-codigo').value = id;
    document.getElementById('cup-codigo').disabled = true;
    document.getElementById('cup-tipo').value = c.tipo || 'porcentaje';
    document.getElementById('cup-valor').value = c.valor || '';
    document.getElementById('cup-tope').value = c.topeDescuento || '';
    onTipoCuponChange(c.tipo || 'porcentaje');
    document.getElementById('cup-alcance').value = c.alcance || 'publico';
    document.getElementById('cup-vencimiento-tipo').value = c.vencimientoTipo || 'ninguno';
    document.getElementById('cup-vencimiento-fecha').value = c.vencimientoFecha?.toDate ? c.vencimientoFecha.toDate().toISOString().slice(0, 10) : '';
    document.getElementById('cup-vencimiento-dias').value = c.vencimientoDias || '';
    onVencimientoTipoChange(c.vencimientoTipo || 'ninguno');
    document.getElementById('cup-minimo').value = c.minimoCompra || '';
    document.getElementById('cup-uso-max-usuario').value = c.usoMaximoPorUsuario || 1;
    document.getElementById('cup-uso-max-total').value = c.usoMaximoTotal || '';
    document.getElementById('cup-solo-primera').checked = !!c.soloPrimeraCompra;
    document.getElementById('cup-nota').value = c.nota || '';
    document.getElementById('cup-activo').checked = c.activo !== false;

    // Recuperar clientes seleccionados a partir de los uids guardados
    const clientes = await _fetchClientesTienda();
    cuponClientesSeleccionados = (c.uids || []).map(uid => clientes.find(cl => cl.uid === uid) || { uid, nombre: '(cliente no encontrado)', email: '' });
    renderClientesSeleccionados();

    onAlcanceCuponChange(c.alcance || 'publico');
    document.getElementById('form-cupon-container').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export async function toggleCuponActivo(id, nuevoValor) {
    try {
        await updateDoc(doc(db, 'cupones', id), { activo: nuevoValor });
        loadCuponesTable();
    } catch (err) {
        console.error('Error toggling cupón:', err);
    }
}

export async function eliminarCupon(id) {
    if (!confirm(`¿Estás seguro de eliminar el cupón "${id}"? Los clientes que lo tengan ya no van a poder usarlo.`)) return;
    try {
        await deleteDoc(doc(db, 'cupones', id));
        loadCuponesTable();
    } catch (err) {
        console.error('Error eliminando cupón:', err);
    }
}

// ============================================
// CARRITO ABANDONADO
// ============================================
export async function loadCarritoAbandonadoConfig() {
    try {
        const snap = await getDoc(doc(db, 'configuracion', 'tienda'));
        const cfg = snap.exists() ? (snap.data().carritoAbandonado || {}) : {};

        const elHabilitado = document.getElementById('ca-habilitado');
        const elModo = document.getElementById('ca-modo');
        const elX = document.getElementById('ca-x-horas');
        const elMin = document.getElementById('ca-hora-min');
        const elMax = document.getElementById('ca-hora-max');

        if (elHabilitado) elHabilitado.checked = cfg.habilitado || false;
        if (elModo) elModo.value = cfg.modo || 'mismaHora';
        if (elX) elX.value = Number.isFinite(cfg.xHoras) ? cfg.xHoras : 6;
        if (elMin) elMin.value = Number.isFinite(cfg.horaMin) ? cfg.horaMin : 10;
        if (elMax) elMax.value = Number.isFinite(cfg.horaMax) ? cfg.horaMax : 20;

        onModoCarritoAbandonadoChange();
    } catch (err) {
        console.error('Error loading carrito abandonado config:', err);
    }
}

export async function toggleCarritoAbandonadoGlobal(checked) {
    try {
        await updateDoc(doc(db, 'configuracion', 'tienda'), { 'carritoAbandonado.habilitado': checked });
    } catch (err) {
        console.error('Error toggling carrito abandonado:', err);
        alert('Error al guardar. Probá de nuevo.');
    }
}

export function onModoCarritoAbandonadoChange() {
    const modo = document.getElementById('ca-modo')?.value;
    const grupoX = document.getElementById('ca-x-horas-group');
    if (grupoX) grupoX.style.display = modo === 'xHoras' ? 'flex' : 'none';
}

// --- Mismo cálculo de horario que usa el backend (functions/index.js), para
// mostrar en admin cuándo le toca el mail a cada carrito pendiente. Argentina
// no tiene horario de verano desde 2009 → offset fijo UTC-3.
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;

function _argentinaParts(date) {
    const shifted = new Date(date.getTime() + AR_OFFSET_MS);
    return {
        year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), day: shifted.getUTCDate(),
        hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes(),
    };
}
function _argentinaDate(year, month, day, hour, minute) {
    return new Date(Date.UTC(year, month, day, hour, minute) - AR_OFFSET_MS);
}
function _calcularHorarioEnvioCarrito(abandonoUTC, modo, xHoras, horaMin, horaMax) {
    if (modo === 'xHoras') {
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

function _resumenItems(items) {
    return (items || []).map(i => `${i.nombre} x${i.qty}`).join(', ') || '(sin ítems)';
}
function _fmtFechaHora(date) {
    if (!date) return '—';
    return date.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export async function loadCarritoAbandonadoPendientes() {
    const tbody = document.getElementById('ca-pendientes-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="4" style="padding:20px; text-align:center; color:#999;">Cargando...</td></tr>`;

    try {
        const configSnap = await getDoc(doc(db, 'configuracion', 'tienda'));
        const cfg = configSnap.data()?.carritoAbandonado || {};
        const modo = cfg.modo === 'xHoras' ? 'xHoras' : 'mismaHora';
        const horaMin = Number.isFinite(cfg.horaMin) ? cfg.horaMin : 10;
        const horaMax = Number.isFinite(cfg.horaMax) ? cfg.horaMax : 20;
        const xHoras = Number.isFinite(cfg.xHoras) ? cfg.xHoras : 6;

        const snap = await getDocs(collection(db, 'carritos_guardados'));
        const pendientes = snap.docs
            .map(d => ({ uid: d.id, ...d.data() }))
            .filter(c => (c.items || []).length > 0)
            .filter(c => {
                const actualizado = c.actualizado?.toDate ? c.actualizado.toDate() : null;
                return actualizado && c.emailEnviadoPara !== actualizado.getTime();
            });

        if (pendientes.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" style="padding:20px; text-align:center; color:#999;">No hay carritos pendientes de recordatorio.</td></tr>`;
            return;
        }

        const conCliente = await Promise.all(pendientes.map(async (c) => {
            let cliente = c.uid;
            try {
                const uSnap = await getDoc(doc(db, 'usuarios_tienda', c.uid));
                if (uSnap.exists()) cliente = uSnap.data().nombre || uSnap.data().email || c.uid;
            } catch (e) {}
            const actualizado = c.actualizado.toDate();
            const objetivo = cfg.habilitado ? _calcularHorarioEnvioCarrito(actualizado, modo, xHoras, horaMin, horaMax) : null;
            return { ...c, cliente, actualizado, objetivo };
        }));

        conCliente.sort((a, b) => (a.objetivo || a.actualizado) - (b.objetivo || b.actualizado));

        tbody.innerHTML = conCliente.map(c => `
            <tr>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0;">${c.cliente}</td>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0; font-size:0.82rem; color:#555;">${_resumenItems(c.items)}</td>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0; font-size:0.82rem;">${_fmtFechaHora(c.actualizado)}</td>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0; font-size:0.82rem;">
                    ${cfg.habilitado
                        ? `<span style="color:var(--secondary); font-weight:700;">${_fmtFechaHora(c.objetivo)}</span>`
                        : `<span style="color:#aaa;">Feature apagado</span>`}
                </td>
            </tr>
        `).join('');
    } catch (err) {
        console.error('Error loading carritos pendientes:', err);
        tbody.innerHTML = `<tr><td colspan="4" style="padding:20px; text-align:center; color:var(--error);">Error al cargar. Probá de nuevo.</td></tr>`;
    }
}

export async function loadCarritoAbandonadoHistorial() {
    const tbody = document.getElementById('ca-historial-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5" style="padding:20px; text-align:center; color:#999;">Cargando...</td></tr>`;

    try {
        const snap = await getDocs(query(collection(db, 'carritos_abandonados_log'), orderBy('mailEnviadoEn', 'desc'), limit(50)));
        if (snap.empty) {
            tbody.innerHTML = `<tr><td colspan="5" style="padding:20px; text-align:center; color:#999;">Todavía no se mandó ningún recordatorio.</td></tr>`;
            return;
        }

        tbody.innerHTML = snap.docs.map(d => {
            const l = d.data();
            const mailEnviadoEn = l.mailEnviadoEn?.toDate ? l.mailEnviadoEn.toDate() : null;
            return `
            <tr>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0;">${l.nombre || l.email || l.uid}</td>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0; font-size:0.82rem; color:#555;">${_resumenItems(l.items)}</td>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0; font-size:0.82rem;">${_fmtFechaHora(mailEnviadoEn)}</td>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0; text-align:center;">${l.recuperado ? '✅' : '—'}</td>
                <td style="padding:10px 12px; border-bottom:1px solid #f0f0f0; text-align:center;">${l.convertido ? `✅ <span style="font-size:0.72rem; color:#999;">(${l.ordenId || ''})</span>` : '—'}</td>
            </tr>`;
        }).join('');
    } catch (err) {
        console.error('Error loading historial carrito abandonado:', err);
        tbody.innerHTML = `<tr><td colspan="5" style="padding:20px; text-align:center; color:var(--error);">Error al cargar. Probá de nuevo.</td></tr>`;
    }
}

export async function guardarParametrosCarritoAbandonado() {
    const modo = document.getElementById('ca-modo')?.value || 'mismaHora';
    const xHoras = Number(document.getElementById('ca-x-horas')?.value);
    const horaMin = Number(document.getElementById('ca-hora-min')?.value);
    const horaMax = Number(document.getElementById('ca-hora-max')?.value);

    if (modo === 'xHoras' && (!Number.isFinite(xHoras) || xHoras <= 0)) {
        alert('Ingresá cuántas horas después del abandono se debe enviar el recordatorio.');
        return;
    }
    if (!Number.isFinite(horaMin) || !Number.isFinite(horaMax) || horaMin < 0 || horaMax > 23 || horaMin >= horaMax) {
        alert('Revisá la ventana horaria: la hora mínima debe ser menor a la máxima, ambas entre 0 y 23.');
        return;
    }

    try {
        await updateDoc(doc(db, 'configuracion', 'tienda'), {
            'carritoAbandonado.modo': modo,
            'carritoAbandonado.xHoras': xHoras || 6,
            'carritoAbandonado.horaMin': horaMin,
            'carritoAbandonado.horaMax': horaMax,
        });
        alert('Configuración guardada.');
    } catch (err) {
        console.error('Error guardando config de carrito abandonado:', err);
        alert('Error al guardar. Probá de nuevo.');
    }
}
