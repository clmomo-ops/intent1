"use strict";

const $ = id => document.getElementById(id);
function send(type) {
  return new Promise(resolve => {
    try { chrome.runtime.sendMessage({ type }, resolve); }
    catch (e) { resolve(null); }
  });
}
function clock(ms) {
  const sec = Math.max(0, Math.ceil(ms/1000));
  const h = Math.floor(sec/3600), m = Math.floor((sec%3600)/60), s = sec%60;
  return h ? `${h}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`
           : `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
}

function render(phase, s) {
  const timer = $("lockTimer"), text = $("lockText"), reason = $("lockReason");
  timer.classList.add("hidden");
  if (phase === "LOCKED_BREAK" && s && s.pauseUntil) {
    $("lockTitle").textContent = "Pause obligatoire en cours";
    timer.classList.remove("hidden");
    timer.textContent = clock(s.pauseUntil - Date.now());
    text.textContent = "Toute navigation web est bloquée jusqu'à la fin de la pause. La pause continue même si Chrome est fermé.";
    const em = s.endMessage;
    if (em && em.enabled && String(em.text || "").trim()) reason.textContent = String(em.text).slice(0, 300);
    else reason.textContent = "";
  } else if (s && s.session && s.session.segment === "break") {
    $("lockTitle").textContent = "Pause en cours";
    timer.classList.remove("hidden");
    timer.textContent = clock(s.session.segmentEndsAt - Date.now());
    text.textContent = "Éloignez-vous de l'écran. La session reprendra automatiquement.";
    reason.textContent = "";
  } else if (phase === "ACTIVE_SESSION" && s && s.session && s.session.segment !== "break") {
    location.replace(chrome.runtime.getURL("app.html"));
    return;
  } else {
    $("lockTitle").textContent = "Navigation verrouillée";
    text.textContent = "Aucun site web n'est accessible. Choisissez une catégorie d'activité dans Intent pour débloquer la navigation.";
    reason.textContent = "Cette page protège le temps hors écran imposé par Intent.";
  }
}

async function tick() {
  const r = await send("GET_STATE");
  if (r && r.ok) render(r.data.phase, r.data);
  setTimeout(tick, 1000);
}

$("openDash").onclick = () => { location.replace(chrome.runtime.getURL("app.html")); };
tick();
