import { formatClock, remainingMs } from './timer.js';

const $ = id => document.getElementById(id);
let current = null;
let ticker = null;
let selectedMinutes = 30;

const CATEGORY_ICONS = {
  lecture: '📚',
  etudes: '✏️',
  outdoor: '🏔️',
  mecanique: '⚙️',
  culture: '🏛️',
  sport: '👟',
  menage: '🧺',
  creativite: '🎨',
  deconnexion: '🌿',
  social: '💬',
  apprentissage: '📒',
  organisation: '🗂️',
  curiosite: '🔎'
};

function send(type, data = {}) {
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

function parseTarget() {
  const raw = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  if (!raw) throw new Error('URL initiale absente.');
  const candidates = [raw];
  try {
    candidates.push(decodeURIComponent(raw));
  } catch {}
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) return candidate;
    } catch {}
  }
  throw new Error('URL initiale invalide.');
}

function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest}` : `${hours} h`;
}

function showError(error) {
  $('message').textContent = error?.message || String(error);
  $('start').disabled = true;
  $('another').disabled = true;
  $('complete').disabled = true;
  $('choose').disabled = true;
}

function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

function startTicker() {
  stopTicker();
  const tick = () => {
    const left = remainingMs(current.endsAt);
    $('clock').textContent = formatClock(left);
    $('complete').disabled = left > 0;
    if (left <= 0) stopTicker();
  };
  tick();
  ticker = setInterval(tick, 250);
}

function showDurations(data) {
  current = data;
  $('start-panel').hidden = true;
  $('timer-panel').hidden = true;
  $('duration-panel').hidden = false;
  $('message').textContent = '';
  selectedMinutes = data.defaultRelaxationMinutes;
  const container = $('durations');
  container.replaceChildren();

  for (const minutes of data.relaxationDurations) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'relaxation';
    radio.value = String(minutes);
    radio.checked = minutes === data.defaultRelaxationMinutes;
    radio.onchange = () => {
      selectedMinutes = minutes;
      $('custom-wrap').hidden = true;
    };
    label.append(radio, document.createTextNode(formatMinutes(minutes)));
    container.append(label);
  }

  const customLabel = document.createElement('label');
  const customRadio = document.createElement('input');
  customRadio.type = 'radio';
  customRadio.name = 'relaxation';
  customRadio.value = 'custom';
  customRadio.onchange = () => {
    selectedMinutes = 'custom';
    $('custom-wrap').hidden = false;
    $('custom-duration').focus();
  };
  customLabel.append(customRadio, document.createTextNode('Personnalisée'));
  container.append(customLabel);
  $('custom-wrap').hidden = true;
  $('choose').disabled = false;
}

function render(data) {
  current = data;
  stopTicker();
  $('message').textContent = '';
  $('target-site').textContent = new URL(data.targetUrl).hostname;
  $('challenge-title').textContent = data.challenge.title;
  $('challenge-description').textContent = data.challenge.description;
  $('challenge-quantity').textContent = data.challenge.quantity;
  $('challenge-duration').textContent = `${data.challenge.durationMinutes} min`;
  $('challenge-category').textContent = data.challenge.category;
  $('offline-icon').textContent = CATEGORY_ICONS[data.challenge.categoryId] || '🌿';
  $('challenge').hidden = false;
  $('redirect').hidden = true;

  if (data.status === 'pending') {
    $('start-panel').hidden = false;
    $('timer-panel').hidden = true;
    $('duration-panel').hidden = true;
    $('start').disabled = false;
  } else if (data.status === 'running') {
    $('start-panel').hidden = true;
    $('timer-panel').hidden = false;
    $('duration-panel').hidden = true;
    startTicker();
  } else if (data.status === 'completed') {
    if (data.kind === 'general') {
      $('start-panel').hidden = true;
      $('timer-panel').hidden = true;
      $('duration-panel').hidden = true;
      $('redirect').hidden = false;
    } else {
      showDurations(data);
    }
  }
}

$('start').onclick = async () => {
  $('start').disabled = true;
  const response = await send('CHALLENGE_START');
  if (response?.ok) render(response.data);
  else showError(response?.error || 'Impossible de démarrer le défi.');
};

$('another').onclick = async () => {
  $('another').disabled = true;
  const response = await send('CHALLENGE_ANOTHER');
  if (response?.ok) render(response.data);
  else {
    showError(response?.error || 'Impossible de changer d’activité.');
    if (current?.status === 'pending') {
      $('start').disabled = false;
      $('another').disabled = false;
    }
  }
};

$('complete').onclick = async () => {
  $('complete').disabled = true;
  const response = await send('CHALLENGE_COMPLETE');
  if (response?.ok) {
    if (response.data.status === 'general-completed') {
      $('timer-panel').hidden = true;
      $('duration-panel').hidden = true;
      $('redirect').hidden = false;
    } else {
      showDurations(response.data);
    }
  } else {
    showError(response?.error || 'Validation impossible pour le moment.');
    if (current?.endsAt) startTicker();
  }
};

$('choose').onclick = async () => {
  const minutes = selectedMinutes === 'custom' ? Number($('custom-duration').value) : selectedMinutes;
  $('choose').disabled = true;
  const response = await send('RELAXATION_CHOOSE', { minutes });
  if (response?.ok) {
    $('duration-panel').hidden = true;
    $('redirect').hidden = false;
  } else {
    showError(response?.error || 'Impossible d’accéder au site.');
    $('choose').disabled = false;
  }
};

async function init() {
  try {
    const targetUrl = parseTarget();
    const response = await send('CHALLENGE_OPEN', { targetUrl });
    if (!response?.ok) throw new Error(response?.error || 'Impossible d’ouvrir le défi.');
    render(response.data);
  } catch (error) {
    showError(error);
  }
}

init();
