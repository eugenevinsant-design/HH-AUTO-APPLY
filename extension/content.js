// content.js
(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- Настройки ----------
  function getSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get(
        {
          keywords: "",
          excludeKeywords: "",
          resumeSkills: "",
          minSkillMatches: 2,
          coverLetter: "",
          maxApplies: 10,
          maxAppliesPerCycle: 5,
          minDelaySec: 10,
          maxDelaySec: 30,
          appliedHistory: [],
        },
        resolve
      );
    });
  }

  function normalize(s) {
    return (s || "").toLowerCase().replace(/\s+/g, " ").trim();
  }

  function splitList(s) {
    return (s || "")
      .split(",")
      .map(normalize)
      .filter(Boolean);
  }

  // ---------- Фильтры ----------
  function hasExcluded(text, excludeList) {
    const t = normalize(text);
    return excludeList.some((e) => e && t.includes(e));
  }

  function matchesKeywords(text, keywordList) {
    if (keywordList.length === 0) return true;
    const t = normalize(text);
    return keywordList.some((k) => t.includes(k));
  }

  function countSkillMatches(text, skillList) {
    if (skillList.length === 0) return { count: 0, matched: [] };
    const t = normalize(text);
    const matched = [];
    for (const s of skillList) {
      if (s && t.includes(s)) matched.push(s);
    }
    return { count: matched.length, matched };
  }

  // Полная проверка релевантности вакансии
  function isRelevant(vacancyText, settings) {
    const exclude = splitList(settings.excludeKeywords);
    if (hasExcluded(vacancyText, exclude)) {
      return { relevant: false, reason: "excluded", skillMatches: 0, matchedSkills: [] };
    }

    const keywords = splitList(settings.keywords);
    if (!matchesKeywords(vacancyText, keywords)) {
      return { relevant: false, reason: "no-keywords", skillMatches: 0, matchedSkills: [] };
    }

    const skills = splitList(settings.resumeSkills);
    const threshold = Math.max(0, Number(settings.minSkillMatches) || 0);
    const { count, matched } = countSkillMatches(vacancyText, skills);

    if (skills.length > 0 && count < threshold) {
      return {
        relevant: false,
        reason: `few-skills (${count}/${threshold})`,
        skillMatches: count,
        matchedSkills: matched,
      };
    }

    return { relevant: true, reason: "ok", skillMatches: count, matchedSkills: matched };
  }

  // ---------- Сбор вакансий со страницы поиска ----------
  function collectVacancies() {
    const links = Array.from(
      document.querySelectorAll('a[data-qa="serp-item__title"]')
    );
    const seen = new Set();
    const result = [];

    for (const a of links) {
      const href = a.href.split("?")[0];
      if (seen.has(href)) continue;
      seen.add(href);

      const title = a.innerText.trim();
      const card =
        a.closest('[data-qa="vacancy-serp__vacancy"]') ||
        a.closest('[data-qa="serp-item"]') ||
        a.closest("div") ||
        a;

      result.push({
        url: href,
        title,
        text: card ? card.innerText : "",
      });
    }
    return result;
  }

  // ---------- Ожидание элемента на странице вакансии ----------
  async function waitForElement(selector, timeout = 8000, interval = 250) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const el = document.querySelector(selector);
      if (el) return el;
      await sleep(interval);
    }
    return null;
  }

  // ---------- Отклик на открытой странице вакансии ----------
  async function applyOnVacancyPage(coverLetter) {
    // 1. Кнопка "Откликнуться"
    const applyBtn = await waitForElement(
      'a[data-qa="vacancy-response-link-top"], a[data-qa="vacancy-response-link-bottom"], button[data-qa="vacancy-response-link-top"]',
      10000
    );
    if (!applyBtn) return { ok: false, reason: "no-apply-button" };

    applyBtn.click();

    // 2. Ждём модальное окно с полем письма
    let textarea = null;
    if (coverLetter && coverLetter.trim()) {
      textarea = await waitForElement(
        'textarea[data-qa="vacancy-response-popup-form-letter-input"], textarea[name="letter"]',
        8000
      );
      if (textarea) {
        textarea.focus();
        textarea.value = coverLetter;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        textarea.dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(500);
      }
    }

    // 3. Кнопка отправки
    const submit = await waitForElement(
      'button[data-qa="vacancy-response-submit-popup"], button[data-qa="vacancy-response-letter-submit"]',
      8000
    );
    if (!submit) return { ok: false, reason: "no-submit", letterFilled: !!textarea };

    submit.click();
    await sleep(1500);

    // 4. Проверяем, что отклик ушёл (кнопка поменялась или появилось сообщение)
    const success = document.querySelector(
      '[data-qa="vacancy-response-success"], [data-qa="vacancy-response-label"], [data-qa="vacancy-response-link-top"][disabled]'
    );
    return { ok: true, letterFilled: !!textarea, confirmed: !!success };
  }

  // ---------- Сообщения ----------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "START_ON_PAGE") {
      run({ usePerCycleLimit: false }).then(sendResponse);
      return true;
    }
    if (msg.type === "RUN_MONITOR_CYCLE") {
      run({ usePerCycleLimit: true }).then(sendResponse);
      return true;
    }
    if (msg.type === "APPLY_HERE") {
      applyOnVacancyPage(msg.coverLetter).then(sendResponse);
      return true;
    }
  });

  // ---------- Главный цикл ----------
  async function run({ usePerCycleLimit }) {
    const settings = await getSettings();
    const history = new Set(settings.appliedHistory || []);

    const all = collectVacancies();
    const skipped = { history: 0, irrelevant: 0 };
    const candidates = [];

    for (const v of all) {
      if (history.has(v.url)) {
        skipped.history++;
        continue;
      }
      const combined = v.title + " " + v.text;
      const rel = isRelevant(combined, settings);
      if (!rel.relevant) {
        skipped.irrelevant++;
        continue;
      }
      candidates.push({ ...v, _rel: rel });
    }

    const rawLimit = usePerCycleLimit
      ? Number(settings.maxAppliesPerCycle) || 5
      : Number(settings.maxApplies) || 10;
    const limit = Math.min(candidates.length, rawLimit);
    const results = [];

    for (let i = 0; i < limit; i++) {
      const v = candidates[i];
      const resp = await chrome.runtime.sendMessage({
        type: "OPEN_AND_APPLY",
        url: v.url,
        coverLetter: settings.coverLetter,
      });
      results.push({
        url: v.url,
        title: v.title,
        skillMatches: v._rel.skillMatches,
        matchedSkills: v._rel.matchedSkills,
        ...resp,
      });

      const min = Number(settings.minDelaySec) || 10;
      const max = Number(settings.maxDelaySec) || 30;
      const delay = (min + Math.random() * (max - min)) * 1000;
      await sleep(delay);
    }

    return {
      total: all.length,
      candidates: candidates.length,
      applied: results.filter((r) => r.ok).length,
      attempted: results.length,
      skipped,
      results,
    };
  }
})();
