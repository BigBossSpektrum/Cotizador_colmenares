// Ventanas de confirmación y avisos con SweetAlert2, con los colores de la app.
// Si SweetAlert2 no cargó (por ejemplo, sin internet para el CDN), se usan las
// ventanas nativas del navegador para que la app siga funcionando.

const DIALOG_COLORS = {
  primary: '#1C4773',
  danger: '#E11D48',
  cancel: '#E2E8F0',
};

function hasSweetAlert() {
  return typeof window.Swal !== 'undefined';
}

// Texto plano → HTML seguro, respetando saltos de línea.
function dialogTextToHtml(text) {
  return String(text ?? '')
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
    .replace(/\n/g, '<br>');
}

// Pide confirmación. Devuelve true si el usuario acepta.
// `html` (opcional) ya debe venir escapado; si no, se usa `text`.
async function confirmDialog({ title, text = '', html = null, confirmText = 'Sí, continuar', cancelText = 'Cancelar', danger = false } = {}) {
  if (!hasSweetAlert()) {
    return window.confirm([title, text].filter(Boolean).join('\n\n'));
  }
  const result = await Swal.fire({
    title,
    html: html ?? dialogTextToHtml(text),
    icon: danger ? 'warning' : 'question',
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
    confirmButtonColor: danger ? DIALOG_COLORS.danger : DIALOG_COLORS.primary,
    cancelButtonColor: DIALOG_COLORS.cancel,
    reverseButtons: true,
    focusCancel: danger, // en acciones destructivas, Enter no borra por accidente
    customClass: { cancelButton: 'swal-cancel-btn' },
  });
  return result.isConfirmed;
}

// Aviso con un solo botón. type: 'error' | 'success' | 'warning' | 'info'.
function notify(text, type = 'info', title = null) {
  const defaultTitles = { error: 'Algo salió mal', success: 'Listo', warning: 'Atención', info: 'Información' };
  if (!hasSweetAlert()) {
    window.alert(text);
    return Promise.resolve();
  }
  return Swal.fire({
    title: title ?? defaultTitles[type],
    html: dialogTextToHtml(text),
    icon: type,
    confirmButtonText: 'Entendido',
    confirmButtonColor: DIALOG_COLORS.primary,
  });
}

function notifyError(text, title) {
  return notify(text, 'error', title);
}

// Aviso corto en una esquina que se cierra solo (por ejemplo, "Enlace copiado").
function toast(text, type = 'success') {
  if (!hasSweetAlert()) {
    window.alert(text);
    return;
  }
  Swal.fire({
    toast: true,
    position: 'top-end',
    icon: type,
    title: text,
    showConfirmButton: false,
    timer: 2200,
    timerProgressBar: true,
  });
}
