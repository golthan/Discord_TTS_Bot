const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Collection, ChannelType, PermissionFlagsBits } = require("discord.js");
const { HostLease, HostBusyError, findLockChannel } = require("../dist/utils/hostLease");
const BOT_ID = "123456789012345678";
const PREFIX = "discord-tts-host:v1:";

function fakeChannel() {
  const messages = new Map();
  let sequence = 1000n;
  const channel = {
    messages: { fetch: async ({ before, limit }) => new Collection([...messages.values()]
      .filter((m) => !before || BigInt(m.id) < BigInt(before))
      .sort((a, b) => BigInt(a.id) > BigInt(b.id) ? -1 : 1)
      .slice(0, limit).map((m) => [m.id, m])) },
    send: async ({ content }) => {
      const message = {
        id: String(sequence++), content, author: { id: BOT_ID }, createdTimestamp: Date.now(), editedTimestamp: null,
        edit: async (content) => { message.content = content; message.editedTimestamp = Date.now(); return message; },
        delete: async () => { messages.delete(message.id); },
      };
      messages.set(message.id, message);
      return message;
    },
  };
  return { channel, messages };
}

test("simultaneous machines elect one host; loser cannot delete winner's lease", async (t) => {
  const { channel, messages } = fakeChannel();
  const leases = [new HostLease(channel, BOT_ID), new HostLease(channel, BOT_ID), new HostLease(channel, BOT_ID)];
  t.after(async () => { for (const lease of leases) await lease.release(); });
  const result = await Promise.allSettled(leases.map((lease) => lease.acquire(assert.fail)));
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(result.filter((r) => r.status === "rejected" && r.reason instanceof HostBusyError).length, 2);
  assert.equal(leases.filter((lease) => lease.active).length, 1);
  assert.equal(messages.size, 1);
  await assert.rejects(new HostLease(channel, BOT_ID).acquire(assert.fail), HostBusyError);
  await leases.find((lease) => lease.active).release();
  assert.equal(messages.size, 0);
});

test("expired crash lock can be taken over; fresh lease blocks takeover", async (t) => {
  const { channel, messages } = fakeChannel();
  const stale = await channel.send({ content: PREFIX + JSON.stringify({ instance: "old", state: "active", revision: "old" }) });
  stale.createdTimestamp -= 61_000;
  const lease = new HostLease(channel, BOT_ID);
  t.after(() => lease.release());
  await lease.acquire(assert.fail);
  assert.equal(lease.active, true);
  assert.equal(messages.has(stale.id), false);
  await assert.rejects(new HostLease(channel, BOT_ID).acquire(assert.fail), HostBusyError);
});

test("unreadable lock channel fails closed", async () => {
  let sent = false;
  const lease = new HostLease({ messages: { fetch: async () => { throw new Error("Missing access"); } },
    send: async () => { sent = true; } }, BOT_ID);
  await assert.rejects(lease.acquire(assert.fail), /Missing access/);
  assert.equal(sent, false);
  assert.equal(lease.active, false);
});

test("suspended host cannot handle messages after its local safety deadline", async (t) => {
  const { channel } = fakeChannel();
  let monotonic = 0;
  const lease = new HostLease(channel, BOT_ID, Date.now, () => monotonic);
  t.after(() => lease.release());
  await lease.acquire(assert.fail);
  assert.equal(lease.active, true);
  monotonic = 35_001;
  assert.equal(lease.active, false);
});

test("heartbeat renews the lease and loss of the lock stops the host", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const { channel, messages } = fakeChannel();
  const lease = new HostLease(channel, BOT_ID, Date.now, Date.now);
  t.after(() => lease.release());
  let lost = null;
  const starting = lease.acquire((error) => { lost = error; });
  await turn();
  t.mock.timers.tick(2000);
  await starting;
  const initial = [...messages.values()][0];
  t.mock.timers.tick(10_000);
  await turn();
  assert.ok([...messages.values()][0].createdTimestamp > initial.createdTimestamp);
  assert.equal(messages.has(initial.id), false);
  assert.equal(messages.size, 1);
  assert.equal(lease.active, true);
  await assert.rejects(new HostLease(channel, BOT_ID, Date.now, Date.now).acquire(assert.fail), HostBusyError);
  messages.clear();
  t.mock.timers.tick(10_000);
  await turn();
  assert.match(lost.message, /Khóa host/);
  assert.equal(lease.active, false);
});

test("host discovery uses an existing text channel without Manage Channels or changing TTS rooms", async () => {
  const voice = { id: "11", type: ChannelType.GuildVoice, name: "tts-room voice" };
  const text = (id, allowed) => ({ id, type: ChannelType.GuildText, name: "chat", permissionsFor: () => ({
    has: (required) => { assert(!required.includes(PermissionFlagsBits.ManageChannels)); return allowed; },
  }) });
  const old = text("20", true);
  const guild = { id: "100", name: "WTRFMF",
    channels: { fetch: async () => new Collection([["30", text("30", true)], ["10", text("10", false)], ["11", voice], ["20", old]]), create: assert.fail },
    members: { fetchMe: async () => ({}) },
  };
  const client = { user: { id: BOT_ID }, guilds: { cache: new Collection([["200", { id: "200", channels: { fetch: assert.fail } }], ["100", guild]]) } };
  assert.equal(await findLockChannel(client), old);
  assert.equal(voice.name, "tts-room voice");
});

test("missing chat permissions reports existing-channel access without requesting channel creation", async () => {
  const guild = { id: "100", name: "WTRFMF", channels: { fetch: async () => new Collection(), create: assert.fail },
    members: { fetchMe: async () => ({}) } };
  await assert.rejects(findLockChannel({ user: { id: BOT_ID }, guilds: { cache: new Collection([[guild.id, guild]]) } }),
    (error) => /kênh chat có sẵn/.test(error.message) && !/Manage Channels|tạo kênh/.test(error.message));
});

test("existing chat history older than a minute does not block host startup", async (t) => {
  const { channel, messages } = fakeChannel();
  for (let i = 0; i < 2500; i++) {
    const message = await channel.send({ content: "Old chat message" });
    message.author = { id: "another-user" };
    message.createdTimestamp -= 24 * 60 * 60 * 1000;
  }
  const originalFetch = channel.messages.fetch;
  let pages = 0;
  channel.messages.fetch = (options) => { pages++; return originalFetch(options); };
  const lease = new HostLease(channel, BOT_ID);
  t.after(() => lease.release());
  await lease.acquire(assert.fail);
  assert.equal(lease.active, true);
  assert.equal(pages, 2);
  assert.equal(messages.size, 2501);
});
