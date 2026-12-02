"use strict";

// ---------------------------------------------------------------------------
// Constantes et etat par defaut
// ---------------------------------------------------------------------------

const DEFAULT_CATEGORIES = [
  { id:"quick", name:"Recherche rapide", minutes:10, blocked:["instagram.com","tiktok.com","x.com","reddit.com"], allowed:[], youtube:"limited" },
  { id:"relax", name:"Detente", minutes:20, blocked:[], allowed:[], youtube:"full" },
  { id:"school", name:"Travail scolaire", minutes:45, blocked:["instagram.com","tiktok.com","x.com","reddit.com"], allowed:[], youtube:"limited" },
  { id:"projects", name:"Projets personnels", minutes:45, blocked:["instagram.com","tiktok.com","x.com"], allowed:[], youtube:"configurable" },
  { id:"skill", name:"Developpement d'une competence", minutes:30, blocked:["instagram.com","tiktok.com","x.com","reddit.com"], allowed:[], youtube:"configurable" }
];
const PAUSE_MINUTES = 5;
const STATE_KEY = "intentState";
const LOCK_RULE_ID = 424242;
const BLOCK_RULE_BASE = 1;
const MAX_BLOCK_RULES = 500;
const YT_LIMITED_RULE_ID_HOME = 900001;
const YT_LIMITED_RULE_ID_SHORTS = 900002;
const YT_GROUP = ["youtube.com","youtu.be","youtube-nocookie.com","youtubeeducation.com","yt.be"];
const DELAY_CHOICES = [1,3,6,12,24,48,72];
const DEFAULT_STATE = {
  version: 4,
  categories: DEFAULT_CATEGORIES,
  quotas: [],
  session: null,
  pauseUntil: 0,
  locked: true,
  history: [],
  usage: {},
  usageLast: null,
  settings: { idleMinutes: 2, longBreakAfter: 3, longBreakMinutes: 15 },
  protection: { enabled: true, delayHours: 24 },
  endMessage: { enabled: false, text: "" },
  pendingChanges: []
};

// ---------------------------------------------------------------------------
// Normalisation et validation des domaines
// ---------------------------------------------------------------------------

function normalizeDomain(v) {
  let s = String(v || "").trim().toLowerCase();
  if (!s) return { ok:false, reason:"vide" };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.replace(/^www\./, "");
  s = s.split(/[/?#]/)[0];
  s = s.replace(/:\d+$/, "");
  s = s.replace(/\.+$/, "");
  if (!s) return { ok:false, reason:"vide" };
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s)) {
    return { ok:false, reason:"format" };
  }
  return { ok:true, domain:s };
}

// Accepte virgules, points-virgules et retours a la ligne comme separateurs.
function parseDomainList(text) {
  const parts = String(text || "").split(/[,;\n\r]+/);
  const domains = [], errors = [];
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    const r = normalizeDomain(t);
    if (r.ok) {
      if (!domains.includes(r.domain)) domains.push(r.domain);
    } else {
      errors.push(`« ${t} » n'est pas un domaine valide`);
    }
  }
  return { domains, errors };
}

// ---------------------------------------------------------------------------
// Stockage et helpers de temps
// ---------------------------------------------------------------------------

let reconcilingNow = false;

async function getState() {
  const obj = await chrome.storage.local.get(STATE_KEY);
  const s = obj[STATE_KEY];
  if (!s) return structuredClone(DEFAULT_STATE);
  let migrated = false;
  if (typeof s.locked !== "boolean") { s.locked = !s.session; migrated = true; }
  if (!s.usage) { s.usage = {}; migrated = true; }
  if (!s.quotas) { s.quotas = []; migrated = true; }
  if (!s.history) { s.history = []; migrated = true; }
  if (!s.settings) { s.settings = { ...DEFAULT_STATE.settings }; migrated = true; }
  for (const k of Object.keys(DEFAULT_STATE.settings)) {
    if (s.settings[k] === undefined) { s.settings[k] = DEFAULT_STATE.settings[k]; migrated = true; }
  }
  // Migration v0.4.0 : protection, message de fin, modifications en attente
  if (!s.protection) { s.protection = { ...DEFAULT_STATE.protection }; migrated = true; }
  if (typeof s.protection.enabled !== "boolean") { s.protection.enabled = true; migrated = true; }
  if (!Number.isFinite(Number(s.protection.delayHours)) || Number(s.protection.delayHours) < 1) { s.protection.delayHours = 24; migrated = true; }
  if (!s.endMessage) { s.endMessage = { enabled:false, text:"" }; migrated = true; }
  if (!Array.isArray(s.pendingChanges)) { s.pendingChanges = []; migrated = true; }
  // Migration de l'ancien champ youtube (full/configurable) vers les valeurs du selecteur
  for (const c of s.categories || []) {
    if (c.youtube === "full") { c.youtube = "authorized"; migrated = true; }
    else if (c.youtube === "configurable" || !c.youtube) { c.youtube = "limited"; migrated = true; }
  }
  if (migrated) await saveState(s);
  // Application des modifications en attente arrivees a echeance
  if (!reconcilingNow) {
    reconcilingNow = true;
    try {
      const applied = reconcilePending(s);
      if (applied.length) { await saveState(s); await applyRules(); }
    } finally { reconcilingNow = false; }
  }
  return s;
}
async function saveState(s) { await chrome.storage.local.set({ [STATE_KEY]:s }); }

function dayKey(t=Date.now()) { return new Date(t).toISOString().slice(0,10); }
function weekKey(t=Date.now()) {
  const d = new Date(t);
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
  const y = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
  return `${x.getUTCFullYear()}-W${String(Math.ceil((((x - y) / 86400000) + 1) / 7)).padStart(2,"0")}`;
}
function monthKey(t=Date.now()) { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`; }

function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./,"").toLowerCase(); } catch { return ""; }
}
function matchesDomain(host, domain) { return !!host && !!domain && (host === domain || host.endsWith("." + domain)); }

// Variantes de domaines equivalentes : bloquer youtube.com couvre aussi ses
// alias (domaines distincts, non sous-domaines). Utilise pour les regles DNR
// et pour le controle complementaire par evenements webNavigation.
const DOMAIN_ALIASES = {
  "youtube.com": ["youtu.be", "youtube-nocookie.com", "youtubeeducation.com", "yt.be"],
  "youtu.be": ["youtube.com", "youtube-nocookie.com", "youtubeeducation.com", "yt.be"],
  "youtube-nocookie.com": ["youtube.com", "youtu.be", "youtubeeducation.com", "yt.be"],
  "facebook.com": ["fb.com", "fb.me"],
  "instagram.com": ["instagr.am", "ig.me"]
};
function expandDomains(set) {
  const out = new Set(set);
  for (const d of set) {
    const aliases = DOMAIN_ALIASES[d];
    if (aliases) aliases.forEach(a => out.add(a));
  }
  return out;
}

function usageKey(period, domain, t=Date.now()) {
  return `${period}:${period==="day" ? dayKey(t) : period==="week" ? weekKey(t) : monthKey(t)}:${domain}`;
}
function getUsage(s, domain, period) { return s.usage[usageKey(period, domain)] || 0; }

function quotaExceeded(s, q, now=Date.now()) {
  if (!q || !q.domain) return false;
  const mins = Number(q.minutes);
  if (!mins || mins <= 0) return false;
  const periods = ["day","week","month"];
  const p = periods.includes(q.period) ? q.period : "day";
  return getUsage(s, q.domain, p) >= mins * 60000;
}

function periodKeyTime(key) {
  const m = key.split(":");
  const period = m[0], v = m[1];
  if (period === "day") { const t = Date.parse(v); return isNaN(t) ? 0 : t; }
  if (period === "month") { const t = Date.parse(v + "-01"); return isNaN(t) ? 0 : t; }
  const w = v.split("-W");
  const base = Date.parse(`${w[0]}-01-01`);
  return isNaN(base) ? 0 : base + (Number(w[1]) - 1) * 7 * 86400000;
}
function pruneUsage(s, now=Date.now()) {
  const cutoff = now - 400 * 86400000;
  for (const k of Object.keys(s.usage)) {
    if (periodKeyTime(k) < cutoff) delete s.usage[k];
  }
}

// ---------------------------------------------------------------------------
// YouTube : valeurs du selecteur et application reelle
// ---------------------------------------------------------------------------

function normalizeYoutubeValue(v) {
  if (v === "blocked" || v === "authorized") return v;
  return "limited";
}
function youtubeRank(v) { return normalizeYoutubeValue(v) === "blocked" ? 2 : normalizeYoutubeValue(v) === "limited" ? 1 : 0; }
function youtubeLabel(v) {
  v = normalizeYoutubeValue(v);
  return v === "blocked" ? "Bloqué" : v === "limited" ? "Limité" : "Autorisé";
}
function isYoutubeHost(host) { return YT_GROUP.some(d => matchesDomain(host, d)); }

// ---------------------------------------------------------------------------
// Protection contre les modifications impulsives
// ---------------------------------------------------------------------------

function protectionEffectiveOn(s) { return !s.protection || s.protection.enabled !== false; }

function pendingKey(pc) {
  const t = pc.target || {};
  return [pc.kind, t.categoryId || "", t.domain || "", (t.oldPeriod || ""), (t.newPeriod || "")].join("|");
}

// N'applique une modification en attente que si elle assouplit toujours les
// restrictions effectives. Sinon elle est abandonnee (restriction plus
// recente conservee).
function applyPendingChange(s, pc) {
  const t = pc.target || {};
  if (pc.kind === "category_blocked_remove") {
    const cat = s.categories.find(c => c.id === t.categoryId);
    if (cat && Array.isArray(cat.blocked) && cat.blocked.includes(t.domain)) {
      cat.blocked = cat.blocked.filter(d => d !== t.domain);
      return true;
    }
    return false;
  }
  if (pc.kind === "category_youtube") {
    const cat = s.categories.find(c => c.id === t.categoryId);
    // N'applique que si la valeur effective n'a pas change depuis la demande
    // (une restriction plus recente doit rester en place).
    if (cat && normalizeYoutubeValue(cat.youtube) === normalizeYoutubeValue(t.oldValue)
        && youtubeRank(t.value) < youtubeRank(cat.youtube)) {
      cat.youtube = normalizeYoutubeValue(t.value);
      return true;
    }
    return false;
  }
  if (pc.kind === "quota_replace") {
    const idx = s.quotas.findIndex(q => q.domain === t.domain && q.period === t.oldPeriod);
    if (idx === -1) return false;
    const cur = s.quotas[idx], nw = pc.payload && pc.payload.quota;
    if (!nw) return false;
    if (Number(cur.minutes) !== Number(t.oldMinutes)) return false;
    const stricter = Number(nw.minutes) < Number(cur.minutes) || (PERIOD_RANK[nw.period] || 1) > (PERIOD_RANK[cur.period] || 1);
    if (stricter) return false;
    s.quotas[idx] = { ...nw };
    return true;
  }
  if (pc.kind === "quota_remove") {
    const before = s.quotas.length;
    s.quotas = s.quotas.filter(q => !(q.domain === t.domain && q.period === t.oldPeriod));
    return s.quotas.length < before;
  }
  if (pc.kind === "protection_off") {
    if (protectionEffectiveOn(s)) { s.protection.enabled = false; return true; }
    return false;
  }
  return false;
}

function reconcilePending(s, now=Date.now()) {
  const applied = [];
  if (!Array.isArray(s.pendingChanges)) s.pendingChanges = [];
  const still = [];
  for (const pc of s.pendingChanges) {
    if (pc.applyAt <= now) {
      const ok = applyPendingChange(s, pc);
      if (ok) applied.push(pc);
    } else still.push(pc);
  }
  s.pendingChanges = still;
  return applied;
}

function filterStalePending(s) {
  // Une modification en attente ne doit jamais supprimer une restriction
  // plus recente : on supprime les attentes devenues non-assouplissantes.
  s.pendingChanges = s.pendingChanges.filter(pc => {
    const t = pc.target || {};
    if (pc.kind === "category_blocked_remove") {
      const cat = s.categories.find(c => c.id === t.categoryId);
      return !!(cat && Array.isArray(cat.blocked) && cat.blocked.includes(t.domain));
    }
    if (pc.kind === "category_youtube") {
      const cat = s.categories.find(c => c.id === t.categoryId);
      return !!(cat && normalizeYoutubeValue(cat.youtube) === normalizeYoutubeValue(t.oldValue)
        && youtubeRank(t.value) < youtubeRank(cat.youtube));
    }
    if (pc.kind === "quota_replace") {
      const cur = s.quotas.find(q => q.domain === t.domain && q.period === t.oldPeriod);
      if (!cur) return false;
      if (Number(cur.minutes) !== Number(t.oldMinutes)) return false;
      const nw = pc.payload && pc.payload.quota;
      return !(Number(nw.minutes) < Number(cur.minutes) || (PERIOD_RANK[nw.period] || 1) > (PERIOD_RANK[cur.period] || 1));
    }
    if (pc.kind === "quota_remove") {
      return s.quotas.some(q => q.domain === t.domain && q.period === t.oldPeriod);
    }
    return true;
  });
}

function schedulePendingAlarm(s) {
  const next = (s.pendingChanges || []).reduce((min, pc) => Math.min(min, pc.applyAt), Infinity);
  if (Number.isFinite(next)) chrome.alarms.create("pendingApply", { when: next });
}

async function cancelPending(id) {
  const s = await getState();
  const pc = (s.pendingChanges || []).find(p => p.id === id);
  if (!pc) throw new Error("Modification en attente introuvable ou déjà appliquée.");
  s.pendingChanges = s.pendingChanges.filter(p => p.id !== id);
  await saveState(s);
  schedulePendingAlarm(s);
  await applyRules();
  return s;
}

// ---------------------------------------------------------------------------
// Machine a etats : LOCKED_STARTUP / ACTIVE_SESSION / LOCKED_BREAK
// ---------------------------------------------------------------------------

function phaseOf(s, now=Date.now()) {
  if (s.pauseUntil > now) return "LOCKED_BREAK";
  if (s.session) return "ACTIVE_SESSION";
  return "LOCKED_STARTUP";
}

function lockUrl(reason) { return chrome.runtime.getURL("lock.html") + "?reason=" + reason; }
function blockedPageUrl(site) { return chrome.runtime.getURL("blocked.html") + "?site=" + encodeURIComponent(site); }

// Redirige tous les onglets web deja ouverts vers la page de verrouillage.
async function sweepTabs(reason) {
  try {
    const tabs = await chrome.tabs.query({ url:["http://*/*","https://*/*"] });
    const target = lockUrl(reason);
    for (const t of tabs) {
      if (!t.id) continue;
      try { await chrome.tabs.update(t.id, { url: target }); } catch (e) { /* onglet ferme entre-temps */ }
    }
  } catch (e) { console.warn("Intent: sweepTabs a echoue:", e && e.message); }
}

// Retourne le domaine bloque correspondant a url, ou null si la navigation
// est autorisee. Independant de l'origine de la navigation (barre d'adresse,
// historique, favoris, lien externe). Tient compte du selecteur YouTube.
function isBlockedUrl(s, url, now=Date.now()) {
  if (!s || !s.session || !/^https?:/i.test(String(url || ""))) return null;
  const host = domainOf(url);
  if (!host) return null;
  let path = "";
  try { path = new URL(url).pathname; } catch (e) {}
  const blocked = new Set();
  const cat = s.categories.find(c => c.id === s.session.categoryId);
  (cat && Array.isArray(cat.blocked) ? cat.blocked : []).forEach(d => {
    const r = normalizeDomain(d);
    if (r.ok) blocked.add(r.domain);
  });
  s.quotas.forEach(q => { if (quotaExceeded(s, q, now)) blocked.add(q.domain); });
  const expanded = expandDomains(blocked);
  for (const d of expanded) {
    if (matchesDomain(host, d)) return d;
  }
  // Selecteur YouTube : bloque ou limite (accueil, Shorts, fils bloques).
  if (cat && isYoutubeHost(host)) {
    if (normalizeYoutubeValue(cat.youtube) === "blocked") return "youtube.com";
    if (normalizeYoutubeValue(cat.youtube) === "limited") {
      if (path === "/" || /^\/shorts(\/|$)/.test(path) || /^\/feed(\/|$)/.test(path)) return "youtube.com (accueil / Shorts / fils)";
    }
  }
  return null;
}

// Applique les regles declarativeNetRequest conformes a l'etat courant.
// Retourne { locked, rules } ou lance une erreur si l'application a echoue.
async function applyRules() {
  const s = await getState();
  const now = Date.now();
  const phase = phaseOf(s, now);
  let lockReason = null;
  if (phase === "LOCKED_BREAK") lockReason = "break";
  else if (phase === "LOCKED_STARTUP") lockReason = "startup";
  else if (s.session && s.session.segment === "break") lockReason = "break";

  const old = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = old.map(r => r.id);
  const addRules = [];

  if (lockReason) {
    // Verrouillage complet : toute navigation http/https est redirigee vers lock.html.
    addRules.push({
      id: LOCK_RULE_ID,
      priority: 100,
      action: { type:"redirect", redirect:{ url: lockUrl(lockReason) } },
      condition: { urlFilter:"|http", resourceTypes:["main_frame"] }
    });
  } else {
    // Session active en phase de travail : blocage des sites interdits + quotas depasses.
    const blocked = new Set();
    const cat = s.categories.find(c => c.id === s.session.categoryId);
    (cat && Array.isArray(cat.blocked) ? cat.blocked : []).forEach(d => {
      const r = normalizeDomain(d);
      if (r.ok) blocked.add(r.domain);
    });
    if (cat && normalizeYoutubeValue(cat.youtube) === "blocked") YT_GROUP.forEach(d => blocked.add(d));
    s.quotas.forEach(q => { if (quotaExceeded(s, q, now)) blocked.add(q.domain); });
    [...expandDomains(blocked)].slice(0, MAX_BLOCK_RULES).forEach((d, i) => {
      addRules.push({
        id: BLOCK_RULE_BASE + i,
        priority: 10,
        action: { type:"block" },
        condition: { requestDomains:[d], resourceTypes:["main_frame"] }
      });
    });
    // YouTube "limite" : accueil, Shorts et fils bloques, le reste autorise
    // (soumis aux quotas generaux).
    if (cat && normalizeYoutubeValue(cat.youtube) === "limited") {
      addRules.push({
        id: YT_LIMITED_RULE_ID_HOME, priority: 9, action: { type:"block" },
        condition: { regexFilter:"^https?://(www\\.|m\\.)?youtube\\.com/?$", resourceTypes:["main_frame"] }
      });
      addRules.push({
        id: YT_LIMITED_RULE_ID_SHORTS, priority: 9, action: { type:"block" },
        condition: { requestDomains: YT_GROUP, urlFilter:"/shorts", resourceTypes:["main_frame"] }
      });
    }
  }

  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });

  // Traitement des onglets deja ouverts quand le verrou vient de s'appliquer.
  if (lockReason) await sweepTabs(lockReason);

  return { locked: !!lockReason, rules: addRules.length };
}

// ---------------------------------------------------------------------------
// Controle complementaire des navigations (webNavigation)
// ---------------------------------------------------------------------------
// Les regles DNR ne s'appliquent pas a certaines navigations (pages internes
// comme chrome://history ou les favoris, restaurations depuis le cache,
// chargements pre-rendus). Cet evenement se declenche pour toute navigation
// main_frame, quelle que soit son origine, et garantit le blocage.
async function enforceNavigation(details) {
  try {
    if (details.frameId !== 0) return;
    const url = String(details.url || "");
    if (!/^https?:/i.test(url)) return;
    const s = await getState();
    const now = Date.now();
    const phase = phaseOf(s, now);
    let lockReason = null;
    if (phase === "LOCKED_BREAK") lockReason = "break";
    else if (phase === "LOCKED_STARTUP") lockReason = "startup";
    else if (s.session && s.session.segment === "break") lockReason = "break";
    if (lockReason) {
      await chrome.tabs.update(details.tabId, { url: lockUrl(lockReason) });
      return;
    }
    if (!s.session) return;
    const hit = isBlockedUrl(s, url, now);
    if (hit) await chrome.tabs.update(details.tabId, { url: blockedPageUrl(hit) });
  } catch (e) { /* onglet deja ferme ou navigation annulee */ }
}
chrome.webNavigation.onBeforeNavigate.addListener(enforceNavigation);
chrome.webNavigation.onCommitted.addListener(enforceNavigation);

// ---------------------------------------------------------------------------
// Sessions, segments et pauses
// ---------------------------------------------------------------------------

async function startSession({ categoryId, objective, mode, duration, cycles, workMinutes, breakMinutes }) {
  const s = await getState();
  if (s.pauseUntil > Date.now()) throw new Error("La pause obligatoire est toujours en cours.");
  if (s.session) throw new Error("Une session est deja active.");
  const cat = s.categories.find(c => c.id === categoryId);
  if (!cat) throw new Error("Choisissez une categorie valide avant de demarrer.");
  const isCycles = mode === "cycles";
  const dur = Number(isCycles ? workMinutes : duration);
  if (!Number.isFinite(dur) || dur < 1) throw new Error("Indiquez une duree valide (au moins 1 minute).");
  const now = Date.now();
  s.locked = false;
  s.session = {
    categoryId, objective: objective || "", mode: isCycles ? "cycles" : "simple",
    startedAt: now, segmentStartedAt: now, segmentEndsAt: now + dur * 60000,
    segment: "work", duration: Number(duration) || dur, workMinutes: Number(workMinutes) || dur,
    breakMinutes: Number(breakMinutes) || PAUSE_MINUTES, cycles: Number(cycles) || 0,
    cycleIndex: 1, completedWorkMs: 0, lastTick: now
  };
  await saveState(s);
  await chrome.alarms.clear("segmentEnd");
  await chrome.alarms.clear("pauseEnd");
  chrome.alarms.create("segmentEnd", { when: s.session.segmentEndsAt });
  const applied = await applyRules();
  return { ...s, appliedRules: applied.rules };
}

async function endSession(action="finished") {
  const s = await getState();
  if (!s.session) return;
  const now = Date.now();
  if (s.session.segment === "work") {
    s.session.completedWorkMs += Math.max(0, now - s.session.segmentStartedAt);
  }
  s.history.unshift({
    categoryId: s.session.categoryId, objective: s.session.objective,
    startedAt: s.session.startedAt, endedAt: now, workMs: s.session.completedWorkMs, status: action
  });
  s.history = s.history.slice(0, 1000);
  s.session = null;
  s.usageLast = null;
  s.locked = true;
  s.pauseUntil = now + PAUSE_MINUTES * 60000;
  await saveState(s);
  await chrome.alarms.clear("segmentEnd");
  chrome.alarms.create("pauseEnd", { when: s.pauseUntil });
  await applyRules();
  const custom = s.endMessage && s.endMessage.enabled && String(s.endMessage.text || "").trim();
  notify("intent-pause", "Session terminée",
    custom ? String(custom).slice(0, 300) : `Session terminée. Pause sans écran de ${PAUSE_MINUTES} minutes.`);
}

async function segmentEnd() {
  const s = await getState();
  if (!s.session) return;
  const now = Date.now(), x = s.session;
  if (x.segment === "work") {
    x.completedWorkMs += Math.max(0, now - x.segmentStartedAt);
    const longEvery = Number(s.settings.longBreakAfter) || 3;
    const isLong = x.mode === "cycles" && x.cycleIndex % longEvery === 0;
    x.segment = "break";
    x.segmentStartedAt = now;
    x.segmentEndsAt = now + (isLong ? (Number(s.settings.longBreakMinutes) || 15) : x.breakMinutes) * 60000;
    await saveState(s);
    chrome.alarms.create("segmentEnd", { when: x.segmentEndsAt });
    await applyRules();
    notify("intent-break", "Pause obligatoire", "Eloignez-vous de l'ecran.");
  } else {
    if (x.mode === "cycles" && (!x.cycles || x.cycleIndex < x.cycles)) {
      x.cycleIndex++;
      x.segment = "work";
      x.segmentStartedAt = now;
      x.segmentEndsAt = now + x.workMinutes * 60000;
      await saveState(s);
      chrome.alarms.create("segmentEnd", { when: x.segmentEndsAt });
      await applyRules();
    } else {
      await endSession("finished");
    }
  }
}

async function pauseEnd() {
  const s = await getState();
  if (s.pauseUntil > Date.now()) return;
  s.pauseUntil = 0;
  s.locked = true;
  await saveState(s);
  await applyRules();
  notify("intent-ready", "Pause terminee", "Choisissez votre prochaine activite pour deverrouiller la navigation.");
}

// ---------------------------------------------------------------------------
// Suivi du temps et quotas
// ---------------------------------------------------------------------------

async function tickUsage() {
  const s = await getState();
  const now = Date.now();
  // Le temps n'est comptabilise que pendant une session active en phase de travail.
  if (!s.session || s.session.segment !== "work" || phaseOf(s, now) !== "ACTIVE_SESSION") {
    s.usageLast = null;
    await saveState(s);
    return;
  }
  let idleState = "active";
  try { idleState = await chrome.idle.queryState((Number(s.settings.idleMinutes) || 2) * 60); } catch (e) {}
  if (idleState !== "active") { s.usageLast = null; await saveState(s); return; }

  let tab = null;
  try {
    const win = await chrome.windows.getLastFocused({ populate:true });
    if (win && win.focused) tab = (win.tabs || []).find(t => t.active) || null;
  } catch (e) {}
  const url = tab && tab.url ? tab.url : "";
  if (!/^https?:/i.test(url)) { s.usageLast = null; await saveState(s); return; }
  const host = domainOf(url);
  if (!host) { s.usageLast = null; await saveState(s); return; }

  const last = s.usageLast || null;
  const elapsed = last ? Math.min(60000, Math.max(0, now - last.at)) : 0;
  if (last && last.host && elapsed > 0) {
    // Le temps est attribue au site precedent, vu au tick precedent.
    const targets = new Set([last.host]);
    s.quotas.forEach(q => { if (matchesDomain(last.host, q.domain)) targets.add(q.domain); });
    for (const d of targets) {
      for (const period of ["day","week","month"]) {
        const k = usageKey(period, d, now);
        s.usage[k] = (s.usage[k] || 0) + elapsed;
      }
    }
    pruneUsage(s, now);
  }
  s.usageLast = { host, at: now };
  await saveState(s);
  // Un quota peut avoir ete franchi : on met a jour les regles.
  await applyRules();
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

function notify(id, title, message) {
  try {
    chrome.notifications.create(id, { type:"basic", iconUrl:"icon.png", title, message }, () => void chrome.runtime.lastError);
  } catch (e) { console.warn("Intent: notification impossible:", e && e.message); }
}

// ---------------------------------------------------------------------------
// Moteur de sauvegarde des parametres avec classification immediat / differe
// ---------------------------------------------------------------------------

const PERIOD_RANK = { day:1, week:2, month:3 };

function quotaLabel(q) { return `${q.domain} — ${q.minutes} min / ${q.period === "day" ? "jour" : q.period === "week" ? "semaine" : "mois"}`; }

async function saveSettings(payload) {
  const errors = [], statuses = [];
  if (!payload || !Array.isArray(payload.categories) || payload.categories.length === 0) {
    throw new Error("Au moins une categorie est requise.");
  }
  const s = await getState();
  const now = Date.now();
  const deferOn = protectionEffectiveOn(s);
  const delayHours = Math.min(8760, Math.max(1, Number(payload.protection && payload.protection.delayHours) || Number(s.protection.delayHours) || 24));

  // --- Validation des domaines soumis ---
  const submittedCats = payload.categories.map((c, i) => {
    const b = parseDomainList(Array.isArray(c.blocked) ? c.blocked.join(",") : (c.blocked || ""));
    const a = parseDomainList(Array.isArray(c.allowed) ? c.allowed.join(",") : (c.allowed || ""));
    b.errors.forEach(e => errors.push(`Categorie « ${c.name || i+1} » : ${e}`));
    a.errors.forEach(e => errors.push(`Categorie « ${c.name || i+1} » (autorisés) : ${e}`));
    return {
      id: c.id || `custom${now}${i}`,
      name: String(c.name || "").trim() || "Nouvelle categorie",
      minutes: Math.max(1, Number(c.minutes) || 30),
      blocked: b.domains,
      allowed: a.domains,
      youtube: normalizeYoutubeValue(c.youtube)
    };
  });
  const submittedQuotas = (Array.isArray(payload.quotas) ? payload.quotas : []).map(q => {
    const r = normalizeDomain(q.domain);
    if (!r.ok) { errors.push(`Limite « ${q.domain} » : domaine invalide`); return null; }
    return { domain: r.domain, period: ["day","week","month"].includes(q.period) ? q.period : "day",
             minutes: Math.max(1, Number(q.minutes) || 1) };
  }).filter(Boolean);

  // --- Construction de la nouvelle configuration effective ---
  const newCategories = [];
  let pending = s.pendingChanges ? [...s.pendingChanges] : [];
  const protectionStillOn = deferOn;

  for (const sub of submittedCats) {
    const eff = s.categories.find(c => c.id === sub.id);
    if (!eff) {
      newCategories.push({ ...sub });
      statuses.push({ label:`Catégorie « ${sub.name} »`, status:"applied" });
      continue;
    }
    const cat = {
      id: eff.id, name: sub.name, minutes: sub.minutes,
      blocked: [...eff.blocked], allowed: [...sub.allowed], youtube: eff.youtube
    };
    // Domaines bloques ajoutes -> renforcement immediat
    for (const d of sub.blocked) {
      if (!cat.blocked.includes(d)) {
        cat.blocked.push(d);
        pending.filter(p => p.kind === "category_blocked_remove" && p.target.categoryId === eff.id && p.target.domain === d)
               .forEach(p => { p.cancelled = true; });
        statuses.push({ label:`${d} — Catégorie « ${eff.name} »`, oldLabel:"Autorisé", newLabel:"Bloqué", status:"applied" });
      }
    }
    // Domaines bloques supprimes -> assouplissement differe
    for (const d of eff.blocked) {
      if (!sub.blocked.includes(d)) {
        statuses.push({ label:`${d} — Catégorie « ${eff.name} »`, oldLabel:"Bloqué",
          newLabel:"Autorisé", status: deferOn ? "pending" : "applied" });
        if (deferOn) {
          pending = pending.filter(p => !(p.kind === "category_blocked_remove" && p.target.categoryId === eff.id && p.target.domain === d));
          pending.push({
            id: `pc${now}${Math.floor(Math.random()*1e6)}`,
            kind: "category_blocked_remove",
            target: { categoryId: eff.id, domain: d },
            label: `${d} — Catégorie « ${eff.name} »`,
            oldLabel: "Bloqué", newLabel: "Autorisé",
            requestedAt: now, applyAt: now + delayHours * 3600000
          });
        } else {
          cat.blocked = cat.blocked.filter(x => x !== d);
        }
      }
    }
    // Selecteur YouTube
    const subYt = normalizeYoutubeValue(sub.youtube), effYt = normalizeYoutubeValue(eff.youtube);
    if (subYt !== effYt) {
      const st = { label:`YouTube — Catégorie « ${eff.name} »`, oldLabel: youtubeLabel(effYt), newLabel: youtubeLabel(subYt) };
      if (youtubeRank(subYt) >= youtubeRank(effYt)) {
        cat.youtube = subYt; st.status = "applied";
      } else if (deferOn) {
        pending = pending.filter(p => !(p.kind === "category_youtube" && p.target.categoryId === eff.id));
        pending.push({
          id: `pc${now}${Math.floor(Math.random()*1e6)}`,
          kind: "category_youtube",
          target: { categoryId: eff.id, value: subYt, oldValue: effYt },
          label: st.label, oldLabel: st.oldLabel, newLabel: st.newLabel,
          requestedAt: now, applyAt: now + delayHours * 3600000
        });
        st.status = "pending";
      } else {
        cat.youtube = subYt; st.status = "applied";
      }
      statuses.push(st);
    }
    // Sites autorises : informatifs (non appliques au blocage), modification neutre
    newCategories.push(cat);
  }

  // --- Suppression de categories ---
  // Une categorie supprimee ne peut plus etre choisie : la suppression ne
  // peut pas augmenter les possibilites d'acces -> application immediate.
  for (const eff of s.categories) {
    if (!submittedCats.some(c => c.id === eff.id)) {
      if (s.session && s.session.categoryId === eff.id) {
        errors.push("La categorie de la session en cours a ete supprimee ; la session continue sans blocage par categorie.");
      }
      pending = pending.filter(p => p.target && p.target.categoryId !== eff.id);
      statuses.push({ label:`Catégorie « ${eff.name} »`, status:"applied" });
    }
  }

  // --- Quotas ---
  const newQuotas = [];
  for (const sub of submittedQuotas) {
    const same = s.quotas.find(q => q.domain === sub.domain && q.period === sub.period);
    const otherPeriod = !same && s.quotas.find(q => q.domain === sub.domain);
    if (same) {
      if (Number(sub.minutes) < Number(same.minutes)) {
        newQuotas.push({ ...sub });
        statuses.push({ label:`${sub.domain}`, oldLabel:`${same.minutes} min / ${sub.period}`, newLabel:`${sub.minutes} min / ${sub.period}`, status:"applied" });
      } else if (Number(sub.minutes) > Number(same.minutes)) {
        const st = { label:`${sub.domain}`, oldLabel:`${same.minutes} min / ${sub.period}`, newLabel:`${sub.minutes} min / ${sub.period}` };
        if (deferOn) {
          pending = pending.filter(p => !(p.kind === "quota_replace" && p.target.domain === sub.domain && p.target.oldPeriod === sub.period));
          pending.push({
            id: `pc${now}${Math.floor(Math.random()*1e6)}`,
            kind: "quota_replace",
            target: { domain: sub.domain, oldPeriod: sub.period, oldMinutes: Number(same.minutes) },
            payload: { quota: { ...sub } },
            label: st.label, oldLabel: st.oldLabel, newLabel: st.newLabel,
            requestedAt: now, applyAt: now + delayHours * 3600000
          });
          newQuotas.push({ ...same });
          st.status = "pending";
        } else {
          newQuotas.push({ ...sub }); st.status = "applied";
        }
        statuses.push(st);
      } else {
        newQuotas.push({ ...same });
      }
    } else if (otherPeriod) {
      // Changement de periode : plus large = renforcement, plus court = assouplissement
      const st = { label:`${sub.domain}`, oldLabel: quotaLabel(otherPeriod), newLabel: quotaLabel(sub) };
      const stricter = (PERIOD_RANK[sub.period] || 1) > (PERIOD_RANK[otherPeriod.period] || 1);
      if (stricter) {
        newQuotas.push({ ...sub }); st.status = "applied";
      } else if (deferOn) {
        pending = pending.filter(p => !(p.kind === "quota_replace" && p.target.domain === sub.domain));
        pending.push({
          id: `pc${now}${Math.floor(Math.random()*1e6)}`,
          kind: "quota_replace",
          target: { domain: otherPeriod.domain, oldPeriod: otherPeriod.period, oldMinutes: Number(otherPeriod.minutes) },
          payload: { quota: { ...sub } },
          label: st.label, oldLabel: st.oldLabel, newLabel: st.newLabel,
          requestedAt: now, applyAt: now + delayHours * 3600000
        });
        newQuotas.push({ ...otherPeriod }); st.status = "pending";
      } else {
        newQuotas.push({ ...sub }); st.status = "applied";
      }
      statuses.push(st);
    } else {
      newQuotas.push({ ...sub });
      statuses.push({ label:`${sub.domain}`, newLabel: quotaLabel(sub), status:"applied" });
    }
  }
  for (const eff of s.quotas) {
    const kept = submittedQuotas.some(q => q.domain === eff.domain);
    if (!kept) {
      const st = { label:`${eff.domain}`, oldLabel: quotaLabel(eff), newLabel:"Supprimée" };
      if (deferOn) {
        pending = pending.filter(p => !(p.kind === "quota_remove" && p.target.domain === eff.domain && p.target.oldPeriod === eff.period));
        pending.push({
          id: `pc${now}${Math.floor(Math.random()*1e6)}`,
          kind: "quota_remove",
          target: { domain: eff.domain, oldPeriod: eff.period },
          label: st.label, oldLabel: st.oldLabel, newLabel: st.newLabel,
          requestedAt: now, applyAt: now + delayHours * 3600000
        });
        newQuotas.push({ ...eff });
        st.status = "pending";
      } else {
        st.status = "applied";
      }
      statuses.push(st);
    }
  }

  // --- Protection : la desactivation est elle-meme differee ---
  const subProtOn = !(payload.protection && payload.protection.enabled === false);
  if (subProtOn === false && protectionStillOn) {
    pending = pending.filter(p => p.kind !== "protection_off");
    pending.push({
      id: `pc${now}${Math.floor(Math.random()*1e6)}`,
      kind: "protection_off",
      target: {},
      label: "Protection contre les modifications impulsives",
      oldLabel: "Activée", newLabel: "Désactivée",
      requestedAt: now, applyAt: now + delayHours * 3600000
    });
    statuses.push({ label:"Protection contre les modifications impulsives", oldLabel:"Activée", newLabel:"Désactivée", status:"pending" });
  } else if (subProtOn === true && !protectionStillOn) {
    s.protection.enabled = true;
    statuses.push({ label:"Protection contre les modifications impulsives", status:"applied" });
  } else if (subProtOn === true) {
    pending = pending.filter(p => p.kind !== "protection_off");
  }

  // Les attentes contredites par un renforcement immediat sont abandonnees.
  pending = pending.filter(p => !p.cancelled);
  s.pendingChanges = pending;
  filterStalePending(s);

  s.categories = newCategories;
  s.quotas = newQuotas;
  s.protection = { ...s.protection, delayHours };
  s.endMessage = {
    enabled: !!(payload.endMessage && payload.endMessage.enabled),
    text: String((payload.endMessage && payload.endMessage.text) || "").slice(0, 500)
  };
  s.settings = {
    ...s.settings,
    longBreakAfter: Math.max(1, Number(payload.settings && payload.settings.longBreakAfter) || 3),
    longBreakMinutes: Math.max(1, Number(payload.settings && payload.settings.longBreakMinutes) || 15),
    idleMinutes: Math.max(1, Number(payload.settings && payload.settings.idleMinutes) || 2)
  };
  await saveState(s);
  schedulePendingAlarm(s);
  let applied;
  try { applied = await applyRules(); }
  catch (e) { throw new Error("Parametres enregistres mais application des regles impossible : " + (e && e.message)); }
  return { ...s, appliedRules: applied.rules, errors, statuses };
}

// ---------------------------------------------------------------------------
// evenements Chrome
// ---------------------------------------------------------------------------

chrome.alarms.onAlarm.addListener(async alarm => {
  try {
    if (alarm.name === "segmentEnd") await segmentEnd();
    else if (alarm.name === "pauseEnd") await pauseEnd();
    else if (alarm.name === "usageTick") await tickUsage();
    else if (alarm.name === "pendingApply") {
      const s = await getState();
      const appliedCount = (s.pendingChanges || []).length;
      schedulePendingAlarm(s);
      await applyRules();
      if (appliedCount !== (s.pendingChanges || []).length) {
        notify("intent-pending", "Intent", "Une modification de paramètres programmée a été appliquée.");
      }
    }
  } catch (e) { console.error("Intent: erreur dans le gestionnaire d'alarme", alarm.name, e); }
});

chrome.tabs.onActivated.addListener(async () => {
  try { const s = await getState(); s.usageLast = null; await saveState(s); } catch (e) {}
});
chrome.windows.onFocusChanged.addListener(async () => {
  try { const s = await getState(); s.usageLast = null; await saveState(s); } catch (e) {}
});

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const s = await getState();
    if (typeof s.locked !== "boolean") { s.locked = !s.session; await saveState(s); }
    chrome.alarms.create("usageTick", { periodInMinutes: 1 });
    await applyRules();
    chrome.tabs.create({ url: chrome.runtime.getURL("app.html") });
  } catch (e) { console.error("Intent: erreur onInstalled", e); }
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    chrome.alarms.create("usageTick", { periodInMinutes: 1 });
    const s = await getState();
    // Reprise apres redemarrage : session en cours, pause en cours ou verrouillage initial.
    if (s.session && s.session.segmentEndsAt <= Date.now()) await segmentEnd();
    if (s.pauseUntil && s.pauseUntil <= Date.now()) { s.pauseUntil = 0; s.locked = true; await saveState(s); }
    if (!s.session && typeof s.locked !== "boolean") { s.locked = true; await saveState(s); }
    chrome.tabs.create({ url: chrome.runtime.getURL("app.html") });
    await applyRules();
  } catch (e) { console.error("Intent: erreur onStartup", e); }
});

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL("app.html") }));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      let result = null;
      if (msg.type === "GET_STATE") {
        const s = await getState();
        const now = Date.now();
        result = { ...s, phase: phaseOf(s, now), pauseRemainingMs: Math.max(0, s.pauseUntil - now) };
      } else if (msg.type === "SAVE_SETTINGS") {
        result = await saveSettings(msg);
      } else if (msg.type === "START") {
        result = await startSession(msg.data || {});
      } else if (msg.type === "END") {
        await endSession("ended");
        result = await getState();
      } else if (msg.type === "CONTINUE") {
        await endSession("continued");
        result = await getState();
      } else if (msg.type === "CANCEL_PENDING") {
        result = await cancelPending(msg.id);
      } else if (msg.type === "UPDATE_OBJECTIVE") {
        const s = await getState();
        if (s.session) { s.session.objective = msg.objective || ""; await saveState(s); }
        result = s;
      } else if (msg.type === "REMOVE_HISTORY") {
        const s = await getState(); s.history = []; await saveState(s); result = s;
      } else if (msg.type === "GET_RULES") {
        result = await chrome.declarativeNetRequest.getDynamicRules();
      } else {
        throw new Error("Message inconnu : " + msg.type);
      }
      sendResponse({ ok:true, data:result });
    } catch (e) {
      sendResponse({ ok:false, error: e && e.message ? e.message : String(e) });
    }
  })();
  return true;
});

chrome.alarms.create("usageTick", { periodInMinutes: 1 });
