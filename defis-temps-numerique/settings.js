import { CATEGORIES, categoryLabel } from './categories.js';
import { normalizeDomain } from './domains.js';
import { formatMinutes, sendMessage } from './ui.js';

const $ = id => document.getElementById(id);
let settings = null;
let challenges = [];
let persistedSettings = null;

function showMessage(text, isError = false) {
  $('message').textContent = text;
  $('message').classList.toggle('success', !isError && Boolean(text));
}

function renderDefaultDurations() {
  const select = $('default-duration');
  select.replaceChildren();
  for (const minutes of settings.relaxationDurations) {
    const option = document.createElement('option');
    option.value = String(minutes);
    option.textContent = formatMinutes(minutes);
    option.selected = minutes === settings.defaultRelaxationMinutes;
    select.append(option);
  }
  select.onchange = () => { settings.defaultRelaxationMinutes = Number(select.value); };
}

function renderGeneralPause() {
  const generalPause = settings.generalPause;
  const choices = [20, 30, 45, 60, 90];
  const custom = !choices.includes(generalPause.thresholdMinutes);
  $('general-pause-enabled').checked = generalPause.enabled;
  $('general-pause-threshold').value = custom ? 'custom' : String(generalPause.thresholdMinutes);
  $('general-pause-custom-wrap').hidden = !custom;
  $('general-pause-custom').value = custom ? generalPause.thresholdMinutes : 45;
  $('general-pause-threshold').onchange = () => {
    $('general-pause-custom-wrap').hidden = $('general-pause-threshold').value !== 'custom';
  };
}

function renderCategories() {
  const container = $('categories');
  container.replaceChildren();
  for (const category of CATEGORIES) {
    const label = document.createElement('label');
    label.className = 'inline';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !settings.disabledCategories.includes(category.id);
    input.onchange = () => {
      const disabled = new Set(settings.disabledCategories);
      if (input.checked) disabled.delete(category.id);
      else disabled.add(category.id);
      settings.disabledCategories = [...disabled];
    };
    label.append(input, document.createTextNode(category.label));
    container.append(label);
  }
}

function renderSites() {
  const container = $('site-list');
  container.replaceChildren();
  if (!settings.sites.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'Aucun site surveillé.';
    container.append(empty);
    return;
  }
  settings.sites.forEach((site, index) => {
    const row = document.createElement('div');
    row.className = 'site-row';
    const input = document.createElement('input');
    input.value = site.domain;
    input.oninput = () => { settings.sites[index].domain = input.value; };
    const label = document.createElement('label');
    label.className = 'inline';
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = site.enabled !== false;
    enabled.onchange = () => { settings.sites[index].enabled = enabled.checked; };
    label.append(enabled, document.createTextNode('Surveillé'));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.textContent = 'Supprimer';
    remove.onclick = () => {
      settings.sites.splice(index, 1);
      renderSites();
    };
    row.append(input, label, remove);
    container.append(row);
  });
}

function editField(labelText, value, onInput, { type = 'text', wide = false } = {}) {
  const label = document.createElement('label');
  if (wide) label.className = 'wide';
  label.textContent = labelText;
  const input = type === 'textarea' ? document.createElement('textarea') : document.createElement('input');
  if (type !== 'textarea') input.type = type;
  if (type === 'number') {
    input.min = '1';
    input.max = '1440';
  }
  input.value = value;
  input.oninput = () => onInput(input.value);
  label.append(input);
  return label;
}

function renderChallengeList() {
  const container = $('challenge-list');
  container.replaceChildren();
  if (!challenges.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'Aucun défi dans la bibliothèque.';
    container.append(empty);
    return;
  }
  challenges.forEach((challenge, index) => {
    const details = document.createElement('details');
    details.className = 'challenge-row';
    const summary = document.createElement('summary');
    summary.textContent = `${challenge.title} — ${challenge.category} · ${challenge.durationMinutes} min${challenge.active === false ? ' · désactivé' : ''}`;
    const edit = document.createElement('div');
    edit.className = 'challenge-edit';
    edit.append(
      editField('Titre', challenge.title, value => { challenge.title = value; }),
      editField('Quantité', challenge.quantity, value => { challenge.quantity = value; }),
      editField('Description', challenge.description, value => { challenge.description = value; }, { type: 'textarea', wide: true }),
      editField('Durée estimée (minutes)', challenge.durationMinutes, value => { challenge.durationMinutes = Number(value); }, { type: 'number' })
    );
    const categoryLabelElement = document.createElement('label');
    categoryLabelElement.textContent = 'Catégorie';
    const categorySelect = document.createElement('select');
    for (const category of CATEGORIES) {
      const option = document.createElement('option');
      option.value = category.id;
      option.textContent = category.label;
      option.selected = category.id === challenge.categoryId;
      categorySelect.append(option);
    }
    categorySelect.onchange = () => {
      challenge.categoryId = categorySelect.value;
      challenge.category = categoryLabel(challenge.categoryId);
    };
    categoryLabelElement.append(categorySelect);
    edit.append(categoryLabelElement);
    const activeLabel = document.createElement('label');
    activeLabel.className = 'inline';
    const active = document.createElement('input');
    active.type = 'checkbox';
    active.checked = challenge.active !== false;
    active.onchange = () => { challenge.active = active.checked; };
    activeLabel.append(active, document.createTextNode('Défi actif'));
    edit.append(activeLabel);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.textContent = 'Supprimer';
    remove.onclick = () => {
      challenges.splice(index, 1);
      renderChallengeList();
    };
    edit.append(remove);
    details.append(summary, edit);
    container.append(details);
  });
}

async function refresh() {
  const response = await sendMessage('GET_INTERFACE_STATE');
  if (!response?.ok) {
    showMessage(response?.error || 'Impossible de charger les paramètres.', true);
    return;
  }
  settings = structuredClone(response.data.settings);
  challenges = structuredClone(response.data.challenges || []);
  persistedSettings = structuredClone(settings);
  $('enabled').checked = settings.enabled !== false;
  $('prep-delay').value = String(settings.prepDelayMinutes);
  $('prep-delay').onchange = () => { settings.prepDelayMinutes = Number($('prep-delay').value); };
  $('enabled').onchange = () => { settings.enabled = $('enabled').checked; };
  $('durations').value = settings.relaxationDurations.join(', ');
  renderDefaultDurations();
  renderGeneralPause();
  renderCategories();
  renderSites();
  renderChallengeList();
  showMessage('');
}

async function requestPermissionsForNewSites() {
  const previous = new Set(
    (persistedSettings?.sites || [])
      .filter(site => site.enabled !== false)
      .map(site => normalizeDomain(site.domain))
  );
  const origins = [];
  for (const site of settings.sites) {
    const domain = normalizeDomain(site.domain);
    if (!domain) throw new Error(`Domaine invalide : ${site.domain || '(vide)'}`);
    if (site.enabled === false || previous.has(domain)) continue;
    origins.push(`http://*.${domain}/*`, `https://*.${domain}/*`);
  }
  if (origins.length && !await chrome.permissions.request({ origins })) {
    throw new Error('Autorisation refusée pour les nouveaux sites.');
  }
}

async function saveSettings() {
  try {
    settings.relaxationDurations = [...new Set($('durations').value
      .split(/[,;\n]+/)
      .map(value => Number(value.trim()))
      .filter(value => Number.isInteger(value) && value >= 1 && value <= 1440))];
    if (!settings.relaxationDurations.length) throw new Error('Indiquez au moins une durée de détente valide.');
    if (!settings.relaxationDurations.includes(settings.defaultRelaxationMinutes)) {
      settings.defaultRelaxationMinutes = settings.relaxationDurations.includes(30)
        ? 30 : settings.relaxationDurations[0];
    }
    const thresholdChoice = $('general-pause-threshold').value;
    const thresholdMinutes = thresholdChoice === 'custom'
      ? Number($('general-pause-custom').value)
      : Number(thresholdChoice);
    if (!Number.isInteger(thresholdMinutes) || thresholdMinutes < 1 || thresholdMinutes > 1440) {
      throw new Error('Le seuil de pause générale est invalide.');
    }
    settings.generalPause = {
      enabled: $('general-pause-enabled').checked,
      thresholdMinutes
    };
    await requestPermissionsForNewSites();
    const response = await sendMessage('SAVE_SETTINGS', { settings });
    if (!response?.ok) throw new Error(response?.error || 'Enregistrement impossible.');
    await refresh();
    showMessage('Paramètres enregistrés.');
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function saveChallenges() {
  const response = await sendMessage('SAVE_CHALLENGES', { challenges });
  if (!response?.ok) {
    showMessage(response?.error || 'Enregistrement des défis impossible.', true);
    return;
  }
  await refresh();
  showMessage('Bibliothèque de défis enregistrée.');
}

$('add-site').onclick = () => {
  const domain = normalizeDomain($('new-site').value);
  if (!domain) {
    showMessage('Indiquez un domaine ou une URL valide.', true);
    return;
  }
  if (settings.sites.some(site => normalizeDomain(site.domain) === domain)) {
    showMessage('Ce site est déjà dans la liste.', true);
    return;
  }
  settings.sites.push({ domain, enabled: true });
  $('new-site').value = '';
  renderSites();
  showMessage('Site ajouté. Enregistrez les paramètres pour l’appliquer.');
};

$('challenge-form').onsubmit = event => {
  event.preventDefault();
  const durationMinutes = Number($('new-duration').value);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) {
    showMessage('La durée du défi est invalide.', true);
    return;
  }
  const categoryId = $('new-category').value;
  challenges.push({
    id: `custom-${crypto.randomUUID()}`,
    title: $('new-title').value.trim(),
    description: $('new-description').value.trim(),
    quantity: $('new-quantity').value.trim(),
    durationMinutes,
    categoryId,
    category: categoryLabel(categoryId),
    active: true
  });
  $('challenge-form').reset();
  $('new-duration').value = '5';
  renderChallengeList();
  showMessage('Défi ajouté. Enregistrez la bibliothèque pour l’intégrer au tirage.');
};

$('save-settings').onclick = saveSettings;
$('save-challenges').onclick = saveChallenges;
$('restore-challenges').onclick = async () => {
  if (!globalThis.confirm('Restaurer les 150 défis initaux et remplacer vos modifications ?')) return;
  const response = await sendMessage('RESET_CHALLENGES');
  if (!response?.ok) {
    showMessage(response?.error || 'Restauration impossible.', true);
    return;
  }
  await refresh();
  showMessage('Bibliothèque initiale restaurée.');
};

for (const category of CATEGORIES) {
  const option = document.createElement('option');
  option.value = category.id;
  option.textContent = category.label;
  $('new-category').append(option);
}

refresh();
