import test from 'node:test';
import assert from 'node:assert/strict';
import { createStats, dayKey, recordAttempt, recordCompletion, recordRelaxation } from '../stats.js';

const now = new Date(2026, 4, 12, 10, 0, 0).getTime();

test('distingue les tentatives, les défis accomplis et la détente', () => {
  let stats = createStats();
  stats.day = dayKey(now);
  stats = recordAttempt(stats, now);
  assert.equal(stats.today.attempts, 1);
  assert.equal(stats.today.proposed, 1);
  const pending = {
    id: 'pending-1', challengeId: 'lecture-02', challengeTitle: 'Lire 3 pages',
    category: 'Lecture', targetUrl: 'https://youtube.com/watch?v=1', startedAt: now
  };
  const completedAt = now + 5 * 60_000;
  const result = recordCompletion(stats, pending, completedAt);
  stats = result.stats;
  assert.equal(stats.today.completed, 1);
  assert.equal(stats.totalCompleted, 1);
  assert.equal(stats.today.alternativeMs, 5 * 60_000);
  assert.equal(stats.history[0].relaxationMs, null);
  const again = recordCompletion(stats, pending, completedAt);
  assert.equal(again.alreadyRecorded, true);
  assert.equal(again.stats.today.completed, 1);
  stats = recordRelaxation(stats, result.historyId, 30 * 60_000);
  assert.equal(stats.history[0].relaxationMs, 30 * 60_000);
});

test('réinitialise les compteurs du jour sans effacer l’historique', () => {
  const stats = {
    day: '2020-01-01',
    today: { attempts: 9, proposed: 9, completed: 9, alternativeMs: 900 },
    totalCompleted: 12,
    history: [{ id: 'old' }]
  };
  const result = recordAttempt(stats, now);
  assert.equal(result.day, dayKey(now));
  assert.equal(result.today.attempts, 1);
  assert.equal(result.totalCompleted, 12);
  assert.equal(result.history.length, 1);
});
