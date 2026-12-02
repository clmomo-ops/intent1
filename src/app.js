"use strict";

let state = null, selectedId = null, draft = null;
const $ = id => document.getElementById(id);
function send(type, data={}) {
  return new Promise(resolve => {
    try { chrome.runtime.sendMessage({ type, ...data }, resolve); }
    catch (e) { resolve({ ok:false, error:e.message }); }
  });
}
function fmt(ms) { const m = Math.floor(ms/60000), h = Math.floor(m/60); return h ? `${h} h ${m%60} min` : `${m} min`; }
function fmtDelay(ms) { const m = Math.max(0, Math.round(ms/60000)), h = Math.floor(m/60); return h ? `${h} h ${String(m%60).padStart(2,"0")} min` : `${m} min`; }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function clock(ms) { const sec = Math.ceil(ms/1000); return `${String(Math.floor(sec/60)).padStart(2,"0")}:${String(sec%60).padStart(2,"0")}`; }
function fmtDate(ts) { return new Date(ts).toLocaleString("fr-FR", { day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit" }); }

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
    const msg = state.endMessage && state.endMessage.enabled && String(state.endMessage.text || "").trim();
    p.innerHTML = `<h2>Pause obligatoire</h2><div class="timer">${clock(left)}</div>
      <p>Navigation bloquée. Éloignez-vous de l'écran.</p>
      ${msg ? `<p class="endmsg">${esc(msg)}</p>` : ""}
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

// ---------------------------------------------------------------------------
// Parametres : brouillon local puis envoi global au service worker
// ---------------------------------------------------------------------------

function youtubeOf(v) { return (v === "blocked" || v === "authorized") ? v : "limited"; }

function buildDraft() {
  draft = {
    categories: state.categories.map(c => ({
      id: c.id, name: c.name, minutes: c.minutes,
      blocked: [...(c.blocked || [])], allowed: [...(c.allowed || [])],
      youtube: youtubeOf(c.youtube)
    })),
    quotas: (state.quotas || []).map(q => ({ ...q })),
    protection: {
      enabled: !(state.protection && state.protection.enabled === false),
      delayHours: Number(state.protection && state.protection.delayHours) || 24
    },
    endMessage: {
      enabled: !!(state.endMessage && state.endMessage.enabled),
      text: String((state.endMessage && state.endMessage.text) || "")
    }
  };
}

function renderSettings() {
  if (!draft) buildDraft();
  renderCategoryList();
  renderBlockingList();
  renderQuotaList();
  renderProtection();
  renderEndMessage();
  renderPending();
  $("longBreakAfter").value = state.settings.longBreakAfter || 3;
  $("longBreakMinutes").value = state.settings.longBreakMinutes || 15;
}

// --- Bloc 1 : gestion des categories ---
function renderCategoryList() {
  const c = $("categorySettings");
  c.innerHTML = draft.categories.map((x, i) => `<div class="settingCard" data-i="${i}">
    <div class="row"><label>Nom<input class="cname" data-i="${i}" value="${esc(x.name)}"></label>
    <label>Durée par défaut (min)<input class="cminutes" data-i="${i}" type="number" min="1" value="${x.minutes}"></label>
    <button class="remove delcat" data-i="${i}">Supprimer</button></div></div>`).join("");
  c.querySelectorAll(".cname").forEach(inp => inp.oninput = e => { draft.categories[+e.target.dataset.i].name = e.target.value; });
  c.querySelectorAll(".cminutes").forEach(inp => inp.oninput = e => { draft.categories[+e.target.dataset.i].minutes = Number(e.target.value) || 30; });
  c.querySelectorAll(".delcat").forEach(b => b.onclick = e => {
    draft.categories.splice(+e.target.dataset.i, 1);
    renderCategoryList(); renderBlockingList();
  });
}

// --- Bloc 2 : blocages, autorisations, YouTube ---
function domainRow(list, idx, catIdx) {
  return `<span class="chip" data-i="${catIdx}" data-di="${idx}">
    <input class="chipInput" value="${esc(list[idx])}" data-i="${catIdx}" data-di="${idx}">
    <button class="chipBtn save" title="Modifier le domaine">✓</button>
    <button class="chipBtn del" title="Supprimer">×</button></span>`;
}
function renderBlockingList() {
  const c = $("blockingSettings");
  c.innerHTML = draft.categories.map((x, i) => `<div class="settingCard" data-cat="${esc(x.id)}">
    <h4 class="catTitle">${esc(x.name)}</h4>
    <label class="ytRow">YouTube
      <select class="ytSelect" data-i="${i}">
        <option value="blocked" ${x.youtube === "blocked" ? "selected" : ""}>Bloqué</option>
        <option value="limited" ${x.youtube === "limited" ? "selected" : ""}>Limité (sans accueil ni Shorts)</option>
        <option value="authorized" ${x.youtube === "authorized" ? "selected" : ""}>Autorisé</option>
      </select></label>
    <div class="domainGroup"><b>Sites bloqués</b><div class="chips" data-kind="blocked" data-i="${i}">
      ${x.blocked.map((d, di) => domainRow(x.blocked, di, i)).join("") || '<small class="muted">Aucun site bloqué.</small>'}
    </div>
    <div class="addRow"><input class="addBlocked" data-i="${i}" placeholder="ex. instagram.com">
    <button class="secondary addBlockedBtn" data-i="${i}">Bloquer</button></div></div>
    <div class="domainGroup"><b>Sites autorisés</b><div class="chips" data-kind="allowed" data-i="${i}">
      ${x.allowed.map((d, di) => domainRow(x.allowed, di, i)).join("") || '<small class="muted">Aucun site autorisé.</small>'}
    </div>
    <div class="addRow"><input class="addAllowed" data-i="${i}" placeholder="ex. exemple.com">
    <button class="secondary addAllowedBtn" data-i="${i}">Autoriser</button></div></div>
  </div>`).join("");

  c.querySelectorAll(".ytSelect").forEach(sel => sel.onchange = e => {
    draft.categories[+e.target.dataset.i].youtube = e.target.value;
  });
  c.querySelectorAll(".addBlockedBtn").forEach(b => b.onclick = e => {
    const i = +e.target.dataset.i;
    const inp = c.querySelector(`.addBlocked[data-i="${i}"]`);
    const r = parseDomainList(inp.value);
    if (r.errors.length) { flash(r.errors[0]); return; }
    r.domains.forEach(d => { if (!draft.categories[i].blocked.includes(d)) draft.categories[i].blocked.push(d); });
    inp.value = ""; renderBlockingList();
  });
  c.querySelectorAll(".addAllowedBtn").forEach(b => b.onclick = e => {
    const i = +e.target.dataset.i;
    const inp = c.querySelector(`.addAllowed[data-i="${i}"]`);
    const r = parseDomainList(inp.value);
    if (r.errors.length) { flash(r.errors[0]); return; }
    r.domains.forEach(d => { if (!draft.categories[i].allowed.includes(d)) draft.categories[i].allowed.push(d); });
    inp.value = ""; renderBlockingList();
  });
  c.querySelectorAll(".chipBtn.del").forEach(b => b.onclick = e => {
    const chip = e.target.closest(".chip");
    const i = +chip.dataset.i, di = +chip.dataset.di;
    const key = chip.closest(".chips").dataset.kind === "blocked" ? "blocked" : "allowed";
    draft.categories[i][key].splice(di, 1);
    renderBlockingList();
  });
  c.querySelectorAll(".chipBtn.save").forEach(b => b.onclick = e => {
    const chip = e.target.closest(".chip");
    const i = +chip.dataset.i, di = +chip.dataset.di;
    const key = chip.closest(".chips").dataset.kind === "blocked" ? "blocked" : "allowed";
    const input = chip.querySelector(".chipInput");
    const r = normalizeDomain(input.value);
    if (!r.ok) { flash(`« ${input.value} » n'est pas un domaine valide`); return; }
    const list = draft.categories[i][key];
    if (!list.includes(r.domain)) list[di] = r.domain;
    renderBlockingList();
  });
}

// --- Bloc 3 : quotas ---
function renderQuotaList() {
  const c = $("quotaSettings");
  c.innerHTML = draft.quotas.map((q, i) => `<div class="quota">
    <label>Site<input class="qdomain" data-i="${i}" value="${esc(q.domain)}" placeholder="youtube.com"></label>
    <label>Période<select class="qperiod" data-i="${i}">
      <option value="day" ${q.period === "day" ? "selected" : ""}>Jour</option>
      <option value="week" ${q.period === "week" ? "selected" : ""}>Semaine</option>
      <option value="month" ${q.period === "month" ? "selected" : ""}>Mois</option></select></label>
    <label>Limite (min)<input class="qminutes" data-i="${i}" type="number" min="1" value="${q.minutes}"></label>
    <button class="quotaDelete" data-i="${i}">Supprimer</button></div>`).join("");
  c.querySelectorAll(".qdomain").forEach(inp => inp.oninput = e => { draft.quotas[+e.target.dataset.i].domain = e.target.value; });
  c.querySelectorAll(".qperiod").forEach(sel => sel.onchange = e => { draft.quotas[+e.target.dataset.i].period = e.target.value; });
  c.querySelectorAll(".qminutes").forEach(inp => inp.oninput = e => { draft.quotas[+e.target.dataset.i].minutes = Number(e.target.value) || 1; });
  c.querySelectorAll(".quotaDelete").forEach(b => b.onclick = e => {
    draft.quotas.splice(+e.target.dataset.i, 1); renderQuotaList();
  });
}

// --- Bloc 4 : protection et modifications en attente ---
const DELAY_CHOICES = [1,3,6,12,24,48,72];

function renderProtection() {
  const p = draft.protection;
  $("protectionEnabled").checked = p.enabled;
  const choice = DELAY_CHOICES.includes(p.delayHours) ? String(p.delayHours) : "custom";
  $("delayChoice").value = choice;
  $("customDelayWrap").classList.toggle("hidden", choice !== "custom");
  if (choice === "custom") $("customDelayHours").value = p.delayHours;
}
$("protectionEnabled").onchange = e => { if (draft) draft.protection.enabled = e.target.checked; };
$("delayChoice").onchange = e => {
  if (!draft) return;
  const v = e.target.value;
  $("customDelayWrap").classList.toggle("hidden", v !== "custom");
  draft.protection.delayHours = v === "custom" ? (Number($("customDelayHours").value) || 24) : Number(v);
};
$("customDelayHours").oninput = e => { if (draft) draft.protection.delayHours = Number(e.target.value) || 24; };

function renderPending() {
  const el = $("pendingList");
  const list = state.pendingChanges || [];
  if (!list.length) { el.innerHTML = '<p class="muted">Aucune modification en attente.</p>'; return; }
  const now = Date.now();
  el.innerHTML = list.map(pc => `<div class="pendingCard">
    <b>${esc(pc.label || "Modification")}</b>
    <div class="pendingVals"><span class="old">${esc(pc.oldLabel || "—")}</span> → <span class="new">${esc(pc.newLabel || "—")}</span></div>
    <small>Demande : ${fmtDate(pc.requestedAt)} · Application prévue : ${fmtDate(pc.applyAt)}</small>
    <small class="countdown">Application dans : ${fmtDelay(pc.applyAt - now)}</small>
    <button class="ghost cancelPending" data-id="${esc(pc.id)}">Annuler la modification</button>
  </div>`).join("");
  el.querySelectorAll(".cancelPending").forEach(b => b.onclick = async e => {
    const r = await send("CANCEL_PENDING", { id: e.target.dataset.id });
    if (r && r.ok) { state = r.data; draft = null; renderSettings(); flash("Modification annulée — restrictions inchangées."); }
    else flash("Annulation impossible : " + ((r && r.error) || "erreur"));
  });
}

// --- Bloc 5 : message de fin de session ---
function renderEndMessage() {
  const em = draft.endMessage;
  $("endMessageEnabled").checked = em.enabled;
  $("endMessageText").value = em.text;
  $("endMessagePreview").textContent = em.enabled ? (em.text || "(message vide)") : "Message personnalisé désactivé — comportement standard.";
}
$("endMessageEnabled").onchange = e => { if (draft) { draft.endMessage.enabled = e.target.checked; renderEndMessage(); } };
$("endMessageText").oninput = e => {
  if (draft) { draft.endMessage.text = e.target.value;
    $("endMessagePreview").textContent = draft.endMessage.enabled ? (e.target.value || "(message vide)") : "Message personnalisé désactivé."; }
};

function flash(msg) { $("settingsMessage").textContent = msg; }

async function refresh() {
  const r = await send("GET_STATE");
  if (r && r.ok) {
    state = r.data;
    renderCategories();
    renderStatus();
    renderStats();
    if (!$("settingsPanel").classList.contains("hidden") && !draft) renderPending();
    else if (!$("settingsPanel").classList.contains("hidden")) renderPending();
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

$("settingsBtn").onclick = async () => {
  $("settingsPanel").classList.remove("hidden");
  await refresh();
  draft = null;
  renderSettings();
};
$("closeSettings").onclick = () => { $("settingsPanel").classList.add("hidden"); draft = null; };

$("addCategory").onclick = () => {
  if (!draft) buildDraft();
  draft.categories.push({ id: `custom${Date.now()}`, name: "Nouvelle catégorie", minutes: 30, blocked: [], allowed: [], youtube: "limited" });
  renderCategoryList(); renderBlockingList();
};

$("addQuota").onclick = () => {
  if (!draft) buildDraft();
  draft.quotas.push({ domain: "", period: "day", minutes: 30 });
  renderQuotaList();
};

$("saveSettings").onclick = async () => {
  if (!draft) buildDraft();
  const beforePending = state.pendingChanges || [];
  const r = await send("SAVE_SETTINGS", {
    categories: draft.categories.map(c => ({ ...c, blocked: [...c.blocked], allowed: [...c.allowed] })),
    quotas: draft.quotas.map(q => ({ ...q })),
    settings: { longBreakAfter: Number($("longBreakAfter").value) || 3, longBreakMinutes: Number($("longBreakMinutes").value) || 15, idleMinutes: 2 },
    protection: { ...draft.protection },
    endMessage: { ...draft.endMessage }
  });
  if (r && r.ok) {
    const errs = r.data.errors || [];
    const sts = r.data.statuses || [];
    const applied = r.data.appliedRules !== undefined ? `${r.data.appliedRules} règle(s) de blocage active(s)` : "";
    state = r.data;
    let html = "";
    if (errs.length) html += `<p class="message">Attention : ${esc(errs.join(" ; "))}</p>`;
    if (sts.length) {
      html += "<h4>Résultat des modifications</h4>" + sts.map(st => {
        const cls = st.status === "pending" ? "stPending" : "stApplied";
        const pc = st.status === "pending"
          ? (state.pendingChanges || []).find(p => p.label === st.label && p.newLabel === st.newLabel && !beforePending.includes(p))
          : null;
        const when = pc ? ` — application prévue le ${fmtDate(pc.applyAt)}` : "";
        const txt = st.status === "pending" ? `en attente${when}` : "appliquée";
        return `<div class="statusRow ${cls}"><span>${esc(st.label)}${st.newLabel ? ` : ${esc(st.oldLabel || "—")} → ${esc(st.newLabel)}` : ""}</span><b>${txt}</b></div>`;
      }).join("");
    }
    $("settingsStatus").innerHTML = html;
    flash("Paramètres enregistrés et règles appliquées (" + applied + ").");
    draft = null;
    renderSettings();
  } else {
    flash("Erreur d'enregistrement : " + ((r && r.error) || "réponse du service worker absente"));
  }
};

setInterval(() => { if (!$("settingsPanel").classList.contains("hidden")) renderPending(); }, 30000);
$("period").onchange = renderStats;
refresh();
