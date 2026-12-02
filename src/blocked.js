"use strict";

const params = new URLSearchParams(location.search);
const site = params.get("site") || "ce site";
document.getElementById("blockedSite").textContent = site;
document.getElementById("openDash").onclick = () => {
  location.replace(chrome.runtime.getURL("app.html"));
};
