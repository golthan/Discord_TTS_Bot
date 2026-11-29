const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");
const discord = require("discord.js");

function startup({ busy = false, restore = async () => {} } = {}) {
  const calls = [];
  const client = Object.assign(new EventEmitter(), { user: { id: "app-id", tag: "Test Bot" },
    guilds: { cache: new Map() }, login: async () => {}, destroy: async () => {} });
  const fakeProcess = Object.assign(new EventEmitter(), { connected: true,
    send: (message, callback) => { calls.push(message.type); callback?.(); },
    exit: (code) => calls.push(`exit:${code}`) });
  class HostBusyError extends Error {}
  class HostLease {
    active = false;
    async acquire() { calls.push("acquire"); if (busy) throw new HostBusyError("busy"); this.active = true; }
    async release() { this.active = false; }
  }
  const mocks = {
    "./utils/watchdog": {}, "discord.js": { ...discord, Client: function () { return client; } },
    "./config": { TOKEN: "fake-token", CLIENT_ID: "app-id" },
    "./commands/ttsCommands": { handleTTSCommands() {} },
    "./commands/slashCommands": { handleSlashCommand() {}, registerSlashCommands: async () => calls.push("register") },
    "./state": { getAllGuildStates: () => new Map() }, "./utils/voiceUtils": { isAbortErr: () => false },
    "./tts/abbreviations": { reloadAbbreviations() {} },
    "./utils/hostLease": { HostLease, HostBusyError, trackDiscordClock() {}, findLockChannel: async () => ({}) },
    "./voice/connection": { leaveVoice() {}, stopVoiceConnections() {},
      restoreSavedVoiceRooms: async (_client, allowed) => {
        assert(allowed()); calls.push("restore"); await restore(); calls.push("restored");
      } },
    "./utils/shutdownVoice": { disconnectVoiceForShutdown: async () => {} },
  };
  const file = path.resolve(__dirname, "..", "dist", "index.js");
  const requireReal = createRequire(file);
  const timer = () => ({ unref() {} });
  new Function("require", "module", "exports", "process", "setTimeout", "setInterval", fs.readFileSync(file, "utf8"))(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] : requireReal(name),
    { exports: {} }, {}, fakeProcess, timer, timer,
  );
  return { calls, ready: () => client.listeners(discord.Events.ClientReady)[0](client) };
}

test("real startup entry point restores saved voice only after acquiring the host lease and before reporting ready", async () => {
  let finishRestore;
  const gate = new Promise((resolve) => { finishRestore = resolve; });
  const bot = startup({ restore: () => gate });
  const running = bot.ready();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(bot.calls, ["acquire", "restore"]);
  finishRestore(); await running;
  assert.deepEqual(bot.calls, ["acquire", "restore", "restored", "bot:ready", "register"]);
});

test("a rejected second host never restores voice or reports ready", async () => {
  const bot = startup({ busy: true });
  await bot.ready();
  assert(!bot.calls.includes("restore"));
  assert(!bot.calls.includes("bot:ready"));
  assert(bot.calls.includes("bot:occupied"));
});
