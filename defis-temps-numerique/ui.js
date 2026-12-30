export function sendMessage(type, data = {}) {
  return new Promise(resolve => {
    try {
      chrome.runtime.sendMessage({ type, ...data }, response => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(response || { ok: false, error: 'Réponse du service worker absente.' });
        }
      });
    } catch (error) {
      resolve({ ok: false, error: error.message });
    }
  });
}

export function formatDuration(milliseconds) {
  const totalMinutes = Math.max(0, Math.round((Number(milliseconds) || 0) / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours && minutes) return `${hours} h ${minutes} min`;
  if (hours) return `${hours} h`;
  return `${minutes} min`;
}

export function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

export function formatMinutes(minutes) {
  const value = Number(minutes) || 0;
  if (value < 60) return `${value} min`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${hours} h ${rest}` : `${hours} h`;
}
