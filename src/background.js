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
const DEFAULT_STATE = {
  version: 3,
  categories: DEFAULT_CATEGORIES,
  quotas: [],
  session: null,
  pauseUntil: 0,
  locked: true,
  history: [],
  usage: {},
  usageLast: null,
  settings: { idleMinutes: 2, longBreakAfter: 3, longBreakMinutes: 15 }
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

async function getState() {
  const obj = await chrome.storage.local.get(STATE_KEY);
  const s = obj[STATE_KEY];
  if (!s) return structuredClone(DEFAULT_STATE);
  // Migration : champ locked introduit en v0.3.0
  if (typeof s.locked !== "boolean") s.locked = !s.session;
  if (!s.usage) s.usage = {};
  if (!s.quotas) s.quotas = [];
  if (!s.history) s.history = [];
  if (!s.settings) s.settings = { ...DEFAULT_STATE.settings };
  for (const k of Object.keys(DEFAULT_STATE.settings)) {
    if (s.settings[k] === undefined) s.settings[k] = DEFAULT_STATE.settings[k];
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

// Retourne le domaine bloque correspondant a url, ou null si la navigation
// est autorisee. Independant de l'origine de la navigation (barre d'adresse,
// historique, favoris, lien externe).
function isBlockedUrl(s, url, now=Date.now()) {
  if (!s || !s.session || !/^https?:/i.test(String(url || ""))) return null;
  const host = domainOf(url);
  if (!host) return null;
  const blocked = new Set();
  const cat = s.categories.find(c => c.id === s.session.categoryId);
  (cat && Array.isArray(cat.blocked) ? cat.blocked : []).forEach(d => {
    const r = normalizeDomain(d);
    if (r.ok) blocked.add(r.domain);
  });
  s.quotas.forEach(q => { if (quotaExceeded(s, q, now)) blocked.add(q.domain); });
  for (const d of expandDomains(blocked)) {
    if (matchesDomain(host, d)) return d;
  }
  return null;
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
// Machine a etats : LOCKED_STARTUP / ACTIVE_SESSION / LOCKED_BREAK
// ---------------------------------------------------------------------------

function phaseOf(s, now=Date.now()) {
  if (s.pauseUntil > now) return "LOCKED_BREAK";
  if (s.session) return "ACTIVE_SESSION";
  return "LOCKED_STARTUP";
}

function lockUrl(reason) { return chrome.runtime.getURL("lock.html") + "?reason=" + reason; }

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
    s.quotas.forEach(q => { if (quotaExceeded(s, q, now)) blocked.add(q.domain); });
    [...expandDomains(blocked)].slice(0, MAX_BLOCK_RULES).forEach((d, i) => {
      addRules.push({
        id: BLOCK_RULE_BASE + i,
        priority: 10,
        action: { type:"block" },
        condition: { requestDomains:[d], resourceTypes:["main_frame"] }
      });
    });
  }

  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });

  // Traitement des onglets deja ouverts quand le verrou vient de s'appliquer.
  if (lockReason) await sweepTabs(lockReason);

  return { locked: !!lockReason, rules: addRules.length };
}

function blockedPageUrl(site) { return chrome.runtime.getURL("blocked.html") + "?site=" + encodeURIComponent(site); }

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
  notify("intent-pause", "Pause obligatoire", `Session terminee. Pause sans ecran de ${PAUSE_MINUTES} minutes.`);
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
// Parametres
// ---------------------------------------------------------------------------

async function saveSettings(payload) {
  const errors = [];
  if (!payload || !Array.isArray(payload.categories) || payload.categories.length === 0) {
    throw new Error("Au moins une categorie est requise.");
  }
  const categories = payload.categories.map((c, i) => {
    const blocked = [], allowed = [];
    const b = parseDomainList((c.blocked || []).join(",") || c.blockedRaw || "");
    b.errors.forEach(e => errors.push(`Categorie « ${c.name || i+1} » : ${e}`));
    blocked.push(...b.domains);
    const a = parseDomainList((c.allowed || []).join(",") || c.allowedRaw || "");
    a.errors.forEach(e => errors.push(`Categorie « ${c.name || i+1} » : ${e}`));
    allowed.push(...a.domains);
    return {
      id: c.id || `custom${Date.now()}${i}`,
      name: String(c.name || "").trim() || "Nouvelle categorie",
      minutes: Math.max(1, Number(c.minutes) || 30),
      blocked, allowed,
      youtube: c.youtube || "configurable"
    };
  });
  const quotas = (Array.isArray(payload.quotas) ? payload.quotas : []).map(q => {
    const r = normalizeDomain(q.domain);
    if (!r.ok) { errors.push(`Limite « ${q.domain} » : domaine invalide`); return null; }
    return { domain: r.domain, period: ["day","week","month"].includes(q.period) ? q.period : "day",
             minutes: Math.max(1, Number(q.minutes) || 1) };
  }).filter(Boolean);

  const s = await getState();
  // Conservation de la session en cours et de l'historique.
  const activeCat = s.session && categories.find(c => c.id === s.session.categoryId);
  if (s.session && !activeCat) {
    errors.push("La categorie de la session en cours a ete supprimee ; la session continue sans blocage par categorie.");
  }
  s.categories = categories;
  s.quotas = quotas;
  s.settings = {
    ...s.settings,
    longBreakAfter: Math.max(1, Number(payload.settings && payload.settings.longBreakAfter) || 3),
    longBreakMinutes: Math.max(1, Number(payload.settings && payload.settings.longBreakMinutes) || 15),
    idleMinutes: Math.max(1, Number(payload.settings && payload.settings.idleMinutes) || 2)
  };
  await saveState(s);
  let applied;
  try { applied = await applyRules(); }
  catch (e) { throw new Error("Parametres enregistres mais application des regles impossible : " + (e && e.message)); }
  return { ...s, appliedRules: applied.rules, errors };
}

// ---------------------------------------------------------------------------
// evenements Chrome
// ---------------------------------------------------------------------------

chrome.alarms.onAlarm.addListener(async alarm => {
  try {
    if (alarm.name === "segmentEnd") await segmentEnd();
    else if (alarm.name === "pauseEnd") await pauseEnd();
    else if (alarm.name === "usageTick") await tickUsage();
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
