export function minimumDurationMs(challenge, prepDelayMinutes) {
  const estimated = Number(challenge?.durationMinutes);
  const preparation = Number(prepDelayMinutes);
  if (!Number.isFinite(estimated) || estimated <= 0 || !Number.isFinite(preparation) || preparation < 0) {
    throw new Error('Durée de défi ou délai supplémentaire invalide.');
  }
  return (estimated + preparation) * 60_000;
}

export function remainingMs(endsAt, now = Date.now()) {
  return Math.max(0, Number(endsAt) - now);
}

export function formatClock(milliseconds) {
  const totalSeconds = Math.ceil(Math.max(0, Number(milliseconds) || 0) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function isValidRelaxationMinutes(value) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;
}
