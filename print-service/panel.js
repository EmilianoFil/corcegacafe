'use strict';

/** Panel local de la comandera (http://localhost:3737). HTML autocontenido. */
const panelHTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Comandera · Córcega Café</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f0f2f5;color:#1a1a2e;font-size:15px}
  header{background:#01323f;color:#fff;padding:14px 22px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  header h1{font-size:17px;font-weight:700}
  .chips{display:flex;gap:8px;flex-wrap:wrap}
  .chip{font-size:12px;padding:4px 11px;border-radius:50px;font-weight:700;background:rgba(255,255,255,.15)}
  .on{background:#16a34a}.off{background:#dc2626}
  main{max-width:920px;margin:22px auto;padding:0 16px}
  .aviso{background:#fef2f2;color:#991b1b;border:1px solid #fecaca;border-radius:12px;padding:12px 16px;margin-bottom:14px;font-weight:600}
  .aviso.info{background:#fffbeb;color:#92400e;border-color:#fde68a}
  .barra{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:6px}
  button{font:inherit;cursor:pointer;border-radius:10px;border:1px solid #d1d5db;background:#fff;padding:9px 15px;font-weight:600;color:#374151}
  button:hover{background:#f9fafb}
  button:focus-visible{outline:3px solid #ed7053;outline-offset:2px}
  button.prim{background:#01323f;border-color:#01323f;color:#fff}
  button.prim:hover{background:#ed7053;border-color:#ed7053}
  button:disabled{opacity:.5;cursor:not-allowed}
  h2{font-size:12px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#6b7280;margin:22px 0 10px}
  .vacio{text-align:center;padding:30px;color:#9ca3af;background:#fff;border-radius:14px}
  .card{background:#fff;border-radius:14px;padding:14px 16px;margin-bottom:10px;display:flex;align-items:center;gap:14px;box-shadow:0 1px 6px rgba(0,0,0,.06)}
  .tipo{font-size:11px;font-weight:800;padding:4px 9px;border-radius:8px;flex-shrink:0;letter-spacing:.5px}
  .t-tienda{background:#e0f2fe;color:#075985}.t-retiro{background:#ffedd5;color:#9a3412}
  .info{flex:1;min-width:0}
  .tit{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sub{font-size:12.5px;color:#6b7280;margin-top:2px}
  .err{font-size:12.5px;color:#dc2626;margin-top:3px}
  .total{font-weight:800;color:#c2410c;flex-shrink:0}
  .pill{font-size:11px;font-weight:800;padding:3px 10px;border-radius:50px;flex-shrink:0}
  .p-procesando{background:#fef9c3;color:#a16207}.p-impreso{background:#dcfce7;color:#15803d}
  .p-error{background:#fee2e2;color:#b91c1c}.p-descartado{background:#f3f4f6;color:#6b7280}
  pre{background:#111827;color:#d1d5db;padding:14px;border-radius:12px;font-size:12px;overflow:auto;max-height:340px;white-space:pre-wrap}
  footer{max-width:920px;margin:26px auto 30px;padding:0 16px;font-size:12px;color:#9ca3af;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
  footer button{font-size:12px;padding:5px 10px}
</style>
</head>
<body>
<header>
  <h1>🖨 Comandera · Córcega Café</h1>
  <div class="chips">
    <span class="chip" id="c-tienda">Tienda …</span>
    <span class="chip" id="c-retiro">Retiros …</span>
    <span class="chip" id="c-imp">…</span>
  </div>
</header>
<main>
  <div id="avisos"></div>
  <div class="barra">
    <button class="prim" id="b-prueba">Imprimir ticket de prueba</button>
    <button id="b-log">Ver registro</button>
  </div>
  <div id="log" hidden><h2>Registro (últimas líneas)</h2><pre id="log-txt"></pre></div>
  <h2>Pendientes o con error</h2>
  <div id="l-pend"></div>
  <h2>Impresos (los últimos)</h2>
  <div id="l-imp"></div>
</main>
<footer>
  <span id="pie">—</span>
  <button id="b-salir" title="Solo para actualizar o desinstalar">Detener servicio</button>
</footer>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const H = { 'X-Corcega': '1' };
let vistos = null;

function chime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [[660,0],[880,.18],[1100,.36]].forEach(([f,t]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(.28, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + t + .7);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .7);
    });
  } catch (e) {}
}
const fecha = (iso) => iso ? new Date(iso).toLocaleString('es-AR', {day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '';

function renderEstado(e) {
  const chip = (id, txt, ok) => { const c = $(id); c.textContent = txt; c.className = 'chip ' + (ok ? 'on' : 'off'); };
  chip('c-tienda', e.tienda ? (e.conectado.tienda ? '● Tienda conectada' : '● Tienda SIN conexión') : 'Tienda apagada', !e.tienda || e.conectado.tienda);
  chip('c-retiro', e.retiros ? (e.conectado.retiro ? '● Retiros conectado' : '● Retiros SIN conexión') : 'Retiros apagado', !e.retiros || e.conectado.retiro);
  $('c-imp').textContent = (e.seco ? 'MODO SECO · ' : '') + 'Impresora: ' + e.impresora;
  $('c-imp').className = 'chip';
  $('pie').textContent = 'Versión ' + e.version + ' · funcionando desde ' + fecha(e.inicio);
  let av = '';
  if (e.ultimoError) av += '<div class="aviso">⚠️ Último error: ' + esc(e.ultimoError) + '</div>';
  if (e.imprimirSimulados) av += '<div class="aviso info">Modo prueba: también se imprimen los pedidos SIMULADOS de “Pedí y retirá” (salen con el cartel NO PREPARAR). Se apaga desde el admin → Ajustes → Retiros.</div>';
  $('avisos').innerHTML = av;
}

function card(i) {
  const pill = { procesando: 'IMPRIMIENDO', impreso: 'IMPRESO', error: 'ERROR', descartado: 'DESCARTADO' }[i.estado] || i.estado;
  const sub = [fecha(i.ts), i.detalleTipo, i.estado === 'impreso' && i.detalle ? (/^\d/.test(i.detalle) ? 'impreso ' + i.detalle : i.detalle) : ''].filter(Boolean).join(' · ');
  return '<div class="card">' +
    '<span class="tipo t-' + i.tipo + '">' + (i.tipo === 'retiro' ? 'RETIRO' : 'TIENDA') + '</span>' +
    '<div class="info"><div class="tit">' + esc(i.numero) + ' — ' + esc(i.nombre) + '</div>' +
    '<div class="sub">' + esc(sub) + '</div>' +
    (i.estado === 'error' ? '<div class="err">' + esc(i.detalle) + '</div>' : '') + '</div>' +
    '<span class="total">$' + Number(i.total || 0).toLocaleString('es-AR') + '</span>' +
    '<span class="pill p-' + i.estado + '">' + pill + '</span>' +
    '<button data-tipo="' + i.tipo + '" data-id="' + esc(i.id) + '"' + (i.estado === 'procesando' ? ' disabled' : '') + '>Reimprimir</button>' +
    '</div>';
}

function renderCola(cola) {
  if (vistos) cola.forEach(i => { if (i.estado === 'procesando' && !vistos.has(i.clave)) chime(); });
  vistos = new Set(cola.map(i => i.clave));
  const pend = cola.filter(i => i.estado === 'procesando' || i.estado === 'error');
  const imp = cola.filter(i => i.estado === 'impreso' || i.estado === 'descartado').sort((a, b) => new Date(b.ts) - new Date(a.ts));
  $('l-pend').innerHTML = pend.length ? pend.map(card).join('') : '<div class="vacio">Nada pendiente ✓</div>';
  $('l-imp').innerHTML = imp.length ? imp.map(card).join('') : '<div class="vacio">Todavía no hay pedidos impresos.</div>';
}

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-id]');
  if (!b) return;
  b.disabled = true; b.textContent = '…';
  try {
    const r = await fetch('/api/reimprimir/' + b.dataset.tipo + '/' + encodeURIComponent(b.dataset.id), { method: 'POST', headers: H });
    const d = await r.json();
    b.textContent = d.ok ? '✓ Enviado' : '✗ ' + (d.error || 'Error');
  } catch (e) { b.textContent = '✗ Sin conexión'; }
  setTimeout(() => { b.disabled = false; b.textContent = 'Reimprimir'; }, 3000);
});

$('b-prueba').onclick = async () => {
  const b = $('b-prueba'); b.disabled = true; b.textContent = 'Imprimiendo…';
  try {
    const d = await (await fetch('/api/prueba', { method: 'POST', headers: H })).json();
    b.textContent = d.ok ? '✓ Enviado a la impresora' : '✗ ' + d.error;
  } catch (e) { b.textContent = '✗ Sin conexión con el servicio'; }
  setTimeout(() => { b.disabled = false; b.textContent = 'Imprimir ticket de prueba'; }, 4000);
};

$('b-log').onclick = async () => {
  const box = $('log');
  if (!box.hidden) { box.hidden = true; return; }
  const d = await (await fetch('/api/log')).json();
  $('log-txt').textContent = d.lineas.join('\\n') || '(vacío)';
  box.hidden = false;
  $('log-txt').scrollTop = 1e9;
};

$('b-salir').onclick = async () => {
  if (!confirm('¿Detener la comandera? Mientras esté detenida NO se imprimen los pedidos.\\n\\nVuelve a arrancar sola al reiniciar la PC, o con doble clic en CorcegaImpresora.exe.')) return;
  await fetch('/api/salir', { method: 'POST', headers: H }).catch(() => {});
  document.body.innerHTML = '<main><div class="aviso">Comandera detenida. Los pedidos NO se imprimen hasta que la vuelvas a abrir (doble clic en CorcegaImpresora.exe).</div></main>';
};

const ev = new EventSource('/events');
ev.onmessage = (e) => {
  const d = JSON.parse(e.data);
  if (d.tipo === 'cola') renderCola(d.cola);
  if (d.tipo === 'estado') renderEstado(d.estado);
};
ev.onerror = () => {
  $('avisos').innerHTML = '<div class="aviso">⚠️ No hay conexión con el servicio de la comandera. Si no vuelve sola en unos segundos, hacé doble clic en CorcegaImpresora.exe.</div>';
};
ev.onopen = () => fetch('/api/estado').then(r => r.json()).then(renderEstado).catch(() => {});
</script>
</body>
</html>`;

module.exports = { panelHTML };
