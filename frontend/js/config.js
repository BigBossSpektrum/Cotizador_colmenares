// Configuración de la conexión al servidor (backend Django) para que tanto
// el navegador de escritorio como la app Android (Capacitor) sepan a qué
// base URL mandar las peticiones de la API.
//
// Al abrir la app se busca el servidor solo (la misma página, la IP guardada y
// el puerto 8000 de este equipo). La IP se pide únicamente si no responde ninguno.

const SERVER_URL_KEY = 'inrepair_server_url';
const LOCAL_SERVER_PORT = 8000;
const SERVER_PROBE_TIMEOUT_MS = 1500;

// Servidor encontrado en esta sesión: '' = la misma página que sirve Django,
// una URL = otro equipo, null = todavía no se ha encontrado ninguno.
let resolvedServerBaseUrl = null;

function isRunningInCapacitor() {
  return typeof window.Capacitor !== 'undefined';
}

function getStoredServerUrl() {
  try {
    return localStorage.getItem(SERVER_URL_KEY) || '';
  } catch (e) {
    return '';
  }
}

function getServerBaseUrl() {
  return resolvedServerBaseUrl !== null ? resolvedServerBaseUrl : getStoredServerUrl();
}

function normalizeServerUrl(rawValue) {
  let value = (rawValue || '').trim();
  if (!value) return '';
  // Quita cualquier protocolo/barras que haya quedado al escribir (el teclado
  // de Android a veces "corrige" o traga una barra de "http://"), y vuelve a
  // construir la URL limpia. Así da igual si el usuario escribió
  // "192.168.1.50:8000", "http:192.168.1.50:8000" o "http://192.168.1.50:8000/".
  value = value.replace(/^[a-zA-Z]+:\/*/, '');
  value = value.replace(/\/+$/, '');
  return `http://${value}`;
}

function setServerBaseUrl(rawValue) {
  const value = normalizeServerUrl(rawValue);
  try {
    localStorage.setItem(SERVER_URL_KEY, value);
  } catch (e) {
    console.error('No se pudo guardar la configuración del servidor:', e);
  }
  return value;
}

// La página la sirve Django (navegador abierto en http://<servidor>:8000), así que
// la API está en el mismo origen. No aplica a la app Android ni a un index.html abierto como archivo.
function isServedByHttpPage() {
  return !isRunningInCapacitor() && /^https?:$/.test(window.location.protocol);
}

// Direcciones a probar, en orden de preferencia.
function serverCandidates() {
  const candidates = [];
  const stored = getStoredServerUrl();
  if (stored) candidates.push(stored);
  if (isServedByHttpPage()) candidates.push('');
  candidates.push(`http://localhost:${LOCAL_SERVER_PORT}`, `http://127.0.0.1:${LOCAL_SERVER_PORT}`);
  // En el emulador de Android, 10.0.2.2 es el computador donde corre el emulador.
  if (isRunningInCapacitor()) candidates.push(`http://10.0.2.2:${LOCAL_SERVER_PORT}`);
  return [...new Set(candidates)];
}

async function probeServer(base) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERVER_PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api/stats/?range=today`, { signal: controller.signal, cache: 'no-store' });
    // Un 5xx también es nuestro servidor (por ejemplo, sin migrar): pedir la IP no lo arreglaría.
    return response.ok || response.status >= 500;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Prueba todas las direcciones a la vez y se queda con la primera que responde según
// el orden de preferencia. Devuelve true si encontró servidor.
async function detectServer() {
  const candidates = serverCandidates();
  const results = await Promise.all(candidates.map(probeServer));
  const index = results.indexOf(true);
  resolvedServerBaseUrl = index === -1 ? null : candidates[index];
  updateServerStatusDisplay();
  return index !== -1;
}

function updateServerStatusDisplay(overrideLabel) {
  let label = overrideLabel;
  if (!label) {
    if (resolvedServerBaseUrl === '') label = 'Este navegador';
    else if (resolvedServerBaseUrl) label = resolvedServerBaseUrl;
    else label = 'Sin conexión';
  }

  const badge = document.getElementById('server-status-badge');
  if (badge) badge.innerText = label;

  const display = document.getElementById('server-url-display');
  if (display) display.innerText = label;
}

function openServerConfigModal() {
  const modal = document.getElementById('server-config-modal');
  const input = document.getElementById('server-config-input');
  if (input) input.value = getStoredServerUrl() || resolvedServerBaseUrl || '';
  if (modal) modal.classList.remove('hidden');
}

function closeServerConfigModal() {
  const modal = document.getElementById('server-config-modal');
  if (modal) modal.classList.add('hidden');
}

async function saveServerConfigModal() {
  const input = document.getElementById('server-config-input');
  const value = setServerBaseUrl(input ? input.value : '');
  updateServerStatusDisplay('Conectando...');

  if (!(await detectServer())) {
    notifyError(`No se encontró el servidor${value ? ` en ${value}` : ''}. Revisa la IP y que el computador del taller esté encendido y en la misma red WiFi.`, 'Sin conexión');
    return;
  }
  if (value && resolvedServerBaseUrl !== value) {
    notify(`No respondió ${value}. Se conectó a ${resolvedServerBaseUrl || 'este navegador'}.`, 'warning');
  }
  closeServerConfigModal();
  const cancelBtn = document.getElementById('server-config-cancel-btn');
  if (cancelBtn) cancelBtn.classList.remove('hidden');
  if (typeof onServerConfigSaved === 'function') onServerConfigSaved();
}

// Busca el servidor al abrir la app. Solo pide la IP si no encontró ninguno.
async function ensureServerConfiguredOnStartup() {
  updateServerStatusDisplay('Buscando servidor...');
  if (await detectServer()) return true;

  openServerConfigModal();
  // En la app Android no hay otra forma de llegar a los datos: no se deja cerrar sin IP.
  const cancelBtn = document.getElementById('server-config-cancel-btn');
  if (cancelBtn) cancelBtn.classList.toggle('hidden', isRunningInCapacitor());
  return false;
}
