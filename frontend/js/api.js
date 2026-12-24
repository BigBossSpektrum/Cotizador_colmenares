// Capa de acceso a la API REST del backend Django. Sustituye las lecturas/escrituras
// directas a localStorage que tenía la versión original de la app.

async function apiFetch(path, options = {}) {
  const base = getServerBaseUrl();
  const url = `${base}${path}`;

  const fetchOptions = { ...options };
  // Si el body es FormData, dejamos que el navegador fije el Content-Type
  // (incluye el boundary multipart); si no, mandamos JSON explícito.
  if (fetchOptions.body && !(fetchOptions.body instanceof FormData)) {
    fetchOptions.headers = { 'Content-Type': 'application/json', ...(fetchOptions.headers || {}) };
    if (typeof fetchOptions.body !== 'string') {
      fetchOptions.body = JSON.stringify(fetchOptions.body);
    }
  }

  let response;
  try {
    response = await fetch(url, fetchOptions);
  } catch (networkError) {
    throw new Error(`No se pudo conectar con el servidor (${base || 'sin configurar'}). Verifica que estés en la misma red WiFi y que el servidor esté encendido.`);
  }

  if (!response.ok) {
    let detail = `Error ${response.status}`;
    try {
      const errJson = await response.json();
      // Errores de validación de DRF llegan como {campo: ["mensaje", ...]}: se muestran solo los mensajes.
      detail = errJson.detail || Object.values(errJson).flat().join(' ') || detail;
    } catch (e) { /* respuesta sin cuerpo JSON */ }
    throw new Error(detail);
  }

  if (response.status === 204) return null;
  return response.json();
}

function fetchOrders() {
  return apiFetch('/api/orders/');
}

function createOrder(formData) {
  return apiFetch('/api/orders/', { method: 'POST', body: formData });
}

function updateOrderStatusApi(orderId, status) {
  return apiFetch(`/api/orders/${orderId}/`, { method: 'PATCH', body: { status } });
}

function deleteOrderApi(orderId) {
  return apiFetch(`/api/orders/${orderId}/`, { method: 'DELETE' });
}

function addOrderPaymentApi(orderId, payment) {
  return apiFetch(`/api/orders/${orderId}/payments/`, { method: 'POST', body: payment });
}

function deleteOrderPaymentApi(orderId, paymentId) {
  return apiFetch(`/api/orders/${orderId}/payments/${paymentId}/`, { method: 'DELETE' });
}

function addOrderEventApi(orderId, event) {
  return apiFetch(`/api/orders/${orderId}/events/`, { method: 'POST', body: event });
}

function deleteOrderEventApi(orderId, eventId) {
  return apiFetch(`/api/orders/${orderId}/events/${eventId}/`, { method: 'DELETE' });
}

function fetchInvoices() {
  return apiFetch('/api/invoices/');
}

function fetchInvoiceApi(invoiceId) {
  return apiFetch(`/api/invoices/${invoiceId}/`);
}

function setOrderTaxApi(orderId, taxRate) {
  return apiFetch(`/api/orders/${orderId}/tax/`, { method: 'POST', body: { tax_rate: taxRate } });
}

function createInvoiceApi(payload) {
  return apiFetch('/api/invoices/', { method: 'POST', body: payload });
}

function annulInvoiceApi(invoiceId) {
  return apiFetch(`/api/invoices/${invoiceId}/annul/`, { method: 'POST' });
}

function fetchQuotes() {
  return apiFetch('/api/quotes/');
}

function createQuote(payload) {
  return apiFetch('/api/quotes/', { method: 'POST', body: payload });
}

function deleteQuoteApi(quoteId) {
  return apiFetch(`/api/quotes/${quoteId}/`, { method: 'DELETE' });
}

function fetchClients() {
  return apiFetch('/api/clients/');
}

function fetchClientOrdersApi(clientId) {
  return apiFetch(`/api/clients/${clientId}/orders/`);
}

function createClientApi(payload) {
  return apiFetch('/api/clients/', { method: 'POST', body: payload });
}

function updateClientApi(clientId, payload) {
  return apiFetch(`/api/clients/${clientId}/`, { method: 'PATCH', body: payload });
}

function deleteClientApi(clientId) {
  return apiFetch(`/api/clients/${clientId}/`, { method: 'DELETE' });
}

function fetchStats(range) {
  return apiFetch(`/api/stats/?range=${range}`);
}

function getCsvExportUrl() {
  return `${getServerBaseUrl()}/api/export/csv/`;
}

function getBackupExportUrl() {
  return `${getServerBaseUrl()}/api/backup/export/`;
}

async function importBackupFile(file) {
  const formData = new FormData();
  formData.append('file', file);
  return apiFetch('/api/backup/import/', { method: 'POST', body: formData });
}
