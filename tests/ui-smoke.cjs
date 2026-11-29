// Run with: node_modules/.bin/electron tests/ui-smoke.cjs
// Uses a hidden window and a mock preload; never logs into Discord.
const { app, BrowserWindow } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const errors = [];
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1040, height: 760,
    webPreferences: { preload: path.join(__dirname, "ui-preload.cjs"), contextIsolation: true, nodeIntegration: false, offscreen: true } });
  win.webContents.on("console-message", (_event, details) => { if (details.level === "error") errors.push(details.message); });
  try {
    await win.loadFile(path.join(__dirname, "..", "desktop", "renderer", "index.html"));
    const result = await win.webContents.executeJavaScript(`(async () => {
      const el = (id) => document.getElementById(id);
      const check = (value, message) => { if (!value) throw new Error(message); };
      const waitFor = async (fn) => { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error("UI timeout"); };
      el("settingsBtn").click();
      await waitFor(() => el("settingsDialog").open);
      check(el("tokenInput").value === "", "Token must remain hidden");
      check(el("clientInput").value === "123456789012345678", "Default config missing");
      el("saveConfigBtn").click();
      await waitFor(() => el("configFeedback").textContent.includes("Đã lưu"));
      el("cancelSettingsBtn").click();
      el("wordsTab").click();
      await waitFor(() => el("wordRows").children.length === 2);
      el("addWordBtn").click();
      const inputs = el("wordRows").lastElementChild.querySelectorAll("input");
      inputs[0].value = "wtr"; inputs[1].value = "bạn bè";
      el("saveWordsBtn").click();
      await waitFor(() => el("feedback").textContent.startsWith("Đã lưu"));
      check(el("wordRows").children.length === 3, "New abbreviation lost");
      el("defaultWordsBtn").click();
      await waitFor(() => el("wordRows").children.length === 1);
      check(el("wordCount").textContent.includes("Chưa lưu"), "Reset must be marked unsaved");
      el("startBtn").click();
      await waitFor(() => !el("startBtn").disabled);
      window.botAPI.simulateOccupied();
      check(el("noticeDialog").open, "Busy-host modal missing");
      check(el("noticeText").textContent.includes("người khác"), "Busy-host explanation missing");
      el("noticeDialog").close();
      return "Settings, token masking, abbreviation add/save/reset, start retry and host notice passed.";
    })()`);
    if (errors.length) throw new Error(errors.join("\n"));
    console.log(result);
    const out = path.join(__dirname, "..", "release");
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "ui-smoke.png"), (await win.webContents.capturePage()).toPNG());
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
