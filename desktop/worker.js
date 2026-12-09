const { BrowserWindow, app } = require("electron");
const path = require("path");
const fs = require("fs");
const { EventEmitter } = require("events");

const HISTORY_LIMIT = 2000;

class Store {
  constructor(fileName) {
    this.file = path.join(app.getPath("userData"), fileName);
    this.data = this._load();
  }
  _load() { try { return JSON.parse(fs.readFileSync(this.file, "utf-8")); } catch { return {}; } }
  get(key, def) { return this.data[key] !== undefined ? this.data[key] : def; }
  setAll(obj) { Object.assign(this.data, obj); this._save(); }
  _save() { try { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), "utf-8"); } catch (e) {} }
}

class WorkerManager extends EventEmitter {
  constructor() {
    super();
    this.store = new Store("settings.json");
    this.historyStore = new Store("history.json");
    this.running = false;
    this.timer = null;
    this.lastRun = null;
    this.lastError = null;
    this.logs = [];
    if (!Array.isArray(this.historyStore.get("appliedHistory", null))) {
      this.historyStore.setAll({ appliedHistory: [] });
    }
  }

  getSettings() {
    return {
      searchUrl: this.store.get("searchUrl", ""),
      keywords: this.store.get("keywords", ""),
      excludeKeywords: this.store.get("excludeKeywords", ""),
      resumeSkills: this.store.get("resumeSkills", ""),
      minSkillMatches: this.store.get("minSkillMatches", 0),
      coverLetter: this.store.get("coverLetter", ""),
      maxAppliesPerCycle: this.store.get("maxAppliesPerCycle", 1),
      minDelaySec: this.store.get("minDelaySec", 15),
      maxDelaySec: this.store.get("maxDelaySec", 40),
      autoStartEnabled: this.store.get("autoStartEnabled", false),
    };
  }

  saveSettings(settings) {
    this.store.setAll(settings);
    this.sendUIUpdate();
    return { ok: true };
  }

  getHistory() { return this.historyStore.get("appliedHistory", []) || []; }
  addToHistory(url) {
    const history = this.getHistory();
    if (!history.includes(url)) {
      history.push(url);
      this.historyStore.setAll({ appliedHistory: history });
    }
  }

  isRunning() { return this.running; }
  start() {
    if (this.running) return;
    this.running = true;
    this.log("Мониторинг запущен");
    this._runCycle();
    this.timer = setInterval(() => this._runCycle(), 60000);
    this.sendUIUpdate();
  }
  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.log("Остановлено");
    this.sendUIUpdate();
  }
  async runNow() { return this._runCycle(); }

  async _runCycle() {
    const settings = this.getSettings();
    if (!settings.searchUrl) {
      this.log("❌ Ошибка: не задан поисковый URL");
      return;
    }

    let win = null;
    try {
      this.log("1. Открываю страницу поиска...");
      win = new BrowserWindow({
        width: 1280, height: 900, show: true,
        webPreferences: { partition: "persist:hh" }
      });

      await win.loadURL(settings.searchUrl);
      this.log("2. Страница загружена. Жду 5 секунд...");
      await new Promise(r => setTimeout(r, 5000)); 

      this.log("3. Ищу вакансии на странице...");
      const vacancies = await win.webContents.executeJavaScript(`
        (() => {
          let links = Array.from(document.querySelectorAll('a[data-qa="serp-item__title"]'));
          if (links.length === 0) {
            links = Array.from(document.querySelectorAll('a[href*="/vacancy/"]')).filter(a => a.innerText.trim().length > 5);
          }
          const seen = new Set();
          const out = [];
          for (const a of links) {
            const href = a.href.split('?')[0];
            if (seen.has(href)) continue;
            seen.add(href);
            out.push({ url: href, title: a.innerText.trim() });
          }
          return out;
        })();
      `);

      this.log(`4. Найдено ссылок: ${vacancies.length}`);
      if (vacancies.length === 0) return;

      const history = new Set(this.getHistory());
      const candidates = vacancies.filter(v => !history.has(v.url));
      
      this.log(`5. Новых: ${candidates.length}`);
      if (candidates.length === 0) return;

      const limit = Math.min(candidates.length, Number(settings.maxAppliesPerCycle) || 1);
      this.log(`6. Начинаю отклик на ${limit} вакансий...`);

      for (let i = 0; i < limit; i++) {
        const v = candidates[i];
        this.log(`-> Клик по вакансии: ${v.title}`);
        
        const resp = await this._applyToVacancy(win, v.url, settings.coverLetter);
        
        if (resp.ok) {
          this.addToHistory(v.url);
          this.log(`✅ ОТКЛИК ОТПРАВЛЕН: ${v.title}`);
        } else {
          this.log(`❌ ОШИБКА: ${resp.reason} (${v.title})`);
        }

        const delay = 5000;
        this.log(`Жду ${delay/1000} сек...`);
        await new Promise((r) => setTimeout(r, delay));
        
        // Возвращаемся назад на страницу поиска для следующего клика
        await win.loadURL(settings.searchUrl);
        await new Promise(r => setTimeout(r, 3000));
      }

      this.log("Цикл завершен.");
    } catch (e) {
      this.log(`❌ КРИТИЧЕСКАЯ ОШИБКА: ${e.message}`);
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
    }
  }

  async _applyToVacancy(win, url, coverLetter) {
    try {
      this.log("   - Ищу ссылку на странице и кликаю...");
      
      // Кликаем по ссылке прямо на странице поиска
      const clicked = await win.webContents.executeJavaScript(`
        (() => {
          const links = Array.from(document.querySelectorAll('a'));
          const targetLink = links.find(a => a.href.includes('${url.split('/').pop()}'));
          if (targetLink) {
            targetLink.click();
            return true;
          }
          return false;
        })();
      `);

      if (!clicked) {
        return { ok: false, reason: "Не удалось найти ссылку для клика" };
      }

      // Ждем загрузки страницы вакансии
      await new Promise(r => setTimeout(r, 4000));
      this.log("   - Страница вакансии открыта. Ищу кнопку...");

      // Ждем кнопку
      await win.webContents.executeJavaScript(`
        new Promise((resolve) => {
          let attempts = 0;
          const timer = setInterval(() => {
            const btns = Array.from(document.querySelectorAll('a, button'));
            const hasBtn = btns.some(el => el.innerText && el.innerText.toLowerCase().includes('откликнуться'));
            if (hasBtn || attempts > 20) {
              clearInterval(timer);
              resolve();
            }
            attempts++;
          }, 500);
        })
      `);

      const resp = await win.webContents.executeJavaScript(`
        (async () => {
          const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          
          const findButton = () => {
            const btns = Array.from(document.querySelectorAll('a, button'));
            return btns.find(el => el.innerText && el.innerText.trim().toLowerCase().includes('откликнуться'));
          };

          const applyBtn = findButton();
          if (!applyBtn) return { ok: false, reason: 'Кнопка "Откликнуться" не найдена' };
          
          applyBtn.click();
          
          // УВЕЛИЧИЛИ ЗАДЕРЖКУ ДО 5000, чтобы форма с письмом успела загрузиться
          await sleep(5000);

          let letterFilled = false;
          const letter = ${JSON.stringify(coverLetter || "")};
          
          if (letter && letter.trim()) {
            // Ищем textarea или div с contenteditable (новая верстка hh)
            const inputs = Array.from(document.querySelectorAll('textarea, [contenteditable="true"]'));
            if (inputs.length > 0) {
              const ta = inputs[0];
              ta.focus();
              
              if (ta.tagName === 'TEXTAREA') {
                ta.value = letter;
              } else {
                ta.innerText = letter;
              }
              
              ta.dispatchEvent(new Event('input', { bubbles: true }));
              ta.dispatchEvent(new Event('change', { bubbles: true }));
              letterFilled = true;
              await sleep(1000);
            }
          }

          const allButtons = Array.from(document.querySelectorAll('button, a'));
          const submit = allButtons.find(b => {
            const txt = b.innerText.trim().toLowerCase();
            return txt === 'отправить' || txt === 'откликнуться';
          });

          if (!submit) return { ok: false, reason: 'Кнопка "Отправить" не найдена', letterFilled };

          submit.click();
          await sleep(2000);
          return { ok: true, letterFilled };
        })();
      `);

      this.log(`   - Результат: ${JSON.stringify(resp)}`);
      return resp || { ok: false, reason: "Нет ответа" };
    } catch (e) {
      return { ok: false, reason: "Ошибка: " + (e.message || e) };
    }
  }

  getStatus() { return { running: this.running, lastRun: this.lastRun, lastError: this.lastError }; }
  log(line) {
    const entry = `[${new Date().toLocaleTimeString()}] ${line}`;
    this.logs.push(entry);
    this.send("log", entry);
    console.log(entry);
  }
  sendUIUpdate() { this.send("ui-update", this.getStatus()); }
  send(ch, data) { BrowserWindow.getAllWindows().forEach(w => !w.isDestroyed() && w.webContents.send(ch, data)); }
}

module.exports = { WorkerManager };