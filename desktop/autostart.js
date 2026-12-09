const { execSync } = require("child_process");

class AutoStart {
  constructor() {
    this.enabled = false;
    // Ключ реестра — сам Run, значение — HHAutoApply (REG_SZ)
    this.keyPath = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    this.valueName = "HHAutoApply";
  }

  isSupported() {
    return process.platform === "win32";
  }

  /** Проверить, есть ли значение в реестре (без изменения состояния) */
  isEnabled() {
    if (!this.isSupported()) return false;
    try {
      execSync(`reg query "${this.keyPath}" /v "${this.valueName}"`, {
        encoding: "utf-8",
        stdio: "pipe",
      });
      this.enabled = true;
      return true;
    } catch {
      this.enabled = false;
      return false;
    }
  }

  /** Включить автозапуск. Возвращает true при успехе. */
  enable() {
    if (!this.isSupported()) return false;
    try {
      const exePath = process.execPath;
      // Кавычки вокруг пути обязательны, если в пути есть пробелы
      execSync(
        `reg add "${this.keyPath}" /v "${this.valueName}" /t REG_SZ /d "\\"${exePath}\\"" /f`,
        { encoding: "utf-8", stdio: "pipe" }
      );
      this.enabled = true;
      return true;
    } catch (e) {
      console.error("Failed to enable auto-start:", e.message);
      return false;
    }
  }

  /** Выключить автозапуск. Возвращает true (даже если записи не было). */
  disable() {
    if (!this.isSupported()) return false;
    try {
      execSync(`reg delete "${this.keyPath}" /v "${this.valueName}" /f`, {
        encoding: "utf-8",
        stdio: "pipe",
      });
    } catch {
      // Игнорируем, если значения не было
    }
    this.enabled = false;
    return true;
  }
}

module.exports = { AutoStart };