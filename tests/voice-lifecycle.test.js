const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { EventEmitter } = require("node:events");

function load(relative, mocks, cwd) {
  const file = path.resolve(__dirname, "..", "dist", relative);
  const fallback = createRequire(file);
  const module = { exports: {} };
  const requireMock = (name) => Object.hasOwn(mocks, name) ? mocks[name] : fallback(name);
  new Function("require", "module", "exports", "process", fs.readFileSync(file, "utf8"))(
    requireMock, module, module.exports, { ...process, cwd: () => cwd },
  );
  return module.exports;
}

function harness(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "tts-voice-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const joins = [];
  let waitForReady = async (connection) => {
    connection.state = { status: "ready" };
    return connection;
  };
  const voice = {
    VoiceConnectionStatus: { Ready: "ready", Disconnected: "disconnected", Destroyed: "destroyed" },
    createAudioPlayer: () => Object.assign(new EventEmitter(), { stop: () => true }),
    joinVoiceChannel: (options) => {
      const connection = Object.assign(new EventEmitter(), {
        state: { status: "connecting" }, joinConfig: options, destroyed: false, subscribe() {},
        destroy() {
          if (this.destroyed) return;
          this.destroyed = true;
          this.state = { status: "destroyed" };
          this.emit("stateChange", {}, this.state);
        },
      });
      joins.push(connection);
      return connection;
    },
    entersState: (connection) => waitForReady(connection),
  };
  const storage = load("storage/guildSettings.js", {}, cwd);
  const states = load("state.js", { "@discordjs/voice": voice, "./storage/guildSettings": storage }, cwd);
  const connection = load("voice/connection.js", {
    "@discordjs/voice": voice, "../state": states,
    "../utils/sleep": { sleep: (ms) => new Promise((resolve) => { const timer = setTimeout(resolve, ms); timer.unref(); }) },
  }, cwd);
  let speak = async () => {};
  const queue = load("voice/queue.js", {
    "../state": states, "./connection": connection, "../tts/speak": { speakTTS: (...args) => speak(...args) },
  }, cwd);
  const helpers = load("commands/helpers.js", {
    "../config": { MAX_GLOBAL_QUEUE: 200, MAX_QUEUE: 30, MAX_INPUT_LEN: 350 },
    "../state": states, "../storage/guildSettings": storage,
    "../tts/sanitize": {}, "../utils/antiSpam": {}, "../voice/queue": queue, "../voice/connection": connection,
  }, cwd);
  const channels = new Map();
  const guild = { id: "guild-1", name: "Test server", voiceAdapterCreator() {},
    channels: { fetch: async (id) => channels.get(id) ?? null } };
  const channel = (id) => {
    const result = { id, name: id, guild, joinable: true, isVoiceBased: () => true };
    channels.set(id, result);
    return result;
  };
  const member = (room) => ({ guild, voice: { channel: room } });
  const client = { guilds: { cache: new Map([[guild.id, guild]]) } };
  return { cwd, voice, storage, states, connection, queue, helpers, joins, guild, client, channel, member,
    setReady: (fn) => { waitForReady = fn; }, setSpeak: (fn) => { speak = fn; } };
}

test("startup immediately joins saved room without any message and stays through 24 hours of silence", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const h = harness(t);
  const room = h.channel("saved-room");
  h.storage.saveGuildSetting(h.guild.id, { preferredVoiceChannelId: room.id,
    preferredTextChannelId: "text", lang: "vi", engine: "google" });
  await h.connection.restoreSavedVoiceRooms(h.client, () => true);
  assert.equal(h.joins.length, 1);
  assert.equal(h.joins[0].joinConfig.channelId, room.id);
  h.states.enqueueStateText(h.states.getState(h.guild.id), "A message before going idle", 30);
  await h.queue.processQueue(h.guild.id);
  assert.equal(h.states.getGlobalQueuedCount(), 0);
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  assert.equal(h.joins[0].destroyed, false);
  assert.equal(h.states.getState(h.guild.id).connection, h.joins[0]);
});

test("/tts-room moves immediately and saves the destination on disk for the next start", async (t) => {
  const h = harness(t);
  const first = h.channel("first");
  const second = h.channel("second");
  await h.helpers.setVoiceRoom(h.member(first), "text-first");
  await h.helpers.setVoiceRoom(h.member(second), "text-second");
  assert.equal(h.joins[0].destroyed, true);
  assert.equal(h.joins[1].joinConfig.channelId, second.id);
  const saved = JSON.parse(fs.readFileSync(path.join(h.cwd, "data", "guild-settings.json"), "utf8"));
  assert.equal(saved[h.guild.id].preferredVoiceChannelId, second.id);
  assert.equal(saved[h.guild.id].preferredTextChannelId, "text-second");
  const freshStorage = load("storage/guildSettings.js", {}, h.cwd);
  assert.equal(freshStorage.loadGuildSetting(h.guild.id).preferredVoiceChannelId, second.id);
});

test("a room the bot cannot join preserves the previous connection and saved settings", async (t) => {
  const h = harness(t);
  const first = h.channel("first");
  const denied = h.channel("denied");
  denied.joinable = false;
  await h.helpers.setVoiceRoom(h.member(first), "text-first");
  await assert.rejects(h.helpers.setVoiceRoom(h.member(denied), "text-denied"));
  assert.equal(h.joins[0].destroyed, false);
  assert.equal(h.states.getState(h.guild.id).channelId, first.id);
  assert.equal(h.storage.loadGuildSetting(h.guild.id).preferredVoiceChannelId, first.id);
});

test("ordinary messages cannot move the bot out of its configured room", async (t) => {
  const h = harness(t);
  await h.helpers.setVoiceRoom(h.member(h.channel("first")), "text");
  await assert.rejects(h.connection.ensureVoiceConnection(h.member(h.channel("other"))), /locked/);
  assert.equal(h.joins.length, 1);
  assert.equal(h.joins[0].destroyed, false);
});

test("moving during playback does not let the previous queue clear the new queue", async (t) => {
  const h = harness(t);
  await h.helpers.setVoiceRoom(h.member(h.channel("first")), "text-first");
  const pending = [];
  h.setSpeak(() => new Promise((resolve) => pending.push(resolve)));
  const state = h.states.getState(h.guild.id);
  h.states.enqueueStateText(state, "old", 30);
  const oldQueue = h.queue.processQueue(h.guild.id);
  await h.helpers.setVoiceRoom(h.member(h.channel("second")), "text-second");
  h.states.enqueueStateText(state, "new", 30);
  const newQueue = h.queue.processQueue(h.guild.id);
  pending[0]();
  await oldQueue;
  assert.equal(state.processing, true);
  assert.equal(state.playing, true);
  pending[1]();
  await newQueue;
  assert.equal(state.processing, false);
  assert.equal(h.states.getGlobalQueuedCount(), 0);
});

test("switching room or stopping cancels reconnects to the old room", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const h = harness(t);
  await h.helpers.setVoiceRoom(h.member(h.channel("first")), "text-first");
  h.joins[0].emit("stateChange", {}, { status: "disconnected" });
  await h.helpers.setVoiceRoom(h.member(h.channel("second")), "text-second");
  t.mock.timers.tick(30_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.joins.length, 2);
  assert.equal(h.joins[1].destroyed, false);
  h.joins[1].emit("stateChange", {}, { status: "disconnected" });
  h.connection.stopVoiceConnections();
  h.connection.leaveVoice(h.guild.id, "shutdown");
  t.mock.timers.tick(60_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.joins.length, 2);
});

test("temporary voice disconnect reconnects to the selected room without waiting for chat", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const h = harness(t);
  await h.helpers.setVoiceRoom(h.member(h.channel("saved")), "text");
  h.joins[0].emit("stateChange", {}, { status: "disconnected" });
  t.mock.timers.tick(1000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.joins.length, 2);
  assert.equal(h.joins[1].joinConfig.channelId, "saved");
  assert.equal(h.states.getState(h.guild.id).connection, h.joins[1]);
});

test("stopping during a pending startup join leaves voice and never reopens it", async (t) => {
  const h = harness(t);
  let finishJoin;
  h.setReady((connection) => new Promise((resolve) => { finishJoin = () => resolve(connection); }));
  const joining = h.connection.moveVoiceConnection(h.member(h.channel("pending")));
  h.connection.stopVoiceConnections();
  h.connection.leaveVoice(h.guild.id, "shutdown");
  finishJoin();
  await assert.rejects(joining, /hủy|thay đổi/);
  assert.equal(h.joins[0].destroyed, true);
  assert.equal(h.states.getState(h.guild.id).connection, null);
  assert.equal(h.joins.length, 1);
});

test("startup requires a host lease and tolerates missing or unconfigured saved rooms", async (t) => {
  const h = harness(t);
  await h.connection.restoreSavedVoiceRooms(h.client, () => true);
  assert.equal(h.joins.length, 0);
  h.storage.saveGuildSetting(h.guild.id, { preferredVoiceChannelId: "deleted", preferredTextChannelId: "text", lang: "vi", engine: "google" });
  // A new state map simulates a new process reading the persisted room.
  const fresh = load("state.js", { "@discordjs/voice": h.voice, "./storage/guildSettings": h.storage }, h.cwd);
  const connection = load("voice/connection.js", { "@discordjs/voice": h.voice, "../state": fresh }, h.cwd);
  await connection.restoreSavedVoiceRooms(h.client, () => false);
  await connection.restoreSavedVoiceRooms(h.client, () => true);
  assert.equal(h.joins.length, 0);
});

test("an older pending join cannot destroy the destination of a newer /tts-room", async (t) => {
  const h = harness(t);
  let finishFirst;
  h.setReady((connection) => connection.joinConfig.channelId === "first"
    ? new Promise((resolve) => { finishFirst = () => resolve(connection); })
    : Promise.resolve(connection));
  const first = h.helpers.setVoiceRoom(h.member(h.channel("first")), "text-first");
  await h.helpers.setVoiceRoom(h.member(h.channel("second")), "text-second");
  finishFirst();
  await assert.rejects(first, /hủy|thay đổi/);
  assert.equal(h.joins[1].destroyed, false);
  assert.equal(h.storage.loadGuildSetting(h.guild.id).preferredVoiceChannelId, "second");
});
