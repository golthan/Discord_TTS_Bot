const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { harness, load } = require("./helpers/bot-harness");
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("startup joins saved room without chat and keeps voice after a message and 24 hours of silence", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const h = harness(t), room = h.channel("saved");
  h.storage.saveGuildSetting(h.guild.id, { preferredVoiceChannelId: room.id, preferredTextChannelId: "text", lang: "vi", engine: "google" });
  await h.connection.restoreSavedVoiceRooms(h.client, () => true);
  assert.equal(h.joins.length, 1);
  assert.equal(h.joins[0].joinConfig.channelId, room.id);
  assert(await h.helpers.enqueueText(h.guild.id, "hello", h.message(room, "text")));
  await turn();
  assert.deepEqual(h.spoken, ["hello"]);
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  assert.equal(h.joins[0].destroyed, false);
  assert.equal(h.states.getState(h.guild.id).connection, h.joins[0]);
});

test("/tts-room moves immediately, persists on disk and restores in a new process", async (t) => {
  const h = harness(t), first = h.channel("first"), second = h.channel("second");
  await h.slash.handleSlashCommand(h.interaction(first, "text-first", "tts-room"));
  await h.slash.handleSlashCommand(h.interaction(second, "text-second", "tts-room"));
  assert.equal(h.joins[0].destroyed, true);
  assert.equal(h.joins[1].joinConfig.channelId, "second");
  const saved = JSON.parse(fs.readFileSync(path.join(h.cwd, "data", "guild-settings.json"), "utf8"));
  assert.equal(saved[h.guild.id].preferredTextChannelId, "text-second");
  const storage = load("storage/guildSettings.js", {}, h.cwd);
  const states = load("state.js", { "@discordjs/voice": h.voice, "./storage/guildSettings": storage }, h.cwd);
  const connection = load("voice/connection.js", { "@discordjs/voice": h.voice, "../state": states }, h.cwd);
  await connection.restoreSavedVoiceRooms(h.client, () => true);
  assert.equal(h.joins[2].joinConfig.channelId, "second");
});

test("a room the bot cannot join preserves its current room and configuration", async (t) => {
  const h = harness(t), room = h.channel("first"), denied = h.channel("denied");
  await h.helpers.setVoiceRoom(h.member(room), "text");
  denied.joinable = false;
  await assert.rejects(h.helpers.setVoiceRoom(h.member(denied), "other-text"));
  assert.equal(h.joins[0].destroyed, false);
  assert.equal(h.storage.loadGuildSetting(h.guild.id).preferredVoiceChannelId, "first");
});

test("moving during playback does not let the previous queue clear the new queue", async (t) => {
  const h = harness(t), pending = [];
  await h.helpers.setVoiceRoom(h.member(h.channel("first")), "text-first");
  h.setSpeak(() => new Promise((resolve) => pending.push(resolve)));
  const state = h.states.getState(h.guild.id);
  h.states.enqueueStateText(state, "old", 30);
  const oldQueue = h.queue.processQueue(h.guild.id);
  await h.helpers.setVoiceRoom(h.member(h.channel("second")), "text-second");
  h.states.enqueueStateText(state, "new", 30);
  const newQueue = h.queue.processQueue(h.guild.id);
  pending[0](); await oldQueue;
  assert.equal(state.processing, true);
  pending[1](); await newQueue;
  assert.equal(state.processing, false);
  assert.equal(h.states.getGlobalQueuedCount(), 0);
});

test("network disconnect retries the same room; changing rooms or shutdown cancels old retries", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const h = harness(t);
  await h.helpers.setVoiceRoom(h.member(h.channel("first")), "text-first");
  h.joins[0].emit("stateChange", {}, { status: "disconnected" });
  t.mock.timers.tick(1000); await turn();
  assert.equal(h.joins[1].joinConfig.channelId, "first");
  h.joins[1].emit("stateChange", {}, { status: "disconnected" });
  await h.helpers.setVoiceRoom(h.member(h.channel("second")), "text-second");
  t.mock.timers.tick(30_000); await turn();
  assert.equal(h.joins.length, 3);
  h.joins[2].emit("stateChange", {}, { status: "disconnected" });
  h.connection.stopVoiceConnections();
  h.connection.leaveVoice(h.guild.id, "shutdown");
  t.mock.timers.tick(60_000); await turn();
  assert.equal(h.joins.length, 3);
});

test("startup with no saved room, deleted room or no lease never joins an arbitrary room", async (t) => {
  const h = harness(t);
  await h.connection.restoreSavedVoiceRooms(h.client, () => true);
  await h.helpers.setVoiceRoom(h.member(h.channel("saved")), "text");
  h.connection.leaveVoice(h.guild.id);
  h.guild.channels.cache.delete("saved");
  await h.connection.restoreSavedVoiceRooms(h.client, () => true);
  await h.connection.restoreSavedVoiceRooms(h.client, () => false);
  assert.equal(h.joins.length, 1);
});

test("a newer /tts-room wins over an earlier pending join; shutdown never reopens voice", async (t) => {
  const h = harness(t);
  let finishFirst;
  h.setReady((connection) => connection.joinConfig.channelId === "first" ? new Promise((resolve) => {
    finishFirst = () => resolve(connection);
  }) : (connection.state = { status: "ready" }, Promise.resolve(connection)));
  const first = h.helpers.setVoiceRoom(h.member(h.channel("first")), "text-first");
  await h.helpers.setVoiceRoom(h.member(h.channel("second")), "text-second");
  finishFirst(); await assert.rejects(first, /hủy|thay đổi/);
  assert.equal(h.joins[1].destroyed, false);
  assert.equal(h.storage.loadGuildSetting(h.guild.id).preferredVoiceChannelId, "second");
  h.connection.stopVoiceConnections(); h.connection.leaveVoice(h.guild.id, "shutdown");
  await assert.rejects(h.connection.moveVoiceConnection(h.member(h.channel("third"))), /đang tắt/);
  assert.equal(h.joins.length, 2);
});
