const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createRequire } = require("node:module");
const { readEnvFile } = require("../desktop/config-store");

test("desktop retains default token, persists overrides and prevents edits while host starts", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tts-desktop-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.resolve(__dirname, "..");
  const main = path.join(root, "desktop", "main.js");
  const defaults = { DISCORD_TOKEN: "secret-default", CLIENT_ID: "123456789012345678", DEV_GUILD_ID: "234567890123456789", MAX_QUEUE: "42" };
  fs.writeFileSync(path.join(dir, ".env"), "MAX_QUEUE=42\n");
  const handlers = new Map();
  const app = new EventEmitter();
  Object.assign(app, { isPackaged: true, getPath: () => path.join(dir, "userData"), getAppPath: () => root,
    requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}), quit() {} });
  const child = new EventEmitter();
  Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), connected: true, send() {}, kill() {} });
  const localRequire = createRequire(main);
  const fakeFS = { ...fs,
    existsSync: (file) => String(file).endsWith("embedded-env.json") || fs.existsSync(file),
    readFileSync: (file, ...args) => String(file).endsWith("embedded-env.json") ? JSON.stringify(defaults) : fs.readFileSync(file, ...args),
  };
  const context = {
    require: (name) => name === "electron" ? { app, ipcMain: { handle: (key, fn) => handlers.set(key, fn) }, shell: {} }
      : name === "fs" ? fakeFS : name === "child_process" ? { fork: () => child } : localRequire(name),
    __dirname: path.dirname(main), process: { ...process, env: {}, execPath: path.join(dir, "Discord_TTS_Bot.exe") },
    setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(main, "utf8"), context, { filename: main });
  const call = (key, value) => handlers.get(key)(null, value);
  const initial = await call("bot:getConfig");
  assert.equal(initial.config.tokenConfigured, true);
  assert.equal(JSON.stringify(initial).includes("secret-default"), false);
  const saved = await call("bot:saveConfig", { DISCORD_TOKEN: "", CLIENT_ID: "345678901234567890", DEV_GUILD_ID: defaults.DEV_GUILD_ID });
  assert.equal(saved.ok, true);
  assert.equal(readEnvFile(path.join(dir, "userData", ".env")).DISCORD_TOKEN, "secret-default");
  assert.equal((await call("bot:getConfig")).config.CLIENT_ID, "345678901234567890");
  await call("bot:resetConfig");
  assert.equal((await call("bot:getConfig")).config.CLIENT_ID, defaults.CLIENT_ID);
  assert.equal((await call("bot:start")).ok, true);
  assert.equal(await call("bot:status"), "starting");
  assert.equal((await call("bot:saveConfig", defaults)).ok, false);
  child.emit("message", { type: "bot:ready" });
  assert.equal(await call("bot:status"), "running");
  child.emit("close", 0);
  assert.equal(await call("bot:status"), "stopped");
});
