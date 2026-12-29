import { formatDate, formatDuration, sendMessage } from './ui.js';

const $ = id => document.getElementById(id);

function hostname(value) {
  try { return new URL(value).hostname; } catch { return value || '—'; }
}

function cell(row, value) {
  const element = document.createElement('td');
  element.textContent = value;
  row.append(element);
}

function renderCategories(history) {
  const totals = new Map();
  for (const entry of history) {
    if (!entry.completed) continue;
    totals.set(entry.category || 'Autre', (totals.get(entry.category || 'Autre') || 0) + (entry.durationMs || 0));
  }
  const container = $('categories');
  container.replaceChildren();
  if (!totals.size) {
    container.textContent = 'Aucune activité enregistrée.';
    return;
  }
  const list = document.createElement('div');
  for (const [category, duration] of [...totals.entries()].sort((a, b) => b[1] - a[1])) {
    const row = document.createElement('p');
    row.textContent = `${category} : ${formatDuration(duration)}`;
    list.append(row);
  }
  container.append(list);
}

function renderHistory(history) {
  const body = $('history');
  body.replaceChildren();
  if (!history.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.className = 'muted';
    cell.textContent = 'Aucun défi enregistré pour le moment.';
    row.append(cell);
    body.append(row);
    return;
  }
  for (const entry of history) {
    const row = document.createElement('tr');
    cell(row, formatDate(entry.date));
    cell(row, hostname(entry.site));
    cell(row, entry.challengeTitle || 'Défi');
    cell(row, entry.completed ? 'Accompli' : 'Non accompli');
    cell(row, formatDuration(entry.durationMs));
    cell(row, entry.relaxationMs == null ? '—' : formatDuration(entry.relaxationMs));
    body.append(row);
  }
}

async function refresh() {
  const response = await sendMessage('GET_INTERFACE_STATE');
  if (!response?.ok) {
    $('message').textContent = response?.error || 'Impossible de charger le tableau de bord.';
    return;
  }
  const { stats } = response.data;
  $('attempts').textContent = String(stats.today.attempts);
  $('proposed').textContent = String(stats.today.proposed);
  $('completed').textContent = String(stats.today.completed);
  $('rate').textContent = `${stats.today.proposed ? Math.round(stats.today.completed / stats.today.proposed * 100) : 0} %`;
  $('alternative').textContent = formatDuration(stats.today.alternativeMs);
  $('total').textContent = String(stats.totalCompleted);
  renderCategories(stats.history);
  renderHistory(stats.history);
  $('message').textContent = '';
}

$('clear-stats').onclick = async () => {
  if (!globalThis.confirm('Effacer toutes les statistiques et l’historique ?')) return;
  const response = await sendMessage('RESET_STATS');
  if (!response?.ok) $('message').textContent = response?.error || 'Effacement impossible.';
  else await refresh();
};

refresh();
