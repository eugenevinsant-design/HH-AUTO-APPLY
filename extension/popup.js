// popup.js
const $ = (id) => document.getElementById(id);

const textFields = [
  "searchUrl",
  "keywords",
  "excludeKeywords",
  "resumeSkills",
  "coverLetter",
];
const numberFields = [
  "minSkillMatches",
  "maxApplies",
  "maxAppliesPerCycle",
  "minDelaySec",
  "maxDelaySec",
];
const allFields = [...textFields, ...numberFields];

// Значения по умолчанию под резюме Ольги Кудряковой (Head of Support)
const DEFAULTS = {
  searchUrl:
    "https://hh.ru/search/vacancy?text=&salary=&ored_clusters=true&label=accept_labor_contract&experience=between1And3&experience=between3And6&accept_temporary=false&employment_form=FULL&employment_form=PART&work_schedule_by_days=FIVE_ON_TWO_OFF&work_schedule_by_days=TWO_ON_TWO_OFF&work_format=ON_SITE&work_format=REMOTE&work_format=HYBRID&working_hours=HOURS_8&working_hours=HOURS_9&working_hours=HOURS_12&area=1",
  keywords:
    "Head of Support, руководитель клиентского сервиса, руководитель поддержки, руководитель отдела поддержки, head of customer service, customer support manager, руководитель колл-центра, руководитель отдела клиентского обслуживания, супервайзер поддержки, руководитель сервисного центра",
  excludeKeywords:
    "стажер, junior, продавец, менеджер по продажам, 1С, бухгалтер, водитель, курьер, слесарь, сварщик, оператор call-центра, оператор контакт-центра",
  resumeSkills:
    "управление командой, разработка регламентов, мотивация персонала, лидерство, управление процессами, автоматизация процессов, составление отчетности, jira, confluence, bpmn, kpi, sla, csat, fcr, aht, crm, service desk, чат-бот, ivr, wfm, супервайзер, наставничество, one-to-one, b2b, b2c",
  minSkillMatches: 2,
  maxApplies: 10,
  maxAppliesPerCycle: 5,
  minDelaySec: 15,
  maxDelaySec: 40,
  coverLetter:
    "Здравствуйте!\n\nМеня заинтересовала ваша вакансия — ищу роль руководителя клиентского сервиса / поддержки / колл-центра.\n\nКоротко обо мне: 3+ года в клиентском сервисе и операционном управлении, управляла отделом 110+ человек (Ozon Банк, WB Банк). Специализируюсь на KPI-системах, оптимизации процессов и автоматизации поддержки.\n\nКлючевые результаты:\n— внедрила чат-бот: доля обращений без оператора выросла с 9% до 34%;\n— внедрила IVR-помощника: нецелевые звонки -5%;\n— оптимизировала CRM: AHT операторов -14%;\n— оптимизировала бизнес-процессы: CR -12%;\n— закрыла 6 руководящих позиций без внешнего найма, снизила текучесть и ускорила адаптацию лидеров.\n\nБуду рада обсудить, как мой опыт поможет вашей команде. Резюме приложено.\n\nС уважением,\nОльга Кудрякова\nolabot@mail.ru\n+7 (965) 560-68-76",
};

document.addEventListener("DOMContentLoaded", async () => {
  const data = await chrome.storage.local.get([...allFields, "monitorEnabled"]);

  for (const f of allFields) {
    const el = $(f);
    if (!el) continue;
    if (data[f] !== undefined && data[f] !== "") {
      el.value = data[f];
    } else if (DEFAULTS[f] !== undefined) {
      el.value = DEFAULTS[f];
    }
  }

  $("monitorEnabled").checked = !!data.monitorEnabled;
  await refreshStatus();
});

$("save").addEventListener("click", async () => {
  await saveSettings();
  setStatus("Сохранено ✅");
});

$("useCurrentUrl").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && /hh\.ru/.test(tab.url || "")) {
    $("searchUrl").value = tab.url;
    setStatus("URL взят из текущей вкладки");
  } else {
    setStatus("Текущая вкладка не hh.ru");
  }
});

$("start").addEventListener("click", async () => {
  await saveSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/hh\.ru/.test(tab.url || "")) {
    setStatus("Откройте страницу поиска вакансий на hh.ru");
    return;
  }
  setStatus("Работаю... отклики идут в фоне");
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { type: "START_ON_PAGE" });
    setStatus(
      `Готово: всего ${resp.total}, подходящих ${resp.candidates}, откликов ${resp.applied}. ` +
      `Пропущено: история ${resp.skipped.history}, нерелевантные ${resp.skipped.irrelevant}.`
    );
    console.log(resp);
  } catch (e) {
    setStatus("Ошибка: " + e.message);
  }
});

$("monitorEnabled").addEventListener("change", async (e) => {
  const enabled = e.target.checked;
  await chrome.storage.local.set({ monitorEnabled: enabled });
  if (enabled) {
    await saveSettings();
    await chrome.runtime.sendMessage({ type: "ENABLE_MONITOR" });
    setStatus("Мониторинг включён (каждые 10 мин)");
  } else {
    await chrome.runtime.sendMessage({ type: "DISABLE_MONITOR" });
    setStatus("Мониторинг выключен");
  }
});

$("runNow").addEventListener("click", async () => {
  await saveSettings();
  setStatus("Запускаю проверку...");
  const resp = await chrome.runtime.sendMessage({ type: "RUN_NOW" });
  if (resp && resp.total !== undefined) {
    setStatus(
      `Проверка: всего ${resp.total}, подходящих ${resp.candidates}, откликов ${resp.applied}`
    );
  } else {
    setStatus("Ошибка проверки: " + (resp && resp.reason));
  }
  await refreshStatus();
});

$("clearHistory").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "CLEAR_HISTORY" });
  setStatus("История откликов очищена");
  await refreshStatus();
});

async function saveSettings() {
  const data = {};
  for (const f of textFields) data[f] = $(f).value;
  for (const f of numberFields) data[f] = Number($(f).value);
  await chrome.storage.local.set(data);
}

async function refreshStatus() {
  try {
    const st = await chrome.runtime.sendMessage({ type: "GET_STATUS" });
    if (!st) return;
    const parts = [];
    parts.push(`История: ${st.historyCount}`);
    if (st.lastRun) {
      const t = new Date(st.lastRun.at).toLocaleString();
      const r = st.lastRun.result || {};
      parts.push(
        `Последний цикл: ${t} (откликов: ${r.applied ?? "?"}, подходящих: ${r.candidates ?? "?"})`
      );
    }
    if (st.lastError) {
      const t = new Date(st.lastError.at).toLocaleString();
      parts.push(`Ошибка: ${t} — ${st.lastError.message}`);
    }
    setStatus(parts.join(" | "));
  } catch (_) {}
}

function setStatus(text) {
  $("status").textContent = text;
}
