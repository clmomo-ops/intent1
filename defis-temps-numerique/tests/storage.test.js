import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, emptyNavigationState, getNavigationState, normalizeSettings, saveNavigationState } from '../storage.js';

function memoryArea() {
  const values = new Map();
  return {
    async get(key) {
      if (typeof key === 'string') return { [key]: values.get(key) };
      return Object.fromEntries([...values.entries()]);
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) values.set(key, value);
    }
  };
}

globalThis.chrome = {
  storage: { local: memoryArea(), session: memoryArea() }
};

test('applique les paramètres par défaut et normalise les sites', () => {
  const settings = normalizeSettings({
    sites: [{ domain: 'https://www.youtube.com/watch', enabled: true }],
    prepDelayMinutes: 9,
    relaxationDurations: [10, 30, 30],
    defaultRelaxationMinutes: 20
  });
  assert.deepEqual(settings.sites, [{ domain: 'youtube.com', enabled: true }]);
  assert.equal(settings.prepDelayMinutes, 2);
  assert.deepEqual(settings.relaxationDurations, [10, 30]);
  assert.equal(settings.defaultRelaxationMinutes, 30);
  assert.deepEqual(normalizeSettings().relaxationDurations, DEFAULT_SETTINGS.relaxationDurations);
  const disabled = normalizeSettings({ enabled: false, disabledCategories: ['sport', 'inconnue'] });
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.disabledCategories, ['sport']);
  assert.equal(normalizeSettings().generalPause.thresholdMinutes, 45);
  assert.deepEqual(
    normalizeSettings({ generalPause: { enabled: false, thresholdMinutes: 20 } }).generalPause,
    { enabled: false, thresholdMinutes: 20 }
  );
});

test('conserve l’état de navigation dans le stockage de session', async () => {
  const state = emptyNavigationState();
  state.pending[7] = { id: 'pending-7' };
  await saveNavigationState(state);
  const restored = await getNavigationState();
  assert.deepEqual(restored.pending[7], { id: 'pending-7' });
  assert.deepEqual(restored.authorizations, {});
  assert.equal(restored.tracking, null);
});
