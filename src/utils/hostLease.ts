import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  ChannelType, MessageFlags, PermissionFlagsBits, RESTEvents, type Client, type Message, type TextChannel,
} from "discord.js";
import { sleep } from "./sleep";

const PREFIX = "discord-tts-host:v1:";
const TTL_MS = 60_000;
const HEARTBEAT_MS = 10_000;
const SAFETY_MS = 35_000;

type Claim = { instance: string; state: "waiting" | "active"; revision: string };
let serverEpoch = Date.now();
let observedAt = performance.now();
const discordNow = () => serverEpoch + performance.now() - observedAt;

export function trackDiscordClock(client: Client): void {
  client.rest.on(RESTEvents.Response, (_request, response) => {
    const date = response.headers.get("date");
    if (date && Number.isFinite(Date.parse(date))) {
      serverEpoch = Date.parse(date);
      observedAt = performance.now();
    }
  });
}

function claimOf(message: Message, botId: string): Claim | null {
  if (message.author.id !== botId) return null;
  const index = message.content.indexOf(PREFIX);
  if (index < 0) return null;
  try {
    const value = JSON.parse(message.content.slice(index + PREFIX.length).replace(/\|\|$/, "")) as Claim;
    return typeof value.instance === "string" && typeof value.revision === "string" &&
      (value.state === "waiting" || value.state === "active") ? value : null;
  } catch { return null; }
}

export class HostBusyError extends Error {
  constructor() {
    super("Bot đã được host bởi người khác. Hãy chờ người đó tắt bot trước khi bật trên máy này.");
  }
}

// All hosts choose the same existing text channel using Discord IDs and shared
// permissions, never local /tts-room settings (which may differ by machine).
// This does not create channels or change the selected voice/text TTS room.
export async function findLockChannel(client: Client<true>): Promise<TextChannel> {
  const guild = [...client.guilds.cache.values()].sort((a, b) =>
    BigInt(a.id) < BigInt(b.id) ? -1 : 1)[0];
  if (!guild) throw new Error("Bot chưa được thêm vào server Discord nào.");
  const me = await guild.members.fetchMe();
  const permissions = [
    PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
  ];
  const channels = [...(await guild.channels.fetch()).values()]
    .filter((c): c is TextChannel => c?.type === ChannelType.GuildText &&
      Boolean(c.permissionsFor(me)?.has(permissions)))
    .sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1);
  const channel = channels[0];
  if (!channel) throw new Error(`Bot cần View Channel, Send Messages, Read Message History trong một kênh chat có sẵn của server “${guild.name}”.`);
  console.log(`[host] Dùng kênh chat có sẵn để kiểm tra host: ${guild.name}/#${channel.name}. Phòng thoại vẫn theo /tts-room.`);
  return channel;
}

export class HostLease {
  private message: Message | null = null;
  private instance = randomUUID();
  private heartbeat: NodeJS.Timeout | null = null;
  private deadline: NodeJS.Timeout | null = null;
  private stopped = false;
  private held = false;
  private validUntil = 0;

  constructor(private channel: TextChannel, private botId: string,
    private now: () => number = discordNow,
    private monotonic: () => number = () => performance.now()) {}

  private content(state: Claim["state"]): string {
    return "🔊 Discord TTS Bot: thông báo giữ phiên host, tự xóa khi tắt bot.\n||" + PREFIX +
      JSON.stringify({ instance: this.instance, state, revision: randomUUID() }) + "||";
  }

  private async liveClaims(): Promise<Array<{ message: Message; claim: Claim }>> {
    const result: Array<{ message: Message; claim: Claim }> = [];
    let before: string | undefined;
    // Renewal posts a fresh message then deletes the old one. This keeps the
    // lease discoverable in busy shared chats without scanning their full history.
    for (let page = 0; page < 20; page++) {
      const messages = await this.channel.messages.fetch({ limit: 100, before, cache: false });
      for (const message of messages.values()) {
        const claim = claimOf(message, this.botId);
        if (claim && this.now() - message.createdTimestamp < TTL_MS) {
          result.push({ message, claim });
        } else if (claim && message.id !== this.message?.id) {
          // Only the bot's own expired lease messages are removed.
          await message.delete().catch(() => {});
        }
      }
      if (messages.size < 100) return result;
      if (this.now() - messages.last()!.createdTimestamp >= TTL_MS) return result;
      before = messages.last()!.id;
    }
    throw new Error("Kênh chat có quá nhiều tin nhắn mới để kiểm tra host an toàn. Hãy thử lại sau.");
  }

  async acquire(onLost: (error: Error) => void): Promise<void> {
    const existing = await this.liveClaims();
    if (this.stopped) return;
    if (existing.length) throw new HostBusyError();
    this.message = await this.channel.send({ content: this.content("waiting"), allowedMentions: { parse: [] }, flags: MessageFlags.SuppressNotifications });
    if (this.stopped) { await this.release(); return; }
    try {
      await sleep(2000);
      if (this.stopped) return;
      const claims = await this.liveClaims();
      const ours = claims.find((c) => c.message.id === this.message?.id);
      if (!ours || claims.some((c) => c.message.id !== ours.message.id &&
        (c.claim.state === "active" || BigInt(c.message.id) < BigInt(ours.message.id)))) {
        throw new HostBusyError();
      }
      const requestAt = this.monotonic();
      this.message = await this.message!.edit(this.content("active"));
      if (this.stopped) return;
      if (this.monotonic() - requestAt >= SAFETY_MS) throw new Error("Kết nối Discord quá chậm để xác nhận máy host.");
      this.held = true;
      this.armDeadline(onLost, requestAt);
      this.scheduleHeartbeat(onLost);
    } catch (error) {
      await this.release();
      throw error;
    }
  }

  private armDeadline(onLost: (error: Error) => void, requestAt: number): void {
    if (this.deadline) clearTimeout(this.deadline);
    this.validUntil = requestAt + SAFETY_MS;
    this.deadline = setTimeout(() => this.lose(new Error("Không thể gia hạn khóa host. Bot dừng để tránh chạy trùng."), onLost),
      Math.max(1, SAFETY_MS - (this.monotonic() - requestAt)));
  }

  private lose(error: Error, onLost: (error: Error) => void): void {
    if (this.stopped) return;
    this.stopped = true;
    this.held = false;
    if (this.heartbeat) clearTimeout(this.heartbeat);
    if (this.deadline) clearTimeout(this.deadline);
    onLost(error);
  }

  private scheduleHeartbeat(onLost: (error: Error) => void): void {
    this.heartbeat = setTimeout(() => void (async () => {
      try {
        const claims = await this.liveClaims();
        if (this.stopped) return;
        if (!this.active) throw new Error("Khóa host đã hết hạn; cần bật lại bot.");
        if (!claims.some((c) => c.claim.instance === this.instance) || claims.some((c) =>
          c.claim.state === "active" && c.claim.instance !== this.instance)) {
          throw new Error("Khóa host đã bị thay đổi. Bot dừng để tránh đọc lặp.");
        }
        const requestAt = this.monotonic();
        const previous = this.message;
        const renewed = await this.channel.send({ content: this.content("active"), allowedMentions: { parse: [] }, flags: MessageFlags.SuppressNotifications });
        if (this.stopped) { await renewed.delete().catch(() => {}); return; }
        this.message = renewed;
        if (this.monotonic() - requestAt >= SAFETY_MS) throw new Error("Gia hạn khóa host quá chậm.");
        this.armDeadline(onLost, requestAt);
        this.scheduleHeartbeat(onLost);
        await previous?.delete().catch(() => {});
      } catch (error) {
        this.lose(error instanceof Error ? error : new Error(String(error)), onLost);
      }
    })(), HEARTBEAT_MS);
  }

  get active(): boolean { return this.held && !this.stopped && this.monotonic() < this.validUntil; }

  async release(): Promise<void> {
    this.stopped = true;
    this.held = false;
    if (this.heartbeat) clearTimeout(this.heartbeat);
    if (this.deadline) clearTimeout(this.deadline);
    const message = this.message;
    this.message = null;
    if (message) await message.delete().catch(() => {});
  }
}
