import test from 'node:test';
import assert from 'node:assert/strict';

function event() {
  const listeners = [];
  return {
    listeners,
    addListener(listener) { listeners.push(listener); },
    async emit(...args) {
      for (const listener of listeners) listener(...args);
    }
  };
}

function memoryArea(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    async get(key) {
      if (typeof key === 'string') return { [key]: values.get(key) };
      return Object.fromEntries(values);
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) values.set(key, value);
    }
  };
}

async function flush() {
  for (let index = 0; index < 8; index += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

test('parcourt le défi, l’autorisation par onglet et son expiration', async () => {
  const originalNow = Date.now;
  let now = new Date(2026, 4, 12, 10, 0, 0).getTime();
  Date.now = () => now;

  try {
    const challenge = {
      id: 'lecture-test', title: 'Lire 3 pages', description: 'Action concrète.',
      quantity: '3 pages', durationMinutes: 5, category: 'Lecture', categoryId: 'lecture', active: true
    };
    const local = memoryArea({ challenges: [challenge] });
    const session = memoryArea();
    const dynamicRules = [];
    const sessionRules = [];
    const tabUpdates = [];
    const tabs = new Map([
      [1, { id: 1, url: 'chrome-extension://test/challenge.html' }],
      [2, { id: 2, url: 'https://www.google.com/search?q=physique+chimie' }]
    ]);
    let activeTabId = 1;
    let focused = true;
    const events = {
      message: event(), activated: event(), removed: event(), focus: event(),
      committed: event(), idle: event(), alarm: event(), installed: event(), startup: event()
    };

    globalThis.chrome = {
      runtime: {
        getURL: path => `chrome-extension://test/${path}`,
        onMessage: events.message,
        onInstalled: events.installed,
        onStartup: events.startup
      },
      storage: { local, session },
      declarativeNetRequest: {
        async getDynamicRules() { return structuredClone(dynamicRules); },
        async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
          for (const id of removeRuleIds) {
            const index = dynamicRules.findIndex(rule => rule.id === id);
            if (index >= 0) dynamicRules.splice(index, 1);
          }
          dynamicRules.push(...structuredClone(addRules));
        },
        async getSessionRules() { return structuredClone(sessionRules); },
        async updateSessionRules({ removeRuleIds = [], addRules = [] }) {
          for (const id of removeRuleIds) {
            const index = sessionRules.findIndex(rule => rule.id === id);
            if (index >= 0) sessionRules.splice(index, 1);
          }
          sessionRules.push(...structuredClone(addRules));
        }
      },
      tabs: {
        onActivated: events.activated,
        onRemoved: events.removed,
        async get(id) {
          const tab = tabs.get(id);
          if (!tab) throw new Error('Onglet absent');
          return { ...tab };
        },
        async update(id, properties) {
          const tab = tabs.get(id);
          if (!tab) throw new Error('Onglet absent');
          Object.assign(tab, properties);
          tabUpdates.push({ id, ...properties });
          return { ...tab };
        }
      },
      windows: {
        onFocusChanged: events.focus,
        async getLastFocused() {
          return {
            focused,
            tabs: [...tabs.values()].map(tab => ({ ...tab, active: tab.id === activeTabId }))
          };
        }
      },
      idle: {
        onStateChanged: events.idle,
        async queryState() { return 'active'; },
        async setDetectionInterval() {}
      },
      alarms: {
        onAlarm: events.alarm,
        create() {}
      },
      webNavigation: { onCommitted: events.committed }
    };

    await import('../background.js');
    await flush();

    const send = (type, data = {}, tabId = 1) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timeout pour ${type}`)), 2000);
      events.message.listeners[0]({ type, ...data }, { tab: { id: tabId } }, response => {
        clearTimeout(timeout);
        resolve(response);
      });
    });

    const targetUrl = 'https://youtube.com/watch?v=abc';
    const opened = await send('CHALLENGE_OPEN', { targetUrl });
    assert.equal(opened.ok, true);
    assert.equal(opened.data.challenge.id, 'lecture-test');
    assert.equal(opened.data.status, 'pending');
    assert.equal(dynamicRules.length, 10);

    const beforeStart = now;
    const started = await send('CHALLENGE_START');
    assert.equal(started.ok, true);
    assert.equal(started.data.endsAt, beforeStart + 7 * 60_000);

    const early = await send('CHALLENGE_COMPLETE');
    assert.equal(early.ok, false);

    now += 7 * 60_000 + 1_000;
    const completed = await send('CHALLENGE_COMPLETE');
    assert.equal(completed.ok, true);
    assert.equal(completed.data.status, 'completed');
    assert.equal(completed.data.defaultRelaxationMinutes, 30);

    const chosen = await send('RELAXATION_CHOOSE', { minutes: 30 });
    assert.equal(chosen.ok, true);
    assert.equal(sessionRules.length, 1);
    assert.deepEqual(sessionRules[0].condition.tabIds, [1]);
    assert.equal(sessionRules[0].action.type, 'allow');
    assert.equal(tabs.get(1).url, targetUrl);

    await events.activated.emit({ tabId: 1, windowId: 1 });
    await flush();
    now += 10 * 60_000;
    await events.alarm.emit({ name: 'active-tracking' });
    await flush();
    let navigation = (await session.get('navigation')).navigation;
    assert.equal(navigation.authorizations[1].remainingMs, 20 * 60_000);

    activeTabId = 2;
    await events.activated.emit({ tabId: 2, windowId: 1 });
    await flush();
    now += 5 * 60_000;
    await events.alarm.emit({ name: 'active-tracking' });
    await flush();
    navigation = (await session.get('navigation')).navigation;
    assert.equal(navigation.authorizations[1].remainingMs, 20 * 60_000);

    activeTabId = 1;
    await events.activated.emit({ tabId: 1, windowId: 1 });
    await flush();
    now += 20 * 60_000 + 1_000;
    await events.alarm.emit({ name: 'active-tracking' });
    await flush();
    navigation = (await session.get('navigation')).navigation;
    assert.equal(navigation.authorizations[1], undefined);
    assert.equal(sessionRules.length, 0);
    assert.ok(tabUpdates.at(-1).url.startsWith('chrome-extension://test/challenge.html#'));

    const reopened = await send('CHALLENGE_OPEN', { targetUrl });
    assert.equal(reopened.ok, true);
    await send('CHALLENGE_START');
    now += 7 * 60_000 + 1_000;
    await send('CHALLENGE_COMPLETE');
    const secondChoice = await send('RELAXATION_CHOOSE', { minutes: 10 });
    assert.equal(secondChoice.ok, true);
    assert.equal(sessionRules.length, 1);

    tabs.delete(1);
    await events.removed.emit(1);
    await flush();
    navigation = (await session.get('navigation')).navigation;
    assert.equal(navigation.authorizations[1], undefined);
    assert.equal(sessionRules.length, 0);

    await events.startup.emit();
    await flush();
    navigation = (await session.get('navigation')).navigation;
    assert.deepEqual(navigation.authorizations, {});
    assert.deepEqual(navigation.pending, {});
    assert.equal(sessionRules.length, 0);

    const interfaceState = await send('GET_INTERFACE_STATE');
    assert.equal(interfaceState.ok, true);
    assert.equal(interfaceState.data.settings.enabled, true);
    assert.equal(interfaceState.data.challenges.length, 1);
    assert.equal(interfaceState.data.stats.today.attempts >= 1, true);

    const disabled = await send('SET_EXTENSION_ENABLED', { enabled: false });
    assert.equal(disabled.ok, true);
    assert.equal(disabled.data.enabled, false);
    assert.equal(dynamicRules.length, 0);

    const enabled = await send('SET_EXTENSION_ENABLED', { enabled: true });
    assert.equal(enabled.ok, true);
    assert.equal(enabled.data.enabled, true);
    assert.equal(dynamicRules.length, 10);

    await local.set({
      challenges: [
        challenge,
        {
          ...challenge,
          id: 'sport-test',
          title: 'Faire 10 squats',
          quantity: '10 squats',
          durationMinutes: 3,
          category: 'Sport et mouvement',
          categoryId: 'sport'
        }
      ]
    });
    const generalSettings = await send('SAVE_SETTINGS', {
      settings: {
        ...interfaceState.data.settings,
        generalPause: { enabled: true, thresholdMinutes: 1 }
      }
    });
    assert.equal(generalSettings.ok, true);
    activeTabId = 2;
    tabs.get(2).url = 'https://www.google.com/search?q=physique+chimie';
    await events.activated.emit({ tabId: 2, windowId: 1 });
    await flush();
    now += 61_000;
    await events.alarm.emit({ name: 'active-tracking' });
    await flush();
    navigation = (await session.get('navigation')).navigation;
    assert.equal(navigation.pending[2].kind, 'general');
    assert.ok(tabs.get(2).url.startsWith('chrome-extension://test/challenge.html#'));

    const generalOpened = await send('CHALLENGE_OPEN', { targetUrl: 'https://www.google.com/search?q=physique+chimie' }, 2);
    assert.equal(generalOpened.ok, true);
    assert.equal(generalOpened.data.kind, 'general');
    const another = await send('CHALLENGE_ANOTHER', {}, 2);
    assert.equal(another.ok, true);
    assert.notEqual(another.data.challenge.id, generalOpened.data.challenge.id);
    await send('CHALLENGE_START', {}, 2);
    now += 7 * 60_000 + 1_000;
    const generalCompleted = await send('CHALLENGE_COMPLETE', {}, 2);
    assert.equal(generalCompleted.ok, true);
    assert.equal(generalCompleted.data.status, 'general-completed');
    assert.equal(tabs.get(2).url, 'https://www.google.com/search?q=physique+chimie');
    navigation = (await session.get('navigation')).navigation;
    assert.equal(navigation.pending[2], undefined);
    assert.equal(navigation.browser.accumulatedMs, 0);
  } finally {
    Date.now = originalNow;
    delete globalThis.chrome;
  }
});
