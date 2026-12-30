import { isOfflineChallenge, normalizeChallengeLibrary, selectChallenge } from './challenge-library.js';
import { domainMatches, findMonitoredSite, hostnameOf, isHttpUrl } from './domains.js';
import { buildAuthorizationRule, buildRedirectRules } from './rules.js';
import { isValidRelaxationMinutes, minimumDurationMs } from './timer.js';
import {
  emptyNavigationState,
  getChallenges,
  getNavigationState,
  getSettings,
  getStats,
  loadDefaultChallenges,
  normalizeSettings,
  resetStats,
  saveChallenges,
  saveNavigationState,
  saveSettings,
  saveStats
} from './storage.js';
import { recordAttempt, recordCompletion, recordProposal, recordRelaxation } from './stats.js';

const TRACKING_ALARM = 'active-tracking';
const MESSAGE_TYPES = new Set([
  'CHALLENGE_OPEN',
  'CHALLENGE_START',
  'CHALLENGE_COMPLETE',
  'CHALLENGE_ANOTHER',
  'RELAXATION_CHOOSE',
  'GET_INTERFACE_STATE',
  'SAVE_SETTINGS',
  'SET_EXTENSION_ENABLED',
  'SAVE_CHALLENGES',
  'RESET_CHALLENGES',
  'RESET_STATS'
]);

let queue = Promise.resolve();

function serialize(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

function challengePageUrl(targetUrl) {
  return `${chrome.runtime.getURL('challenge.html')}#${encodeURIComponent(targetUrl)}`;
}

async function replaceDynamicRules(rules) {
  const current = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: current.map(rule => rule.id),
    addRules: rules
  });
}

async function removeSessionRule(ruleId) {
  const current = await chrome.declarativeNetRequest.getSessionRules();
  if (current.some(rule => rule.id === ruleId)) {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
  }
}

async function upsertSessionRule(rule) {
  await removeSessionRule(rule.id);
  await chrome.declarativeNetRequest.updateSessionRules({ addRules: [rule] });
}

async function rebuildDynamicRules(settings) {
  const sites = settings.enabled === false ? [] : settings.sites;
  const rules = buildRedirectRules(sites, chrome.runtime.getURL('challenge.html'));
  await replaceDynamicRules(rules);
}

function challengePayload(pending, settings) {
  return {
    targetUrl: pending.targetUrl,
    kind: pending.kind || 'site',
    status: pending.status,
    endsAt: pending.endsAt || null,
    challenge: {
      id: pending.challengeId,
      title: pending.challengeTitle,
      description: pending.description,
      quantity: pending.quantity,
      durationMinutes: pending.durationMinutes,
      category: pending.category,
      categoryId: pending.categoryId
    },
    relaxationDurations: settings.relaxationDurations,
    defaultRelaxationMinutes: settings.defaultRelaxationMinutes
  };
}

async function openChallenge(tabId, targetUrl) {
  if (!Number.isInteger(tabId)) throw new Error('Onglet introuvable.');
  if (!isHttpUrl(targetUrl)) throw new Error('URL initiale invalide.');
  const settings = await getSettings();
  const state = await getNavigationState();
  const now = Date.now();
  settleTracking(state, now);
  const existing = state.pending[tabId];
  const challenges = await getChallenges();
  if (existing && existing.targetUrl === targetUrl && Array.isArray(challenges)) {
    const challenge = challenges.find(item => item.id === existing.challengeId);
    if (challenge) {
      if (existing.kind !== 'general' && !findMonitoredSite(settings.sites, targetUrl)) {
        throw new Error('Cette URL ne correspond à aucun site surveillé.');
      }
      await saveNavigationState(state);
      return challengePayload({
        ...existing,
        description: challenge.description,
        quantity: challenge.quantity,
        durationMinutes: challenge.durationMinutes,
        category: challenge.category,
        categoryId: challenge.categoryId
      }, settings);
    }
  }

  const site = findMonitoredSite(settings.sites, targetUrl);
  if (!site) throw new Error('Cette URL ne correspond à aucun site surveillé.');
  const previousAuthorization = state.authorizations[tabId];
  if (previousAuthorization) {
    delete state.authorizations[tabId];
    if (state.tracking?.tabId === tabId) state.tracking = null;
    await removeSessionRule(previousAuthorization.ruleId);
  }

  const challenge = selectChallenge(challenges, settings, state.lastChallengeId);
  if (!challenge) throw new Error('Aucun défi actif n’est disponible.');
  state.lastChallengeId = challenge.id;
  const pending = {
    id: crypto.randomUUID(),
    tabId,
    targetUrl,
    kind: 'site',
    siteDomain: site.domain,
    challengeId: challenge.id,
    challengeTitle: challenge.title,
    description: challenge.description,
    quantity: challenge.quantity,
    durationMinutes: challenge.durationMinutes,
    category: challenge.category,
    categoryId: challenge.categoryId,
    status: 'pending',
    createdAt: now,
    startedAt: null,
    endsAt: null,
    completedAt: null,
    historyId: null
  };
  state.pending[tabId] = pending;
  state.tracking = null;
  await saveNavigationState(state);
  await saveStats(recordAttempt(await getStats(), now));
  return challengePayload(pending, settings);
}

async function startChallenge(tabId) {
  const state = await getNavigationState();
  const pending = state.pending[tabId];
  if (!pending) throw new Error('Aucun défi en cours pour cet onglet.');
  const settings = await getSettings();
  if (pending.status === 'running') return challengePayload(pending, settings);
  if (pending.status !== 'pending') throw new Error('Ce défi ne peut plus être démarré.');
  const now = Date.now();
  pending.status = 'running';
  pending.startedAt = now;
  pending.endsAt = now + minimumDurationMs(
    { durationMinutes: pending.durationMinutes },
    settings.prepDelayMinutes
  );
  await saveNavigationState(state);
  return challengePayload(pending, settings);
}

async function anotherChallenge(tabId) {
  const state = await getNavigationState();
  const pending = state.pending[tabId];
  if (!pending || pending.status !== 'pending') {
    throw new Error('Vous ne pouvez pas changer de défi à cette étape.');
  }
  const settings = await getSettings();
  const challenges = await getChallenges();
  const challenge = selectChallenge(challenges, settings, pending.challengeId);
  if (!challenge) throw new Error('Aucune autre activité n’est disponible.');
  state.lastChallengeId = challenge.id;
  Object.assign(pending, {
    challengeId: challenge.id,
    challengeTitle: challenge.title,
    description: challenge.description,
    quantity: challenge.quantity,
    durationMinutes: challenge.durationMinutes,
    category: challenge.category,
    categoryId: challenge.categoryId
  });
  await saveNavigationState(state);
  await saveStats(recordProposal(await getStats(), Date.now()));
  return challengePayload(pending, settings);
}

async function completeChallenge(tabId) {
  const state = await getNavigationState();
  const pending = state.pending[tabId];
  if (!pending) throw new Error('Aucun défi en cours pour cet onglet.');
  const settings = await getSettings();
  if (pending.status === 'completed') return challengePayload(pending, settings);
  if (pending.status !== 'running') throw new Error('Démarrez le défi avant de le terminer.');
  const now = Date.now();
  if (now < pending.endsAt) throw new Error('Le chronomètre n’est pas encore terminé.');

  pending.historyId = pending.id;
  const result = recordCompletion(await getStats(), pending, now);
  await saveStats(result.stats);
  pending.status = 'completed';
  pending.completedAt = now;
  if (pending.kind === 'general') {
    delete state.pending[tabId];
    state.browser.accumulatedMs = 0;
    state.browser.since = null;
    await saveNavigationState(state);
    await chrome.tabs.update(tabId, { url: pending.targetUrl });
    return { status: 'general-completed', targetUrl: pending.targetUrl };
  }
  await saveNavigationState(state);
  return challengePayload(pending, settings);
}

async function chooseRelaxation(tabId, value) {
  if (!isValidRelaxationMinutes(value)) {
    throw new Error('Choisissez une durée entre 1 minute et 24 heures.');
  }
  const minutes = Number(value);
  const state = await getNavigationState();
  const pending = state.pending[tabId];
  if (!pending || pending.status !== 'completed') {
    throw new Error('Terminez le défi avant de choisir la détente.');
  }

  const rule = buildAuthorizationRule(tabId, pending.siteDomain);
  const durationMs = minutes * 60_000;
  const authorization = {
    tabId,
    ruleId: rule.id,
    domain: pending.siteDomain,
    targetUrl: pending.targetUrl,
    durationMs,
    remainingMs: durationMs,
    createdAt: Date.now(),
    status: 'active'
  };
  const originalStats = await getStats();
  state.authorizations[tabId] = authorization;
  delete state.pending[tabId];
  state.tracking = null;
  let ruleAdded = false;

  try {
    await upsertSessionRule(rule);
    ruleAdded = true;
    await saveNavigationState(state);
    await saveStats(recordRelaxation(originalStats, pending.historyId, durationMs));
    await chrome.tabs.update(tabId, { url: pending.targetUrl });
  } catch (error) {
    if (ruleAdded) await removeSessionRule(rule.id).catch(() => {});
    delete state.authorizations[tabId];
    const tabExists = await chrome.tabs.get(tabId).then(() => true).catch(() => false);
    if (tabExists) state.pending[tabId] = pending;
    state.tracking = null;
    await saveNavigationState(state).catch(() => {});
    await saveStats(recordRelaxation(originalStats, pending.historyId, null)).catch(() => {});
    throw error;
  }

  return { status: 'authorized', targetUrl: pending.targetUrl, remainingMs: durationMs };
}

async function openGeneralPause(tabId, targetUrl) {
  if (!Number.isInteger(tabId) || !isHttpUrl(targetUrl)) return;
  const state = await getNavigationState();
  if (Object.keys(state.pending).length) return;
  const settings = await getSettings();
  if (!settings.generalPause.enabled) return;
  const challenges = await getChallenges();
  const challenge = selectChallenge(challenges, settings, state.lastChallengeId);
  if (!challenge) return;
  state.lastChallengeId = challenge.id;
  const pending = {
    id: crypto.randomUUID(),
    tabId,
    targetUrl,
    kind: 'general',
    siteDomain: null,
    challengeId: challenge.id,
    challengeTitle: challenge.title,
    description: challenge.description,
    quantity: challenge.quantity,
    durationMinutes: challenge.durationMinutes,
    category: challenge.category,
    categoryId: challenge.categoryId,
    status: 'pending',
    createdAt: Date.now(),
    startedAt: null,
    endsAt: null,
    completedAt: null,
    historyId: null
  };
  state.pending[tabId] = pending;
  state.tracking = null;
  state.browser.since = null;
  await saveNavigationState(state);
  await saveStats(recordAttempt(await getStats(), Date.now()));
  await chrome.tabs.update(tabId, { url: challengePageUrl(targetUrl) });
}

async function getInterfaceState() {
  const [settings, stats, challenges, navigation] = await Promise.all([
    getSettings(),
    getStats(),
    getChallenges(),
    getNavigationState()
  ]);
  return {
    settings,
    stats,
    challenges: challenges || [],
    navigation: {
      pendingCount: Object.keys(navigation.pending).length,
      authorizations: navigation.authorizations,
      browser: navigation.browser
    }
  };
}

async function updateSettings(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Paramètres invalides.');
  const next = normalizeSettings(payload);
  await saveSettings(next);
  const redirects = [];

  if (next.enabled === false) {
    const state = await getNavigationState();
    for (const pending of Object.values(state.pending)) {
      redirects.push({ tabId: pending.tabId, url: pending.targetUrl });
    }
    const sessionRules = await chrome.declarativeNetRequest.getSessionRules();
    if (sessionRules.length) {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: sessionRules.map(rule => rule.id)
      });
    }
    await saveNavigationState(emptyNavigationState());
  } else {
    const state = await getNavigationState();
    let changed = false;
    for (const [tabId, authorization] of Object.entries(state.authorizations)) {
      const monitored = next.sites.some(site =>
        site.enabled !== false && domainMatches(authorization.domain, site.domain)
      );
      if (!monitored) {
        delete state.authorizations[tabId];
        await removeSessionRule(authorization.ruleId);
        changed = true;
      }
    }
    for (const [tabId, pending] of Object.entries(state.pending)) {
      const monitored = pending.kind === 'general'
        ? next.generalPause.enabled
        : next.sites.some(site => site.enabled !== false && domainMatches(pending.siteDomain, site.domain));
      if (!monitored) {
        if (pending.kind === 'general') {
          state.browser.accumulatedMs = 0;
          state.browser.since = null;
        }
        delete state.pending[tabId];
        changed = true;
        redirects.push({ tabId: Number(tabId), url: pending.targetUrl });
      }
    }
    if (!next.generalPause.enabled) {
      state.browser.accumulatedMs = 0;
      state.browser.since = null;
      changed = true;
    }
    if (state.tracking && !state.authorizations[state.tracking.tabId]) {
      state.tracking = null;
      changed = true;
    }
    if (changed) await saveNavigationState(state);
  }

  await rebuildDynamicRules(next);
  for (const redirect of redirects) {
    await chrome.tabs.update(redirect.tabId, { url: redirect.url }).catch(() => {});
  }
  await syncTracker();
  return next;
}

async function setExtensionEnabled(enabled) {
  const current = await getSettings();
  return updateSettings({ ...current, enabled: Boolean(enabled) });
}

async function updateChallenges(payload) {
  const normalized = normalizeChallengeLibrary(payload);
  await saveChallenges(normalized);
  return normalized;
}

async function resetChallengeLibrary() {
  const challenges = normalizeChallengeLibrary(await loadDefaultChallenges());
  await saveChallenges(challenges);
  return challenges;
}

async function handleMessage(message, sender) {
  if (message.type === 'GET_INTERFACE_STATE') return getInterfaceState();
  if (message.type === 'SAVE_SETTINGS') return updateSettings(message.settings);
  if (message.type === 'SET_EXTENSION_ENABLED') return setExtensionEnabled(message.enabled);
  if (message.type === 'SAVE_CHALLENGES') return updateChallenges(message.challenges);
  if (message.type === 'RESET_CHALLENGES') return resetChallengeLibrary();
  if (message.type === 'RESET_STATS') return resetStats();

  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId)) throw new Error('Message reçu hors d’un onglet.');
  if (message.type === 'CHALLENGE_OPEN') return openChallenge(tabId, message.targetUrl);
  if (message.type === 'CHALLENGE_START') return startChallenge(tabId);
  if (message.type === 'CHALLENGE_COMPLETE') return completeChallenge(tabId);
  if (message.type === 'CHALLENGE_ANOTHER') return anotherChallenge(tabId);
  if (message.type === 'RELAXATION_CHOOSE') return chooseRelaxation(tabId, message.minutes);
  throw new Error('Message inconnu.');
}

function settleTracking(state, now) {
  const tracking = state.tracking;
  state.tracking = null;
  if (!tracking || !Number.isInteger(tracking.tabId) || !Number.isFinite(tracking.since)) return [];
  const authorization = state.authorizations[tracking.tabId];
  if (!authorization || authorization.status !== 'active') return [];
  const elapsed = Math.max(0, now - tracking.since);
  authorization.remainingMs = Math.max(0, Number(authorization.remainingMs || 0) - elapsed);
  return authorization.remainingMs <= 0 ? [authorization] : [];
}

function settleBrowserTracking(state, now) {
  if (!state.browser?.since) return;
  state.browser.accumulatedMs += Math.max(0, now - state.browser.since);
  state.browser.since = null;
}

async function getActiveTab() {
  try {
    const window = await chrome.windows.getLastFocused({ populate: true });
    if (!window?.focused) return null;
    return window.tabs?.find(tab => tab.active) || null;
  } catch {
    return null;
  }
}

async function getIdleState() {
  try {
    return await chrome.idle.queryState(60);
  } catch {
    return 'active';
  }
}

async function expireAuthorization(authorization) {
  await removeSessionRule(authorization.ruleId);
  const tab = await chrome.tabs.get(authorization.tabId).catch(() => null);
  if (!tab) return;
  const targetUrl = isHttpUrl(tab.url) ? tab.url : authorization.targetUrl;
  await openChallenge(authorization.tabId, targetUrl).catch(() => {});
  await chrome.tabs.update(authorization.tabId, { url: challengePageUrl(targetUrl) }).catch(() => {});
}

async function syncTracker() {
  const now = Date.now();
  const state = await getNavigationState();
  const settings = await getSettings();
  const expired = settleTracking(state, now);
  settleBrowserTracking(state, now);
  const tab = await getActiveTab();
  const idleState = await getIdleState();
  let tracking = null;

  if (tab && Number.isInteger(tab.id) && tab.url && idleState === 'active') {
    const authorization = state.authorizations[tab.id];
    if (
      authorization?.status === 'active' &&
      authorization.remainingMs > 0 &&
      domainMatches(hostnameOf(tab.url), authorization.domain)
    ) {
      tracking = { tabId: tab.id, since: now };
    }
  }

  const hasPending = Object.keys(state.pending).length > 0;
  const canTrackBrowser = tab && Number.isInteger(tab.id) && isHttpUrl(tab.url) && idleState === 'active';
  const generalEnabled = settings.enabled !== false && settings.generalPause.enabled;
  const thresholdMs = settings.generalPause.thresholdMinutes * 60_000;
  const generalDue = generalEnabled && !hasPending && !expired.length && canTrackBrowser &&
    state.browser.accumulatedMs >= thresholdMs;
  const shouldTrackBrowser = generalEnabled && canTrackBrowser && !hasPending && !expired.length && !generalDue;
  state.browser.since = shouldTrackBrowser ? now : null;

  for (const authorization of expired) delete state.authorizations[authorization.tabId];
  state.tracking = tracking;
  await saveNavigationState(state);
  for (const authorization of expired) await expireAuthorization(authorization);
  if (expired.length) return;
  if (generalDue) await openGeneralPause(tab.id, tab.url);
}

async function cleanupTab(tabId) {
  const state = await getNavigationState();
  const now = Date.now();
  settleTracking(state, now);
  settleBrowserTracking(state, now);
  const authorization = state.authorizations[tabId];
  const pending = state.pending[tabId];
  if (pending?.kind === 'general') {
    state.browser.accumulatedMs = 0;
    state.browser.since = null;
  }
  delete state.authorizations[tabId];
  delete state.pending[tabId];
  if (state.tracking?.tabId === tabId) state.tracking = null;
  await saveNavigationState(state);
  if (authorization) await removeSessionRule(authorization.ruleId);
}

async function initializeExtension({ resetSession = false } = {}) {
  const settings = await getSettings();
  let challenges = await getChallenges();
  if (!challenges) {
    challenges = await loadDefaultChallenges();
    await saveChallenges(challenges);
  } else {
    const offlineChallenges = challenges.filter(isOfflineChallenge);
    if (offlineChallenges.length !== challenges.length) {
      const defaults = await loadDefaultChallenges();
      const personalOffline = offlineChallenges.filter(challenge => String(challenge.id).startsWith('custom-'));
      challenges = [...defaults, ...personalOffline];
      await saveChallenges(challenges);
    }
  }
  await rebuildDynamicRules(settings);

  if (resetSession) {
    const sessionRules = await chrome.declarativeNetRequest.getSessionRules();
    if (sessionRules.length) {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: sessionRules.map(rule => rule.id)
      });
    }
    await saveNavigationState(emptyNavigationState());
  }

  chrome.alarms.create(TRACKING_ALARM, { periodInMinutes: 1 });
  try {
    await chrome.idle.setDetectionInterval(60);
  } catch {}
  await syncTracker();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !MESSAGE_TYPES.has(message.type)) return;
  serialize(() => handleMessage(message, sender))
    .then(data => sendResponse({ ok: true, data }))
    .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});

chrome.tabs.onActivated.addListener(() => {
  serialize(syncTracker).catch(error => console.error('Défis:', error));
});
chrome.tabs.onRemoved.addListener(tabId => {
  serialize(() => cleanupTab(tabId)).catch(error => console.error('Défis:', error));
});
chrome.windows.onFocusChanged.addListener(() => {
  serialize(syncTracker).catch(error => console.error('Défis:', error));
});
chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId === 0) serialize(syncTracker).catch(error => console.error('Défis:', error));
});
chrome.idle.onStateChanged.addListener(() => {
  serialize(syncTracker).catch(error => console.error('Défis:', error));
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === TRACKING_ALARM) {
    serialize(syncTracker).catch(error => console.error('Défis:', error));
  }
});
chrome.runtime.onInstalled.addListener(() => {
  serialize(() => initializeExtension({ resetSession: true })).catch(error => console.error('Défis:', error));
});
chrome.runtime.onStartup.addListener(() => {
  serialize(() => initializeExtension({ resetSession: true })).catch(error => console.error('Défis:', error));
});

serialize(() => initializeExtension()).catch(error => console.error('Défis:', error));
