import "./utils/watchdog";
import { Client, Events, GatewayIntentBits, type Message, Interaction } from "discord.js";
import { TOKEN, CLIENT_ID, DEV_GUILD_ID } from "./config";
import { handleTTSCommands } from "./commands/ttsCommands";
import { handleSlashCommand, registerSlashCommands } from "./commands/slashCommands";
import { getAllGuildStates } from "./state";
import { isAbortErr } from "./utils/voiceUtils";
import { leaveVoice, restoreSavedVoiceRooms, stopVoiceConnections } from "./voice/connection";
import { reloadAbbreviations } from "./tts/abbreviations";
import { findLockChannel, HostBusyError, HostLease, trackDiscordClock } from "./utils/hostLease";
import { disconnectVoiceForShutdown } from "./utils/shutdownVoice";

const USER_COOLDOWN_RETENTION_MS = 30 * 60 * 1000;
const userCooldown = new Map<string, number>();
let shuttingDown = false;
let lease: HostLease | null = null;

function notify(message: object): void {
  if (process.connected) process.send?.(message, () => {});
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});
trackDiscordClock(client);

const userCooldownCleanupTimer = setInterval(
  () => {
    const now = Date.now();
    for (const [userId, lastSeenAt] of userCooldown) {
      if (now - lastSeenAt > USER_COOLDOWN_RETENTION_MS) {
        userCooldown.delete(userId);
      }
    }
  },
  10 * 60 * 1000,
);
userCooldownCleanupTimer.unref();

client.on("messageCreate", async (msg: Message) => {
  if (shuttingDown || !lease?.active) return;
  try {
    if (msg.author.bot) return;
    if (!msg.guild) return;

    await handleTTSCommands(msg, { userCooldown });
  } catch (err) {
    const e = err as Error & { code?: string };

    if (e.code === "VOICE_CONNECT_TIMEOUT") {
      console.warn("Voice connect timeout");
      return;
    }

    if (isAbortErr(err)) {
      console.warn("messageCreate aborted");
      return;
    }

    console.error("messageCreate error:", err);
  }
});

client.on("interactionCreate", async (interaction: Interaction) => {
  if (shuttingDown || !lease?.active) return;
  if (!interaction.isChatInputCommand()) return;

  try {
    await handleSlashCommand(interaction);
  } catch (err) {
    console.error("interactionCreate error:", err);

    const reply = {
      content: "❌ An error occurred while processing the command.",
      ephemeral: true,
    };
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply(reply).catch(() => {});
    } else {
      await interaction.reply(reply).catch(() => {});
    }
  }
});

// ── Ready ─────────────────────────────────────────────────────
client.once(Events.ClientReady, async (c) => {
  try {
    if (c.user.id !== CLIENT_ID) throw new Error("CLIENT_ID không khớp bot của DISCORD_TOKEN.");
    console.log("[startup] Không idle; tự vào phòng đã lưu; chỉ đọc kênh chat được chọn bằng /tts-room.");
    reloadAbbreviations();
    const channel = await findLockChannel(c);
    if (shuttingDown) return;
    lease = new HostLease(channel, c.user.id);
    await lease.acquire((error) => {
      console.error(`[host] ${error.message}`);
      notify({ type: "bot:error", message: error.message });
      void shutdown("host-lock-lost", 1);
    });
    if (shuttingDown || !lease.active) return;
    await restoreSavedVoiceRooms(c, () => !shuttingDown && Boolean(lease?.active));
    if (shuttingDown || !lease.active) return;
    console.log(`Bot ready: ${c.user.tag} (${c.user.id})`);
    notify({ type: "bot:ready" });
    await registerSlashCommands(CLIENT_ID, DEV_GUILD_ID);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[startup] ${message}`);
    notify({ type: error instanceof HostBusyError ? "bot:occupied" : "bot:error", message });
    await shutdown("startup-failed", 1);
  }
});

// ── Shutdown ──────────────────────────────────────────────────
async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`[shutdown] received ${signal}`);
  stopVoiceConnections();
  const forceExit = setTimeout(() => process.exit(exitCode), 6500);
  forceExit.unref();

  try {
    await disconnectVoiceForShutdown(client, getAllGuildStates(), leaveVoice, signal);
    userCooldown.clear();
    await lease?.release();
    await client.destroy();
  } catch (err) {
    console.error("[shutdown] error", err);
  } finally {
    process.exit(exitCode);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

// Windows does not deliver real signals to child processes, so the desktop
// shell asks for a graceful shutdown over the IPC channel instead.
process.on("message", (msg: unknown) => {
  if (msg === "shutdown") void shutdown("ipc");
  if (msg === "reload-abbreviations" && !shuttingDown) {
    try {
      reloadAbbreviations();
      console.log("[tts] Đã cập nhật từ viết tắt cho các tin nhắn tiếp theo.");
    } catch (error) { console.error("[tts] Không thể cập nhật từ viết tắt:", error); }
  }
});
process.on("disconnect", () => void shutdown("parent-disconnected"));

void client.login(TOKEN).catch((error: Error) => {
  console.error(`[login] ${error.message}`);
  notify({ type: "bot:error", message: "Không đăng nhập được Discord. Kiểm tra token, intents và kết nối mạng." });
  void shutdown("login-failed", 1);
});
