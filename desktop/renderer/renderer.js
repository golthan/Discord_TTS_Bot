const MAX_LINES = 3000;

const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const clearBtn = document.getElementById("clearBtn");
const dataBtn = document.getElementById("dataBtn");
const autoStart = document.getElementById("autoStart");
const autoScroll = document.getElementById("autoScroll");
const statusEl = document.getElementById("status");
const statusText = document.getElementById("statusText");
const logEl = document.getElementById("log");

const LABELS = {
  starting: "Đang kiểm tra host…",
  running: "Đang chạy",
  stopped: "Đã tắt",
  stopping: "Đang tắt…",
};

function applyStatus(state) {
  statusEl.className = `status status--${state}`;
  statusText.textContent = LABELS[state] ?? state;
  startBtn.disabled = state !== "stopped";
  stopBtn.disabled = !["running", "starting"].includes(state);
  document.getElementById("saveConfigBtn").disabled = state !== "stopped";
  document.getElementById("resetConfigBtn").disabled = state !== "stopped";
}

function timestamp(at) {
  return new Date(at).toLocaleTimeString("vi-VN", { hour12: false });
}

// The bot prefixes its own warnings; use that to colour the line correctly.
function classify(entry) {
  const text = entry.text;
  if (/^\[(shutdown|health)\]/.test(text)) return "app";
  if (entry.level === "error" && /warn|Warning/i.test(text)) return "warn";
  return entry.level;
}

function append(entry) {
  const atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;

  const line = document.createElement("div");
  line.className = `line line--${classify(entry)}`;

  const time = document.createElement("span");
  time.className = "line__time";
  time.textContent = timestamp(entry.at);

  const text = document.createElement("span");
  text.className = "line__text";
  text.textContent = entry.text;

  line.append(time, text);
  logEl.append(line);

  while (logEl.childElementCount > MAX_LINES) logEl.firstElementChild.remove();

  if (autoScroll.checked && atBottom) logEl.scrollTop = logEl.scrollHeight;
}

startBtn.addEventListener("click", async () => {
  startBtn.disabled = true;
  try { await window.botAPI.start(); }
  catch (error) { showFeedback(error.message, true); }
  finally { applyStatus(await window.botAPI.getStatus()); }
});

stopBtn.addEventListener("click", () => {
  stopBtn.disabled = true;
  window.botAPI.stop();
});

clearBtn.addEventListener("click", () => {
  logEl.replaceChildren();
});

dataBtn.addEventListener("click", () => {
  window.botAPI.openDataFolder();
});

autoStart.addEventListener("change", () => {
  void window.botAPI.setAutoStart(autoStart.checked).then((result) => {
    if (!result.ok) { autoStart.checked = !autoStart.checked; showFeedback(result.error, true); }
  });
});

window.botAPI.onLog(append);
window.botAPI.onStatus(applyStatus);

const byId = (id) => document.getElementById(id);
const settingsDialog = byId("settingsDialog");
const wordRows = byId("wordRows");
let wordsLoaded = false;
let wordsDirty = false;

function showFeedback(message, error = false) {
  const el = byId("feedback");
  el.textContent = message;
  el.hidden = false;
  el.classList.toggle("feedback--error", error);
}

window.botAPI.onNotice(({ message, occupied }) => {
  byId("noticeTitle").textContent = occupied ? "Bot đã có người host" : "Không thể chạy bot";
  byId("noticeText").textContent = message;
  if (!byId("noticeDialog").open) byId("noticeDialog").showModal();
});

function fillConfig(config) {
  byId("tokenInput").value = "";
  byId("tokenInput").required = !config.tokenConfigured;
  byId("tokenInput").placeholder = config.tokenConfigured ? "Đã có token — để trống để giữ nguyên" : "Dán token của bot";
  byId("tokenHint").textContent = config.tokenConfigured ? "Token hiện tại được giữ kín. Chỉ nhập nếu muốn thay đổi." : "Chưa có token. Hãy nhập token để sử dụng bot.";
  byId("clientInput").value = config.CLIENT_ID;
  byId("guildInput").value = config.DEV_GUILD_ID;
}

byId("settingsBtn").addEventListener("click", async () => {
  const result = await window.botAPI.getConfig();
  if (!result.ok) return showFeedback(result.error, true);
  fillConfig(result.config);
  byId("configFeedback").textContent = "";
  settingsDialog.showModal();
});
byId("cancelSettingsBtn").addEventListener("click", () => settingsDialog.close());
settingsDialog.addEventListener("close", () => { byId("tokenInput").value = ""; });
byId("settingsForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  byId("saveConfigBtn").disabled = true;
  try {
    const result = await window.botAPI.saveConfig({
      DISCORD_TOKEN: byId("tokenInput").value,
      CLIENT_ID: byId("clientInput").value, DEV_GUILD_ID: byId("guildInput").value,
    });
    byId("configFeedback").textContent = result.ok ? "Đã lưu cấu hình. Bấm Bật bot để sử dụng." : result.error;
    if (result.ok) fillConfig(result.config);
  } catch (error) { byId("configFeedback").textContent = error.message; }
  finally { applyStatus(await window.botAPI.getStatus()); }
});
byId("resetConfigBtn").addEventListener("click", async () => {
  const result = await window.botAPI.resetConfig();
  byId("configFeedback").textContent = result.ok ? "Đã dùng lại cấu hình mặc định của bản app này." : result.error;
  if (result.ok) fillConfig(result.config);
});

function updateWordCount() {
  byId("wordCount").textContent = `${wordRows.children.length} từ${wordsDirty ? " • Chưa lưu" : ""}`;
}
function markWordsDirty() { wordsDirty = true; updateWordCount(); }
function addWord(key = "", value = "") {
  const row = document.createElement("tr");
  for (const [label, text, limit] of [["Từ viết tắt", key, 60], ["Bot sẽ đọc", value, 300]]) {
    const cell = document.createElement("td");
    const input = document.createElement("input");
    input.value = text;
    input.maxLength = limit;
    input.setAttribute("aria-label", label);
    input.addEventListener("input", markWordsDirty);
    cell.append(input);
    row.append(cell);
  }
  const cell = document.createElement("td");
  const remove = document.createElement("button");
  remove.textContent = "Xóa";
  remove.className = "btn btn--ghost";
  remove.addEventListener("click", () => { row.remove(); markWordsDirty(); });
  cell.append(remove);
  row.append(cell);
  wordRows.append(row);
  updateWordCount();
  return row;
}
function fillWords(values) {
  wordRows.replaceChildren();
  for (const [key, value] of Object.entries(values)) addWord(key, value);
  wordsLoaded = true;
  wordsDirty = false;
  updateWordCount();
}
async function selectTab(words) {
  byId("logPanel").hidden = words;
  byId("wordsPanel").hidden = !words;
  for (const [id, active] of [["logTab", !words], ["wordsTab", words]]) {
    byId(id).classList.toggle("tab--active", active);
    byId(id).setAttribute("aria-pressed", String(active));
  }
  if (words && !wordsLoaded) {
    const result = await window.botAPI.getAbbreviations();
    if (result.ok) fillWords(result.values);
    else showFeedback(result.error, true);
  }
}
byId("logTab").addEventListener("click", () => void selectTab(false));
byId("wordsTab").addEventListener("click", () => void selectTab(true));
byId("addWordBtn").addEventListener("click", () => {
  const row = addWord();
  markWordsDirty();
  row.querySelector("input").focus();
});
byId("defaultWordsBtn").addEventListener("click", async () => {
  const result = await window.botAPI.defaultAbbreviations();
  if (!result.ok) return showFeedback(result.error, true);
  fillWords(result.values);
  markWordsDirty();
  showFeedback("Đã nạp danh sách mặc định. Bấm Lưu từ viết tắt để áp dụng.");
});
byId("saveWordsBtn").addEventListener("click", async () => {
  const values = Object.create(null);
  for (const row of wordRows.children) {
    const [keyInput, valueInput] = row.querySelectorAll("input");
    const key = keyInput.value.trim().normalize("NFC").toLocaleLowerCase("vi");
    if (!key || !valueInput.value.trim()) return showFeedback("Hãy điền đủ từ viết tắt và cách đọc, hoặc xóa dòng trống.", true);
    if (Object.hasOwn(values, key)) return showFeedback(`Từ “${key}” bị trùng.`, true);
    values[key] = valueInput.value.trim();
  }
  byId("saveWordsBtn").disabled = true;
  try {
    const result = await window.botAPI.saveAbbreviations(values);
    if (result.ok) { fillWords(result.values); showFeedback("Đã lưu. Áp dụng cho tin nhắn tiếp theo khi máy bạn host bot."); }
    else showFeedback(result.error, true);
  } finally { byId("saveWordsBtn").disabled = false; }
});

(async () => {
  const [state, settings] = await Promise.all([
    window.botAPI.getStatus(),
    window.botAPI.getSettings(),
  ]);
  applyStatus(state);
  autoStart.checked = settings.autoStart;
})();
