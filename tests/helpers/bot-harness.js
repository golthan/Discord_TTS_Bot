const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { EventEmitter } = require("node:events");

function load(relative, mocks, cwd) {
  const file = path.resolve(__dirname, "..", "..", "dist", relative);
  const fallback = createRequire(file);
  const module = { exports: {} };
  new Function("require", "module", "exports", "process", fs.readFileSync(file, "utf8"))(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] : fallback(name),
    module, module.exports, { ...process, cwd: () => cwd },
  );
  return module.exports;
}

function harness(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "tts-room-test-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const joins = [], spoken = [];
  let ready = async (connection) => { connection.state = { status: "ready" }; return connection; };
  const voice = {
    VoiceConnectionStatus: { Ready: "ready", Disconnected: "disconnected", Destroyed: "destroyed" },
    createAudioPlayer: () => Object.assign(new EventEmitter(), { stop: () => true }),
    joinVoiceChannel: (options) => {
      const connection = Object.assign(new EventEmitter(), {
        state: { status: "connecting" }, joinConfig: options, destroyed: false, subscribe() {},
        destroy() { if (!this.destroyed) { this.destroyed = true; this.state = { status: "destroyed" }; this.emit("stateChange", {}, this.state); } },
      });
      joins.push(connection);
      return connection;
    },
    entersState: (connection) => ready(connection),
  };
  const storage = load("storage/guildSettings.js", {}, cwd);
  const states = load("state.js", { "@discordjs/voice": voice, "./storage/guildSettings": storage }, cwd);
  const connection = load("voice/connection.js", { "@discordjs/voice": voice, "../state": states }, cwd);
  let speak = async (_guildId, text) => { spoken.push(text); };
  const queue = load("voice/queue.js", {
    "../state": states, "./connection": connection, "../tts/speak": { speakTTS: (...args) => speak(...args) },
  }, cwd);
  let mentions = async (text) => text;
  const config = { TOKEN: "fake-token", USER_COOLDOWN: 0, MAX_GLOBAL_QUEUE: 200, MAX_QUEUE: 30, MAX_INPUT_LEN: 350 };
  const helpers = load("commands/helpers.js", {
    "../config": config, "../state": states, "../storage/guildSettings": storage,
    "../tts/sanitize": { replaceUserMentions: (...args) => mentions(...args), sanitizeForTTS: (text) => text },
    "../utils/antiSpam": { isGuildFlood: () => false, isDuplicateSpam: () => false },
    "../voice/queue": queue, "../voice/connection": connection,
  }, cwd);
  const commandMocks = { "../config": config, "../state": states, "../storage/guildSettings": storage,
    "../voice/connection": connection, "./helpers": helpers };
  const slash = load("commands/slashCommands.js", commandMocks, cwd);
  const prefix = load("commands/ttsCommands.js", commandMocks, cwd);
  const channels = new Map();
  const guild = { id: "guild-1", name: "Test server", voiceAdapterCreator() {}, voiceStates: { cache: new Map() },
    channels: { cache: channels, fetch: async (id) => channels.get(id) ?? null } };
  const channel = (id) => {
    const room = { id, name: id, guild, joinable: true, isVoiceBased: () => true };
    channels.set(id, room);
    return room;
  };
  const member = (room) => ({ guild, voice: { channel: room, channelId: room?.id ?? null } });
  const message = (room, textId, content = "hello") => {
    const replies = [];
    return { guild, guildId: guild.id, member: member(room), author: { id: "user", username: "User", bot: false },
      channelId: textId, channel: { id: textId }, content, attachments: new Map(), stickers: new Map(), replies,
      reply: async (value) => { replies.push(value); }, react: async () => {} };
  };
  const interaction = (room, textId, commandName = "tts") => {
    const replies = [];
    return { guild, guildId: guild.id, member: member(room), user: { id: "user" }, commandName,
      channelId: textId, channel: { id: textId }, options: { getString: () => "hello" }, replies,
      reply: async (value) => { replies.push(value); }, editReply: async (value) => { replies.push(value); },
      deferReply: async () => {}, followUp: async () => {} };
  };
  return { cwd, voice, storage, states, connection, queue, helpers, prefix, slash, joins, spoken,
    guild, channel, member, message, interaction, client: { guilds: { cache: new Map([[guild.id, guild]]) } },
    setReady: (value) => { ready = value; }, setSpeak: (value) => { speak = value; }, setMentions: (value) => { mentions = value; } };
}

module.exports = { harness, load };
