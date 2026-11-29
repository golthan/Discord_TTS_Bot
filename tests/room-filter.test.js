const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers/bot-harness");
const turn = () => new Promise((resolve) => setImmediate(resolve));

async function configured(t) {
  const h = harness(t);
  h.room = h.channel("selected-voice");
  h.other = h.channel("other-voice");
  await h.helpers.setVoiceRoom(h.member(h.room), "selected-text");
  return h;
}

test("ordinary chat only reads the configured text channel with the author in the selected voice room", async (t) => {
  const h = await configured(t);
  const send = (room, channelId, content) => h.prefix.handleTTSCommands(h.message(room, channelId, content), { userCooldown: new Map() });
  await send(h.room, "other-text", "wrong text");
  await send(h.other, "selected-text", "wrong voice");
  await send(null, "selected-text", "no voice");
  await send(h.room, "selected-text/thread", "thread is not the selected channel");
  await send(h.room, "selected-text", "allowed");
  await turn();
  assert.deepEqual(h.spoken, ["allowed"]);
  assert.equal(h.states.getState(h.guild.id).textChannelId, "selected-text");
});

test("!tts cannot bypass the selected text or voice channel", async (t) => {
  const h = await configured(t);
  for (const message of [h.message(h.room, "other-text", "!tts wrong text"), h.message(h.other, "selected-text", "!tts wrong voice")]) {
    await h.prefix.handleTTSCommands(message, { userCooldown: new Map() });
    assert.equal(message.replies.length, 1);
  }
  assert.deepEqual(h.spoken, []);
  await h.prefix.handleTTSCommands(h.message(h.room, "selected-text", "!tts allowed"), { userCooldown: new Map() });
  await turn();
  assert.deepEqual(h.spoken, ["allowed"]);
});

test("/tts cannot bypass the selected text or voice channel", async (t) => {
  const h = await configured(t);
  for (const interaction of [h.interaction(h.room, "other-text"), h.interaction(h.other, "selected-text")]) {
    await h.slash.handleSlashCommand(interaction);
    assert.equal(interaction.replies.length, 1);
  }
  assert.deepEqual(h.spoken, []);
  await h.slash.handleSlashCommand(h.interaction(h.room, "selected-text"));
  await turn();
  assert.deepEqual(h.spoken, ["hello"]);
});

test("unconfigured bot never joins an arbitrary room or reads any channel through any entry point", async (t) => {
  const h = harness(t), room = h.channel("arbitrary");
  await h.prefix.handleTTSCommands(h.message(room, "text", "hello"), { userCooldown: new Map() });
  await h.prefix.handleTTSCommands(h.message(room, "text", "!tts hello"), { userCooldown: new Map() });
  await h.slash.handleSlashCommand(h.interaction(room, "text"));
  assert.equal(await h.helpers.enqueueText(h.guild.id, "hello", h.message(room, "text")), false);
  assert.deepEqual(h.spoken, []);
  assert.equal(h.joins.length, 0);
});

test("shared enqueue guard rejects wrong guilds and a connection moved outside the configured voice", async (t) => {
  const h = await configured(t);
  const wrongGuild = h.message(h.room, "selected-text");
  wrongGuild.guild = { id: "other-guild" };
  assert.equal(await h.helpers.enqueueText(h.guild.id, "wrong guild", wrongGuild), false);
  h.joins[0].joinConfig.channelId = "other-voice";
  assert.equal(await h.helpers.enqueueText(h.guild.id, "wrong actual room", h.message(h.room, "selected-text")), false);
  assert.deepEqual(h.spoken, []);
});

test("room changes while mentions are loading reject stale text even after switching back", async (t) => {
  const h = await configured(t);
  let finishMentions;
  h.setMentions((text) => new Promise((resolve) => { finishMentions = () => resolve(text); }));
  const pending = h.helpers.enqueueText(h.guild.id, "stale", h.message(h.room, "selected-text"));
  await h.helpers.setVoiceRoom(h.member(h.room), "other-text");
  await h.helpers.setVoiceRoom(h.member(h.room), "selected-text");
  finishMentions();
  assert.equal(await pending, false);
  assert.deepEqual(h.spoken, []);
});

test("changing only the text channel clears the previous channel's queued messages", async (t) => {
  const h = await configured(t);
  let finishSpeech;
  h.setSpeak(async (_guild, text) => { h.spoken.push(text); await new Promise((resolve) => { finishSpeech = resolve; }); });
  assert(await h.helpers.enqueueText(h.guild.id, "current", h.message(h.room, "selected-text")));
  assert(await h.helpers.enqueueText(h.guild.id, "queued old channel", h.message(h.room, "selected-text")));
  await h.helpers.setVoiceRoom(h.member(h.room), "new-text");
  finishSpeech(); await turn();
  assert.deepEqual(h.spoken, ["current"]);
  assert.equal(h.states.getState(h.guild.id).queue.length, 0);
  assert.equal(h.joins[0].destroyed, false);
  assert.equal(await h.helpers.enqueueText(h.guild.id, "old channel", h.message(h.room, "selected-text")), false);
});

test("clearing room configuration stops the queue and disables reading instead of reading all channels", async (t) => {
  const h = await configured(t);
  await h.slash.handleSlashCommand(h.interaction(h.room, "selected-text", "tts-room-clear"));
  assert.equal(await h.helpers.enqueueText(h.guild.id, "hello", h.message(h.room, "selected-text")), false);
  assert.equal(h.states.getState(h.guild.id).preferredTextChannelId, null);
  assert.equal(h.joins[0].destroyed, false);
});
