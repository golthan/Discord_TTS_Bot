import type { GuildMember, Message } from "discord.js";
import { MAX_GLOBAL_QUEUE, MAX_INPUT_LEN, MAX_QUEUE } from "../config";
import { canEnqueueGlobal, enqueueStateText, getState } from "../state";
import { saveGuildSetting, type GuildSetting } from "../storage/guildSettings";
import { type MentionContext, replaceUserMentions, sanitizeForTTS } from "../tts/sanitize";
import { isDuplicateSpam, isGuildFlood } from "../utils/antiSpam";
import { processQueue } from "../voice/queue";
import { moveVoiceConnection, stopRoomPlayback, voiceConnectionsStopping } from "../voice/connection";
import { roomProblem } from "../voice/roomPolicy";
import { isConnectionReady } from "../utils/voiceUtils";

export type { MentionContext };

export function getTTSRoomProblem(guildId: string, ctx: MentionContext): string | null {
  if (ctx.guild?.id !== guildId) return "Chỉ đọc tin nhắn trong server đã chọn.";
  const member = ctx.member as GuildMember | null;
  const userId = "author" in ctx ? ctx.author.id : ctx.user.id;
  const voiceId = ctx.guild.voiceStates?.cache.get(userId)?.channelId ??
    member?.voice?.channelId ?? member?.voice?.channel?.id ?? null;
  return roomProblem(getState(guildId), ctx.channelId, voiceId);
}

function canEnqueue(guildId: string, ctx: MentionContext): boolean {
  const state = getState(guildId);
  return !voiceConnectionsStopping() && !getTTSRoomProblem(guildId, ctx) &&
    isConnectionReady(state) && state.channelId === state.preferredVoiceChannelId &&
    state.connection?.joinConfig.channelId === state.preferredVoiceChannelId;
}

export async function setVoiceRoom(member: GuildMember, textChannelId: string): Promise<void> {
  const target = member.voice.channel;
  if (!target) throw new Error("Hãy vào phòng thoại muốn chọn trước.");
  const state = await moveVoiceConnection(member);
  if (voiceConnectionsStopping() || state.channelId !== target.id || !isConnectionReady(state)) {
    throw new Error("Yêu cầu chọn phòng đã bị hủy hoặc thay thế.");
  }
  if (state.preferredTextChannelId !== textChannelId || state.preferredVoiceChannelId !== target.id) {
    stopRoomPlayback(member.guild.id);
  }
  state.preferredVoiceChannelId = target.id;
  state.preferredTextChannelId = textChannelId;
  state.textChannelId = textChannelId;
  saveCurrentGuildState(member.guild.id);
}

export function saveCurrentGuildState(guildId: string): void {
  const state = getState(guildId);

  const next: GuildSetting = {
    preferredVoiceChannelId: state.preferredVoiceChannelId,
    preferredTextChannelId: state.preferredTextChannelId,
    lang: state.lang || "vi",
    engine: "google",
  };

  saveGuildSetting(guildId, next);
}

function buildMediaDescription(msg: Message): string {
  const name = msg.member?.displayName ?? msg.author.username;

  let images = 0,
    videos = 0,
    gifs = 0,
    files = 0,
    links = 0;

  for (const att of msg.attachments.values()) {
    const mime = att.contentType ?? "";
    const url = att.url.toLowerCase();
    if (mime.startsWith("image/gif") || /\.gif(\?|$)/.test(url)) gifs++;
    else if (mime.startsWith("image/") || /\.(png|jpe?g|webp|bmp|avif|svg)(\?|$)/.test(url))
      images++;
    else if (mime.startsWith("video/") || /\.(mp4|mov|avi|mkv|webm|gifv)(\?|$)/.test(url)) videos++;
    else files++;
  }

  images += msg.stickers.size;

  const urlRegex = /https?:\/\/[^\s<>]+/gi;
  for (const url of msg.content.matchAll(urlRegex)) {
    const u = url[0].toLowerCase();
    if (/\.(gif)(\?|#|$)/.test(u) || /\b(tenor|giphy)\.com\b/.test(u)) gifs++;
    else if (/\.(png|jpe?g|webp|bmp|avif)(\?|#|$)/.test(u)) images++;
    else if (/\.(mp4|mov|avi|mkv|webm|gifv)(\?|#|$)/.test(u)) videos++;
    else links++;
  }

  const fmt = (n: number, word: string) => (n === 1 ? `1 ${word}` : `${n} ${word}`);
  const parts: string[] = [];

  if (gifs > 0) parts.push(fmt(gifs, "gif"));
  if (images > 0) parts.push(fmt(images, "ảnh"));
  if (videos > 0) parts.push(fmt(videos, "video"));
  if (files > 0) parts.push(fmt(files, "file"));
  if (links > 0) parts.push(fmt(links, "link"));

  if (parts.length === 0) return "";

  return `${name} đã gửi ${parts.join(", ")}`;
}

export async function enqueueText(
  guildId: string,
  rawText: string,
  ctx: MentionContext,
): Promise<boolean> {
  if (!canEnqueue(guildId, ctx)) return false;
  const state = getState(guildId);
  const token = state.playToken;

  if (isGuildFlood(guildId)) return false;
  if (!canEnqueueGlobal(MAX_GLOBAL_QUEUE)) return false;

  let text = await replaceUserMentions(rawText, ctx);
  if (state.playToken !== token || !canEnqueue(guildId, ctx)) return false;

  if (!("commandName" in ctx)) {
    const msg = ctx as Message;
    const mediaDesc = buildMediaDescription(msg);

    if (mediaDesc) {
      const combined = text.trim() ? `${text}, ${mediaDesc}` : mediaDesc;
      text = sanitizeForTTS(combined, state.lang);
    } else {
      text = sanitizeForTTS(text, state.lang);
    }
  } else {
    text = sanitizeForTTS(text, state.lang);
  }

  if (!text) return false;
  if (isDuplicateSpam(guildId, text)) return false;

  const userId = "author" in ctx ? ctx.author.id : ctx.user.id;
  if (state.recentlyQueuedText.get(userId) === text) return false;

  if (text.length > MAX_INPUT_LEN) text = text.slice(0, MAX_INPUT_LEN);

  enqueueStateText(state, text, MAX_QUEUE);
  state.recentlyQueuedText.set(userId, text);

  state.textChannelId = state.preferredTextChannelId;

  if (!state.processing) {
    void processQueue(guildId).catch((err) => {
      console.error(`[Queue] processQueue error in guild ${guildId}:`, err);
    });
  }

  return true;
}
