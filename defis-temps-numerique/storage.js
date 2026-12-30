import { isCategoryId } from './categories.js';
import { normalizeDomain } from './domains.js';
import { createStats, normalizeStats } from './stats.js';

export const DEFAULT_SITES = [
  'youtube.com',
  'instagram.com',
  'reddit.com',
  'tiktok.com',
  'facebook.com',
  'x.com',
  'threads.net',
  'twitch.tv',
  'pinterest.com',
  'snapchat.com'
].map(domain => ({ domain, enabled: true }));

export const DEFAULT_SETTINGS = {
  enabled: true,
  sites: DEFAULT_SITES,
  prepDelayMinutes: 2,
  relaxationDurations: [10, 15, 20, 30, 45, 60, 90, 120],
  defaultRelaxationMinutes: 30,
  disabledCategories: [],
  generalPause: { enabled: true, thresholdMinutes: 45 }
};

const SETTINGS_KEY = 'settings';
const CHALLENGES_KEY = 'challenges';
const STATS_KEY = 'stats';
const NAVIGATION_KEY = 'navigation';

export function emptyNavigationState() {
  return {
    pending: {},
    authorizations: {},
    tracking: null,
    browser: { accumulatedMs: 0, since: null },
    lastChallengeId: null
  };
}

export function normalizeSettings(settings) {
  const input = settings && typeof settings === 'object' ? settings : {};
  const sites = Array.isArray(input.sites)
    ? input.sites.map(site => ({
        domain: normalizeDomain(site?.domain || site),
        enabled: site?.enabled !== false
      })).filter(site => site.domain)
    : DEFAULT_SITES.map(site => ({ ...site }));
  const prepDelayMinutes = [2, 3].includes(Number(input.prepDelayMinutes))
    ? Number(input.prepDelayMinutes)
    : DEFAULT_SETTINGS.prepDelayMinutes;
  const relaxationDurations = Array.isArray(input.relaxationDurations)
    ? [...new Set(input.relaxationDurations.map(Number).filter(value => Number.isInteger(value) && value >= 1 && value <= 1440))]
    : [];
  const durations = relaxationDurations.length ? relaxationDurations : [...DEFAULT_SETTINGS.relaxationDurations];
  const requestedDefault = Number(input.defaultRelaxationMinutes);
  const defaultRelaxationMinutes = durations.includes(requestedDefault)
    ? requestedDefault
    : durations.includes(30) ? 30 : durations[0];
  const disabledCategories = Array.isArray(input.disabledCategories)
    ? [...new Set(input.disabledCategories.filter(isCategoryId))]
    : [];
  const generalPauseInput = input.generalPause && typeof input.generalPause === 'object'
    ? input.generalPause
    : {};
  const requestedThreshold = Number(generalPauseInput.thresholdMinutes);
  const generalPause = {
    enabled: generalPauseInput.enabled !== false,
    thresholdMinutes: Number.isInteger(requestedThreshold) && requestedThreshold >= 1 && requestedThreshold <= 1440
      ? requestedThreshold
      : DEFAULT_SETTINGS.generalPause.thresholdMinutes
  };
  return {
    enabled: input.enabled !== false,
    sites,
    prepDelayMinutes,
    relaxationDurations: durations,
    defaultRelaxationMinutes,
    disabledCategories,
    generalPause
  };
}

export async function getSettings() {
  const data = await chrome.storage.local.get(SETTINGS_KEY);
  return normalizeSettings(data[SETTINGS_KEY]);
}

export async function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  await chrome.storage.local.set({ [SETTINGS_KEY]: normalized });
  return normalized;
}

export async function getChallenges() {
  const data = await chrome.storage.local.get(CHALLENGES_KEY);
  return Array.isArray(data[CHALLENGES_KEY]) ? data[CHALLENGES_KEY] : null;
}

export async function saveChallenges(challenges) {
  await chrome.storage.local.set({ [CHALLENGES_KEY]: challenges });
}

export async function loadDefaultChallenges() {
  const response = await fetch(chrome.runtime.getURL('challenges.json'));
  if (!response.ok) throw new Error('Impossible de charger la bibliothèque initiale.');
  const challenges = await response.json();
  if (!Array.isArray(challenges)) throw new Error('Bibliothèque initiale invalide.');
  return challenges;
}

export async function getStats() {
  const data = await chrome.storage.local.get(STATS_KEY);
  return normalizeStats(data[STATS_KEY]);
}

export async function saveStats(stats) {
  await chrome.storage.local.set({ [STATS_KEY]: normalizeStats(stats) });
}

export async function resetStats() {
  const stats = createStats();
  await saveStats(stats);
  return stats;
}

export async function getNavigationState() {
  const data = await chrome.storage.session.get(NAVIGATION_KEY);
  const state = data[NAVIGATION_KEY];
  if (!state || typeof state !== 'object') return emptyNavigationState();
  const browser = state.browser && typeof state.browser === 'object' ? state.browser : {};
  return {
    pending: state.pending && typeof state.pending === 'object' ? state.pending : {},
    authorizations: state.authorizations && typeof state.authorizations === 'object' ? state.authorizations : {},
    tracking: state.tracking && typeof state.tracking === 'object' ? state.tracking : null,
    browser: {
      accumulatedMs: Math.max(0, Number(browser.accumulatedMs) || 0),
      since: Number.isFinite(browser.since) ? browser.since : null
    },
    lastChallengeId: typeof state.lastChallengeId === 'string' ? state.lastChallengeId : null
  };
}

export async function saveNavigationState(state) {
  await chrome.storage.session.set({ [NAVIGATION_KEY]: state });
}
