const { app, BrowserWindow, Tray, Menu, ipcMain, dialog } = require("electron");
const path = require("path");
const { WorkerManager } = require("./worker");
const { AutoStart } = require("./autostart");

let tray = null;
let settingsWindow = null;
let workerManager = null;
let autoStart = null;
let isQuitting = false;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (settingsWindow) {
      if (settingsWindow.isMinimized()) settingsWindow.restore();
      settingsWindow.show();
      settingsWindow.focus();
    }
  });
}

function createSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return settingsWindow;
  }

  settingsWindow = new BrowserWindow({
    width: 950,
    height: 850, // Сделал окно чуть выше, чтобы все влезло
    title: "HH Auto Apply — Панель управления",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  settingsWindow.loadFile("settings.html");
  settingsWindow.on("closed", () => {
    settingsWindow = null;
    app.quit(); 
  });
  return settingsWindow;
}

function buildTrayMenu() {
  const running = workerManager?.isRunning() ?? false;
  return Menu.buildFromTemplate([
    { label: "Открыть панель", click: () => createSettingsWindow() },
    { label: "Запустить сейчас", click: () => workerManager?.runNow() },
    { type: "separator" },
    { label: "Остановить", visible: running, click: () => { workerManager?.stop(); refreshTrayMenu(); } },
    { label: "Запустить", visible: !running, click: () => { workerManager?.start(); refreshTrayMenu(); } },
    { type: "separator" },
    { label: "Выход", click: () => { isQuitting = true; app.quit(); } },
  ]);
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  try {
    const iconPath = path.join(__dirname, "build", "icon.ico");
    tray = new Tray(iconPath);
    tray.setToolTip("HH Auto Apply");
    refreshTrayMenu();
    tray.on("click", () => createSettingsWindow());
  } catch (e) {
    console.error("Не удалось создать иконку в трее:", e.message);
  }
}

function setupIPC() {
  ipcMain.handle("save-settings", async (_e, settings) => {
    const result = workerManager?.saveSettings(settings);
    if (settings && settings.autoStartEnabled !== undefined) {
      if (settings.autoStartEnabled) autoStart?.enable();
      else autoStart?.disable();
    }
    return result ?? { ok: true };
  });

  ipcMain.handle("get-settings", () => workerManager?.getSettings() ?? ({}));
  ipcMain.handle("run-now", () => workerManager?.runNow());
  ipcMain.handle("stop-auto-apply", () => { workerManager?.stop(); refreshTrayMenu(); return { ok: true }; });
  ipcMain.handle("start-auto-apply", () => { workerManager?.start(); refreshTrayMenu(); return { ok: true }; });

  ipcMain.handle("get-autostart", () => ({
    supported: autoStart?.isSupported() ?? false,
    enabled: autoStart?.isEnabled() ?? false,
  }));

  ipcMain.handle("set-autostart", (_e, enabled) => {
    if (enabled) {
      const ok = autoStart?.enable();
      return { ok: !!ok };
    }
    autoStart?.disable();
    return { ok: true };
  });

  ipcMain.handle("open-hh-login", async () => {
    return new Promise((resolve) => {
      const loginWin = new BrowserWindow({
        width: 550, height: 750, title: "Вход в hh.ru",
        webPreferences: { partition: "persist:hh", nodeIntegration: false, contextIsolation: true },
      });
      loginWin.loadURL("https://hh.ru/account/login");
      loginWin.on("closed", () => resolve({ ok: true }));
    });
  });

  ipcMain.on("open-settings", () => createSettingsWindow());
  ipcMain.on("quit", () => { isQuitting = true; app.quit(); });
}

async function init() {
  autoStart = new AutoStart();
  workerManager = new WorkerManager();

  try {
    const settings = workerManager.getSettings();
    if (settings.autoStartEnabled) autoStart.enable();
    else autoStart.disable();
  } catch (e) {}

  setupIPC();
  createTray();
  createSettingsWindow();
}

app.whenReady().then(init).catch((err) => {
  dialog.showErrorBox("Ошибка запуска", err.message || String(err));
  app.quit();
});

app.on("window-all-closed", () => { if (!isQuitting) app.quit(); });
app.on("before-quit", () => { isQuitting = true; workerManager?.stop(); });