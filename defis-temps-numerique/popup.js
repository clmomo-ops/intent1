import { sendMessage } from './ui.js';

const $ = id => document.getElementById(id);
let currentSettings = null;

async function refresh() {
  const response = await sendMessage('GET_INTERFACE_STATE');
  if (!response?.ok) {
    $('message').textContent = response?.error || 'Impossible de charger les informations.';
    return;
  }
  const data = response.data;
  currentSettings = data.settings;
  $('enabled').checked = data.settings.enabled !== false;
  $('completed').textContent = String(data.stats.today.completed);
  $('active').textContent = String(Object.keys(data.navigation.authorizations).length);
  $('status').textContent = data.settings.enabled === false
    ? 'Protection désactivée'
    : `${data.stats.today.proposed} tentative(s) aujourd’hui`;
  $('message').textContent = '';
}

$('enabled').onchange = async () => {
  if (!currentSettings) return;
  const response = await sendMessage('SET_EXTENSION_ENABLED', { enabled: $('enabled').checked });
  if (!response?.ok) {
    $('message').textContent = response?.error || 'Modification impossible.';
    await refresh();
    return;
  }
  currentSettings = response.data;
  await refresh();
};

$('open-dashboard').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
$('open-settings').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') });

refresh();
