import test from 'node:test';
import assert from 'node:assert/strict';
import { formatClock, isValidRelaxationMinutes, minimumDurationMs, remainingMs } from '../timer.js';

test('calcule la durée minimale avec le délai de préparation', () => {
  assert.equal(minimumDurationMs({ durationMinutes: 5 }, 2), 7 * 60_000);
  assert.equal(minimumDurationMs({ durationMinutes: 3 }, 3), 6 * 60_000);
  assert.throws(() => minimumDurationMs({ durationMinutes: 0 }, 2));
});

test('calcule le temps restant et le format du chronomètre', () => {
  assert.equal(remainingMs(10_000, 4_000), 6_000);
  assert.equal(remainingMs(1_000, 4_000), 0);
  assert.equal(formatClock(65_000), '01:05');
  assert.equal(formatClock(3_661_000), '1:01:01');
});

test('valide les durées de détente', () => {
  assert.equal(isValidRelaxationMinutes(30), true);
  assert.equal(isValidRelaxationMinutes('45'), true);
  assert.equal(isValidRelaxationMinutes(0), false);
  assert.equal(isValidRelaxationMinutes(1441), false);
  assert.equal(isValidRelaxationMinutes(1.5), false);
});
