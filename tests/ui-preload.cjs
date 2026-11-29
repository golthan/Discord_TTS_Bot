const { contextBridge } = require("electron");
let notice;
let words = { mn: "mọi người", ko: "không" };
contextBridge.exposeInMainWorld("botAPI", {
  start: async () => ({ ok: false }), stop: async () => ({ ok: true }),
  getStatus: async () => "stopped", getSettings: async () => ({ autoStart: false }),
  setAutoStart: async () => ({ ok: true }), openDataFolder: async () => {},
  getConfig: async () => ({ ok: true, config: { tokenConfigured: true, CLIENT_ID: "123456789012345678", DEV_GUILD_ID: "234567890123456789" } }),
  saveConfig: async (input) => ({ ok: true, config: { ...input, tokenConfigured: true } }),
  resetConfig: async () => ({ ok: false, error: "Không có mặc định" }),
  getAbbreviations: async () => ({ ok: true, values: words }),
  defaultAbbreviations: async () => ({ ok: true, values: { mn: "mọi người" } }),
  saveAbbreviations: async (input) => { words = input; return { ok: true, values: words }; },
  onLog() {}, onStatus() {}, onNotice: (callback) => { notice = callback; },
  simulateOccupied: () => notice({ occupied: true, message: "Bot đã được host bởi người khác." }),
});
