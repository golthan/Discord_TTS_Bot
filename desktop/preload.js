const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("botAPI", {
  start: () => ipcRenderer.invoke("bot:start"),
  stop: () => ipcRenderer.invoke("bot:stop"),
  getStatus: () => ipcRenderer.invoke("bot:status"),
  getSettings: () => ipcRenderer.invoke("bot:getSettings"),
  getConfig: () => ipcRenderer.invoke("bot:getConfig"),
  saveConfig: (values) => ipcRenderer.invoke("bot:saveConfig", values),
  resetConfig: () => ipcRenderer.invoke("bot:resetConfig"),
  getAbbreviations: () => ipcRenderer.invoke("bot:getAbbreviations"),
  defaultAbbreviations: () => ipcRenderer.invoke("bot:defaultAbbreviations"),
  saveAbbreviations: (values) => ipcRenderer.invoke("bot:saveAbbreviations", values),
  setAutoStart: (value) => ipcRenderer.invoke("bot:setAutoStart", value),
  openDataFolder: () => ipcRenderer.invoke("bot:openDataFolder"),
  onLog: (callback) => ipcRenderer.on("bot:log", (_event, entry) => callback(entry)),
  onStatus: (callback) => ipcRenderer.on("bot:status", (_event, value) => callback(value)),
  onNotice: (callback) => ipcRenderer.on("bot:notice", (_event, value) => callback(value)),
});
