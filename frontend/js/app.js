// Lógica de interfaz de InRepair Tech. Mismo flujo que la versión original,
// pero los datos viven en el servidor Django (compartido por WiFi) en vez de
// en localStorage: todo lo que antes era lectura/escritura síncrona de
// localStorage ahora es una llamada async a la capa api.js.

const DEVICE_TYPES = [
  "Smartphone / Celular", "Laptop / Portátil", "Tablet",
  "PC de Escritorio / All in One", "Consola de Videojuegos",
  "Smartwatch", "Otro Dispositivo"
];

const TECH_BRANDS = [
  "Apple", "Samsung", "Xiaomi", "Motorola", "Lenovo",
  "Asus", "HP", "Dell", "Huawei", "Acer", "Realme",
  "OPPO", "Honor", "Sony", "Nintendo", "MSI", "Otra / Genérica"
];

// Estados de la reparación, en el orden del flujo del taller. `label` es el texto corto
// de la interfaz; `value` es lo que guarda el servidor.
const ORDER_STATUSES = [
  { value: 'Recibido', label: 'Recibido', badge: 'bg-amber-100 text-amber-800 border-amber-300' },
  { value: 'En Diagnóstico', label: 'En Diagnóstico', badge: 'bg-purple-100 text-purple-800 border-purple-300' },
  { value: 'Esperando Aprobación', label: 'Esperando Aprobación', badge: 'bg-orange-100 text-orange-800 border-orange-300' },
  { value: 'Esperando Repuesto', label: 'Esperando Repuesto', badge: 'bg-rose-100 text-rose-800 border-rose-300' },
  { value: 'En Reparación', label: 'En Proceso', badge: 'bg-blue-100 text-blue-800 border-blue-300' },
  { value: 'Listo', label: 'Listo', badge: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  { value: 'Entregado', label: 'Entregado', badge: 'bg-slate-100 text-slate-700 border-slate-300' },
];

function statusBadgeClass(status) {
  return (ORDER_STATUSES.find(s => s.value === status) || ORDER_STATUSES[0]).badge;
}

function statusOptionsHtml(selected) {
  return ORDER_STATUSES.map(s =>
    `<option value="${s.value}" ${s.value === selected ? 'selected' : ''}>● ${s.label}</option>`
  ).join('');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function formatDateTime(iso) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleDateString('es-CO') + ' ' + d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
}

// Marca y modelo con un espacio entre ellos (antes salían pegados: "Apple12").
function deviceName(d) {
  return [d.brand, d.model].map(v => (v || '').trim()).filter(Boolean).join(' ');
}

function formatCOP(value) {
  return `$${(Number(value) || 0).toLocaleString('es-CO')}`;
}

const LOGO_BASE64 = "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 500 150' width='500' height='150'%3E%3Cg transform='translate(10, 10)'%3E%3Cpath d='M 60 5 L 110 30 L 110 85 C 110 115 60 135 60 135 C 60 135 10 115 10 85 L 10 30 Z' stroke='%231C4773' stroke-width='8' stroke-linejoin='round' fill='none'/%3E%3Cpath d='M 30 35 L 55 35 M 30 50 L 45 50 M 30 65 L 40 65 M 30 80 L 50 80' stroke='%231C4773' stroke-width='4' stroke-linecap='round'/%3E%3Ccircle cx='55' cy='35' r='4' fill='%231C4773'/%3E%3Ccircle cx='45' cy='50' r='4' fill='%231C4773'/%3E%3Ccircle cx='40' cy='65' r='4' fill='%231C4773'/%3E%3Ccircle cx='50' cy='80' r='4' fill='%231C4773'/%3E%3Cpath d='M 90 40 L 75 55 M 90 55 L 80 65 M 90 70 L 70 90' stroke='%231C4773' stroke-width='4' stroke-linecap='round'/%3E%3Ccircle cx='75' cy='55' r='4' fill='%231C4773'/%3E%3Ccircle cx='80' cy='65' r='4' fill='%231C4773'/%3E%3Cpath d='M 35 65 L 60 90 L 95 45' stroke='%231C4773' stroke-width='12' stroke-linecap='round' stroke-linejoin='round'/%3E%3Ccircle cx='60' cy='68' r='12' fill='%23F27521'/%3E%3Cpath d='M 54 68 L 58 72 L 66 64' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/g%3E%3Ctext x='145' y='91' font-family='Montserrat, sans-serif' font-weight='900' font-size='48' textLength='342' lengthAdjust='spacingAndGlyphs'%3E%3Ctspan fill='%23F27521'%3EInRepair%3C/tspan%3E%3Ctspan fill='%231C4773'%3ETech%3C/tspan%3E%3C/text%3E%3C/svg%3E";

// Navegadores sin soporte de dvh (Android/iOS antiguos): el alto visible real
// sale de window.innerHeight, para que la barra de navegación inferior no
// quede debajo de la barra de direcciones del navegador.
if (!(window.CSS && CSS.supports('height', '100dvh'))) {
  const syncAppHeight = () => document.documentElement.style.setProperty('--app-height', `${window.innerHeight}px`);
  syncAppHeight();
  window.addEventListener('resize', syncAppHeight);
  window.addEventListener('orientationchange', syncAppHeight);
}

let orders = [];
let quotes = [];
let clients = [];
let editingClientId = null;
let pendingQuoteId = null; // cotización que se aprueba al guardar la orden en curso
let invoices = [];
// Historial de cliente abierto: ids de sus órdenes (los datos salen de `orders`, así los
// modales de pagos, seguimiento y factura lo mantienen al día).
let clientHistory = { clientId: null, orderIds: new Set(), filter: 'all' };
let activeTrackingOrderId = null;
let activeInvoiceOrderId = null;
let invoiceItemCounter = 0;
const TECHNICIAN_KEY = 'inrepair_technician_name';

let currentFilter = 'Todos';
let activeItemForModal = null;
let activeModalType = 'order';
let activePaymentOrderId = null;
let deviceCounter = 0;
let quoteItemCounter = 0;
let devicePhotosMap = {}; // blockId -> File[]

let canvas, ctx, isDrawing = false;

document.addEventListener("DOMContentLoaded", async () => {
  const logoImg = document.getElementById('pdf-logo-img');
  if (logoImg) logoImg.src = LOGO_BASE64;

  addDeviceBlock();
  addQuoteItemBlock();
  initSignaturePad();

  // Sin servidor se queda abierto el modal de IP; los datos se cargan al guardarla.
  if (!(await ensureServerConfiguredOnStartup())) return;

  await Promise.all([refreshOrders(), refreshQuotes(), refreshClients(), refreshInvoices()]);
  updateStats();
});

function onServerConfigSaved() {
  refreshOrders();
  refreshQuotes();
  refreshClients();
  refreshInvoices();
  updateStats();
}

// --- NORMALIZACIÓN: la API habla en snake_case (client_name, cost_total, ...);
// el resto de la UI sigue usando los mismos nombres camelCase de la versión original. ---

function normalizeOrder(o) {
  const created = o.created_at ? new Date(o.created_at) : new Date();
  return {
    id: o.id, // PK real, usado para llamadas a la API (status, borrar, ver PDF)
    displayId: o.display_id,
    date: created.toLocaleDateString('es-CO') + ' ' + created.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
    isoDate: o.created_at,
    clientName: o.client_name,
    clientDoc: o.client_document,
    clientPhone: o.client_phone,
    // costTotal es lo que debe pagar el cliente (presupuesto + IVA), así todos los saldos
    // de la interfaz incluyen el IVA. costBase es el presupuesto sin IVA.
    costTotal: parseFloat(o.total_due ?? o.cost_total) || 0,
    costBase: parseFloat(o.cost_total) || 0,
    taxRate: parseFloat(o.tax_rate) || 0,
    taxAmount: parseFloat(o.tax_amount) || 0,
    // Total pagado (abono inicial + pagos posteriores). Conserva el nombre original
    // para que los cálculos de saldo de la UI no cambien.
    costAdvance: parseFloat(o.amount_paid) || 0,
    payments: (o.payments || []).map(p => {
      const paid = new Date(p.created_at);
      return {
        id: p.id,
        amount: parseFloat(p.amount) || 0,
        method: p.method,
        note: p.note,
        date: paid.toLocaleDateString('es-CO') + ' ' + paid.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
      };
    }),
    status: o.status,
    quoteDisplayId: o.quote_display_id || null,
    signature: o.signature || null,
    clientId: o.client_id || null,
    trackingCode: o.tracking_code || '',
    events: (o.events || []).map(e => ({
      id: e.id,
      kind: e.kind,
      status: e.status,
      note: e.note,
      technician: e.technician,
      isPublic: e.is_public,
      date: formatDateTime(e.created_at),
    })),
    // Factura vigente de la orden: {id, display_number} o null.
    invoice: o.invoice || null,
    devices: (o.devices || []).map(d => ({
      category: d.category,
      brand: d.brand,
      model: d.model,
      serial: d.serial_imei,
      pass: d.pass_pattern,
      cosmetic: d.cosmetic_state,
      accessories: d.accessories,
      issue: d.reported_issue,
      photos: (d.photos || []).map(p => p.image),
    })),
  };
}

function normalizeQuote(q) {
  const created = q.created_at ? new Date(q.created_at) : new Date();
  return {
    id: q.id,
    displayId: q.display_id,
    date: created.toLocaleDateString('es-CO') + ' ' + created.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
    isoDate: q.created_at,
    clientName: q.client_name,
    clientDoc: q.client_document,
    clientPhone: q.client_phone,
    validityDays: q.validity_days,
    deliveryTime: q.delivery_time,
    notes: q.notes,
    totalAmount: parseFloat(q.total_amount) || 0,
    orderId: q.order_id || null,
    orderDisplayId: q.order_display_id || null,
    items: (q.items || []).map(it => ({
      desc: it.description,
      qty: it.quantity,
      price: parseFloat(it.unit_price) || 0,
      total: parseFloat(it.line_total) || 0,
    })),
  };
}

async function refreshOrders() {
  try {
    const data = await fetchOrders();
    orders = data.map(normalizeOrder);
    renderOrders();
    renderClientHistory();
    updateOrderIdBadge();
  } catch (e) {
    console.error('No se pudieron cargar las órdenes:', e);
  }
}

function normalizeInvoice(inv) {
  return {
    id: inv.id,
    number: inv.number,
    displayId: inv.display_number,
    date: formatDateTime(inv.created_at),
    status: inv.status,
    orderId: inv.order_id || null,
    orderDisplayId: inv.order_display_id || null,
    clientName: inv.client_name,
    clientDoc: inv.client_document,
    clientPhone: inv.client_phone,
    clientEmail: inv.client_email,
    clientAddress: inv.client_address,
    taxRate: parseFloat(inv.tax_rate) || 0,
    subtotal: parseFloat(inv.subtotal) || 0,
    taxAmount: parseFloat(inv.tax_amount) || 0,
    total: parseFloat(inv.total) || 0,
    notes: inv.notes,
    // Pagos de la orden al consultar (null si la orden se borró).
    orderPaid: inv.order_amount_paid === null ? null : parseFloat(inv.order_amount_paid) || 0,
    orderBalance: inv.order_balance === null ? null : parseFloat(inv.order_balance) || 0,
    annulledAt: inv.annulled_at ? formatDateTime(inv.annulled_at) : null,
    items: (inv.items || []).map(it => ({
      desc: it.description,
      qty: it.quantity,
      price: parseFloat(it.unit_price) || 0,
      total: parseFloat(it.line_total) || 0,
    })),
  };
}

async function refreshInvoices() {
  try {
    const data = await fetchInvoices();
    invoices = data.map(normalizeInvoice);
    renderInvoices();
  } catch (e) {
    console.error('No se pudieron cargar las facturas:', e);
  }
}

async function refreshQuotes() {
  try {
    const data = await fetchQuotes();
    quotes = data.map(normalizeQuote);
    renderQuotes();
    updateQuoteIdBadge();
  } catch (e) {
    console.error('No se pudieron cargar las cotizaciones:', e);
  }
}

function initSignaturePad() {
  canvas = document.getElementById('signature-pad');
  if (!canvas) return;
  ctx = canvas.getContext('2d');

  canvas.width = canvas.offsetWidth || 400;
  canvas.height = canvas.offsetHeight || 112;

  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#1C4773';

  function getPos(e) {
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  function startDraw(e) {
    isDrawing = true;
    const pos = getPos(e);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
  }

  function draw(e) {
    if (!isDrawing) return;
    if (e.cancelable) e.preventDefault();
    const pos = getPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  }

  function stopDraw() { isDrawing = false; }

  canvas.addEventListener('mousedown', startDraw);
  canvas.addEventListener('mousemove', draw);
  canvas.addEventListener('mouseup', stopDraw);
  canvas.addEventListener('mouseleave', stopDraw);

  canvas.addEventListener('touchstart', startDraw, { passive: false });
  canvas.addEventListener('touchmove', draw, { passive: false });
  canvas.addEventListener('touchend', stopDraw);
}

function clearSignature() {
  if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function isCanvasBlank(c) {
  if (!c) return true;
  const blank = document.createElement('canvas');
  blank.width = c.width;
  blank.height = c.height;
  return c.toDataURL() === blank.toDataURL();
}

function canvasToBlob(c) {
  return new Promise(resolve => c.toBlob(resolve, 'image/png'));
}

function switchTab(tabId) {
  document.querySelectorAll('main > section').forEach(sec => sec.classList.add('hidden'));
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.remove('text-brandOrange');
    btn.classList.add('text-slate-400');
  });

  const activeSection = document.getElementById(`tab-${tabId}`);
  if (activeSection) activeSection.classList.remove('hidden');

  // El historial de un cliente es parte de la pestaña Clientes.
  const activeNav = document.getElementById(`nav-${tabId === 'cliente-historial' ? 'clientes' : tabId}`);
  if (activeNav) {
    activeNav.classList.remove('text-slate-400');
    activeNav.classList.add('text-brandOrange');
  }

  if (tabId === 'nueva-orden') {
    setTimeout(initSignaturePad, 100);
  }
  if (tabId === 'historial') {
    refreshOrders();
    refreshInvoices();
  }
  if (tabId === 'clientes') {
    refreshClients();
  }
  if (tabId === 'resumen') {
    updateStats();
  }
}

function updateOrderIdBadge() {
  const nextId = orders.length > 0 ? Math.max(...orders.map(o => o.displayId || 0)) + 1 : 1001;
  const badge = document.getElementById('order-id-badge');
  if (badge) badge.innerText = `Orden #${nextId}`;
}

function updateQuoteIdBadge() {
  const nextId = quotes.length > 0 ? Math.max(...quotes.map(q => q.displayId || 0)) + 1 : 5001;
  const badge = document.getElementById('quote-id-badge');
  if (badge) badge.innerText = `Cotización #${nextId}`;
}

function addDeviceBlock() {
  deviceCounter++;
  const container = document.getElementById('devices-container');
  const blockId = `device-block-${deviceCounter}`;

  let typesOptions = DEVICE_TYPES.map(t => `<option value="${t}">${t}</option>`).join('');
  let brandsOptions = TECH_BRANDS.map(b => `<option value="${b}">${b}</option>`).join('');

  const html = `
    <div id="${blockId}" class="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-3 relative">
      <div class="flex justify-between items-center border-b border-slate-200 pb-1">
        <span class="text-xs font-bold text-slate-600 uppercase">Equipo #${container.children.length + 1}</span>
        ${container.children.length > 0 ? `
          <button type="button" onclick="removeDeviceBlock('${blockId}')" class="text-rose-500 hover:text-rose-700 text-xs font-bold">
            <i class="fa-solid fa-trash-can mr-1"></i>Eliminar
          </button>
        ` : ''}
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">Tipo de Equipo *</label>
          <select class="device-category w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brandOrange">
            ${typesOptions}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">Marca *</label>
          <select onchange="handleBrandChange(this)" class="brand-select w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brandOrange">
            ${brandsOptions}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">Modelo Exacto *</label>
          <input type="text" class="device-model w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brandOrange" required placeholder="Ej. iPhone 14 Pro Max / Victus 15">
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">Serie / IMEI</label>
          <input type="text" class="device-serial w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brandOrange" placeholder="Ej. 358921000...">
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">Clave / Patrón</label>
          <input type="text" class="device-pass w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brandOrange" placeholder="Ej. 1234 / Sin clave">
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">Estado Físico / Estético</label>
          <input type="text" class="device-cosmetic w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brandOrange" placeholder="Ej. Buen estado, rayón en pantalla">
        </div>
      </div>

      <div class="bg-white p-2.5 rounded-xl border border-slate-200 space-y-1.5">
        <span class="block text-[11px] font-bold text-brandBlue uppercase tracking-wider">Accesorios Dejados en Taller:</span>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <label class="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" class="acc-cargador accent-brandOrange rounded"> Cargador / Adaptador
          </label>
          <label class="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" class="acc-cable accent-brandOrange rounded"> Cable USB / Alimentación
          </label>
          <label class="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" class="acc-funda accent-brandOrange rounded"> Funda / Estuche / Bolso
          </label>
          <label class="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" class="acc-sim accent-brandOrange rounded"> SIM Card / MicroSD
          </label>
          <label class="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" class="acc-caja accent-brandOrange rounded"> Caja / Empaque
          </label>
        </div>
        <input type="text" class="acc-otros w-full px-2 py-1 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-brandOrange mt-1" placeholder="Otros accesorios (Ej. Lápiz táctil, receptor USB)...">
      </div>

      <div class="bg-white p-2.5 rounded-xl border border-slate-200 space-y-1.5">
        <label class="block text-[11px] font-bold text-brandBlue uppercase tracking-wider">
          <i class="fa-solid fa-camera text-brandOrange mr-1"></i> Fotos del Estado Físico (Opcional):
        </label>
        <input type="file" accept="image/*" capture="environment" multiple onchange="handleDevicePhotos(event, '${blockId}')" class="device-photos-input text-xs w-full text-slate-500 file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-brandBlue file:text-white hover:file:bg-slate-800">
        <div class="device-photos-preview flex gap-2 overflow-x-auto pt-1"></div>
      </div>

      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1">Falla Reportada / Trabajo a Realizar *</label>
        <textarea class="device-issue w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brandOrange" rows="2" required placeholder="Ej. Cambio de pantalla y mantenimiento general."></textarea>
      </div>
    </div>
  `;

  container.insertAdjacentHTML('beforeend', html);
}

function handleDevicePhotos(event, blockId) {
  const files = Array.from(event.target.files);
  const previewContainer = document.querySelector(`#${blockId} .device-photos-preview`);
  if (!previewContainer) return;

  previewContainer.innerHTML = '';
  // Guardamos los File crudos (no base64): se adjuntan directo al FormData al enviar.
  devicePhotosMap[blockId] = files;

  files.forEach(file => {
    const reader = new FileReader();
    reader.onload = function (e) {
      const img = document.createElement('img');
      img.src = e.target.result;
      img.className = 'h-12 w-12 object-cover rounded-lg border border-slate-300 shadow-sm';
      previewContainer.appendChild(img);
    };
    reader.readAsDataURL(file); // Solo para la vista previa en pantalla.
  });
}

function removeDeviceBlock(id) {
  const block = document.getElementById(id);
  if (block) block.remove();
  delete devicePhotosMap[id];
}

function handleBrandChange(select) {
  if (select.value === "Otra / Genérica") {
    const otherBrand = prompt("Escriba el nombre de la marca:");
    if (otherBrand) {
      const opt = document.createElement("option");
      opt.value = otherBrand;
      opt.innerText = otherBrand;
      opt.selected = true;
      select.appendChild(opt);
    }
  }
}

function addQuoteItemBlock() {
  quoteItemCounter++;
  const container = document.getElementById('quote-items-container');
  const blockId = `quote-item-${quoteItemCounter}`;

  const html = `
    <div id="${blockId}" class="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2 relative">
      <div class="flex justify-between items-center">
        <span class="text-[11px] font-bold text-slate-600 uppercase">Ítem #${container.children.length + 1}</span>
        ${container.children.length > 0 ? `
          <button type="button" onclick="removeQuoteItemBlock('${blockId}')" class="text-rose-500 hover:text-rose-700 text-xs font-bold">
            <i class="fa-solid fa-trash-can mr-1"></i>Eliminar
          </button>
        ` : ''}
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <div class="sm:col-span-6">
          <label class="block text-[10px] font-bold text-slate-600 mb-1">Descripción de Repuesto / Servicio *</label>
          <input type="text" class="quote-desc w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brandOrange" required placeholder="Ej. Cambio Display OLED iPhone 13">
        </div>
        <div class="sm:col-span-2">
          <label class="block text-[10px] font-bold text-slate-600 mb-1">Cant. *</label>
          <input type="number" min="1" value="1" oninput="calculateQuoteTotal()" class="quote-qty w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brandOrange" required>
        </div>
        <div class="sm:col-span-4">
          <label class="block text-[10px] font-bold text-slate-600 mb-1">Valor Unitario ($) *</label>
          <input type="number" min="0" placeholder="0" oninput="calculateQuoteTotal()" class="quote-price w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-bold text-brandBlue focus:outline-none focus:ring-2 focus:ring-brandOrange" required>
        </div>
      </div>
    </div>
  `;

  container.insertAdjacentHTML('beforeend', html);
  calculateQuoteTotal();
}

function removeQuoteItemBlock(id) {
  const block = document.getElementById(id);
  if (block) block.remove();
  calculateQuoteTotal();
}

function calculateQuoteTotal() {
  let total = 0;
  const blocks = document.querySelectorAll('#quote-items-container > div');
  blocks.forEach(b => {
    const qty = parseFloat(b.querySelector('.quote-qty')?.value) || 0;
    const price = parseFloat(b.querySelector('.quote-price')?.value) || 0;
    total += qty * price;
  });
  const display = document.getElementById('quote-total-display');
  if (display) display.innerText = `$${total.toLocaleString('es-CO')} COP`;
  return total;
}

async function handleFormSubmit(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('order-submit-btn');
  if (submitBtn) submitBtn.disabled = true;

  try {
    const firstName = document.getElementById('client-first-name').value.trim();
    const lastName = document.getElementById('client-last-name').value.trim();
    const doc = document.getElementById('client-doc').value.trim() || 'N/A';
    const phone = document.getElementById('client-phone').value.trim();
    const costTotal = parseFloat(document.getElementById('cost-total').value) || 0;
    const costAdvance = parseFloat(document.getElementById('cost-advance').value) || 0;
    if (costAdvance > costTotal) {
      notify('El abono inicial no puede ser mayor que el presupuesto total.', 'warning');
      return;
    }

    const deviceBlocks = document.querySelectorAll('#devices-container > div');
    const devicesPayload = [];
    const formData = new FormData();

    deviceBlocks.forEach((b, index) => {
      const blockId = b.id;
      const category = b.querySelector('.device-category')?.value || 'Smartphone / Celular';
      const brand = b.querySelector('.brand-select')?.value || 'Genérica';
      const model = b.querySelector('.device-model')?.value.trim() || 'General';
      const serial_imei = b.querySelector('.device-serial')?.value.trim() || '';
      const pass_pattern = b.querySelector('.device-pass')?.value.trim() || '';
      const cosmetic_state = b.querySelector('.device-cosmetic')?.value.trim() || '';
      const reported_issue = b.querySelector('.device-issue')?.value.trim() || 'Revisión General';

      const accList = [];
      if (b.querySelector('.acc-cargador')?.checked) accList.push("Cargador");
      if (b.querySelector('.acc-cable')?.checked) accList.push("Cable USB");
      if (b.querySelector('.acc-funda')?.checked) accList.push("Funda/Estuche");
      if (b.querySelector('.acc-sim')?.checked) accList.push("SIM/MicroSD");
      if (b.querySelector('.acc-caja')?.checked) accList.push("Caja");
      const accOtros = b.querySelector('.acc-otros')?.value.trim();
      if (accOtros) accList.push(accOtros);

      devicesPayload.push({
        category, brand, model, serial_imei, pass_pattern, cosmetic_state,
        accessories: accList.length > 0 ? accList.join(", ") : "Ninguno (Solo equipo)",
        reported_issue,
      });

      const photos = devicePhotosMap[blockId] || [];
      photos.forEach(file => formData.append(`device_${index}_photos`, file));
    });

    formData.append('client_name', `${firstName} ${lastName}`);
    formData.append('client_document', doc);
    formData.append('client_phone', phone);
    formData.append('cost_total', String(costTotal));
    formData.append('cost_advance', String(costAdvance));
    formData.append('devices', JSON.stringify(devicesPayload));
    if (pendingQuoteId !== null) formData.append('quote_id', String(pendingQuoteId));

    if (canvas && !isCanvasBlank(canvas)) {
      const blob = await canvasToBlob(canvas);
      if (blob) formData.append('signature', blob, 'firma.png');
    }

    const createdOrderRaw = await createOrder(formData);
    const newOrder = normalizeOrder(createdOrderRaw);

    // Limpieza total del formulario e imágenes de apoyo
    document.getElementById('repair-form').reset();
    document.getElementById('devices-container').innerHTML = '';
    devicePhotosMap = {};
    clearSignature();
    deviceCounter = 0;
    addDeviceBlock();
    clearPendingQuote();

    await Promise.all([refreshOrders(), refreshQuotes(), refreshClients()]);
    updateStats();

    openPdfModal(newOrder, 'order');
  } catch (err) {
    notifyError(`No se pudo guardar la orden: ${err.message}`);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function handleQuoteSubmit(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('quote-submit-btn');
  if (submitBtn) submitBtn.disabled = true;

  try {
    const clientName = document.getElementById('quote-client-name').value.trim();
    const clientDoc = document.getElementById('quote-client-doc').value.trim() || 'N/A';
    const clientPhone = document.getElementById('quote-client-phone').value.trim();
    const validityDays = parseInt(document.getElementById('quote-validity').value) || 8;
    const deliveryTime = document.getElementById('quote-delivery-time').value.trim() || '24 a 48 Horas';
    const notes = document.getElementById('quote-notes').value.trim();

    const itemBlocks = document.querySelectorAll('#quote-items-container > div');
    const items = [];
    itemBlocks.forEach(b => {
      const description = b.querySelector('.quote-desc')?.value.trim() || 'Repuesto/Servicio';
      const quantity = parseFloat(b.querySelector('.quote-qty')?.value) || 1;
      const unit_price = parseFloat(b.querySelector('.quote-price')?.value) || 0;
      items.push({ description, quantity, unit_price });
    });

    const payload = {
      client_name: clientName,
      client_document: clientDoc,
      client_phone: clientPhone,
      validity_days: validityDays,
      delivery_time: deliveryTime,
      notes,
      items,
    };

    const createdQuoteRaw = await createQuote(payload);
    const newQuote = normalizeQuote(createdQuoteRaw);

    document.getElementById('quote-form').reset();
    document.getElementById('quote-items-container').innerHTML = '';
    quoteItemCounter = 0;
    addQuoteItemBlock();

    await Promise.all([refreshQuotes(), refreshClients()]);

    openPdfModal(newQuote, 'quote');
  } catch (err) {
    notifyError(`No se pudo guardar la cotización: ${err.message}`);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

function renderOrders() {
  const container = document.getElementById('orders-list');
  if (!container) return;

  const searchTerm = (document.getElementById('search-input')?.value || '').toLowerCase();

  const filtered = orders.filter(o => {
    const matchesFilter = currentFilter === 'Todos' || o.status === currentFilter;
    const matchesSearch = (o.clientName || '').toLowerCase().includes(searchTerm) ||
                          (o.clientDoc && o.clientDoc.toLowerCase().includes(searchTerm)) ||
                          (o.displayId || '').toString().includes(searchTerm) ||
                          (o.devices && o.devices.some(d => (d.brand || '').toLowerCase().includes(searchTerm) || (d.model || '').toLowerCase().includes(searchTerm)));
    return matchesFilter && matchesSearch;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="text-center py-8 text-slate-400 bg-white rounded-2xl border border-slate-200">
        <i class="fa-solid fa-box-open text-3xl mb-2"></i>
        <p class="text-xs font-semibold">No se encontraron equipos en el taller.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(o => {
    const balance = (o.costTotal || 0) - (o.costAdvance || 0);
    const badgeColor = statusBadgeClass(o.status);
    const lastNote = [...(o.events || [])].reverse().find(e => e.note);

    return `
      <div class="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200 space-y-2">
        <div class="flex justify-between items-start gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="font-black text-brandBlue text-sm whitespace-nowrap">Orden #${o.displayId}</span>
              <span class="text-[10px] ${badgeColor} border px-2 py-0.5 rounded-md font-bold">${o.status}</span>
            </div>
            <h4 class="font-extrabold text-slate-800 text-xs mt-0.5">${o.clientName}</h4>
            <p class="text-[10px] text-slate-500 font-semibold">Doc/NIT: ${o.clientDoc || 'N/A'}</p>
            <p class="text-[11px] text-slate-500"><i class="fa-solid fa-phone text-brandOrange mr-1"></i>${o.clientPhone}</p>
            ${o.quoteDisplayId ? `<p class="text-[10px] text-indigo-600 font-bold"><i class="fa-solid fa-file-signature mr-1"></i>Desde Cotización #${o.quoteDisplayId}</p>` : ''}
          </div>
          <div class="text-right shrink-0">
            <span class="text-[10px] text-slate-400 block whitespace-nowrap">${o.date}</span>
            ${balance > 0
              ? `<span class="text-xs font-extrabold text-brandOrange block mt-1">Saldo: $${balance.toLocaleString('es-CO')}</span>`
              : `<span class="text-xs font-extrabold text-emerald-600 block mt-1"><i class="fa-solid fa-circle-check mr-1"></i>Pagado</span>`}
          </div>
        </div>

        <div class="bg-slate-50 p-2 rounded-xl text-xs space-y-1 border border-slate-100">
          ${(o.devices || []).map(d => `
            <div class="text-[11px]">
              <div class="flex justify-between font-bold text-slate-700">
                <span><i class="fa-solid fa-mobile-screen text-brandBlue mr-1"></i>[${d.category || 'Equipo'}] ${deviceName(d)}</span>
                <span class="text-slate-500 truncate max-w-[120px]">${d.issue}</span>
              </div>
              <p class="text-[10px] text-slate-500">Accesorios: ${d.accessories || 'Ninguno'}</p>
            </div>
          `).join('')}
        </div>

        <div class="flex gap-2 pt-1 items-center">
          <select onchange="updateOrderStatus(${o.id}, this.value)" aria-label="Estado de la orden" class="flex-1 min-w-0 h-9 text-xs bg-slate-100 border border-slate-300 rounded-lg px-2 font-bold text-slate-700 focus:outline-none">
            ${statusOptionsHtml(o.status)}
          </select>
          <button type="button" onclick="openPaymentModal(${o.id})" class="shrink-0 h-9 w-9 flex items-center justify-center bg-amber-500 text-white text-sm rounded-lg hover:bg-amber-600 transition" title="Registrar pago / ver pagos" aria-label="Pagos">
            <i class="fa-solid fa-hand-holding-dollar"></i>
          </button>
          <button type="button" onclick="sendQuickWhatsAppReady(${o.id})" class="shrink-0 h-9 w-9 flex items-center justify-center bg-emerald-600 text-white text-base rounded-lg hover:bg-emerald-700 transition" title="Notificar ¡Equipo Listo! por WhatsApp" aria-label="Avisar por WhatsApp">
            <i class="fa-brands fa-whatsapp"></i>
          </button>
          <button type="button" onclick="deleteOrder(${o.id})" class="shrink-0 h-9 w-9 flex items-center justify-center bg-rose-50 text-rose-600 border border-rose-200 text-sm rounded-lg hover:bg-rose-100 transition" title="Eliminar orden" aria-label="Eliminar orden #${o.displayId}">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <button type="button" onclick='openPdfModalById(${o.id}, "order")' class="h-9 min-w-0 px-1 whitespace-nowrap bg-brandBlue text-white text-xs rounded-lg font-bold hover:bg-slate-800 transition flex items-center justify-center gap-1">
            <i class="fa-solid fa-file-invoice"></i><span class="truncate">Ver PDF / Enviar</span>
          </button>
          <button type="button" onclick="openTrackingModal(${o.id})" class="h-9 min-w-0 px-1 whitespace-nowrap bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs rounded-lg font-bold hover:bg-indigo-100 transition flex items-center justify-center gap-1" title="Línea de tiempo, notas del técnico y enlace para el cliente">
            <i class="fa-solid fa-route"></i><span class="truncate">Seguimiento</span><span class="text-[10px] font-semibold text-indigo-400">(${(o.events || []).length})</span>
          </button>
          ${billingButtonHtml(o, balance, 'col-span-2 sm:col-span-1')}
        </div>
        ${lastNote ? `<p class="text-[10px] text-slate-500 truncate"><i class="fa-solid fa-comment-dots text-indigo-400 mr-1"></i>${lastNote.date}: ${escapeHtml(lastNote.note)}</p>` : ''}
      </div>
    `;
  }).join('');
}

function openPdfModalById(id, type) {
  if (type === 'order') {
    const item = orders.find(o => o.id === id);
    if (item) openPdfModal(item, type);
  } else {
    const item = quotes.find(q => q.id === id);
    if (item) openPdfModal(item, type);
  }
}

function sendQuickWhatsAppReady(orderId) {
  const o = orders.find(item => item.id === orderId);
  if (!o) return;

  const cleanPhone = whatsAppPhone(contactPhone(o));

  const balance = (o.costTotal || 0) - (o.costAdvance || 0);
  const msg = `*¡Hola ${o.clientName}!* 🎉\n` +
        `Te informamos que tu equipo ingresado en *InRepair Tech* ya se encuentra *¡LISTO Y REPARADO!* 🛠️✨\n\n` +
        `📋 *Orden #:* ${o.displayId}\n` +
        `🆔 *Doc/NIT:* ${o.clientDoc || 'N/A'}\n` +
        `📱 *Equipo:* ${(o.devices || []).map(deviceName).join(', ')}\n` +
        `💵 *Saldo a Cancelar:* $${balance.toLocaleString('es-CO')} COP\n\n` +
        trackingLine(o) +
        `Puedes pasar a retirarlo en nuestra sede:\n` +
        `📍 Cra 15 # 78-33 Unilago lc 2-254 Almacolor, Bogotá.\n\n` +
        `¡Te esperamos! PBX/WhatsApp: 350 576 5007`;

  window.open(whatsAppUrl(cleanPhone, msg), '_blank');
}

function renderQuotes() {
  const container = document.getElementById('quotes-list');
  if (!container) return;

  if (quotes.length === 0) {
    container.innerHTML = `<p class="text-center text-xs text-slate-400 py-4">No hay cotizaciones registradas.</p>`;
    return;
  }

  container.innerHTML = quotes.map(q => `
    <div class="bg-slate-50 p-2.5 rounded-xl border border-slate-200 flex justify-between items-center text-xs">
      <div>
        <div class="flex items-center gap-2">
          <span class="font-extrabold text-brandBlue">Cotización #${q.displayId}</span>
          <span class="text-[10px] text-slate-400">${q.date}</span>
        </div>
        <p class="font-bold text-slate-700 mt-0.5">${q.clientName} (Doc/NIT: ${q.clientDoc || 'N/A'}) - ${q.clientPhone}</p>
        <p class="text-[10px] text-slate-500">${(q.items || []).length} ítem(s) • Validez: ${q.validityDays} días</p>
      </div>
      <div class="text-right flex flex-col items-end gap-1">
        <span class="font-black text-brandOrange">$${(q.totalAmount || 0).toLocaleString('es-CO')} COP</span>
        ${q.orderId
          ? `<span class="text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-md font-bold"><i class="fa-solid fa-circle-check mr-1"></i>Aprobada • Orden #${q.orderDisplayId}</span>`
          : `<span class="text-[10px] bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-md font-bold">Pendiente</span>`}
        <div class="flex gap-1">
          ${q.orderId ? '' : `
          <button type="button" onclick="approveQuote(${q.id})" class="bg-emerald-600 text-white text-[10px] px-2.5 py-1 rounded-lg font-bold hover:bg-emerald-700 transition" title="Aprobar y registrar la orden de servicio">
            <i class="fa-solid fa-check mr-1"></i> Aprobar
          </button>`}
          <button type="button" onclick='openPdfModalById(${q.id}, "quote")' class="bg-brandBlue text-white text-[10px] px-2.5 py-1 rounded-lg font-bold hover:bg-slate-800 transition">
            <i class="fa-solid fa-eye mr-1"></i> Ver PDF / Enviar
          </button>
          <button type="button" onclick="deleteQuote(${q.id})" class="text-rose-500 hover:text-rose-700 px-1.5 py-1 text-xs font-bold" title="Eliminar Cotización">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </div>
      </div>
    </div>
  `).join('');
}

function setFilter(filter, btnElement) {
  currentFilter = filter;
  document.querySelectorAll('.filter-btn').forEach(b => {
    b.classList.remove('active', 'bg-brandBlue', 'text-white');
    b.classList.add('bg-slate-100', 'text-slate-700');
  });
  if (btnElement) {
    btnElement.classList.add('active', 'bg-brandBlue', 'text-white');
    btnElement.classList.remove('bg-slate-100', 'text-slate-700');
  }
  renderOrders();
}

async function updateOrderStatus(orderId, newStatus) {
  try {
    // El servidor devuelve la orden con el cambio ya registrado en la línea de tiempo.
    replaceOrder(await updateOrderStatusApi(orderId, newStatus));
  } catch (err) {
    notifyError(`No se pudo actualizar el estado: ${err.message}`);
    renderOrders();
  }
}

async function deleteOrder(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) return;
  // El aviso dice exactamente qué se pierde y qué se conserva.
  const loses = [`${(order.devices || []).length} equipo(s) con sus fotos y la firma`];
  if ((order.payments || []).length > 0) {
    loses.push(`${order.payments.length} pago(s) por ${formatCOP(order.costAdvance)} COP (dejan de contar en el Resumen)`);
  }
  loses.push(`El seguimiento (${(order.events || []).length} movimiento(s)) y su enlace para el cliente`);
  const keeps = [];
  if (order.invoice) keeps.push(`La factura ${order.invoice.display_number} (queda como "Orden eliminada")`);
  if (order.quoteDisplayId) keeps.push(`La Cotización #${order.quoteDisplayId} vuelve a quedar pendiente`);
  const list = items => `<ul style="text-align:left;margin:4px 0 12px;padding-left:22px;list-style:disc;font-size:0.95em">${items.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`;
  const confirmed = await confirmDialog({
    title: `¿Eliminar la Orden #${order.displayId}?`,
    html: `<p style="margin:0 0 8px">${escapeHtml(order.clientName)}</p>`
      + `<p style="text-align:left;margin:0;font-weight:700">Se borra para siempre:</p>${list(loses)}`
      + (keeps.length ? `<p style="text-align:left;margin:0;font-weight:700">Se conserva:</p>${list(keeps)}` : '')
      + `<p style="margin:0;font-weight:700;color:#BE123C">Esta acción no se puede deshacer.</p>`,
    confirmText: 'Sí, eliminar orden',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await deleteOrderApi(orderId);
    orders = orders.filter(o => o.id !== orderId);
    clientHistory.orderIds.delete(orderId);
    renderOrders();
    renderClientHistory();
    updateStats();
    // Contadores de clientes, cotización que vuelve a pendiente y factura sin orden.
    refreshClients();
    if (order.quoteDisplayId) refreshQuotes();
    if (order.invoice) refreshInvoices();
  } catch (err) {
    notifyError(`No se pudo eliminar la orden: ${err.message}`);
  }
}

// --- APROBAR COTIZACIÓN: abre Nueva Orden con los datos de la cotización. La orden
// (con equipo, fotos y firma) se registra al guardar, y el servidor marca la cotización
// como aprobada y la enlaza a esa orden. ---

function approveQuote(quoteId) {
  const q = quotes.find(item => item.id === quoteId);
  if (!q || q.orderId) return;

  // Se empieza una orden limpia para no mezclar datos de otra orden a medio llenar.
  document.getElementById('repair-form').reset();
  document.getElementById('devices-container').innerHTML = '';
  devicePhotosMap = {};
  clearSignature();
  deviceCounter = 0;
  addDeviceBlock();

  // El formulario de orden separa nombres y apellidos: la primera palabra va a nombres.
  const [firstName, ...rest] = (q.clientName || '').split(/\s+/);
  document.getElementById('client-first-name').value = firstName || '';
  document.getElementById('client-last-name').value = rest.join(' ');
  document.getElementById('client-doc').value = q.clientDoc && q.clientDoc !== 'N/A' ? q.clientDoc : '';
  document.getElementById('client-phone').value = q.clientPhone || '';
  document.getElementById('cost-total').value = q.totalAmount || '';

  const issue = document.querySelector('#devices-container > div .device-issue');
  if (issue) {
    issue.value = (q.items || []).map(it => `${it.desc} (x${it.qty})`).join('; ')
      + (q.notes ? `\nNotas: ${q.notes}` : '');
  }

  pendingQuoteId = q.id;
  document.getElementById('order-quote-label').innerText = `Cotización #${q.displayId}`;
  document.getElementById('order-quote-banner').classList.remove('hidden');
  switchTab('nueva-orden');
}

function clearPendingQuote() {
  pendingQuoteId = null;
  const banner = document.getElementById('order-quote-banner');
  if (banner) banner.classList.add('hidden');
}

// --- CLIENTES: directorio editable. Las órdenes y cotizaciones también lo actualizan
// solas en el servidor (por documento o teléfono), sin borrar correo, dirección ni notas. ---

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function normalizeClient(c) {
  return {
    id: c.id,
    name: c.name,
    doc: c.document && c.document !== 'N/A' ? c.document : '',
    phone: c.phone,
    email: c.email || '',
    address: c.address || '',
    notes: c.notes || '',
    ordersCount: c.orders_count || 0,
    ordersInShop: c.orders_in_shop || 0,
    lastOrderAt: c.last_order_at ? new Date(c.last_order_at) : null,
    pendingBalance: parseFloat(c.pending_balance) || 0,
    createdAt: c.created_at ? new Date(c.created_at) : null,
  };
}

async function refreshClients() {
  try {
    const data = await fetchClients();
    clients = data.map(normalizeClient);
    renderClients();
  } catch (e) {
    console.error('No se pudieron cargar los clientes:', e);
  }
}

function renderClients() {
  const container = document.getElementById('clients-list');
  if (!container) return;

  const badge = document.getElementById('clients-count-badge');
  if (badge) badge.innerText = `${clients.length} cliente${clients.length === 1 ? '' : 's'}`;

  const term = (document.getElementById('client-search-input')?.value || '').toLowerCase().trim();
  const filtered = clients.filter(c =>
    [c.name, c.doc, c.phone, c.email].some(v => (v || '').toLowerCase().includes(term))
  );

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="text-center py-6 text-slate-400">
        <i class="fa-solid fa-address-book text-3xl mb-2"></i>
        <p class="text-xs font-semibold">${clients.length === 0 ? 'Aún no hay clientes registrados.' : 'Ningún cliente coincide con la búsqueda.'}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(c => `
    <div class="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1.5 text-xs">
      <div class="flex justify-between items-start gap-2">
        <div class="min-w-0">
          <h4 class="font-extrabold text-slate-800 text-sm truncate">${escapeHtml(c.name)}</h4>
          <p class="text-[10px] text-slate-500 font-semibold">Doc/NIT: ${escapeHtml(c.doc || 'N/A')}</p>
        </div>
        <div class="text-right shrink-0">
          ${c.pendingBalance > 0
            ? `<span class="block font-extrabold text-brandOrange">Debe: $${c.pendingBalance.toLocaleString('es-CO')}</span>`
            : `<span class="block font-bold text-emerald-600 text-[10px]">Al día</span>`}
        </div>
      </div>
      <p class="text-[11px] font-semibold text-slate-600">${clientOrdersSummary(c)}</p>
      <div class="text-[11px] text-slate-600 space-y-0.5">
        <p><i class="fa-solid fa-phone text-brandOrange w-4"></i>${escapeHtml(c.phone)}</p>
        ${c.email ? `<p class="truncate"><i class="fa-solid fa-envelope text-brandBlue w-4"></i>${escapeHtml(c.email)}</p>` : ''}
        ${c.address ? `<p><i class="fa-solid fa-location-dot text-brandOrange w-4"></i>${escapeHtml(c.address)}</p>` : ''}
        ${c.notes ? `<p class="italic text-slate-500"><i class="fa-solid fa-note-sticky text-slate-400 w-4"></i>${escapeHtml(c.notes)}</p>` : ''}
      </div>
      <div class="flex gap-1.5 pt-1">
        <button type="button" onclick="openClientHistory(${c.id})" class="flex-1 min-w-0 h-9 whitespace-nowrap px-1 bg-brandBlue text-white py-1.5 rounded-lg font-bold hover:bg-slate-800 transition" title="Ver todas las órdenes y la cuenta de este cliente">
          <i class="fa-solid fa-clock-rotate-left mr-1"></i>Historial
        </button>
        <button type="button" onclick="startNewOrderForClient(${c.id})" class="flex-1 min-w-0 h-9 whitespace-nowrap px-1 bg-brandOrange text-white py-1.5 rounded-lg font-bold hover:bg-orange-600 transition" title="Crear una orden con los datos de este cliente">
          <i class="fa-solid fa-square-plus mr-1"></i>Nueva orden
        </button>
        <button type="button" onclick="editClient(${c.id})" class="shrink-0 h-9 w-9 bg-slate-200 text-slate-700 rounded-lg font-bold hover:bg-slate-300" title="Editar cliente" aria-label="Editar cliente">
          <i class="fa-solid fa-pen"></i>
        </button>
        <button type="button" onclick="deleteClient(${c.id})" class="shrink-0 h-9 w-9 bg-rose-50 text-rose-600 border border-rose-200 rounded-lg font-bold hover:bg-rose-100" title="Eliminar cliente" aria-label="Eliminar cliente">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
    </div>
  `).join('');
}

function resetClientForm() {
  editingClientId = null;
  document.getElementById('client-form').reset();
  document.getElementById('client-form-title').innerHTML = `<i class="fa-solid fa-user-plus text-brandOrange"></i> Registrar Cliente`;
  document.getElementById('client-submit-label').innerText = 'Guardar Cliente';
  document.getElementById('client-cancel-edit-btn').classList.add('hidden');
}

function editClient(clientId) {
  const c = clients.find(item => item.id === clientId);
  if (!c) return;
  editingClientId = clientId;
  document.getElementById('client-form-name').value = c.name;
  document.getElementById('client-form-doc').value = c.doc;
  document.getElementById('client-form-phone').value = c.phone;
  document.getElementById('client-form-email').value = c.email;
  document.getElementById('client-form-address').value = c.address;
  document.getElementById('client-form-notes').value = c.notes;
  document.getElementById('client-form-title').innerHTML = `<i class="fa-solid fa-user-pen text-brandOrange"></i> Editar Cliente`;
  document.getElementById('client-submit-label').innerText = 'Guardar Cambios';
  document.getElementById('client-cancel-edit-btn').classList.remove('hidden');
  document.getElementById('client-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleClientSubmit(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('client-submit-btn');
  submitBtn.disabled = true;

  const payload = {
    name: document.getElementById('client-form-name').value.trim(),
    document: document.getElementById('client-form-doc').value.trim(),
    phone: document.getElementById('client-form-phone').value.trim(),
    email: document.getElementById('client-form-email').value.trim(),
    address: document.getElementById('client-form-address').value.trim(),
    notes: document.getElementById('client-form-notes').value.trim(),
  };

  try {
    if (editingClientId !== null) {
      await updateClientApi(editingClientId, payload);
    } else {
      await createClientApi(payload);
    }
    resetClientForm();
    await refreshClients();
  } catch (err) {
    notifyError(`No se pudo guardar el cliente: ${err.message}`);
  } finally {
    submitBtn.disabled = false;
  }
}

async function deleteClient(clientId) {
  const c = clients.find(item => item.id === clientId);
  if (!c) return;
  if (!(await confirmDialog({
    title: `¿Eliminar a ${c.name}?`,
    text: 'Se quita del directorio. Sus órdenes y cotizaciones no se borran.',
    confirmText: 'Sí, eliminar cliente',
    danger: true,
  }))) return;

  try {
    await deleteClientApi(clientId);
    if (editingClientId === clientId) resetClientForm();
    await refreshClients();
  } catch (err) {
    notifyError(`No se pudo eliminar el cliente: ${err.message}`);
  }
}

function startNewOrderForClient(clientId) {
  const c = clients.find(item => item.id === clientId);
  if (!c) return;
  // El formulario de orden separa nombres y apellidos: la primera palabra va a nombres.
  const [firstName, ...rest] = c.name.split(/\s+/);
  document.getElementById('client-first-name').value = firstName || '';
  document.getElementById('client-last-name').value = rest.join(' ');
  document.getElementById('client-doc').value = c.doc;
  document.getElementById('client-phone').value = c.phone;
  switchTab('nueva-orden');
}

function formatShortDate(date) {
  return date.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
}

function clientOrdersSummary(c) {
  if (c.ordersCount === 0) return 'Sin órdenes registradas';
  const parts = [`${c.ordersCount} ${c.ordersCount === 1 ? 'orden' : 'órdenes'}`];
  if (c.ordersInShop > 0) parts.push(`${c.ordersInShop} en taller`);
  if (c.lastOrderAt) parts.push(`última: ${formatShortDate(c.lastOrderAt)}`);
  return parts.join(' · ');
}

// --- HISTORIAL DEL CLIENTE: todas sus órdenes con el resumen de su cuenta. ---

const CLIENT_HISTORY_FILTERS = [
  { key: 'all', label: 'Todas', test: () => true },
  { key: 'shop', label: 'En taller', test: o => o.status !== 'Entregado' },
  { key: 'delivered', label: 'Entregadas', test: o => o.status === 'Entregado' },
  { key: 'owes', label: 'Con saldo', test: o => (o.costTotal || 0) - (o.costAdvance || 0) > 0 },
];

async function openClientHistory(clientId) {
  const c = clients.find(item => item.id === clientId);
  if (!c) return;
  clientHistory = { clientId, orderIds: new Set(), filter: 'all', loading: true };
  switchTab('cliente-historial');
  document.querySelector('main').scrollTop = 0;
  renderClientHistory();
  try {
    // Se refrescan las órdenes para que la vista y los modales trabajen sobre lo último.
    const [clientOrders] = await Promise.all([fetchClientOrdersApi(clientId), refreshOrders(), refreshInvoices()]);
    if (clientHistory.clientId !== clientId) return; // el usuario ya abrió otro cliente
    clientHistory.orderIds = new Set(clientOrders.map(o => o.id));
  } catch (err) {
    notifyError(`No se pudo cargar el historial: ${err.message}`);
  }
  clientHistory.loading = false;
  renderClientHistory();
}

function closeClientHistory() {
  clientHistory = { clientId: null, orderIds: new Set(), filter: 'all' };
  switchTab('clientes');
}

function setClientHistoryFilter(key) {
  clientHistory.filter = key;
  renderClientHistory();
}

function renderClientHistory() {
  const view = document.getElementById('tab-cliente-historial');
  if (!view || clientHistory.clientId === null) return;
  const c = clients.find(item => item.id === clientHistory.clientId);
  if (!c) return;

  const clientOrders = orders
    .filter(o => clientHistory.orderIds.has(o.id))
    .sort((a, b) => new Date(b.isoDate) - new Date(a.isoDate));
  const balanceOf = o => (o.costTotal || 0) - (o.costAdvance || 0);
  const owing = clientOrders.filter(o => balanceOf(o) > 0);
  const inShop = clientOrders.filter(o => o.status !== 'Entregado').length;
  const total = clientOrders.reduce((sum, o) => sum + (o.costTotal || 0), 0);
  const paid = clientOrders.reduce((sum, o) => sum + (o.costAdvance || 0), 0);
  const paymentsCount = clientOrders.reduce((sum, o) => sum + (o.payments || []).length, 0);
  const invoicesCount = clientOrders.filter(o => o.invoice).length;
  const balance = total - paid;

  document.getElementById('ch-name').innerText = c.name;
  document.getElementById('ch-contact').innerHTML = `
    <p>Doc/NIT: <strong>${escapeHtml(c.doc || 'N/A')}</strong></p>
    <p>Celular: <strong>${escapeHtml(c.phone)}</strong>${c.email ? ` · ${escapeHtml(c.email)}` : ''}</p>
    ${c.address ? `<p>${escapeHtml(c.address)}</p>` : ''}
    <p class="text-[11px] text-slate-500 pt-1">${c.createdAt ? `Cliente desde ${formatShortDate(c.createdAt)}` : ''}${c.notes ? `${c.createdAt ? ' · ' : ''}${escapeHtml(c.notes)}` : ''}</p>
  `;

  const stat = (label, value, detail, tone = 'normal') => {
    const box = tone === 'warn' ? 'bg-orange-50 border-orange-300' : 'bg-white border-slate-200';
    const color = { normal: 'text-brandBlue', good: 'text-emerald-700', warn: 'text-orange-700' }[tone];
    return `
      <div class="${box} border rounded-xl p-3">
        <p class="text-[10px] font-extrabold uppercase ${tone === 'warn' ? 'text-orange-800' : 'text-slate-500'}">${label}</p>
        <p class="text-lg font-black ${color}">${value}</p>
        <p class="text-[11px] font-semibold ${tone === 'warn' ? 'text-orange-800' : 'text-slate-600'}">${detail}</p>
      </div>`;
  };
  document.getElementById('ch-summary').innerHTML =
    stat('Órdenes', clientOrders.length, inShop > 0 ? `${inShop} en el taller` : 'Ninguna en el taller') +
    stat('Total servicios', formatCOP(total), `${invoicesCount} factura${invoicesCount === 1 ? '' : 's'} emitida${invoicesCount === 1 ? '' : 's'}`) +
    stat('Pagado', formatCOP(paid), `${paymentsCount} pago${paymentsCount === 1 ? '' : 's'}`, 'good') +
    (balance > 0
      ? stat('Saldo pendiente', formatCOP(balance), owing.length === 1 ? `Orden #${owing[0].displayId}` : `${owing.length} órdenes`, 'warn')
      : stat('Saldo pendiente', '$0', 'Al día', 'good'));

  document.getElementById('ch-filters').innerHTML = CLIENT_HISTORY_FILTERS.map(f => {
    const on = f.key === clientHistory.filter;
    const count = clientOrders.filter(f.test).length;
    return `<button type="button" onclick="setClientHistoryFilter('${f.key}')" aria-pressed="${on}"
      class="px-3 py-1.5 rounded-lg text-xs font-extrabold border ${on ? 'bg-brandBlue text-white border-brandBlue' : 'bg-white text-slate-700 border-slate-300'}">${f.label} (${count})</button>`;
  }).join('');

  const list = document.getElementById('ch-orders');
  const filter = CLIENT_HISTORY_FILTERS.find(f => f.key === clientHistory.filter) || CLIENT_HISTORY_FILTERS[0];
  const visible = clientOrders.filter(filter.test);
  if (clientHistory.loading) {
    list.innerHTML = `<p class="text-center text-xs font-semibold text-slate-400 py-6">Cargando historial...</p>`;
  } else if (visible.length === 0) {
    list.innerHTML = `<p class="text-center text-xs font-semibold text-slate-400 py-6">${clientOrders.length === 0 ? 'Este cliente aún no tiene órdenes.' : 'No hay órdenes con este filtro.'}</p>`;
  } else {
    list.innerHTML = visible.map(o => {
      const bal = balanceOf(o);
      const lastNote = [...(o.events || [])].reverse().find(e => e.note);
      return `
        <article class="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
          <div class="flex justify-between items-start gap-2">
            <div class="space-y-1">
              <p class="font-black text-brandBlue text-sm">Orden #${o.displayId}</p>
              <span class="text-[10px] ${statusBadgeClass(o.status)} border px-2 py-0.5 rounded-md font-bold">${escapeHtml(o.status)}</span>
            </div>
            <span class="text-[11px] font-semibold text-slate-500 whitespace-nowrap">${o.date}</span>
          </div>
          <div class="bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-2 space-y-1">
            ${(o.devices || []).map(d => `
              <div>
                <p class="text-xs font-extrabold text-slate-700">${escapeHtml(d.brand)} ${escapeHtml(d.model)} · ${escapeHtml(d.category)}</p>
                <p class="text-[11px] font-semibold text-slate-500">${escapeHtml(d.issue)}</p>
              </div>`).join('')}
          </div>
          <div class="grid grid-cols-3 gap-1.5 text-center">
            <div><p class="text-[10px] font-bold text-slate-500">Total</p><p class="text-xs font-extrabold text-brandBlue">${formatCOP(o.costTotal)}</p></div>
            <div><p class="text-[10px] font-bold text-slate-500">Pagado</p><p class="text-xs font-extrabold text-emerald-700">${formatCOP(o.costAdvance)}</p></div>
            <div><p class="text-[10px] font-bold text-slate-500">Saldo</p><p class="text-xs font-extrabold ${bal > 0 ? 'text-orange-700' : 'text-emerald-700'}">${formatCOP(bal)}</p></div>
          </div>
          ${lastNote ? `<p class="text-[11px] font-semibold text-slate-600 border-t border-slate-100 pt-2">Último avance: ${escapeHtml(lastNote.note)}</p>` : ''}
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <button type="button" onclick="openTrackingModal(${o.id})" class="h-9 min-w-0 px-2 whitespace-nowrap bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs rounded-lg font-bold hover:bg-indigo-100 flex items-center justify-center gap-1.5">
              <i class="fa-solid fa-route"></i><span class="truncate">Seguimiento</span>
            </button>
            <button type="button" onclick='openPdfModalById(${o.id}, "order")' title="Ver PDF de la orden" class="h-9 min-w-0 px-2 whitespace-nowrap bg-brandBlue text-white text-xs rounded-lg font-bold hover:bg-slate-800 flex items-center justify-center gap-1.5">
              <i class="fa-solid fa-file-lines"></i><span class="truncate">Ver PDF</span>
            </button>
            ${billingButtonHtml(o, bal, '', true)}
            <button type="button" onclick="deleteOrder(${o.id})" aria-label="Eliminar orden #${o.displayId}" title="Eliminar orden" class="h-9 min-w-0 px-2 whitespace-nowrap bg-rose-50 text-rose-600 border border-rose-200 text-xs rounded-lg font-bold hover:bg-rose-100 flex items-center justify-center gap-1.5">
              <i class="fa-solid fa-trash-can"></i><span class="truncate">Eliminar</span>
            </button>
          </div>
        </article>`;
    }).join('');
  }

  const firstName = (c.name || '').split(/\s+/)[0];
  document.getElementById('ch-new-order-label').innerText = `Nueva orden para ${firstName}`;
}

function startNewOrderFromHistory() {
  if (clientHistory.clientId !== null) startNewOrderForClient(clientHistory.clientId);
}

// --- SEGUIMIENTO: línea de tiempo de la reparación (cambios de estado y notas del técnico)
// y enlace público para que el cliente consulte el estado de su equipo. ---

// Enlace de seguimiento para el cliente: EN DESARROLLO. Mientras esté en false no se incluye
// en ningún mensaje de WhatsApp (orden, equipo listo, actualización de pagos, PDF, estado)
// y se oculta en la ventana de seguimiento. Para activarlo, cambiar a true.
const CLIENT_TRACKING_LINK_ENABLED = false;

function trackingUrl(order) {
  if (!CLIENT_TRACKING_LINK_ENABLED) return '';
  if (!order || !order.trackingCode) return '';
  // En la app Android la página no la sirve Django: el enlace apunta al servidor configurado.
  const base = getServerBaseUrl() || window.location.origin;
  return `${base}/seguimiento.html?c=${order.trackingCode}`;
}

function trackingLine(order) {
  const url = trackingUrl(order);
  return url ? `🔎 *Sigue tu reparación:* ${url}\n(Código: ${order.trackingCode})\n\n` : '';
}

function openTrackingModal(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) return;
  activeTrackingOrderId = orderId;
  document.getElementById('tracking-note').value = '';
  document.getElementById('tracking-public').checked = true;
  try {
    document.getElementById('tracking-technician').value = localStorage.getItem(TECHNICIAN_KEY) || '';
  } catch (e) { /* sin localStorage */ }
  document.getElementById('tracking-status').innerHTML = statusOptionsHtml(order.status);
  renderTrackingModal();
  document.getElementById('tracking-modal').classList.remove('hidden');
}

function closeTrackingModal() {
  document.getElementById('tracking-modal').classList.add('hidden');
  activeTrackingOrderId = null;
}

function renderTrackingModal() {
  const order = orders.find(o => o.id === activeTrackingOrderId);
  if (!order) return;

  document.getElementById('tracking-order-label').innerText = `Orden #${order.displayId} - ${order.clientName}`;
  const badge = document.getElementById('tracking-status-badge');
  badge.className = `text-[10px] ${statusBadgeClass(order.status)} border px-2 py-0.5 rounded-md font-bold`;
  badge.innerText = order.status;
  document.getElementById('tracking-code').innerText = order.trackingCode || '--';
  document.getElementById('tracking-link').value = trackingUrl(order);
  document.querySelectorAll('.tracking-link-only').forEach(el => el.classList.toggle('hidden', !CLIENT_TRACKING_LINK_ENABLED));
  document.getElementById('tracking-link-disabled-note').classList.toggle('hidden', CLIENT_TRACKING_LINK_ENABLED);

  const list = document.getElementById('tracking-timeline');
  const events = [...(order.events || [])].reverse(); // lo más reciente arriba
  if (events.length === 0) {
    list.innerHTML = `<p class="text-[11px] text-slate-400 italic text-center py-2">Sin movimientos registrados.</p>`;
    return;
  }
  list.innerHTML = events.map(e => `
    <div class="relative pl-5 pb-3 border-l-2 ${e.kind === 'status' ? 'border-indigo-300' : 'border-slate-200'} last:pb-0">
      <span class="absolute -left-[7px] top-0.5 w-3 h-3 rounded-full ${e.kind === 'status' ? 'bg-indigo-500' : 'bg-slate-300'}"></span>
      <div class="flex justify-between items-start gap-2">
        <div class="min-w-0">
          ${e.kind === 'status'
            ? `<span class="text-[10px] ${statusBadgeClass(e.status)} border px-1.5 py-0.5 rounded font-bold">${escapeHtml(e.status)}</span>`
            : `<span class="text-[10px] font-bold text-slate-600"><i class="fa-solid fa-comment-dots text-indigo-400 mr-1"></i>Nota</span>`}
          ${e.isPublic ? '' : `<span class="text-[9px] bg-slate-800 text-white px-1.5 py-0.5 rounded ml-1" title="El cliente no ve esta nota">Interna</span>`}
          ${e.note ? `<p class="text-[11px] text-slate-700 mt-1 whitespace-pre-line break-words">${escapeHtml(e.note)}</p>` : ''}
          <span class="block text-[10px] text-slate-400 mt-0.5">${e.date}${e.technician ? ` • ${escapeHtml(e.technician)}` : ''}</span>
        </div>
        ${e.kind === 'note' ? `
        <button type="button" onclick="deleteTrackingEvent(${e.id})" class="text-rose-400 hover:text-rose-600 px-1 text-xs shrink-0" title="Eliminar nota">
          <i class="fa-solid fa-trash-can"></i>
        </button>` : ''}
      </div>
    </div>
  `).join('');
}

async function submitTrackingEvent() {
  if (activeTrackingOrderId === null) return;
  const technician = document.getElementById('tracking-technician').value.trim();
  try {
    localStorage.setItem(TECHNICIAN_KEY, technician);
  } catch (e) { /* sin localStorage */ }

  const btn = document.getElementById('tracking-submit-btn');
  btn.disabled = true;
  try {
    const raw = await addOrderEventApi(activeTrackingOrderId, {
      status: document.getElementById('tracking-status').value,
      note: document.getElementById('tracking-note').value.trim(),
      technician,
      is_public: document.getElementById('tracking-public').checked,
    });
    document.getElementById('tracking-note').value = '';
    replaceOrder(raw);
  } catch (err) {
    notifyError(`No se pudo guardar el seguimiento: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

async function deleteTrackingEvent(eventId) {
  if (activeTrackingOrderId === null) return;
  if (!(await confirmDialog({
    title: '¿Eliminar esta nota?',
    text: 'Se quita del seguimiento de la orden.',
    confirmText: 'Sí, eliminar nota',
    danger: true,
  }))) return;
  try {
    replaceOrder(await deleteOrderEventApi(activeTrackingOrderId, eventId));
  } catch (err) {
    notifyError(`No se pudo eliminar la nota: ${err.message}`);
  }
}

async function copyTrackingLink() {
  const input = document.getElementById('tracking-link');
  if (!input.value) return;
  try {
    await navigator.clipboard.writeText(input.value);
  } catch (e) {
    // Sin HTTPS el portapapeles moderno no está disponible: se usa la selección clásica.
    input.select();
    document.execCommand('copy');
  }
  toast('Enlace de seguimiento copiado');
}

function sendTrackingWhatsApp() {
  const o = orders.find(item => item.id === activeTrackingOrderId);
  if (!o) return;
  const cleanPhone = whatsAppPhone(contactPhone(o));

  const lastPublic = [...(o.events || [])].reverse().find(e => e.isPublic && e.note);
  const msg = `*InRepair Tech - Estado de tu reparación* 🛠️\n` +
        `📋 *Orden #:* ${o.displayId}\n` +
        `📱 *Equipo:* ${(o.devices || []).map(d => `${d.brand} ${d.model}`).join(', ')}\n` +
        `📌 *Estado actual:* ${o.status}\n` +
        (lastPublic ? `📝 *Novedad:* ${lastPublic.note}\n` : '') + `\n` +
        trackingLine(o) +
        `📞 PBX/WhatsApp: 350 576 5007`;
  window.open(whatsAppUrl(cleanPhone, msg), '_blank');
}

// --- FACTURAS: se emiten desde una orden. El servidor numera (FV-0001, ...) y calcula
// subtotal, IVA y total; una orden tiene una sola factura vigente. ---

// Botón de facturación de cada orden según cómo va el pago:
// pagada → Facturar (o ver su factura); con abonos y saldo → Actualización de pagos;
// sin pagos → no hay documento que emitir todavía.
// Botón de factura de una orden. compact: etiqueta corta, para cuando el botón ocupa media fila.
function billingButtonHtml(o, balance, extraClass = '', compact = false) {
  const base = `${extraClass} h-9 min-w-0 px-2 whitespace-nowrap text-xs rounded-lg font-bold transition flex items-center justify-center gap-1.5 border`;
  if (o.invoice) {
    return `<button type="button" onclick="openInvoicePdfById(${o.invoice.id})" class="${base} bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100" title="Ver la factura de esta orden">
      <i class="fa-solid fa-receipt"></i><span class="truncate">Factura ${escapeHtml(o.invoice.display_number)}</span>
    </button>`;
  }
  if (balance <= 0 && clientDebtOrders(o).length > 0) {
    return `<button type="button" onclick="openInvoiceModal(${o.id})" class="${base} bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100" title="El cliente debe en otra orden: se factura cuando esté al día">
      <i class="fa-solid fa-triangle-exclamation"></i><span class="truncate">${compact ? 'Cliente debe' : 'Cliente con deuda'}</span>
    </button>`;
  }
  if (balance <= 0) {
    return `<button type="button" onclick="openInvoiceModal(${o.id})" class="${base} bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100" title="Emitir la factura de esta orden">
      <i class="fa-solid fa-receipt"></i><span class="truncate">Facturar</span>
    </button>`;
  }
  if ((o.payments || []).length > 0) {
    return `<button type="button" onclick="openStatementById(${o.id})" class="${base} bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100" title="La orden tiene saldo: se emite una actualización de pagos, no una factura">
      <i class="fa-solid fa-file-invoice-dollar"></i><span class="truncate">${compact ? 'Act. de pagos' : 'Actualización de pagos'}</span>
    </button>`;
  }
  return `<button type="button" onclick="notify('Esta orden no tiene pagos. Registra un abono para emitir una actualización de pagos, o el pago completo para facturar.', 'info', 'Sin pagos registrados')" class="${base} bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed" title="Sin pagos registrados">
    <i class="fa-solid fa-receipt"></i><span class="truncate">Sin pagos</span>
  </button>`;
}

function openStatementById(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (order) openPdfModal(order, 'statement');
}

// --- IVA DE LA ORDEN: se suma ENCIMA del presupuesto. Con IVA, el cliente debe pagar
// presupuesto + IVA antes de facturar. Lo valida el servidor (acción /tax/ de la orden). ---

// Filas de presupuesto para los PDF de la orden: con IVA se desglosa.
function orderTotalRowsHtml(item) {
  if (!item.taxAmount) {
    return `<div class="flex justify-between"><span>Presupuesto Total Acordado:</span><span class="font-bold text-brandBlue">${formatCOP(item.costTotal)} COP</span></div>`;
  }
  return `
    <div class="flex justify-between"><span>Presupuesto Acordado:</span><span class="font-bold text-slate-700">${formatCOP(item.costBase)} COP</span></div>
    <div class="flex justify-between"><span>IVA (${item.taxRate}%):</span><span class="font-bold text-slate-700">${formatCOP(item.taxAmount)} COP</span></div>
    <div class="flex justify-between border-t border-slate-100 pt-1"><span class="font-bold">Total con IVA:</span><span class="font-bold text-brandBlue">${formatCOP(item.costTotal)} COP</span></div>`;
}

// Lo mismo para los mensajes de WhatsApp.
function orderTotalLines(item, label) {
  if (!item.taxAmount) return `💵 *${label}:* ${formatCOP(item.costTotal)} COP\n`;
  return `💵 *${label}:* ${formatCOP(item.costBase)} COP\n` +
         `🧾 *IVA (${item.taxRate}%):* ${formatCOP(item.taxAmount)} COP\n` +
         `💵 *Total con IVA:* ${formatCOP(item.costTotal)} COP\n`;
}

function renderPaymentTaxRow(order) {
  const row = document.getElementById('payment-tax-row');
  if (!row) return;
  if (order.invoice) {
    row.innerHTML = order.taxAmount > 0
      ? `Incluye IVA (${order.taxRate}%): ${formatCOP(order.taxAmount)} • facturada`
      : 'Sin IVA • facturada';
    return;
  }
  row.innerHTML = order.taxAmount > 0
    ? `Incluye IVA (${order.taxRate}%): ${formatCOP(order.taxAmount)} • <button type="button" onclick="setOrderTax(${order.id}, 0)" class="font-bold text-rose-600 underline">Quitar IVA</button>`
    : `Sin IVA • <button type="button" onclick="setOrderTax(${order.id}, 19)" class="font-bold text-brandBlue underline">Sumar IVA (19%)</button>`;
}

function renderInvoiceTaxNotice(order) {
  const box = document.getElementById('invoice-tax-notice');
  if (!box) return;
  if (order.taxRate > 0) {
    box.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-600 mr-1"></i>La orden incluye IVA (${order.taxRate}%) de ${formatCOP(order.taxAmount)}, ya pagado.`;
    return;
  }
  const tax = Math.round(order.costBase * 19) / 100;
  box.innerHTML = `
    <span>Factura sin IVA. Para facturar con IVA (19%), el cliente debe pagar ${formatCOP(tax)} más.</span>
    <button type="button" onclick="setOrderTax(${order.id}, 19)" class="block mt-1.5 font-bold text-brandBlue underline">Sumar IVA a la orden</button>`;
}

async function setOrderTax(orderId, rate) {
  const order = orders.find(o => o.id === orderId);
  if (!order) return;
  const tax = Math.round(order.costBase * 19) / 100;
  const ok = await confirmDialog(rate > 0
    ? {
      title: 'Sumar IVA a la orden',
      html: `<p style="margin:0">Se suma el IVA (19%) de <strong>${formatCOP(tax)}</strong> al presupuesto de ${formatCOP(order.costBase)}.</p>`
        + `<p style="margin:8px 0 0">El total queda en <strong>${formatCOP(order.costBase + tax)}</strong> y el cliente debe pagar el IVA antes de facturar.</p>`,
      confirmText: 'Sumar IVA',
    }
    : {
      title: 'Quitar IVA de la orden',
      text: `El total vuelve a ${formatCOP(order.costBase)}.`,
      confirmText: 'Quitar IVA',
      danger: true,
    });
  if (!ok) return;
  try {
    await setOrderTaxApi(orderId, rate);
    await refreshOrders();
    const updated = orders.find(o => o.id === orderId);
    if (activePaymentOrderId === orderId) renderPaymentModal();
    if (activeInvoiceOrderId === orderId) {
      closeInvoiceModal();
      const balance = (updated.costTotal || 0) - (updated.costAdvance || 0);
      if (balance > 0) {
        notify(`La orden #${updated.displayId} ahora tiene un saldo de ${formatCOP(balance)} COP por el IVA. Registra el pago y luego emite la factura.`, 'info', 'IVA sumado');
      }
    } else {
      toast(rate > 0 ? 'IVA sumado a la orden' : 'IVA quitado de la orden');
    }
  } catch (err) {
    notifyError(`No se pudo cambiar el IVA: ${err.message}`);
  }
}

// Otras órdenes del mismo cliente que todavía deben: mientras haya alguna no se le factura.
function clientDebtOrders(order) {
  if (!order.clientId) return [];
  return orders.filter(x => x.clientId === order.clientId && x.id !== order.id && (x.costTotal || 0) - (x.costAdvance || 0) > 0);
}

function openInvoiceModal(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) return;
  const balance = (order.costTotal || 0) - (order.costAdvance || 0);
  if (balance > 0) {
    notify(`La orden #${order.displayId} tiene un saldo pendiente de ${formatCOP(balance)} COP. Solo se factura cuando esté pagada en su totalidad.`, 'warning', 'Saldo pendiente');
    return;
  }
  const owing = clientDebtOrders(order);
  if (owing.length > 0) {
    const list = owing.map(x => `#${x.displayId} (${formatCOP(x.costTotal - x.costAdvance)})`).join(', ');
    notify(`${order.clientName} tiene saldo pendiente en ${owing.length === 1 ? 'la orden' : 'las órdenes'} ${list}. Solo se factura cuando el cliente esté al día.`, 'warning', 'Cliente con deuda');
    return;
  }
  activeInvoiceOrderId = orderId;
  invoiceItemCounter = 0;
  document.getElementById('invoice-items-container').innerHTML = '';
  // El IVA de la factura es el de la orden: se suma en Pagos o con el botón de abajo.
  const taxSelect = document.getElementById('invoice-tax-rate');
  taxSelect.value = String(order.taxRate > 0 ? 19 : 0);
  taxSelect.disabled = true;
  renderInvoiceTaxNotice(order);
  document.getElementById('invoice-notes').value = '';
  document.getElementById('invoice-order-label').innerText = `Orden #${order.displayId} - ${order.clientName}`;

  // Si la orden salió de una cotización se usan sus ítems; si no, un ítem con el presupuesto.
  const quote = quotes.find(q => q.orderId === order.id);
  if (quote && quote.items.length > 0) {
    quote.items.forEach(it => addInvoiceItemBlock(it.desc, it.qty, it.price));
  } else {
    const devices = (order.devices || []).map(d => `${d.brand} ${d.model}`.trim()).join(', ');
    addInvoiceItemBlock(`Servicio técnico${devices ? ` - ${devices}` : ''}`, 1, order.costBase || 0);
  }
  document.getElementById('invoice-order-total-hint').innerText =
    order.taxAmount > 0
      ? `Presupuesto: ${formatCOP(order.costBase)} + IVA ${formatCOP(order.taxAmount)} = ${formatCOP(order.costTotal)} COP • Pagado: ${formatCOP(order.costAdvance)} COP`
      : `Presupuesto de la orden: ${formatCOP(order.costTotal)} COP • Pagado: ${formatCOP(order.costAdvance)} COP`;
  recalcInvoiceTotals();
  document.getElementById('invoice-modal').classList.remove('hidden');
}

function closeInvoiceModal() {
  document.getElementById('invoice-modal').classList.add('hidden');
  activeInvoiceOrderId = null;
}

function addInvoiceItemBlock(desc = '', qty = 1, price = '') {
  invoiceItemCounter++;
  const container = document.getElementById('invoice-items-container');
  const row = document.createElement('div');
  row.className = 'invoice-item grid grid-cols-12 gap-1.5 items-center';
  row.innerHTML = `
    <input type="text" class="invoice-item-desc col-span-6 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brandOrange" placeholder="Descripción" maxlength="255">
    <input type="number" class="invoice-item-qty col-span-2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-center focus:outline-none focus:ring-2 focus:ring-brandOrange" min="1" oninput="recalcInvoiceTotals()">
    <input type="number" class="invoice-item-price col-span-3 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-bold text-brandBlue focus:outline-none focus:ring-2 focus:ring-brandOrange" min="0" placeholder="Precio" oninput="recalcInvoiceTotals()">
    <button type="button" class="col-span-1 text-rose-500 hover:text-rose-700 text-xs" title="Quitar ítem" onclick="this.parentElement.remove(); recalcInvoiceTotals();">
      <i class="fa-solid fa-xmark"></i>
    </button>
  `;
  // Los valores se asignan por propiedad (no dentro del HTML) para no tener que escaparlos.
  row.querySelector('.invoice-item-desc').value = desc;
  row.querySelector('.invoice-item-qty').value = qty;
  row.querySelector('.invoice-item-price').value = price;
  container.appendChild(row);
  recalcInvoiceTotals();
}

function readInvoiceItems() {
  return [...document.querySelectorAll('#invoice-items-container .invoice-item')].map(row => ({
    description: row.querySelector('.invoice-item-desc').value.trim(),
    quantity: parseInt(row.querySelector('.invoice-item-qty').value, 10) || 0,
    unit_price: parseFloat(row.querySelector('.invoice-item-price').value) || 0,
  }));
}

// Vista previa; el valor oficial lo calcula el servidor al emitir.
function recalcInvoiceTotals() {
  const subtotal = readInvoiceItems().reduce((sum, it) => sum + it.quantity * it.unit_price, 0);
  const rate = parseFloat(document.getElementById('invoice-tax-rate').value) || 0;
  const tax = Math.round(subtotal * rate) / 100;
  document.getElementById('invoice-subtotal').innerText = `${formatCOP(subtotal)} COP`;
  document.getElementById('invoice-tax').innerText = `${formatCOP(tax)} COP`;
  document.getElementById('invoice-tax-label').innerText = `IVA (${rate}%)`;
  document.getElementById('invoice-total').innerText = `${formatCOP(subtotal + tax)} COP`;
}

async function submitInvoice() {
  if (activeInvoiceOrderId === null) return;
  const items = readInvoiceItems();
  if (items.length === 0 || items.some(it => !it.description || it.quantity < 1)) {
    notify('Cada ítem necesita descripción y una cantidad de al menos 1.', 'warning');
    return;
  }

  const btn = document.getElementById('invoice-submit-btn');
  btn.disabled = true;
  try {
    const raw = await createInvoiceApi({
      order_id: activeInvoiceOrderId,
      tax_rate: document.getElementById('invoice-tax-rate').value,
      notes: document.getElementById('invoice-notes').value.trim(),
      items: items.map(it => ({ ...it, unit_price: it.unit_price.toFixed(2) })),
    });
    const invoice = normalizeInvoice(raw);
    closeInvoiceModal();
    await Promise.all([refreshOrders(), refreshInvoices()]);
    openPdfModal(invoice, 'invoice');
  } catch (err) {
    notifyError(`No se pudo emitir la factura: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

function renderInvoices() {
  const container = document.getElementById('invoices-list');
  if (!container) return;
  const badge = document.getElementById('invoices-count-badge');
  if (badge) badge.innerText = `${invoices.length} factura${invoices.length === 1 ? '' : 's'}`;

  if (invoices.length === 0) {
    container.innerHTML = `<p class="text-center text-xs text-slate-400 py-4">Aún no hay facturas emitidas.</p>`;
    return;
  }

  container.innerHTML = invoices.map(inv => `
    <div class="bg-slate-50 p-2.5 rounded-xl border border-slate-200 flex justify-between items-center gap-2 text-xs ${inv.status === 'Anulada' ? 'opacity-60' : ''}">
      <div class="min-w-0">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="font-extrabold text-brandBlue">Factura ${escapeHtml(inv.displayId)}</span>
          <span class="text-[10px] text-slate-400">${inv.date}</span>
        </div>
        <p class="font-bold text-slate-700 mt-0.5 truncate">${escapeHtml(inv.clientName)}</p>
        <p class="text-[10px] text-slate-500">${inv.orderDisplayId ? `Orden #${inv.orderDisplayId}` : 'Orden eliminada'} • ${inv.taxRate > 0 ? `IVA ${inv.taxRate}%` : 'Sin IVA'}</p>
      </div>
      <div class="text-right flex flex-col items-end gap-1 shrink-0">
        <span class="font-black text-brandOrange ${inv.status === 'Anulada' ? 'line-through' : ''}">${formatCOP(inv.total)} COP</span>
        ${inv.status === 'Anulada'
          ? `<span class="text-[10px] bg-rose-100 text-rose-800 border border-rose-300 px-2 py-0.5 rounded-md font-bold">Anulada</span>`
          : `<span class="text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-md font-bold">Emitida</span>`}
        <div class="flex gap-1">
          <button type="button" onclick="openInvoicePdfById(${inv.id})" class="bg-brandBlue text-white text-[10px] px-2.5 py-1 rounded-lg font-bold hover:bg-slate-800 transition">
            <i class="fa-solid fa-eye mr-1"></i> Ver PDF / Enviar
          </button>
          ${inv.status === 'Anulada' ? '' : `
          <button type="button" onclick="annulInvoice(${inv.id})" class="text-rose-500 hover:text-rose-700 px-1.5 py-1 text-[10px] font-bold" title="Anular factura">
            <i class="fa-solid fa-ban"></i>
          </button>`}
        </div>
      </div>
    </div>
  `).join('');
}

// Se pide la factura al servidor al abrirla: la lista local puede no tenerla todavía
// (emitida en otro equipo o después de cargar la página) y así lo pagado y el saldo
// de la orden salen al día. Sin conexión se usa la copia local, si la hay.
async function openInvoicePdfById(invoiceId) {
  let inv = null;
  try {
    inv = normalizeInvoice(await fetchInvoiceApi(invoiceId));
    invoices = invoices.some(item => item.id === inv.id)
      ? invoices.map(item => item.id === inv.id ? inv : item)
      : [inv, ...invoices];
    renderInvoices();
  } catch (err) {
    inv = invoices.find(item => item.id === invoiceId) || null;
    if (!inv) {
      notifyError(`No se pudo abrir la factura: ${err.message}`);
      return;
    }
  }
  openPdfModal(inv, 'invoice');
}

async function annulInvoice(invoiceId) {
  const inv = invoices.find(item => item.id === invoiceId);
  if (!inv) return;
  if (!(await confirmDialog({
    title: `¿Anular la factura ${inv.displayId}?`,
    text: 'No se borra: queda registrada como anulada y la orden se podrá facturar de nuevo.',
    confirmText: 'Sí, anular',
    danger: true,
  }))) return;
  try {
    await annulInvoiceApi(invoiceId);
    await Promise.all([refreshInvoices(), refreshOrders()]);
  } catch (err) {
    notifyError(`No se pudo anular la factura: ${err.message}`);
  }
}

// --- PAGOS: registrar abonos posteriores hasta cancelar el saldo de la orden ---

function openPaymentModal(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) return;
  activePaymentOrderId = orderId;
  document.getElementById('payment-method').value = 'Efectivo';
  document.getElementById('payment-note').value = '';
  renderPaymentModal();
  document.getElementById('payment-modal').classList.remove('hidden');
}

function closePaymentModal() {
  document.getElementById('payment-modal').classList.add('hidden');
  activePaymentOrderId = null;
}

function renderPaymentModal() {
  const order = orders.find(o => o.id === activePaymentOrderId);
  if (!order) return;
  const balance = (order.costTotal || 0) - (order.costAdvance || 0);

  document.getElementById('payment-order-label').innerText = `Orden #${order.displayId} - ${order.clientName}`;
  document.getElementById('payment-total').innerText = `$${order.costTotal.toLocaleString('es-CO')}`;
  renderPaymentTaxRow(order);
  document.getElementById('payment-paid').innerText = `$${order.costAdvance.toLocaleString('es-CO')}`;
  document.getElementById('payment-balance').innerText = `$${balance.toLocaleString('es-CO')}`;

  const amountInput = document.getElementById('payment-amount');
  amountInput.value = balance > 0 ? balance : '';
  amountInput.max = balance;
  document.getElementById('payment-form').classList.toggle('hidden', balance <= 0);
  document.getElementById('payment-settled').classList.toggle('hidden', balance > 0);

  const list = document.getElementById('payment-history');
  if (order.payments.length === 0) {
    list.innerHTML = `<p class="text-[11px] text-slate-400 italic text-center py-2">Sin pagos registrados.</p>`;
    return;
  }
  list.innerHTML = order.payments.map(p => `
    <div class="flex justify-between items-center bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-[11px]">
      <div>
        <span class="font-bold text-emerald-600">$${p.amount.toLocaleString('es-CO')}</span>
        <span class="text-slate-500">• ${p.method}${p.note ? ` • ${p.note}` : ''}</span>
        <span class="block text-[10px] text-slate-400">${p.date}</span>
      </div>
      <button type="button" onclick="deletePayment(${p.id})" class="text-rose-500 hover:text-rose-700 px-1 text-xs" title="Eliminar pago">
        <i class="fa-solid fa-trash-can"></i>
      </button>
    </div>
  `).join('');
}

function replaceOrder(rawOrder) {
  const updated = normalizeOrder(rawOrder);
  orders = orders.map(o => o.id === updated.id ? updated : o);
  renderOrders();
  renderClientHistory();
  renderPaymentModal();
  renderTrackingModal();
  updateStats();
}

async function submitPayment() {
  if (activePaymentOrderId === null) return;
  const amount = parseFloat(document.getElementById('payment-amount').value) || 0;
  if (amount <= 0) {
    notify('Ingresa un monto mayor que cero.', 'warning');
    return;
  }

  const btn = document.getElementById('payment-submit-btn');
  btn.disabled = true;
  try {
    const raw = await addOrderPaymentApi(activePaymentOrderId, {
      amount: amount.toFixed(2),
      method: document.getElementById('payment-method').value,
      note: document.getElementById('payment-note').value.trim(),
    });
    document.getElementById('payment-note').value = '';
    replaceOrder(raw);
  } catch (err) {
    notifyError(`No se pudo registrar el pago: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

async function deletePayment(paymentId) {
  if (activePaymentOrderId === null) return;
  if (!(await confirmDialog({
    title: '¿Eliminar este pago?',
    text: 'El saldo de la orden aumentará en ese valor.',
    confirmText: 'Sí, eliminar pago',
    danger: true,
  }))) return;
  try {
    replaceOrder(await deleteOrderPaymentApi(activePaymentOrderId, paymentId));
  } catch (err) {
    notifyError(`No se pudo eliminar el pago: ${err.message}`);
  }
}

async function deleteQuote(quoteId) {
  const quote = quotes.find(q => q.id === quoteId);
  if (!quote) return;
  if (!(await confirmDialog({
    title: `¿Eliminar la Cotización #${quote.displayId}?`,
    text: 'Se borra con todos sus ítems.',
    confirmText: 'Sí, eliminar',
    danger: true,
  }))) return;

  try {
    await deleteQuoteApi(quoteId);
    quotes = quotes.filter(q => q.id !== quoteId);
    renderQuotes();
    updateStats();
  } catch (err) {
    notifyError(`No se pudo eliminar la cotización: ${err.message}`);
  }
}

async function updateStats() {
  const range = document.getElementById('date-range-filter')?.value || 'all';

  try {
    const stats = await fetchStats(range);

    const statBilled = document.getElementById('stat-billed');
    const statCollected = document.getElementById('stat-collected');
    const statPendingMoney = document.getElementById('stat-pending-money');
    const statTotal = document.getElementById('stat-total');
    const statPending = document.getElementById('stat-pending');
    const statQuotes = document.getElementById('stat-quotes');

    if (statBilled) statBilled.innerText = `$${Number(stats.total_billed).toLocaleString('es-CO')}`;
    if (statCollected) statCollected.innerText = `$${Number(stats.total_collected).toLocaleString('es-CO')}`;
    if (statPendingMoney) statPendingMoney.innerText = `$${Number(stats.total_pending_money).toLocaleString('es-CO')}`;
    if (statTotal) statTotal.innerText = stats.total_orders;
    if (statPending) statPending.innerText = stats.pending_orders;
    if (statQuotes) statQuotes.innerText = stats.quotes_count;
  } catch (err) {
    console.error('No se pudieron cargar las estadísticas:', err);
  }
}

function openPdfModal(item, type = 'order') {
  activeItemForModal = item;
  activeModalType = type;

  const modal = document.getElementById('pdf-modal');
  const badgeType = document.getElementById('pdf-badge-type');
  const docLabel = document.getElementById('pdf-doc-label');
  const orderIdElem = document.getElementById('pdf-order-id');
  const pdfDate = document.getElementById('pdf-date');
  const clientName = document.getElementById('pdf-client-name');
  const clientDoc = document.getElementById('pdf-client-doc');
  const clientPhone = document.getElementById('pdf-client-phone');
  const contentTitle = document.getElementById('pdf-content-title');
  const devicesList = document.getElementById('pdf-devices-list');
  const financialBreakdown = document.getElementById('pdf-financial-breakdown');
  const tableHeaderTitle = document.getElementById('pdf-table-header-title');
  const modalHeaderTitle = document.getElementById('modal-header-title');
  const extraStatusBox = document.getElementById('pdf-extra-status-box');
  const signatureRender = document.getElementById('pdf-signature-render');

  if (!modal) return;

  // Términos y firmas aplican a la orden y la cotización; la factura no los lleva.
  const isPaymentDoc = type === 'invoice' || type === 'statement';
  document.getElementById('pdf-terms-box').classList.toggle('hidden', isPaymentDoc);
  document.getElementById('pdf-signatures-box').classList.toggle('hidden', isPaymentDoc);
  // El número de factura ya trae prefijo (FV-0001): sin el "#" de órdenes y cotizaciones.
  document.getElementById('pdf-doc-hash').classList.toggle('hidden', type === 'invoice');

  pdfDate.innerText = item.date || '--/--/----';
  clientName.innerText = item.clientName || '--';
  clientDoc.innerText = item.clientDoc || 'N/A';
  clientPhone.innerText = item.clientPhone || '--';

  if (type === 'order') {
    modalHeaderTitle.innerHTML = `<i class="fa-solid fa-file-invoice text-brandOrange"></i> Comprobante de Orden de Servicio`;
    badgeType.innerText = 'COMPROBANTE DE RECEPCIÓN';
    docLabel.innerText = 'ORDEN';
    orderIdElem.innerText = item.displayId;
    contentTitle.innerHTML = `<i class="fa-solid fa-mobile-screen text-brandOrange mr-1"></i> Especificaciones de Equipos e Inventario`;
    tableHeaderTitle.innerText = 'Descripción del Servicio / Presupuesto';

    extraStatusBox.innerHTML = `
      <span class="text-slate-400 block font-bold text-[9px] uppercase tracking-wider">Estado de Ingreso</span>
      <span class="inline-block mt-0.5 bg-amber-100 text-amber-900 border border-amber-300 font-bold px-2 py-0.5 rounded text-[10px]">
        ● ${item.status || 'RECIBIDO'}
      </span>
    `;

    devicesList.innerHTML = (item.devices || []).map((d, index) => {
      let photosHtml = '';
      if (d.photos && d.photos.length > 0) {
        photosHtml = `
          <div class="mt-1 pt-1 border-t border-slate-200">
            <span class="text-[9px] font-bold text-slate-500 block mb-1">Registro Fotográfico del Estado Físico:</span>
            <div class="flex gap-2 overflow-x-auto">
              ${d.photos.map(p => `<img src="${p}" crossorigin="anonymous" class="h-16 w-16 object-cover rounded-lg border border-slate-300 shadow-sm" alt="Foto Estado Físico" />`).join('')}
            </div>
          </div>
        `;
      }

      return `
        <div class="bg-slate-50 p-2 rounded-lg border border-slate-200 text-[10px] space-y-1">
          <div class="flex justify-between font-extrabold text-brandBlue">
            <span>Equipo #${index + 1}: [${d.category}] ${d.brand} ${d.model}</span>
            <span class="text-slate-600">Clave: ${d.pass || 'Sin clave'}</span>
          </div>
          <p><strong class="text-slate-700">Serie/IMEI:</strong> ${d.serial || 'N/A'} | <strong class="text-slate-700">Estado Físico:</strong> ${d.cosmetic || 'Normal'}</p>
          <p><strong class="text-slate-700">Accesorios:</strong> ${d.accessories || 'Ninguno'}</p>
          <p class="text-brandOrange font-bold"><strong class="text-slate-700">Falla / Servicio:</strong> ${d.issue}</p>
          ${photosHtml}
        </div>
      `;
    }).join('');

    const balance = (item.costTotal || 0) - (item.costAdvance || 0);
    financialBreakdown.innerHTML = `
      ${orderTotalRowsHtml(item)}
      ${(item.payments || []).map(p => `
        <div class="flex justify-between text-emerald-600 text-[10px]">
          <span>${p.note || 'Pago'} (${p.method}) - ${p.date}:</span>
          <span class="font-bold">$${p.amount.toLocaleString('es-CO')} COP</span>
        </div>
      `).join('')}
      <div class="flex justify-between text-emerald-600">
        <span>Total Pagado:</span>
        <span class="font-bold">$${(item.costAdvance || 0).toLocaleString('es-CO')} COP</span>
      </div>
      <div class="flex justify-between text-brandOrange font-extrabold border-t border-slate-200 pt-1 text-xs">
        <span>${balance > 0 ? 'Saldo Pendiente por Cancelar:' : 'Orden Pagada en su Totalidad'}</span>
        <span>$${balance.toLocaleString('es-CO')} COP</span>
      </div>
    `;

    if (item.signature) {
      signatureRender.innerHTML = `<img src="${item.signature}" crossorigin="anonymous" class="max-h-10 object-contain mx-auto" alt="Firma del Cliente" />`;
    } else {
      signatureRender.innerHTML = `<span class="text-[9px] text-slate-300 italic">Sin firma digital registrada</span>`;
    }

  } else if (type === 'statement') {
    // Actualización de pagos: la orden todavía tiene saldo, así que no se factura.
    // No tiene número propio ni se guarda: refleja los pagos al momento de emitirla.
    const balance = (item.costTotal || 0) - (item.costAdvance || 0);
    modalHeaderTitle.innerHTML = `<i class="fa-solid fa-file-invoice-dollar text-brandOrange"></i> Actualización de Pagos`;
    badgeType.innerText = 'ACTUALIZACIÓN DE PAGOS';
    docLabel.innerText = 'ORDEN';
    orderIdElem.innerText = item.displayId;
    pdfDate.innerText = `Emitida: ${formatDateTime(new Date().toISOString())}`;
    contentTitle.innerHTML = `<i class="fa-solid fa-mobile-screen text-brandOrange mr-1"></i> Equipos de la Orden`;
    tableHeaderTitle.innerText = 'Estado de Pagos';

    extraStatusBox.innerHTML = `
      <span class="text-slate-400 block font-bold text-[9px] uppercase tracking-wider">Estado de la Orden</span>
      <span class="inline-block mt-0.5 ${statusBadgeClass(item.status)} border font-bold px-2 py-0.5 rounded text-[10px]">● ${escapeHtml(item.status)}</span>
      <p class="text-[10px] font-bold text-slate-500 mt-1">Recibida: ${item.date}</p>
    `;

    devicesList.innerHTML = (item.devices || []).map(d => `
      <div class="bg-slate-50 p-2 rounded-lg border border-slate-200 text-[10px]">
        <p class="font-extrabold text-brandBlue">[${escapeHtml(d.category)}] ${escapeHtml(d.brand)} ${escapeHtml(d.model)}</p>
        <p><strong class="text-slate-700">Servicio:</strong> ${escapeHtml(d.issue)}</p>
      </div>
    `).join('') + `
      <p class="text-[9px] text-slate-400 italic">Este documento no es una factura. La factura se emite cuando la orden esté pagada en su totalidad.</p>
    `;

    financialBreakdown.innerHTML = `
      ${orderTotalRowsHtml(item)}
      ${(item.payments || []).map(p => `
        <div class="flex justify-between text-emerald-600 text-[10px]">
          <span>${escapeHtml(p.note || 'Pago')} (${escapeHtml(p.method)}) - ${p.date}:</span>
          <span class="font-bold">${formatCOP(p.amount)} COP</span>
        </div>
      `).join('')}
      <div class="flex justify-between text-emerald-600 border-t border-slate-100 pt-1">
        <span>Total Abonado:</span>
        <span class="font-bold">${formatCOP(item.costAdvance)} COP</span>
      </div>
      <div class="flex justify-between text-brandOrange font-extrabold border-t border-slate-200 pt-1 text-xs">
        <span>Saldo Pendiente por Cancelar:</span>
        <span>${formatCOP(balance)} COP</span>
      </div>
    `;

  } else if (type === 'invoice') {
    const annulled = item.status === 'Anulada';
    modalHeaderTitle.innerHTML = `<i class="fa-solid fa-receipt text-brandOrange"></i> Factura de Venta`;
    badgeType.innerText = annulled ? 'FACTURA ANULADA' : 'FACTURA DE VENTA';
    docLabel.innerText = 'FACTURA';
    orderIdElem.innerText = item.displayId;
    contentTitle.innerHTML = `<i class="fa-solid fa-circle-info text-brandOrange mr-1"></i> Información de la Factura`;
    tableHeaderTitle.innerText = 'Descripción / Cantidad';

    extraStatusBox.innerHTML = `
      <span class="text-slate-400 block font-bold text-[9px] uppercase tracking-wider">Estado</span>
      <span class="inline-block mt-0.5 ${annulled ? 'bg-rose-100 text-rose-900 border-rose-300' : 'bg-emerald-100 text-emerald-900 border-emerald-300'} border font-bold px-2 py-0.5 rounded text-[10px]">
        ● ${annulled ? `ANULADA ${item.annulledAt || ''}` : 'EMITIDA'}
      </span>
      <p class="text-[10px] font-bold text-slate-700 mt-1">${item.orderDisplayId ? `Orden de servicio #${item.orderDisplayId}` : ''}</p>
    `;

    devicesList.innerHTML = `
      <div class="bg-slate-50 p-2 rounded-lg border border-slate-200 text-[10px] space-y-1">
        ${item.clientEmail ? `<p><strong class="text-slate-700">Correo:</strong> ${escapeHtml(item.clientEmail)}</p>` : ''}
        ${item.clientAddress ? `<p><strong class="text-slate-700">Dirección:</strong> ${escapeHtml(item.clientAddress)}</p>` : ''}
        ${item.notes ? `<p><strong class="text-brandBlue">Notas:</strong> ${escapeHtml(item.notes)}</p>` : ''}
        <p class="text-[9px] text-slate-400 italic">Documento interno de venta. No reemplaza la factura electrónica de la DIAN.</p>
      </div>
    `;

    financialBreakdown.innerHTML = (item.items || []).map(it => `
      <div class="flex justify-between text-[11px] border-b border-slate-100 pb-1 gap-2">
        <span>${escapeHtml(it.desc)} (x${it.qty} • ${formatCOP(it.price)})</span>
        <span class="font-bold text-slate-800 shrink-0">${formatCOP(it.total)} COP</span>
      </div>
    `).join('') + `
      <div class="flex justify-between text-[11px] pt-1">
        <span>Subtotal:</span>
        <span class="font-bold">${formatCOP(item.subtotal)} COP</span>
      </div>
      <div class="flex justify-between text-[11px]">
        <span>IVA (${item.taxRate}%):</span>
        <span class="font-bold">${formatCOP(item.taxAmount)} COP</span>
      </div>
      <div class="flex justify-between text-brandBlue font-extrabold text-xs border-t border-slate-200 pt-1">
        <span>TOTAL FACTURADO:</span>
        <span>${formatCOP(item.total)} COP</span>
      </div>
      ${item.orderPaid !== null ? `
      <div class="flex justify-between text-emerald-600 text-[11px]">
        <span>Pagado a la fecha (orden):</span>
        <span class="font-bold">${formatCOP(item.orderPaid)} COP</span>
      </div>
      <div class="flex justify-between text-brandOrange font-extrabold text-[11px]">
        <span>${item.orderBalance > 0 ? 'Saldo pendiente de la orden:' : 'Orden pagada en su totalidad'}</span>
        <span>${formatCOP(item.orderBalance)} COP</span>
      </div>` : ''}
    `;

  } else {
    modalHeaderTitle.innerHTML = `<i class="fa-solid fa-calculator text-brandOrange"></i> Comprobante de Cotización`;
    badgeType.innerText = 'COTIZACIÓN FORMAL';
    docLabel.innerText = 'COTIZACIÓN';
    orderIdElem.innerText = item.displayId;
    contentTitle.innerHTML = `<i class="fa-solid fa-list-check text-brandOrange mr-1"></i> Detalles y Condiciones de Oferta`;
    tableHeaderTitle.innerText = 'Ítems / Servicios / Repuestos';

    extraStatusBox.innerHTML = `
      <span class="text-slate-400 block font-bold text-[9px] uppercase tracking-wider">Condiciones de Oferta</span>
      <p class="text-[10px] font-bold text-slate-700 mt-0.5">Validez: ${item.validityDays || 8} días hábiles</p>
      <p class="text-[9px] text-slate-500">Entrega estimada: ${item.deliveryTime || '24-48 horas'}</p>
    `;

    devicesList.innerHTML = `
      <div class="bg-slate-50 p-2 rounded-lg border border-slate-200 text-[10px] space-y-1">
        <p><strong class="text-brandBlue">Notas Adicionales:</strong> ${item.notes || 'Cotización de repuestos y servicios técnicos especializados.'}</p>
      </div>
    `;

    financialBreakdown.innerHTML = (item.items || []).map(it => `
      <div class="flex justify-between text-[11px] border-b border-slate-100 pb-1">
        <span>${it.desc} (x${it.qty})</span>
        <span class="font-bold text-slate-800">$${(it.total || 0).toLocaleString('es-CO')} COP</span>
      </div>
    `).join('') + `
      <div class="flex justify-between text-brandBlue font-extrabold text-xs pt-1">
        <span>TOTAL COTIZADO:</span>
        <span>$${(item.totalAmount || 0).toLocaleString('es-CO')} COP</span>
      </div>
    `;

    signatureRender.innerHTML = `<span class="text-[9px] text-slate-400 italic">Cotización Digital Validada</span>`;
  }

  modal.classList.remove('hidden');
}

function closePdfModal() {
  const modal = document.getElementById('pdf-modal');
  if (modal) modal.classList.add('hidden');
}

// Teléfono al que se escribe: el actual del cliente en el directorio (la orden guarda el que
// tenía al crearse y pudo cambiar). Facturas y cotizaciones lo toman de su orden, si la tienen.
function linkedClient(item) {
  const order = item.clientId !== undefined ? item : orders.find(o => o.id === item.orderId);
  return order && order.clientId ? clients.find(c => c.id === order.clientId) || null : null;
}

function contactPhone(item) {
  const client = linkedClient(item);
  return (client && client.phone) || item.clientPhone || '';
}

function contactName(item) {
  const client = linkedClient(item);
  return (client && client.name) || item.clientName || '';
}

// Teléfono en el formato de WhatsApp (Colombia: 57 + 10 dígitos).
function whatsAppPhone(rawPhone) {
  let phone = (rawPhone || '').replace(/\D/g, '');
  if (phone.length === 10) phone = '57' + phone;
  return phone;
}

// Enlace al chat con el mensaje ya escrito. Se usa api.whatsapp.com/send y no wa.me:
// wa.me redirige y en esa redirección los emojis pueden llegar dañados (se ven como �).
function whatsAppUrl(phone, text) {
  return `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(text)}`;
}

// Mensaje completo en texto del documento abierto. Se usa cuando no se puede adjuntar el PDF
// (app Android sin los plugins de compartir).
function buildWhatsAppText() {
  let msg = "";

  if (activeModalType === 'order') {
    const balance = (activeItemForModal.costTotal || 0) - (activeItemForModal.costAdvance || 0);
    msg = `*InRepair Tech - Comprobante de Recepción* 🛠️\n` +
          `*Orden de Servicio #:* ${activeItemForModal.displayId}\n` +
          `*Cliente:* ${activeItemForModal.clientName}\n` +
          `*Doc/NIT:* ${activeItemForModal.clientDoc || 'N/A'}\n\n` +
          `📱 *Equipos Ingresados:*\n` +
          (activeItemForModal.devices || []).map(d => `- [${d.category}] ${d.brand} ${d.model}\n  *Falla:* ${d.issue}`).join('\n') + `\n\n` +
          orderTotalLines(activeItemForModal, 'Presupuesto Total') +
          `📥 *Pagado:* $${(activeItemForModal.costAdvance || 0).toLocaleString('es-CO')} COP\n` +
          `💰 *Saldo Pendiente:* $${balance.toLocaleString('es-CO')} COP\n\n` +
          trackingLine(activeItemForModal) +
          `📍 *Sede:* Cra 15 # 78-33 Unilago lc 2-254 Almacolor, Bogotá\n` +
          `📞 *Contacto:* PBX/WhatsApp 350 576 5007`;
  } else if (activeModalType === 'statement') {
    const o = activeItemForModal;
    const balance = (o.costTotal || 0) - (o.costAdvance || 0);
    msg = `*InRepair Tech - Actualización de Pagos* 💵\n` +
          `*Orden de Servicio #:* ${o.displayId}\n` +
          `*Cliente:* ${o.clientName}\n` +
          `*Estado del equipo:* ${o.status}\n\n` +
          `📋 *Pagos recibidos:*\n` +
          (o.payments || []).map(p => `- ${p.date}: ${formatCOP(p.amount)} COP (${p.method})`).join('\n') + `\n\n` +
          orderTotalLines(o, 'Presupuesto total') +
          `📥 *Total abonado:* ${formatCOP(o.costAdvance)} COP\n` +
          `💰 *Saldo pendiente:* ${formatCOP(balance)} COP\n\n` +
          `La factura se emite al completar el pago.\n` +
          trackingLine(o) +
          `📍 *Sede:* Cra 15 # 78-33 Unilago lc 2-254 Almacolor, Bogotá\n` +
          `📞 *Contacto:* PBX/WhatsApp 350 576 5007`;
  } else if (activeModalType === 'invoice') {
    const inv = activeItemForModal;
    msg = `*InRepair Tech - Factura ${inv.displayId}* 🧾${inv.status === 'Anulada' ? ' *(ANULADA)*' : ''}\n` +
          `*Cliente:* ${inv.clientName}\n` +
          `*Doc/NIT:* ${inv.clientDoc || 'N/A'}\n` +
          (inv.orderDisplayId ? `*Orden de servicio #:* ${inv.orderDisplayId}\n` : '') + `\n` +
          `📋 *Detalle:*\n` +
          (inv.items || []).map(it => `- ${it.desc} (x${it.qty}): ${formatCOP(it.total)} COP`).join('\n') + `\n\n` +
          `Subtotal: ${formatCOP(inv.subtotal)} COP\n` +
          `IVA (${inv.taxRate}%): ${formatCOP(inv.taxAmount)} COP\n` +
          `💰 *TOTAL:* ${formatCOP(inv.total)} COP\n` +
          (inv.orderBalance !== null ? `💵 *Saldo pendiente:* ${formatCOP(inv.orderBalance)} COP\n` : '') + `\n` +
          `📍 *Sede:* Cra 15 # 78-33 Unilago lc 2-254 Almacolor, Bogotá\n` +
          `📞 *Contacto:* PBX/WhatsApp 350 576 5007`;
  } else {
    msg = `*InRepair Tech - Cotización Formal* 📊\n` +
          `*Cotización #:* ${activeItemForModal.displayId}\n` +
          `*Cliente:* ${activeItemForModal.clientName}\n` +
          `*Doc/NIT:* ${activeItemForModal.clientDoc || 'N/A'}\n\n` +
          `📋 *Ítems / Servicios:*\n` +
          (activeItemForModal.items || []).map(it => `- ${it.desc} (x${it.qty}): $${(it.total || 0).toLocaleString('es-CO')} COP`).join('\n') + `\n\n` +
          `💰 *TOTAL COTIZADO:* $${(activeItemForModal.totalAmount || 0).toLocaleString('es-CO')} COP\n` +
          `⌛ *Validez de la oferta:* ${activeItemForModal.validityDays || 8} días\n\n` +
          `📍 *Sede:* Cra 15 # 78-33 Unilago lc 2-254 Almacolor, Bogotá\n` +
          `📞 *Contacto:* PBX/WhatsApp 350 576 5007`;
  }

  return msg;
}

const PDF_DOC_NAMES = {
  order: { file: 'Orden', label: 'Comprobante de la Orden' },
  quote: { file: 'Cotizacion', label: 'Cotización' },
  invoice: { file: 'Factura', label: 'Factura' },
  statement: { file: 'Actualizacion_Pagos_Orden', label: 'Actualización de pagos de la Orden' },
};

function pdfFilename() {
  const name = (PDF_DOC_NAMES[activeModalType] || { file: 'Documento' }).file;
  return `${name}_${activeItemForModal?.displayId || 'InRepair'}.pdf`;
}

function pdfOptions() {
  return {
    margin: [5, 5, 5, 5],
    filename: pdfFilename(),
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' },
  };
}

function downloadPDF() {
  const element = document.getElementById('printable-area');
  if (!element) return;
  html2pdf().set(pdfOptions()).from(element).save();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// App Android: guarda el PDF en la caché de la app y abre el menú de compartir del teléfono.
// Necesita los plugins @capacitor/filesystem y @capacitor/share en el APK.
async function sharePdfInCapacitor(blob, filename, caption) {
  const { Filesystem, Share } = window.Capacitor.Plugins;
  const saved = await Filesystem.writeFile({
    path: filename,
    data: await blobToBase64(blob),
    directory: 'CACHE',
  });
  await Share.share({ title: filename, text: caption, files: [saved.uri], dialogTitle: 'Enviar por WhatsApp' });
}

// Envía el documento abierto como PDF junto con el mensaje completo de siempre
// (buildWhatsAppText). Un enlace de WhatsApp solo lleva texto, así que:
// 1) Si el navegador puede compartir archivos, abre su menú con el PDF adjunto (se elige WhatsApp).
// 2) Si no (por ejemplo, un teléfono que entra por http://IP), descarga el PDF y abre el chat
//    del cliente para adjuntarlo con el clip.
async function sendWhatsAppMessage() {
  if (!activeItemForModal) return;
  const element = document.getElementById('printable-area');
  const phone = whatsAppPhone(contactPhone(activeItemForModal));
  const caption = buildWhatsAppText();
  const filename = pdfFilename();
  const canUsePlugins = isRunningInCapacitor()
    && window.Capacitor?.Plugins?.Filesystem && window.Capacitor?.Plugins?.Share;

  // App Android sin plugins: no puede guardar ni adjuntar archivos; se envía el texto como antes.
  if (isRunningInCapacitor() && !canUsePlugins) {
    window.open(whatsAppUrl(phone, buildWhatsAppText()), '_blank');
    return;
  }

  if (hasSweetAlert()) {
    Swal.fire({ title: 'Generando PDF...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
  }
  let blob;
  try {
    blob = await html2pdf().set(pdfOptions()).from(element).outputPdf('blob');
  } catch (err) {
    notifyError(`No se pudo generar el PDF: ${err.message || err}`);
    return;
  }
  const file = new File([blob], filename, { type: 'application/pdf' });
  const canShareFile = !isRunningInCapacitor() && navigator.canShare && navigator.canShare({ files: [file] });

  // El menú de compartir exige un toque reciente del usuario: tras generar el PDF se pide uno.
  const go = await confirmDialog({
    title: 'PDF listo',
    html: canUsePlugins || canShareFile
      ? `<p style="margin:0">Se abrirá el menú de compartir con <strong>${escapeHtml(filename)}</strong> adjunto. Elige <strong>WhatsApp</strong> y el chat de ${escapeHtml(contactName(activeItemForModal))}.</p>`
      : `<p style="margin:0 0 8px">Se descargará <strong>${escapeHtml(filename)}</strong> y se abrirá el chat de WhatsApp de ${escapeHtml(contactName(activeItemForModal))}.</p>`
        + '<p style="margin:0">En el chat, adjúntalo con el clip (📎) → <strong>Documento</strong>. En WhatsApp Web también puedes arrastrarlo al chat.</p>',
    confirmText: 'Enviar por WhatsApp',
  });
  if (!go) return;

  try {
    if (canUsePlugins) {
      await sharePdfInCapacitor(blob, filename, caption);
      return;
    }
    if (canShareFile) {
      await navigator.share({ files: [file], title: filename, text: caption });
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return; // el usuario cerró el menú de compartir
    console.warn('No se pudo compartir el archivo, se descarga:', err);
  }

  downloadBlob(blob, filename);
  window.open(whatsAppUrl(phone, caption), '_blank');
}

function exportToCSV() {
  window.location.href = getCsvExportUrl();
}

function exportBackup() {
  window.location.href = getBackupExportUrl();
}

async function importBackup(e) {
  const file = e.target.files[0];
  // Se limpia el selector para poder volver a elegir el mismo archivo si se cancela.
  e.target.value = '';
  if (!file) return;

  const confirmed = await confirmDialog({
    title: '¿Restaurar este respaldo?',
    html: `<p style="margin:0 0 8px">Archivo: <strong>${escapeHtml(file.name)}</strong></p>`
      + '<p style="margin:0 0 8px">Se <strong>borran todos los datos actuales</strong> (clientes, órdenes, pagos, cotizaciones y facturas) y se reemplazan por los del respaldo.</p>'
      + '<p style="margin:0;font-weight:700;color:#BE123C">Esta acción no se puede deshacer.</p>',
    confirmText: 'Sí, restaurar',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await importBackupFile(file);
    await notify('Base de datos restaurada con éxito.', 'success');
    location.reload();
  } catch (err) {
    notifyError(`Error al importar el archivo JSON: ${err.message}`);
  }
}
