"use strict";

let state = null, selectedId = null;
const $ = id => document.getElementById(id);
function send(type, data={}) {
  return new Promise(resolve => {
    try { chrome.runtime.sendMessage({ type, ...data }, resolve); }
    catch (e) { resolve({ ok:false, error:e.message }); }
  });
}
function fmt(ms) { const m = Math.floor(ms/60000), h = Math.floor(m/60); return h ? `${h} h ${m%60} min` : `${m} min`; }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function clock(ms) { const sec = Math.ceil(ms/1000); return `${String(Math.floor(sec/60)).padStart(2,"0")}:${String(sec%60).padStart(2,"0")}`; }

// --- Normalisation des domaines (identique a background.js) ---
function normalizeDomain(v) {
  let s = String(v || "").trim().toLowerCase();
  if (!s) return { ok:false };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.replace(/^www\./, "");
  s = s.split(/[/?#]/)[0];
  s = s.replace(/:\d+$/, "");
  s = s.replace(/\.+$/, "");
  if (!s) return { ok:false };
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s)) return { ok:false };
  return { ok:true, domain:s };
}
// Accepte virgules, points-virgules et retours a la ligne.
function parseDomainList(text) {
  const parts = String(text || "").split(/[,;\n\r]+/);
  const domains = [], errors = [];
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    const r = normalizeDomain(t);
    if (r.ok) { if (!domains.includes(r.domain)) domains.push(r.domain); }
    else errors.push(`« ${t} » n'est pas un domaine valide`);
  }
  return { domains, errors };
}

function category() { return state.categories.find(c => c.id === selectedId) || state.categories[0]; }

function renderCategories() {
  const el = $("categories");
  el.innerHTML = "";
  state.categories.forEach(c => {
    const b = document.createElement("button");
    b.className = "cat" + (c.id === selectedId ? " selected" : "");
    b.innerHTML = `<strong>${esc(c.name)}</strong><small>${c.minutes} min par défaut</small>`;
    b.onclick = () => { selectedId = c.id; $("duration").value = c.minutes; renderCategories(); };
    el.append(b);
  });
  if (!selectedId && state.categories[0]) {
    selectedId = state.categories[0].id;
    $("duration").value = state.categories[0].minutes;
    renderCategories();
  }
}

function renderStatus() {
  const a = $("activePanel"), p = $("pausePanel"), start = $("startPanel");
  const phase = state.phase;
  const lockNote = $("lockNote");
  a.classList.add("hidden"); p.classList.add("hidden"); start.classList.remove("hidden");
  if (lockNote) lockNote.classList.toggle("hidden", phase !== "LOCKED_STARTUP");

  if (phase === "LOCKED_BREAK") {
    start.classList.add("hidden");
    p.classList.remove("hidden");
    const left = state.pauseRemainingMs || 0;
    p.innerHTML = `<h2>Pause obligatoire</h2><div class="timer">${clock(left)}</div>
      <p>Navigation bloquée. Éloignez-vous de l'écran.</p>
      <small>La pause continue même si Chrome est fermé.</small>`;
    setTimeout(refresh, 1000);
    return;
  }
  if (phase === "ACTIVE_SESSION" && state.session) {
    start.classList.add("hidden");
    a.classList.remove("hidden");
    const s = state.session;
    const left = Math.max(0, s.segmentEndsAt - Date.now());
    const c = state.categories.find(x => x.id === s.categoryId);
    const inBreak = s.segment === "break";
    a.innerHTML = `<h2>${inBreak ? "Pause en cours" : "Session en cours"}</h2><div class="timer">${clock(left)}</div>
      <p><b>${esc(c ? c.name : "Activité")}</b> — ${esc(s.objective || "Sans objectif défini")}</p>
      <p>${s.mode === "cycles" ? `Cycle ${s.cycleIndex}${s.cycles ? ` / ${s.cycles}` : ""}` : "Session simple"} · ${inBreak ? "Pause" : "Travail"}</p>
      <button id="endNow" class="secondary">Terminer la session</button>`;
    $("endNow").onclick = async () => { await send("END"); await refresh(); };
    setTimeout(refresh, 1000);
    return;
  }
  // LOCKED_STARTUP : le panneau de depart est affiche, navigation bloquee.
}

function periodPrefix(p) {
  const d = new Date(), day = d.toISOString().slice(0,10);
  if (p === "day") return `day:${day}:`;
  if (p === "month") return `month:${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}:`;
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
  const y = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
  const w = `${x.getUTCFullYear()}-W${String(Math.ceil((((x - y) / 86400000) + 1) / 7)).padStart(2,"0")}`;
  return `week:${w}:`;
}
function periodStart(p) {
  const d = new Date();
  if (p === "day") { const x = new Date(d); x.setHours(0,0,0,0); return x.getTime(); }
  if (p === "week") { const x = new Date(d); x.setHours(0,0,0,0); x.setDate(x.getDate() - ((x.getDay() || 7) - 1)); return x.getTime(); }
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function renderStats() {
  const p = $("period").value, prefix = periodPrefix(p);
  const usage = state.usage || {};
  const rows = Object.entries(usage).filter(([k]) => k.startsWith(prefix));
  const sites = {};
  rows.forEach(([k, v]) => { const d = k.slice(prefix.length); sites[d] = (sites[d] || 0) + v; });
  const from = periodStart(p);
  const cats = {};
  (state.history || []).forEach(h => {
    if (new Date(h.endedAt).getTime() >= from) cats[h.categoryId] = (cats[h.categoryId] || 0) + (h.workMs || 0);
  });
  let html = '<div class="statgrid">';
  html += `<div class="stat"><small>Temps suivi par site</small><b>${fmt(Object.values(sites).reduce((a,b) => a+b, 0))}</b></div>
    <div class="stat"><small>Sites visités</small><b>${Object.keys(sites).length}</b></div>
    <div class="stat"><small>Sessions enregistrées</small><b>${(state.history || []).length}</b></div></div><h3>Temps par site</h3>`;
  const sorted = Object.entries(sites).sort((a,b) => b[1] - a[1]);
  html += sorted.length
    ? sorted.map(([d, v]) => `<div class="sectionHead"><span>${esc(d)}</span><b>${fmt(v)}</b></div>`).join("")
    : '<p class="muted">Aucune donnée de navigation enregistrée pour cette période.</p>';
  html += '<h3>Temps par catégorie (sessions terminées)</h3>';
  state.categories.forEach(c => {
    const v = cats[c.id] || 0;
    html += `<div class="sectionHead"><span>${esc(c.name)}</span><b>${fmt(v)}</b></div>`;
  });
  $("stats").innerHTML = html;
}

function renderSettings() {
  const c = $("categorySettings");
  c.innerHTML = state.categories.map(x => `<div class="settingCard" data-cat="${esc(x.id)}">
    <div class="row"><label>Nom<input class="cname" value="${esc(x.name)}"></label>
    <label>Durée par défaut (min)<input class="cminutes" type="number" min="1" value="${x.minutes}"></label>
    <button class="remove delcat">Supprimer</button></div>
    <label>Sites bloqués dans cette catégorie (séparés par virgule, point-virgule ou retour à la ligne)
    <input class="cblocked" value="${esc((x.blocked || []).join(", "))}" placeholder="instagram.com; tiktok.com"></label>
    <label>Sites autorisés (informatif pour cette version)
    <input class="callowed" value="${esc((x.allowed || []).join(", "))}" placeholder="exemple.com"></label></div>`).join("");
  $("quotaSettings").innerHTML = state.quotas.map(q => quotaRow(q)).join("");
  document.querySelectorAll(".delcat").forEach(b => b.onclick = e => { e.target.closest(".settingCard").remove(); });
  document.querySelectorAll(".quotaDelete").forEach(b => b.onclick = e => e.target.closest(".quota").remove());
}

function quotaRow(q = { domain:"", period:"day", minutes:30 }) {
  return `<div class="quota"><label>Site<input class="qdomain" value="${esc(q.domain)}" placeholder="youtube.com"></label>
    <label>Période<select class="qperiod">
      <option value="day" ${q.period === "day" ? "selected" : ""}>Jour</option>
      <option value="week" ${q.period === "week" ? "selected" : ""}>Semaine</option>
      <option value="month" ${q.period === "month" ? "selected" : ""}>Mois</option></select></label>
    <label>Limite (min)<input class="qminutes" type="number" min="1" value="${q.minutes}"></label>
    <button class="quotaDelete">Supprimer</button></div>`;
}

function collectSettings() {
  const errors = [];
  const categories = [...document.querySelectorAll(".settingCard")].map((el, i) => {
    const name = el.querySelector(".cname").value.trim() || "Nouvelle catégorie";
    const b = parseDomainList(el.querySelector(".cblocked").value);
    const a = parseDomainList(el.querySelector(".callowed").value);
    b.errors.forEach(e => errors.push(`${name} : ${e}`));
    a.errors.forEach(e => errors.push(`${name} (autorisés) : ${e}`));
    return {
      id: el.dataset.cat || `custom${Date.now()}${i}`,
      name, minutes: Number(el.querySelector(".cminutes").value) || 30,
      blocked: b.domains, allowed: a.domains, youtube: "configurable"
    };
  });
  const quotas = [...document.querySelectorAll(".quota")].map(el => {
    const raw = el.querySelector(".qdomain").value;
    const r = normalizeDomain(raw);
    if (raw.trim() && !r.ok) errors.push(`Limite : « ${raw.trim()} » n'est pas un domaine valide`);
    return { domain: r.ok ? r.domain : "", period: el.querySelector(".qperiod").value,
             minutes: Number(el.querySelector(".qminutes").value) || 1 };
  }).filter(q => q.domain);
  const settings = {
    longBreakAfter: Number($("longBreakAfter").value) || 3,
    longBreakMinutes: Number($("longBreakMinutes").value) || 15,
    idleMinutes: 2
  };
  return { categories, quotas, settings, errors };
}

async function refresh() {
  const r = await send("GET_STATE");
  if (r && r.ok) {
    state = r.data;
    renderCategories();
    renderStatus();
    renderStats();
  }
}

$("mode").onchange = () => {
  $("cyclesWrap").classList.toggle("hidden", $("mode").value !== "cycles");
  $("durationWrap").classList.toggle("hidden", $("mode").value === "cycles");
};

$("startBtn").onclick = async () => {
  const data = {
    categoryId: selectedId, objective: $("objective").value, mode: $("mode").value,
    duration: Number($("duration").value), workMinutes: Number($("workMinutes").value),
    cycles: Number($("cycles").value), breakMinutes: 5
  };
  const r = await send("START", { data });
  $("message").textContent = r && r.ok ? "" : "Erreur : " + ((r && r.error) || "réponse du service worker absente");
  await refresh();
};

$("settingsBtn").onclick = () => { $("settingsPanel").classList.remove("hidden"); renderSettings(); };
$("closeSettings").onclick = () => $("settingsPanel").classList.add("hidden");

$("addCategory").onclick = () => {
  const el = document.createElement("div");
  el.className = "settingCard";
  el.dataset.cat = `custom${Date.now()}`;
  el.innerHTML = `<div class="row"><label>Nom<input class="cname" value="Nouvelle catégorie"></label>
    <label>Durée par défaut (min)<input class="cminutes" type="number" value="30"></label>
    <button class="remove delcat">Supprimer</button></div>
    <label>Sites bloqués<input class="cblocked"></label><label>Sites autorisés<input class="callowed"></label>`;
  $("categorySettings").append(el);
  el.querySelector(".delcat").onclick = () => el.remove();
};

$("addQuota").onclick = () => {
  $("quotaSettings").insertAdjacentHTML("beforeend", quotaRow());
  $("quotaSettings").lastElementChild.querySelector(".quotaDelete").onclick = e => e.target.closest(".quota").remove();
};

$("saveSettings").onclick = async () => {
  const x = collectSettings();
  if (x.errors.length) {
    $("settingsMessage").textContent = "Enregistrement refusé, domaines invalides : " + x.errors.join(" ; ");
    return;
  }
  const r = await send("SAVE_SETTINGS", { categories:x.categories, quotas:x.quotas, settings:x.settings });
  if (r && r.ok) {
    const errs = r.data && r.data.errors ? r.data.errors : [];
    const applied = r.data && r.data.appliedRules !== undefined ? `${r.data.appliedRules} règle(s) de blocage active(s)` : "";
    $("settingsMessage").textContent = errs.length
      ? "Paramètres enregistrés avec avertissements : " + errs.join(" ; ")
      : `Paramètres enregistrés et règles appliquées (${applied}).`;
  } else {
    $("settingsMessage").textContent = "Erreur d'enregistrement : " + ((r && r.error) || "réponse du service worker absente");
  }
  await refresh();
};

$("period").onchange = renderStats;
refresh();
