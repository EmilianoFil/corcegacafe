/**
 * admin-motion.js — animaciones y detalles del admin rediseñado (v2 / v3).
 * Solo se usa en el hosting de prueba (lo inyecta scripts/build-admin-preview.mjs).
 *
 * Regla de oro: NO cambia la lógica del panel. Solo observa el DOM y agrega
 * clases, animaciones y avisos. Si algo falla acá, el panel sigue andando.
 */
(() => {
    const raiz = document.documentElement;
    const skin = raiz.dataset.skin || 'v2';
    const sinMovimiento = matchMedia('(prefers-reduced-motion: reduce)').matches;

    const listo = (fn) => document.readyState === 'loading'
        ? document.addEventListener('DOMContentLoaded', fn) : fn();

    listo(() => {
        try { iconosV3(); } catch (e) { console.warn('[motion] iconos', e); }
        try { indicadorNav(); } catch (e) { console.warn('[motion] nav', e); }
        try { entradaSecciones(); } catch (e) { console.warn('[motion] secciones', e); }
        try { contadores(); } catch (e) { console.warn('[motion] contadores', e); }
        try { barraProgreso(); } catch (e) { console.warn('[motion] barra', e); }
        try { ondaBotones(); } catch (e) { console.warn('[motion] ondas', e); }
        try { festejos(); } catch (e) { console.warn('[motion] festejos', e); }
        try { avisos(); } catch (e) { console.warn('[motion] avisos', e); }
        try { saludo(); } catch (e) { console.warn('[motion] saludo', e); }
        try { coloresGraficos(); } catch (e) { console.warn('[motion] graficos', e); }
    });

    /* ── 10. v3: pasar los gráficos (Chart.js) a grafito + lima ──────── */
    function coloresGraficos() {
        if (skin !== 'v3' || !window.Chart) return;
        const MAPA = [
            [/#d86634/gi, '#84CC16'], [/#b8542a/gi, '#65A30D'], [/#0d2b37/gi, '#1F2937'],
            [/rgba\(\s*216\s*,\s*102\s*,\s*52\s*,/gi, 'rgba(132, 204, 22,'],
            [/rgba\(\s*13\s*,\s*43\s*,\s*55\s*,/gi, 'rgba(31, 41, 55,'],
            [/#e8e4db/gi, '#E2E8F0'],
        ];
        const cambiar = (v) => {
            if (typeof v === 'string') return MAPA.reduce((s, [rx, r]) => s.replace(rx, r), v);
            if (Array.isArray(v)) return v.map(cambiar);
            return v;
        };
        const CLAVES = ['backgroundColor', 'borderColor', 'pointBackgroundColor', 'pointBorderColor', 'hoverBackgroundColor'];
        const revisar = () => {
            const lista = Object.values(window.Chart.instances || {});
            lista.forEach(ch => {
                let cambio = false;
                (ch.data?.datasets || []).forEach(ds => {
                    if (ds.$mxColor) return; // cada dataset se recolorea una sola vez
                    ds.$mxColor = true;
                    CLAVES.forEach(k => {
                        if (ds[k] == null) return;
                        if (typeof ds[k] === 'function') { // colores calculados (ej. mapa de calor)
                            const original = ds[k];
                            ds[k] = (...args) => cambiar(original(...args));
                            cambio = true;
                            return;
                        }
                        const n = cambiar(ds[k]);
                        if (JSON.stringify(n) !== JSON.stringify(ds[k])) { ds[k] = n; cambio = true; }
                    });
                });
                if (cambio) { ch.reset(); ch.update(); }
            });
        };
        setInterval(revisar, 1200);
    }

    /* ── 1. Indicador que se desliza por el menú lateral ─────────────── */
    function indicadorNav() {
        const nav = document.getElementById('main-nav');
        if (!nav) return;
        const barra = document.createElement('span');
        barra.className = 'mx-nav-indicador';
        nav.prepend(barra);

        const mover = () => {
            const activo = nav.querySelector('a.active');
            if (!activo) { barra.style.opacity = '0'; return; }
            const rN = nav.getBoundingClientRect();
            const rA = activo.getBoundingClientRect();
            barra.style.opacity = '1';
            barra.style.transform = `translateY(${rA.top - rN.top + nav.scrollTop}px)`;
            barra.style.height = `${rA.height}px`;
        };
        new MutationObserver(mover).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
        addEventListener('resize', mover);
        requestAnimationFrame(mover);
        setTimeout(mover, 400);
    }

    /* ── 2. Entrada escalonada de tarjetas al cambiar de sección ─────── */
    function entradaSecciones() {
        const animar = (sec) => {
            if (!sec || sinMovimiento) return;
            const items = sec.querySelectorAll(':scope > .card, :scope > .stats-grid > .card, :scope > .dashboard-grid > .card, :scope > div > .card, :scope > .form-container');
            let i = 0;
            items.forEach(el => {
                if (i > 14) return;
                el.style.setProperty('--mx-i', i++);
                el.classList.remove('mx-entra');
                void el.offsetWidth; // reinicia la animación
                el.classList.add('mx-entra');
            });
        };
        document.querySelectorAll('.section-content').forEach(sec => {
            new MutationObserver(() => {
                if (sec.classList.contains('active') && !sec.dataset.mxActiva) {
                    sec.dataset.mxActiva = '1';
                    animar(sec);
                } else if (!sec.classList.contains('active')) {
                    delete sec.dataset.mxActiva;
                }
            }).observe(sec, { attributes: true, attributeFilter: ['class'] });
        });
        const inicial = document.querySelector('.section-content.active');
        if (inicial) { inicial.dataset.mxActiva = '1'; setTimeout(() => animar(inicial), 120); }
    }

    /* ── 3. Números que cuentan hasta su valor + skeleton mientras cargan ── */
    function contadores() {
        const escritos = new WeakMap(); // texto que escribimos nosotros (para no re-disparar)
        const parsear = (t) => {
            const m = String(t).trim().match(/^([^\d-]*)(-?[\d.,]+)(.*)$/s);
            if (!m) return null;
            const crudo = m[2];
            // "1.234" (miles AR) vs "3.4" (decimal)
            const esMiles = /^\d{1,3}(\.\d{3})+$/.test(crudo);
            const num = esMiles ? Number(crudo.replace(/\./g, '')) : Number(crudo.replace(',', '.'));
            if (!isFinite(num)) return null;
            const decimales = esMiles ? 0 : (crudo.split(/[.,]/)[1] || '').length;
            return { pre: m[1], num, post: m[3], decimales, esMiles };
        };
        const formatear = (p, v) => {
            let s = p.esMiles ? Math.round(v).toLocaleString('es-AR') : v.toFixed(p.decimales);
            return p.pre + s + p.post;
        };
        const procesar = (el) => {
            const t = el.textContent.trim();
            if (escritos.get(el) === t) return;
            const cargando = t === '' || t === '-' || t === '—' || t === '...';
            el.classList.toggle('mx-skeleton', cargando);
            if (cargando || sinMovimiento) return;
            const p = parsear(t);
            if (!p || Math.abs(p.num) < 2) return;
            const inicio = performance.now(), dur = 750;
            const paso = (ahora) => {
                const k = Math.min(1, (ahora - inicio) / dur);
                const e = 1 - Math.pow(1 - k, 3);
                const txt = k < 1 ? formatear(p, p.num * e) : t;
                escritos.set(el, txt);
                el.textContent = txt;
                if (k < 1) requestAnimationFrame(paso);
            };
            requestAnimationFrame(paso);
        };
        const valores = document.querySelectorAll('.stat-card .value');
        valores.forEach(el => {
            procesar(el);
            new MutationObserver(() => procesar(el)).observe(el, { childList: true, characterData: true, subtree: true });
        });
    }

    /* ── 4. Barra fina de progreso arriba al cambiar de sección ─────── */
    function barraProgreso() {
        const barra = document.createElement('div');
        barra.className = 'mx-progreso';
        document.body.appendChild(barra);
        let timer;
        const correr = () => {
            clearTimeout(timer);
            barra.classList.remove('mx-corre', 'mx-fin');
            void barra.offsetWidth;
            barra.classList.add('mx-corre');
            timer = setTimeout(() => barra.classList.add('mx-fin'), 650);
        };
        addEventListener('hashchange', correr);
        document.getElementById('main-nav')?.addEventListener('click', (e) => { if (e.target.closest('a')) correr(); });
    }

    /* ── 5. Onda al tocar botones ────────────────────────────────────── */
    function ondaBotones() {
        if (sinMovimiento) return;
        document.addEventListener('pointerdown', (e) => {
            const b = e.target.closest('.btn-primary, .btn-secondary, .btn-new-campaign, .btn-rev');
            if (!b || b.disabled) return;
            const r = b.getBoundingClientRect();
            const o = document.createElement('span');
            o.className = 'mx-onda';
            const d = Math.max(r.width, r.height) * 2;
            o.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
            if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
            b.style.overflow = 'hidden';
            b.appendChild(o);
            setTimeout(() => o.remove(), 650);
        });
    }

    /* ── 6. Festejos al sumar sellos / dar el premio ─────────────────── */
    function festejos() {
        const res = document.getElementById('resultado-puntos');
        if (!res) return;
        let ultimo = '';
        new MutationObserver(() => {
            const t = res.textContent;
            if (!res.classList.contains('success') || t === ultimo || res.style.display === 'none') return;
            ultimo = t;
            res.classList.remove('mx-sello');
            void res.offsetWidth;
            res.classList.add('mx-sello');
            if (/INVITACI|8\/8|GRATIS|primer sello/i.test(t)) lluvia(res);
        }).observe(res, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    }

    function lluvia(ancla) {
        if (sinMovimiento) return;
        const r = ancla.getBoundingClientRect();
        const capa = document.createElement('div');
        capa.className = 'mx-lluvia';
        const piezas = skin === 'v3' ? ['●', '■', '▲', '◆'] : ['☕', '🤎', '✨', '☕', '🎉'];
        for (let i = 0; i < 26; i++) {
            const p = document.createElement('span');
            p.textContent = piezas[i % piezas.length];
            const ang = (Math.random() * Math.PI) + Math.PI; // hacia arriba
            const dist = 80 + Math.random() * 160;
            p.style.left = `${r.left + r.width / 2}px`;
            p.style.top = `${r.top + 20}px`;
            p.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
            p.style.setProperty('--dy', `${Math.sin(ang) * dist}px`);
            p.style.setProperty('--rot', `${(Math.random() - 0.5) * 540}deg`);
            p.style.animationDelay = `${Math.random() * 120}ms`;
            if (skin === 'v3') p.style.color = ['#84CC16', '#1F2937', '#BEF264', '#10B981'][i % 4];
            capa.appendChild(p);
        }
        document.body.appendChild(capa);
        setTimeout(() => capa.remove(), 1700);
    }

    /* ── 7. alert() → avisos flotantes (no bloquean, mismo texto) ────── */
    function avisos() {
        const pila = document.createElement('div');
        pila.className = 'mx-avisos';
        pila.setAttribute('role', 'status');
        pila.setAttribute('aria-live', 'polite');
        document.body.appendChild(pila);

        const tipoDe = (t) => /❌|error|no se pudo|falló|inválid|incorrect/i.test(t) ? 'error'
            : /⚠️|atención|cuidado|falta|completá|seleccioná/i.test(t) ? 'aviso'
            : /🎂|cumple/i.test(t) ? 'cumple' : 'ok';

        window.alert = (msg) => {
            const t = String(msg ?? '');
            const tipo = tipoDe(t);
            const el = document.createElement('div');
            el.className = `mx-aviso mx-aviso-${tipo}`;
            const txt = document.createElement('div');
            txt.className = 'mx-aviso-txt';
            txt.textContent = t;
            const x = document.createElement('button');
            x.className = 'mx-aviso-x';
            x.type = 'button';
            x.setAttribute('aria-label', 'Cerrar aviso');
            x.textContent = '✕';
            el.append(txt, x);
            const cerrar = () => { el.classList.add('mx-sale'); setTimeout(() => el.remove(), 250); };
            x.onclick = cerrar;
            pila.appendChild(el);
            // Los de cumpleaños y errores quedan hasta que los cierren
            if (tipo === 'ok' || tipo === 'aviso') setTimeout(cerrar, Math.min(9000, 3500 + t.length * 40));
        };
    }

    /* ── 8. Saludo según la hora en el dashboard ─────────────────────── */
    function saludo() {
        const h3 = document.querySelector('#dashboard h3');
        const nombre = document.getElementById('nombre-usuario');
        if (!h3 || !nombre) return;
        const el = document.createElement('div');
        el.className = 'mx-saludo';
        h3.before(el);
        const pintar = () => {
            const n = nombre.textContent.trim();
            if (!n || /cargando/i.test(n)) return;
            const hs = new Date().getHours();
            const franja = hs < 12 ? 'Buen día' : hs < 20 ? 'Buenas tardes' : 'Buenas noches';
            const fecha = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
            el.textContent = `${franja}, ${n.split(/[\s@]/)[0]} · ${fecha}`;
        };
        new MutationObserver(pintar).observe(nombre, { childList: true, characterData: true, subtree: true });
        pintar();
    }

    /* ── 9. v3: íconos de línea en lugar de emojis ───────────────────── */
    function iconosV3() {
        if (skin !== 'v3') return;
        const P = {
            dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
            cafe: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><path d="M6 2v2M10 2v2M14 2v2"/>',
            users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
            search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
            chart: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>',
            bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>',
            tag: '<path d="M12 2H2v10l9.29 9.29a1 1 0 0 0 1.41 0l8.59-8.59a1 1 0 0 0 0-1.41Z"/><circle cx="7" cy="7" r="1.5"/>',
            box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
            user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
            ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2M13 17v2M13 11v2"/>',
            cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
            undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
            gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
            link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
            list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
            plate: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
            mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
            star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>',
            lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
            scroll: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
            wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
            qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4M20 17v3"/>',
            logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
            reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
            web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6.5 6.5h.01M9.5 6.5h.01"/>',
        };
        const MAPA = {
            dashboard: 'dashboard', puntos: 'cafe', clientes: 'users', socios: 'search',
            'tienda-dashboard': 'chart', 'tienda-productos': 'bag', 'tienda-categorias': 'tag',
            'tienda-ordenes': 'box', 'tienda-clientes': 'user', 'tienda-cupones': 'ticket',
            'tienda-carrito-abandonado': 'cart', 'tienda-arrepentimientos': 'undo',
            'tienda-config': 'gear', 'tienda-clarus': 'link', 'carta-secciones': 'list',
            'carta-platos': 'plate', 'carta-stats': 'chart', mails: 'mail', reviews: 'star',
            'usuarios-panel': 'lock', logs: 'scroll', tools: 'wrench', qrs: 'qr',
            retiros: 'reloj', 'retiros-platos': 'plate', 'retiros-config': 'reloj', 'sitio-inicio': 'web',
        };
        const svg = (k) => `<svg class="mx-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[k]}</svg>`;
        document.querySelectorAll('#main-nav a').forEach(a => {
            const k = MAPA[(a.getAttribute('href') || '').slice(1)];
            const ico = a.querySelector('.icon');
            if (k && ico) ico.innerHTML = svg(k);
        });
        const logout = document.querySelector('.btn-logout');
        if (logout) logout.insertAdjacentHTML('afterbegin', svg('logout'));
    }
})();
