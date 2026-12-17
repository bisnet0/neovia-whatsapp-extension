/*
 * Neovia WA — service worker
 *
 * Checa o servidor de atualização (GitHub Pages) e marca o ícone com um badge
 * quando existe versão nova. Para extensões instaladas via CRX + update_url o
 * próprio Chrome faz a atualização; para instalações "sem compactação" o popup
 * mostra o aviso com o link do pacote.
 */
importScripts("shared.js");

const NS = globalThis.NeoViaWA;
const CHECK_ALARM = "neovia-update-check";

async function checkForUpdate() {
  if (NS.isStoreManaged()) return null;
  try {
    const url = NS.UPDATE.versionUrl + "?t=" + Date.now();
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    const current = chrome.runtime.getManifest().version;
    const latest = String((data && data.version) || "").trim();
    if (!latest) return null;

    const info = {
      latest,
      current,
      available: NS.compareVersions(latest, current) > 0,
      zip: String(data.zip || ""),
      page: String(data.page || NS.UPDATE.pageUrl),
      notes: String(data.notes || ""),
      checkedAt: Date.now(),
    };
    await chrome.storage.local.set({ [NS.UPDATE.storageKey]: info });
    await updateBadge(info);
    return info;
  } catch (_) {
    return null;
  }
}

async function updateBadge(info) {
  try {
    if (info && info.available) {
      await chrome.action.setBadgeBackgroundColor({ color: "#c3411e" });
      await chrome.action.setBadgeText({ text: "1" });
      await chrome.action.setTitle({ title: "Neovia WA — nova versão " + info.latest + " disponível" });
    } else {
      await chrome.action.setBadgeText({ text: "" });
      await chrome.action.setTitle({ title: "Neovia WA" });
    }
  } catch (_) {}
}

function setupAlarm() {
  try {
    chrome.alarms.create(CHECK_ALARM, { periodInMinutes: 360, delayInMinutes: 1 });
  } catch (_) {}
}

chrome.runtime.onInstalled.addListener(() => {
  setupAlarm();
  checkForUpdate();
});

chrome.runtime.onStartup.addListener(() => {
  setupAlarm();
  checkForUpdate();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === CHECK_ALARM) checkForUpdate();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "neovia:checkUpdate") {
    checkForUpdate().then(
      (info) => sendResponse(info || null),
      () => sendResponse(null)
    );
    return true;
  }
  return false;
});

// Ao acordar o service worker, restaura o badge a partir do último resultado salvo.
chrome.storage.local
  .get(NS.UPDATE.storageKey)
  .then((stored) => {
    const info = stored && stored[NS.UPDATE.storageKey];
    if (info) updateBadge(info);
  })
  .catch(() => {});
