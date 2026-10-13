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

const LOGO_BASE64 = "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 500 150' width='500' height='150'%3E%3Cg transform='translate(10, 10)'%3E%3Cpath d='M 60 5 L 110 30 L 110 85 C 110 115 60 135 60 135 C 60 135 10 115 10 85 L 10 30 Z' stroke='%231C4773' stroke-width='8' stroke-linejoin='round' fill='none'/%3E%3Cpath d='M 30 35 L 55 35 M 30 50 L 45 50 M 30 65 L 40 65 M 30 80 L 50 80' stroke='%231C4773' stroke-width='4' stroke-linecap='round'/%3E%3Ccircle cx='55' cy='35' r='4' fill='%231C4773'/%3E%3Ccircle cx='45' cy='50' r='4' fill='%231C4773'/%3E%3Ccircle cx='40' cy='65' r='4' fill='%231C4773'/%3E%3Ccircle cx='50' cy='80' r='4' fill='%231C4773'/%3E%3Cpath d='M 90 40 L 75 55 M 90 55 L 80 65 M 90 70 L 70 90' stroke='%231C4773' stroke-width='4' stroke-linecap='round'/%3E%3Ccircle cx='75' cy='55' r='4' fill='%231C4773'/%3E%3Ccircle cx='80' cy='65' r='4' fill='%231C4773'/%3E%3Cpath d='M 35 65 L 60 90 L 95 45' stroke='%231C4773' stroke-width='12' stroke-linecap='round' stroke-linejoin='round'/%3E%3Ccircle cx='60' cy='68' r='12' fill='%23F27521'/%3E%3Cpath d='M 54 68 L 58 72 L 66 64' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/g%3E%3Ctext x='145' y='92' font-family='Montserrat, sans-serif' font-weight='900' font-size='52' fill='%23F27521'%3EInRepair%3C/text%3E%3Ctext x='365' y='92' font-family='Montserrat, sans-serif' font-weight='900' font-size='52' fill='%231C4773'%3ETech%3C/text%3E%3C/svg%3E";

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

  ensureServerConfiguredOnStartup();

  addDeviceBlock();
  addQuoteItemBlock();
  initSignaturePad();

  await Promise.all([refreshOrders(), refreshQuotes(), refreshClients()]);
  updateStats();
});

function onServerConfigSaved() {
  refreshOrders();
  refreshQuotes();
  refreshClients();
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
    costTotal: parseFloat(o.cost_total) || 0,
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
    updateOrderIdBadge();
  } catch (e) {
    console.error('No se pudieron cargar las órdenes:', e);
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

  const activeNav = document.getElementById(`nav-${tabId}`);
  if (activeNav) {
    activeNav.classList.remove('text-slate-400');
    activeNav.classList.add('text-brandOrange');
  }

  if (tabId === 'nueva-orden') {
    setTimeout(initSignaturePad, 100);
  }
  if (tabId === 'historial') {
    refreshOrders();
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
      alert('El abono inicial no puede ser mayor que el presupuesto total.');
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
    alert(`No se pudo guardar la orden: ${err.message}`);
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
    alert(`No se pudo guardar la cotización: ${err.message}`);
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
    let badgeColor = 'bg-amber-100 text-amber-800 border-amber-300';
    if (o.status === 'En Reparación') badgeColor = 'bg-blue-100 text-blue-800 border-blue-300';
    if (o.status === 'Listo') badgeColor = 'bg-emerald-100 text-emerald-800 border-emerald-300';
    if (o.status === 'Entregado') badgeColor = 'bg-slate-100 text-slate-700 border-slate-300';

    return `
      <div class="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200 space-y-2">
        <div class="flex justify-between items-start">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-black text-brandBlue text-sm">Orden #${o.displayId}</span>
              <span class="text-[10px] ${badgeColor} border px-2 py-0.5 rounded-md font-bold">${o.status}</span>
            </div>
            <h4 class="font-extrabold text-slate-800 text-xs mt-0.5">${o.clientName}</h4>
            <p class="text-[10px] text-slate-500 font-semibold">Doc/NIT: ${o.clientDoc || 'N/A'}</p>
            <p class="text-[11px] text-slate-500"><i class="fa-solid fa-phone text-brandOrange mr-1"></i>${o.clientPhone}</p>
            ${o.quoteDisplayId ? `<p class="text-[10px] text-indigo-600 font-bold"><i class="fa-solid fa-file-signature mr-1"></i>Desde Cotización #${o.quoteDisplayId}</p>` : ''}
          </div>
          <div class="text-right">
            <span class="text-[10px] text-slate-400 block">${o.date}</span>
            ${balance > 0
              ? `<span class="text-xs font-extrabold text-brandOrange block mt-1">Saldo: $${balance.toLocaleString('es-CO')}</span>`
              : `<span class="text-xs font-extrabold text-emerald-600 block mt-1"><i class="fa-solid fa-circle-check mr-1"></i>Pagado</span>`}
          </div>
        </div>

        <div class="bg-slate-50 p-2 rounded-xl text-xs space-y-1 border border-slate-100">
          ${(o.devices || []).map(d => `
            <div class="text-[11px]">
              <div class="flex justify-between font-bold text-slate-700">
                <span><i class="fa-solid fa-mobile-screen text-brandBlue mr-1"></i>[${d.category || 'Equipo'}] ${d.brand}${d.model}</span>
                <span class="text-slate-500 truncate max-w-[120px]">${d.issue}</span>
              </div>
              <p class="text-[10px] text-slate-500">Accesorios: ${d.accessories || 'Ninguno'}</p>
            </div>
          `).join('')}
        </div>

        <div class="flex gap-2 pt-1 items-center">
          <select onchange="updateOrderStatus(${o.id}, this.value)" class="text-xs bg-slate-100 border border-slate-300 rounded-lg px-2 py-1 font-bold text-slate-700 focus:outline-none">
            <option value="Recibido" ${o.status === 'Recibido' ? 'selected' : ''}>● Recibido</option>
            <option value="En Reparación" ${o.status === 'En Reparación' ? 'selected' : ''}>● En Proceso</option>
            <option value="Listo" ${o.status === 'Listo' ? 'selected' : ''}>● Listo</option>
            <option value="Entregado" ${o.status === 'Entregado' ? 'selected' : ''}>● Entregado</option>
          </select>
          <button type="button" onclick='openPdfModalById(${o.id}, "order")' class="flex-1 bg-brandBlue text-white text-xs py-1 rounded-lg font-bold hover:bg-slate-800 transition flex items-center justify-center gap-1">
            <i class="fa-solid fa-file-invoice"></i> Ver PDF / Enviar
          </button>
          <button type="button" onclick="openPaymentModal(${o.id})" class="bg-amber-500 text-white text-xs px-2.5 py-1 rounded-lg font-bold hover:bg-amber-600 transition" title="Registrar pago / ver pagos">
            <i class="fa-solid fa-hand-holding-dollar"></i>
          </button>
          <button type="button" onclick="sendQuickWhatsAppReady(${o.id})" class="bg-emerald-600 text-white text-xs px-2.5 py-1 rounded-lg font-bold hover:bg-emerald-700 transition" title="Notificar ¡Equipo Listo! por WhatsApp">
            <i class="fa-brands fa-whatsapp"></i>
          </button>
          <button type="button" onclick="deleteOrder(${o.id})" class="text-rose-500 hover:text-rose-700 px-1 py-1 text-xs font-bold" title="Eliminar Orden">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </div>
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

  let cleanPhone = o.clientPhone.replace(/\D/g, '');
  if (cleanPhone.length === 10) cleanPhone = '57' + cleanPhone;

  const balance = (o.costTotal || 0) - (o.costAdvance || 0);
  const msg = `*¡Hola ${o.clientName}!* 🎉\n` +
        `Te informamos que tu equipo ingresado en *InRepair Tech* ya se encuentra *¡LISTO Y REPARADO!* 🛠️✨\n\n` +
        `📋 *Orden #:* ${o.displayId}\n` +
        `🪪 *Doc/NIT:* ${o.clientDoc || 'N/A'}\n` +
        `📱 *Equipo:* ${(o.devices || []).map(d => `${d.brand}${d.model}`).join(', ')}\n` +
        `💵 *Saldo a Cancelar:* $${balance.toLocaleString('es-CO')} COP\n\n` +
        `Puedes pasar a retirarlo en nuestra sede:\n` +
        `📍 Cra 15 # 78-33 Unilago lc 2-254 Almacolor, Bogotá.\n\n` +
        `¡Te esperamos! PBX/WhatsApp: 350 576 5007`;

  window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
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
    await updateOrderStatusApi(orderId, newStatus);
    const order = orders.find(o => o.id === orderId);
    if (order) order.status = newStatus;
    renderOrders();
    updateStats();
  } catch (err) {
    alert(`No se pudo actualizar el estado: ${err.message}`);
    renderOrders();
  }
}

async function deleteOrder(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) return;
  if (!confirm(`¿Estás seguro de que deseas eliminar la Orden #${order.displayId}?`)) return;

  try {
    await deleteOrderApi(orderId);
    orders = orders.filter(o => o.id !== orderId);
    renderOrders();
    updateStats();
  } catch (err) {
    alert(`No se pudo eliminar la orden: ${err.message}`);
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
    pendingBalance: parseFloat(c.pending_balance) || 0,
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
          <span class="block text-[10px] font-bold text-slate-500">${c.ordersCount} orden${c.ordersCount === 1 ? '' : 'es'}</span>
          ${c.pendingBalance > 0
            ? `<span class="block font-extrabold text-brandOrange">Debe: $${c.pendingBalance.toLocaleString('es-CO')}</span>`
            : `<span class="block font-bold text-emerald-600 text-[10px]">Al día</span>`}
        </div>
      </div>
      <div class="text-[11px] text-slate-600 space-y-0.5">
        <p><i class="fa-solid fa-phone text-brandOrange w-4"></i>${escapeHtml(c.phone)}</p>
        ${c.email ? `<p class="truncate"><i class="fa-solid fa-envelope text-brandBlue w-4"></i>${escapeHtml(c.email)}</p>` : ''}
        ${c.address ? `<p><i class="fa-solid fa-location-dot text-brandOrange w-4"></i>${escapeHtml(c.address)}</p>` : ''}
        ${c.notes ? `<p class="italic text-slate-500"><i class="fa-solid fa-note-sticky text-slate-400 w-4"></i>${escapeHtml(c.notes)}</p>` : ''}
      </div>
      <div class="flex gap-1.5 pt-1">
        <button type="button" onclick="startNewOrderForClient(${c.id})" class="flex-1 bg-brandOrange text-white py-1 rounded-lg font-bold hover:bg-orange-600 transition" title="Crear una orden con los datos de este cliente">
          <i class="fa-solid fa-square-plus mr-1"></i>Nueva orden
        </button>
        <button type="button" onclick="showClientOrders(${c.id})" class="flex-1 bg-brandBlue text-white py-1 rounded-lg font-bold hover:bg-slate-800 transition" title="Ver las órdenes de este cliente">
          <i class="fa-solid fa-list-check mr-1"></i>Órdenes
        </button>
        <button type="button" onclick="editClient(${c.id})" class="bg-slate-200 text-slate-700 px-2.5 py-1 rounded-lg font-bold hover:bg-slate-300" title="Editar cliente">
          <i class="fa-solid fa-pen"></i>
        </button>
        <button type="button" onclick="deleteClient(${c.id})" class="text-rose-500 hover:text-rose-700 px-1.5 py-1 font-bold" title="Eliminar cliente">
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
    alert(`No se pudo guardar el cliente: ${err.message}`);
  } finally {
    submitBtn.disabled = false;
  }
}

async function deleteClient(clientId) {
  const c = clients.find(item => item.id === clientId);
  if (!c) return;
  if (!confirm(`¿Eliminar a ${c.name} del directorio? Sus órdenes y cotizaciones no se borran.`)) return;

  try {
    await deleteClientApi(clientId);
    if (editingClientId === clientId) resetClientForm();
    await refreshClients();
  } catch (err) {
    alert(`No se pudo eliminar el cliente: ${err.message}`);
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

function showClientOrders(clientId) {
  const c = clients.find(item => item.id === clientId);
  if (!c) return;
  const search = document.getElementById('search-input');
  if (search) search.value = c.doc || c.name;
  setFilter('Todos', document.querySelector('.filter-btn'));
  switchTab('historial');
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
  renderPaymentModal();
  updateStats();
}

async function submitPayment() {
  if (activePaymentOrderId === null) return;
  const amount = parseFloat(document.getElementById('payment-amount').value) || 0;
  if (amount <= 0) {
    alert('Ingresa un monto mayor que cero.');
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
    alert(`No se pudo registrar el pago: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

async function deletePayment(paymentId) {
  if (activePaymentOrderId === null) return;
  if (!confirm('¿Eliminar este pago? El saldo de la orden aumentará en ese valor.')) return;
  try {
    replaceOrder(await deleteOrderPaymentApi(activePaymentOrderId, paymentId));
  } catch (err) {
    alert(`No se pudo eliminar el pago: ${err.message}`);
  }
}

async function deleteQuote(quoteId) {
  const quote = quotes.find(q => q.id === quoteId);
  if (!quote) return;
  if (!confirm(`¿Estás seguro de que deseas eliminar la Cotización #${quote.displayId}?`)) return;

  try {
    await deleteQuoteApi(quoteId);
    quotes = quotes.filter(q => q.id !== quoteId);
    renderQuotes();
    updateStats();
  } catch (err) {
    alert(`No se pudo eliminar la cotización: ${err.message}`);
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
      <div class="flex justify-between">
        <span>Presupuesto Total Acordado:</span>
        <span class="font-bold text-brandBlue">$${(item.costTotal || 0).toLocaleString('es-CO')} COP</span>
      </div>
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

function sendWhatsAppMessage() {
  if (!activeItemForModal) return;

  let cleanPhone = (activeItemForModal.clientPhone || '').replace(/\D/g, '');
  if (cleanPhone.length === 10) cleanPhone = '57' + cleanPhone;

  let msg = "";

  if (activeModalType === 'order') {
    const balance = (activeItemForModal.costTotal || 0) - (activeItemForModal.costAdvance || 0);
    msg = `*InRepair Tech - Comprobante de Recepción* 🛠️️\n` +
          `*Orden de Servicio #:* ${activeItemForModal.displayId}\n` +
          `*Cliente:* ${activeItemForModal.clientName}\n` +
          `*Doc/NIT:* ${activeItemForModal.clientDoc || 'N/A'}\n\n` +
          `📱 *Equipos Ingresados:*\n` +
          (activeItemForModal.devices || []).map(d => `- [${d.category}] ${d.brand} ${d.model}\n  *Falla:* ${d.issue}`).join('\n') + `\n\n` +
          `💵 *Presupuesto Total:* $${(activeItemForModal.costTotal || 0).toLocaleString('es-CO')} COP\n` +
          `📥 *Pagado:* $${(activeItemForModal.costAdvance || 0).toLocaleString('es-CO')} COP\n` +
          `💰 *Saldo Pendiente:* $${balance.toLocaleString('es-CO')} COP\n\n` +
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

  window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
}

function downloadPDF() {
  const element = document.getElementById('printable-area');
  if (!element) return;

  const opt = {
    margin: [5, 5, 5, 5],
    filename: `${activeModalType === 'order' ? 'Orden' : 'Cotizacion'}_${activeItemForModal?.displayId || 'InRepair'}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' }
  };

  html2pdf().set(opt).from(element).save();
}

function exportToCSV() {
  window.location.href = getCsvExportUrl();
}

function exportBackup() {
  window.location.href = getBackupExportUrl();
}

async function importBackup(e) {
  const file = e.target.files[0];
  if (!file) return;

  try {
    await importBackupFile(file);
    alert("Base de datos restaurada con éxito.");
    location.reload();
  } catch (err) {
    alert(`Error al importar el archivo JSON: ${err.message}`);
  }
}
