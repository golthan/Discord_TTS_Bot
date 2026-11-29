const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { disconnectVoiceForShutdown } = require("../dist/utils/shutdownVoice");

test("shutdown sends leave immediately and waits for Discord acknowledgement before completion", async () => {
  const client = new EventEmitter();
  client.user = { id: "bot" };
  const packets = [];
  client.guilds = { cache: new Map([["guild", { shard: { send: (p) => packets.push(p) } }]]) };
  let left = false, completed = false;
  const promise = disconnectVoiceForShutdown(client, new Map([["guild", { connection: {}, channelId: "voice" }]]),
    () => { left = true; }, "test").then(() => { completed = true; });
  assert.equal(left, true);
  assert.equal(completed, false);
  assert.equal(packets[0].d.channel_id, null);
  client.emit("voiceStateUpdate", {}, { id: "bot", channelId: null, guild: { id: "guild" } });
  await promise;
  assert.equal(completed, true);
  assert.equal(client.listenerCount("voiceStateUpdate"), 0);
});

test("rejected second host never sends leave for another host's voice session", async () => {
  const client = new EventEmitter();
  client.user = { id: "bot" };
  client.guilds = { cache: new Map([["guild", { shard: { send: assert.fail } }]]) };
  await disconnectVoiceForShutdown(client, new Map(), assert.fail, "host-busy");
  assert.equal(client.listenerCount("voiceStateUpdate"), 0);
});
