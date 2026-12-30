export function dayKey(timestamp = Date.now()) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createStats() {
  return {
    day: dayKey(),
    today: { attempts: 0, proposed: 0, completed: 0, alternativeMs: 0 },
    totalCompleted: 0,
    history: []
  };
}

export function normalizeStats(stats, now = Date.now()) {
  const base = createStats();
  if (!stats || typeof stats !== 'object') return base;
  const today = stats.day === dayKey(now) && stats.today && typeof stats.today === 'object'
    ? stats.today
    : base.today;
  return {
    day: stats.day === dayKey(now) ? stats.day : dayKey(now),
    today: {
      attempts: Number(today.attempts) || 0,
      proposed: Number(today.proposed) || 0,
      completed: Number(today.completed) || 0,
      alternativeMs: Number(today.alternativeMs) || 0
    },
    totalCompleted: Number(stats.totalCompleted) || 0,
    history: Array.isArray(stats.history) ? stats.history.slice(0, 1000) : []
  };
}

export function recordAttempt(stats, now = Date.now()) {
  const next = normalizeStats(stats, now);
  next.today.attempts += 1;
  next.today.proposed += 1;
  return next;
}

export function recordProposal(stats, now = Date.now()) {
  const next = normalizeStats(stats, now);
  next.today.proposed += 1;
  return next;
}

export function recordCompletion(stats, pending, completedAt = Date.now()) {
  const next = normalizeStats(stats, completedAt);
  const historyId = pending.historyId || pending.id;
  if (next.history.some(item => item.id === historyId)) {
    return { stats: next, historyId, alreadyRecorded: true };
  }
  const durationMs = Math.max(0, completedAt - (Number(pending.startedAt) || completedAt));
  next.today.completed += 1;
  next.today.alternativeMs += durationMs;
  next.totalCompleted += 1;
  next.history.unshift({
    id: historyId,
    date: new Date(completedAt).toISOString(),
    site: pending.targetUrl,
    challengeId: pending.challengeId,
    challengeTitle: pending.challengeTitle,
    category: pending.category,
    kind: pending.kind || 'site',
    completed: true,
    durationMs,
    relaxationMs: null
  });
  next.history = next.history.slice(0, 1000);
  return { stats: next, historyId };
}

export function recordRelaxation(stats, historyId, relaxationMs) {
  const next = normalizeStats(stats);
  const entry = next.history.find(item => item.id === historyId);
  if (entry) entry.relaxationMs = relaxationMs;
  return next;
}
