const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  // Окна
  openSettings: () => ipcRenderer.send("open-settings"),
  openStatus: () => ipcRenderer.send("open-status"),
  closeSettings: () => ipcRenderer.send("close-settings"),
  closeStatus: () => ipcRenderer.send("close-status"),
  openHhLogin: () => ipcRenderer.invoke("open-hh-login"),
  // Настройки
  saveSettings: (settings) => ipcRenderer.invoke("save-settings", settings),
  getSettings: () => ipcRenderer.invoke("get-settings"),

  // Управление
  startAutoApply: () => ipcRenderer.invoke("start-auto-apply"),
  stopAutoApply: () => ipcRenderer.invoke("stop-auto-apply"),
  runNow: () => ipcRenderer.invoke("run-now"),
  clearHistory: () => ipcRenderer.invoke("clear-history"),

  // Статус
  getStatus: () => ipcRenderer.invoke("get-status"),
  onStatusUpdate: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("status-update", handler);
    return () => ipcRenderer.removeListener("status-update", handler);
  },

  // Логи
  getLogs: () => ipcRenderer.invoke("get-logs"),
  onLog: (callback) => {
    const handler = (_event, log) => callback(log);
    ipcRenderer.on("log", handler);
    return () => ipcRenderer.removeListener("log", handler);
  },

  // Автозапуск (реестр Windows)
  getAutostart: () => ipcRenderer.invoke("get-autostart"),
  setAutostart: (enabled) => ipcRenderer.invoke("set-autostart", enabled),

  // Tray
  quit: () => ipcRenderer.send("quit"),

  // Обновление статуса в UI
  onUpdate: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("ui-update", handler);
    return () => ipcRenderer.removeListener("ui-update", handler);
  },
});