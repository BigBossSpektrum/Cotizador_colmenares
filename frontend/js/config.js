// Configuración de la conexión al servidor (backend Django) para que tanto
// el navegador de escritorio como la app Android (Capacitor) sepan a qué
// base URL mandar las peticiones de la API.

const SERVER_URL_KEY = 'inrepair_server_url';

function isRunningInCapacitor() {
  return typeof window.Capacitor !== 'undefined';
}

function getServerBaseUrl() {
  try {
    return localStorage.getItem(SERVER_URL_KEY) || '';
  } catch (e) {
    return '';
  }
}

function setServerBaseUrl(rawValue) {
  let value = (rawValue || '').trim();

  if (value) {
    // Quita cualquier protocolo/barras que haya quedado al escribir (el teclado
    // de Android a veces "corrige" o traga una barra de "http://"), y vuelve a
    // construir la URL limpia. Así da igual si el usuario escribió
    // "192.168.1.50:8000", "http:192.168.1.50:8000" o "http://192.168.1.50:8000/".
    value = value.replace(/^[a-zA-Z]+:\/*/, '');
    value = value.replace(/\/+$/, '');
    value = `http://${value}`;
  }

  try {
    localStorage.setItem(SERVER_URL_KEY, value);
  } catch (e) {
    console.error('No se pudo guardar la configuración del servidor:', e);
  }

  updateServerStatusDisplay();
  return value;
}

function updateServerStatusDisplay() {
  const url = getServerBaseUrl();
  const label = url || (isRunningInCapacitor() ? 'Sin configurar' : 'Este navegador');

  const badge = document.getElementById('server-status-badge');
  if (badge) badge.innerText = label;

  const display = document.getElementById('server-url-display');
  if (display) display.innerText = label;
}

function openServerConfigModal() {
  const modal = document.getElementById('server-config-modal');
  const input = document.getElementById('server-config-input');
  if (input) input.value = getServerBaseUrl();
  if (modal) modal.classList.remove('hidden');
}

function closeServerConfigModal() {
  const modal = document.getElementById('server-config-modal');
  if (modal) modal.classList.add('hidden');
}

function saveServerConfigModal() {
  const input = document.getElementById('server-config-input');
  setServerBaseUrl(input ? input.value : '');
  closeServerConfigModal();
  if (typeof onServerConfigSaved === 'function') onServerConfigSaved();
}

// En la app Android (Capacitor) no hay un Django sirviendo la página, así que
// sin una IP configurada no hay forma de hablar con el backend: forzamos el
// modal en el primer uso y ocultamos el botón de "Cerrar".
function ensureServerConfiguredOnStartup() {
  updateServerStatusDisplay();
  if (isRunningInCapacitor() && !getServerBaseUrl()) {
    openServerConfigModal();
    const cancelBtn = document.getElementById('server-config-cancel-btn');
    if (cancelBtn) cancelBtn.classList.add('hidden');
  }
}
