const { app, BrowserWindow, ipcMain, shell } = require("electron");
const { fork } = require("child_process");
const fs = require("fs");
const path = require("path");
const { readEnvFile, updateEnvFile, validateBotConfig } = require("./config-store");

let win = null, botProcess = null, phase = "stopped", stopRequested = false;
let stopTimer = null, quitting = false, secrets = [], defaults = null;

function workDir() {
  const dir = app.getPath("userData");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function exeDir() { return process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath); }
function configFile() {
  return app.isPackaged ? path.join(workDir(), ".env") : path.join(app.getAppPath(), ".env");
}
function defaultConfig() {
  if (defaults) return { ...defaults };
  const resources = process.resourcesPath || path.join(path.dirname(process.execPath), "resources");
  const embedded = path.join(resources, "embedded-env.json");
  const values = app.isPackaged && fs.existsSync(embedded) ? JSON.parse(fs.readFileSync(embedded, "utf8")) : {};
  defaults = { ...values, ...readEnvFile(app.isPackaged ? path.join(exeDir(), ".env") : configFile()) };
  return { ...defaults };
}
function loadConfig() {
  const values = { ...defaultConfig(), ...readEnvFile(configFile()) };
  secrets = [values.DISCORD_TOKEN].filter(Boolean);
  return values;
}
function publicConfig() {
  const values = loadConfig();
  return { CLIENT_ID: values.CLIENT_ID || "", DEV_GUILD_ID: values.DEV_GUILD_ID || "",
    tokenConfigured: Boolean(values.DISCORD_TOKEN) };
}
function settingsFile() { return path.join(workDir(), "desktop-settings.json"); }
function readSettings() {
  try { return { autoStart: true, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) }; }
  catch { return { autoStart: true }; }
}
function send(channel, payload) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
}
function redact(value) {
  let text = String(value);
  for (const secret of secrets) text = text.split(secret).join("[TOKEN ĐÃ ẨN]");
  return text;
}
function log(level, text) { send("bot:log", { level, text: redact(text), at: Date.now() }); }
function pushStatus() { send("bot:status", phase); }
function notifyError(message, occupied = false) {
  const safe = redact(message);
  log(occupied ? "warn" : "error", safe);
  send("bot:notice", { message: safe, occupied });
}
function pipeLines(stream, level) {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) log(level, line);
  });
  stream.on("end", () => { if (buffer.trim()) log(level, buffer); });
}
function abbreviationModule() { return require(path.join(app.getAppPath(), "dist", "tts", "abbreviations.js")); }
function abbreviationFile() { return path.join(workDir(), "data", "abbreviations.json"); }

function startBot() {
  if (botProcess) return { ok: true };
  let values;
  try {
    values = loadConfig();
    validateBotConfig({ ...values, DEV_GUILD_ID: values.DEV_GUILD_ID || "" });
    abbreviationModule().readAbbreviations(abbreviationFile());
  } catch (error) {
    notifyError(error.message + " Mở “Setting bot” để kiểm tra cấu hình.");
    pushStatus();
    return { ok: false };
  }
  const entry = path.join(app.getAppPath(), "dist", "index.js");
  if (!fs.existsSync(entry)) { notifyError("Chưa có bản build. Hãy chạy npm run build."); return { ok: false }; }
  let ffmpeg;
  try { ffmpeg = require("ffmpeg-static").replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep); }
  catch { log("warn", "Không tìm thấy ffmpeg đi kèm, sẽ thử ffmpeg trong PATH."); }
  stopRequested = false;
  phase = "starting";
  pushStatus();
  log("info", "Đang đăng nhập và kiểm tra máy đang host bot…");
  try {
    const child = fork(entry, [], {
      cwd: workDir(), silent: true,
      env: { ...process.env, ...values, ELECTRON_RUN_AS_NODE: "1", ABBREVIATIONS_FILE: abbreviationFile(),
        ...(ffmpeg ? { FFMPEG_BIN: ffmpeg } : {}) },
    });
    botProcess = child;
    pipeLines(child.stdout, "info");
    pipeLines(child.stderr, "error");
    child.on("message", (message) => {
      if (botProcess !== child || !message || typeof message !== "object") return;
      if (message.type === "bot:ready" && !stopRequested) { phase = "running"; pushStatus(); }
      if (message.type === "bot:occupied" || message.type === "bot:error") {
        notifyError(message.message, message.type === "bot:occupied");
      }
    });
    child.on("error", (error) => notifyError("Không thể chạy bot: " + error.message));
    child.on("close", (code, signal) => {
      if (botProcess !== child) return;
      clearTimeout(stopTimer);
      botProcess = null;
      phase = "stopped";
      log(code === 0 || stopRequested ? "info" : "warn",
        stopRequested ? "Bot đã dừng." : "Bot đã thoát (mã " + (code ?? signal) + ").");
      stopRequested = false;
      pushStatus();
      if (quitting) app.quit();
    });
    return { ok: true };
  } catch (error) {
    botProcess = null;
    phase = "stopped";
    pushStatus();
    notifyError(error.message);
    return { ok: false };
  }
}
function stopBot() {
  if (!botProcess || stopRequested) return { ok: true };
  stopRequested = true;
  phase = "stopping";
  pushStatus();
  log("info", "Đang yêu cầu bot rời voice ngay và đóng kết nối Discord…");
  const child = botProcess;
  if (child.connected) child.send("shutdown", (error) => {
    if (error) log("warn", "Không gửi được yêu cầu tắt bot qua IPC.");
  });
  stopTimer = setTimeout(() => {
    if (botProcess === child) { log("warn", "Bot không phản hồi, buộc phải tắt tiến trình."); child.kill(); }
  }, 8000);
  return { ok: true };
}
function createWindow() {
  win = new BrowserWindow({
    width: 1040, height: 760, minWidth: 760, minHeight: 560,
    backgroundColor: "#0f1115", title: "Discord TTS Bot", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "https://discord.com/developers/applications") void shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("close", (event) => {
    if (!botProcess) return;
    event.preventDefault();
    quitting = true;
    stopBot();
  });
}
function safeHandler(channel, handler) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try { return { ok: true, ...(await handler(...args)) }; }
    catch (error) { return { ok: false, error: redact(error.message) }; }
  });
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
      send("bot:notice", { message: "Ứng dụng đã được mở trên máy này.", occupied: true });
    }
  });
  ipcMain.handle("bot:start", () => startBot());
  ipcMain.handle("bot:stop", () => stopBot());
  ipcMain.handle("bot:status", () => phase);
  ipcMain.handle("bot:getSettings", () => readSettings());
  safeHandler("bot:setAutoStart", (value) => {
    const settings = { autoStart: Boolean(value) };
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), "utf8");
    return settings;
  });
  safeHandler("bot:getConfig", () => ({ config: publicConfig() }));
  safeHandler("bot:saveConfig", (input) => {
    if (botProcess) throw new Error("Hãy tắt bot trước khi đổi cấu hình.");
    const current = loadConfig();
    const values = validateBotConfig({ ...input, DISCORD_TOKEN: input?.DISCORD_TOKEN?.trim() || current.DISCORD_TOKEN || "" });
    updateEnvFile(configFile(), values);
    return { config: publicConfig() };
  });
  safeHandler("bot:resetConfig", () => {
    if (botProcess) throw new Error("Hãy tắt bot trước khi dùng lại cấu hình mặc định.");
    const values = defaultConfig();
    if (!values.DISCORD_TOKEN) throw new Error("Bản chia sẻ không có token mặc định. Hãy nhập cấu hình bot của bạn.");
    updateEnvFile(configFile(), validateBotConfig({ ...values, DEV_GUILD_ID: values.DEV_GUILD_ID || "" }));
    return { config: publicConfig() };
  });
  safeHandler("bot:getAbbreviations", () => ({ values: abbreviationModule().readAbbreviations(abbreviationFile()) }));
  safeHandler("bot:defaultAbbreviations", () => ({ values: abbreviationModule().defaultAbbreviations() }));
  safeHandler("bot:saveAbbreviations", (input) => {
    const values = abbreviationModule().saveAbbreviations(abbreviationFile(), input);
    if (botProcess?.connected && !stopRequested) botProcess.send("reload-abbreviations", (error) => {
      if (error) log("warn", "Từ viết tắt đã lưu; sẽ áp dụng khi bật lại bot.");
    });
    return { values };
  });
  ipcMain.handle("bot:openDataFolder", () => shell.openPath(workDir()));
  app.whenReady().then(() => {
    createWindow();
    win.webContents.once("did-finish-load", () => {
      log("info", "Thư mục dữ liệu: " + workDir());
      if (readSettings().autoStart) startBot();
    });
    app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on("before-quit", (event) => {
    if (!botProcess) return;
    event.preventDefault();
    quitting = true;
    stopBot();
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
