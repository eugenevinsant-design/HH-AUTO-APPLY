// background.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ALARM_NAME = "hh_monitor";
const HISTORY_KEY = "appliedHistory";

// ---------- Установка / старт ----------
chrome.runtime.onInstalled.addListener(async () => {
  const { monitorEnabled } = await chrome.storage.local.get({ monitorEnabled: false });
  if (monitorEnabled) scheduleMonitor();
});

// ---------- Сообщения из popup ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "OPEN_AND_APPLY") {
    openAndApply(msg.url, msg.coverLetter).then(sendResponse);
    return true;
  }
  if (msg.type === "ENABLE_MONITOR") {
    scheduleMonitor().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "DISABLE_MONITOR") {
    chrome.alarms.clear(ALARM_NAME, () => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "RUN_NOW") {
    runMonitorCycle().then(sendResponse);
    return true;
  }
  if (msg.type === "CLEAR_HISTORY") {
    chrome.storage.local.set({ [HISTORY_KEY]: [] }, () => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "GET_STATUS") {
    getStatus().then(sendResponse);
    return true;
  }
});

// ---------- Планировщик ----------
async function scheduleMonitor() {
  await chrome.alarms.clear(ALARM_NAME);
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 10 });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const { monitorEnabled } = await chrome.storage.local.get({ monitorEnabled: false });
  if (!monitorEnabled) return;
  await runMonitorCycle();
});

// ---------- Один цикл мониторинга ----------
async function runMonitorCycle() {
  const settings = await chrome.storage.local.get({
    searchUrl: "",
    maxAppliesPerCycle: 5,
    coverLetter: "",
  });

  if (!settings.searchUrl) {
    await setLastError("Не задан поисковый URL");
    return { ok: false, reason: "no-search-url" };
  }

  let tabId;
  try {
    console.log("[monitor] opening", settings.searchUrl);
    const tab = await chrome.tabs.create({ url: settings.searchUrl, active: false });
    tabId = tab.id;

    await waitForTabCompleteOrContent(tabId, 45000);
    await sleep(3000);

    const result = await chrome.tabs.sendMessage(tabId, { type: "RUN_MONITOR_CYCLE" });
    await setLastRun(result);
    return result;
  } catch (e) {
    console.error("[monitor] cycle error:", e);
    const msg = e && e.message ? e.message : String(e);
    await setLastError(msg + " | url: " + (settings.searchUrl || "").slice(0, 80));
    return { ok: false, reason: msg };
  } finally {
    if (tabId) {
      try {
        await chrome.tabs.remove(tabId);
      } catch (_) {}
    }
  }
}

// ---------- Открыть вакансию и откликнуться ----------
async function openAndApply(url, coverLetter) {
  let tabId;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;

    await waitForTabCompleteOrContent(tabId, 30000);
    await sleep(2000);

    const result = await chrome.tabs.sendMessage(tabId, {
      type: "APPLY_HERE",
      coverLetter,
    });

    if (result && result.ok) {
      await addToHistory(url);
    }
    return result || { ok: false, reason: "no-response" };
  } catch (e) {
    return { ok: false, reason: "error: " + (e && e.message) };
  } finally {
    if (tabId) {
      try {
        await chrome.tabs.remove(tabId);
      } catch (_) {}
    }
  }
}

// ---------- История ----------
async function addToHistory(url) {
  const { appliedHistory } = await chrome.storage.local.get({ appliedHistory: [] });
  if (!appliedHistory.includes(url)) {
    appliedHistory.push(url);
    if (appliedHistory.length > 2000)
      appliedHistory.splice(0, appliedHistory.length - 2000);
    await chrome.storage.local.set({ appliedHistory });
  }
}

async function getStatus() {
  const data = await chrome.storage.local.get({
    monitorEnabled: false,
    appliedHistory: [],
    lastRun: null,
    lastError: null,
  });
  return {
    monitorEnabled: data.monitorEnabled,
    historyCount: data.appliedHistory.length,
    lastRun: data.lastRun,
    lastError: data.lastError,
  };
}

async function setLastRun(result) {
  await chrome.storage.local.set({
    lastRun: { at: Date.now(), result },
    lastError: null,
  });
}

async function setLastError(message) {
  await chrome.storage.local.set({
    lastError: { at: Date.now(), message },
  });
}

// ---------- Ожидание загрузки вкладки (устойчивое) ----------
function waitForTabCompleteOrContent(tabId, timeout) {
  return new Promise((resolve, reject) => {
    let done = false;

    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poller);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      if (err) reject(err);
      else resolve();
    };

    const timer = setTimeout(() => {
      // Последний шанс: проверим DOM напрямую
      checkDom().then((hasContent) => {
        if (hasContent) finish();
        else finish(new Error("timeout"));
      });
    }, timeout);

    function onUpdated(id, info) {
      if (id === tabId && info.status === "complete") {
        finish();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated);

    // Периодически проверяем, появился ли контент, даже если status не "complete"
    const poller = setInterval(async () => {
      const has = await checkDom();
      if (has) finish();
    }, 2500);

    async function checkDom() {
      try {
        const [res] = await chrome.scripting.executeScript({
          target: { tabId },
          func: () => {
            return !!(
              document.querySelector('a[data-qa="serp-item__title"]') ||
              document.querySelector('[data-qa="vacancy-title"]') ||
              document.querySelector('h1')
            );
          },
        });
        return !!(res && res.result);
      } catch (_) {
        return false;
      }
    }
  });
}
