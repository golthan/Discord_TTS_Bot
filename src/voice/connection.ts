import { entersState, joinVoiceChannel, VoiceConnectionStatus } from "@discordjs/voice";
import type { Client, Guild, GuildMember, VoiceBasedChannel } from "discord.js";
import { clearStateQueue, getState, touchState } from "../state";
import { sleep } from "../utils/sleep";
import { isAbortErr } from "../utils/voiceUtils";

let stopping = false;
export function stopVoiceConnections(): void { stopping = true; }
export function voiceConnectionsStopping(): boolean { return stopping; }

function attachConnectionListeners(guild: Guild): void {
  const state = getState(guild.id);
  const connection = state.connection;
  if (!connection || state.connectionListenersAttached) return;
  state.connectionListenersAttached = true;
  connection.on("stateChange", (_, next) => {
    if (state.connection !== connection) return;
    touchState(guild.id);
    if (next.status === VoiceConnectionStatus.Ready) {
      state.reconnectAttempts = 0;
      return;
    }
    if (next.status !== VoiceConnectionStatus.Disconnected &&
        next.status !== VoiceConnectionStatus.Destroyed) return;
    const channelId = connection.joinConfig.channelId ?? state.channelId;
    const token = state.playToken;
    state.connection = null;
    state.connectionListenersAttached = false;
    try { connection.destroy(); } catch {}
    if (stopping || !channelId) return;
    console.warn("[Voice][" + guild.name + "] Mất kết nối, đang thử vào lại phòng.");
    void reconnectVoice(guild, channelId, token).catch((error) => {
      console.warn("[Voice][" + guild.name + "] Không thể kết nối lại:", error);
    });
  });
}

async function reconnectVoice(guild: Guild, channelId: string, token: number): Promise<void> {
  const state = getState(guild.id);
  while (!stopping && state.playToken === token && !state.connection) {
    touchState(guild.id);
    const attempt = state.reconnectAttempts++;
    await sleep(Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
    if (stopping || state.playToken !== token || state.connection) return;
    try {
      const channel = await guild.channels.fetch(channelId);
      if (stopping || state.playToken !== token || state.connection) return;
      if (!channel?.isVoiceBased()) {
        console.warn("[Voice][" + guild.name + "] Phòng đã bị xóa. Dùng /tts-room để chọn lại.");
        return;
      }
      await connectVoiceChannel(channel);
      return;
    } catch (error) {
      if (stopping || state.playToken !== token) return;
      console.warn("[Voice][" + guild.name + "] Thử kết nối lại chưa thành công:", error);
    }
  }
}

async function connectVoiceChannel(
  channel: VoiceBasedChannel,
  allowMove = false,
): Promise<ReturnType<typeof getState>> {
  if (stopping) throw new Error("Bot đang tắt.");
  const state = getState(channel.guild.id);
  touchState(channel.guild.id);
  const currentId = state.connection?.joinConfig.channelId ?? state.channelId;
  if (state.connection?.state.status === VoiceConnectionStatus.Ready && currentId === channel.id) {
    state.channelId = channel.id;
    return state;
  }
  if (channel.joinable === false) throw new Error("Bot không có quyền hoặc không thể vào phòng thoại này.");
  if (currentId && currentId !== channel.id) {
    if (!allowMove) throw new Error("Bot đang ở phòng khác. Dùng /tts-room để chuyển phòng.");
    leaveVoice(channel.guild.id, "switch-room");
  }
  if (state.connection?.state.status === VoiceConnectionStatus.Destroyed) {
    leaveVoice(channel.guild.id, "replace-destroyed");
  }
  const token = state.playToken;
  const connection = state.connection ?? joinVoiceChannel({
    channelId: channel.id, guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator, selfDeaf: true, selfMute: false,
  });
  state.connection = connection;
  state.channelId = channel.id;
  try {
    connection.subscribe(state.player);
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    if (stopping || state.connection !== connection || state.playToken !== token) {
      throw new Error("Yêu cầu kết nối đã bị hủy hoặc phòng thoại đã được thay đổi.");
    }
    state.reconnectAttempts = 0;
    attachConnectionListeners(channel.guild);
    console.log("[Voice][" + channel.guild.name + "] Đã vào " + channel.name + "; không tự rời khi im lặng.");
    return state;
  } catch (error) {
    // Never let a cancelled join destroy a newer room's connection.
    if (state.connection === connection) {
      state.connection = null;
      state.channelId = null;
      state.connectionListenersAttached = false;
      try { connection.destroy(); } catch {}
    }
    if (isAbortErr(error)) {
      const timeout = new Error("Voice connection ready timeout") as Error & { code?: string };
      timeout.code = "VOICE_CONNECT_TIMEOUT";
      throw timeout;
    }
    throw error;
  }
}

export async function ensureVoiceConnection(member: GuildMember): Promise<ReturnType<typeof getState>> {
  const state = getState(member.guild.id);
  const channel = member.voice.channel;
  if (!channel || channel.id !== state.preferredVoiceChannelId) {
    throw new Error("Chỉ được dùng phòng thoại đã chọn bằng /tts-room.");
  }
  return connectVoiceChannel(channel);
}

export async function moveVoiceConnection(member: GuildMember): Promise<ReturnType<typeof getState>> {
  const channel = member.voice.channel;
  if (!channel) throw new Error("Hãy vào phòng thoại muốn chọn trước.");
  return connectVoiceChannel(channel, true);
}

export async function restoreSavedVoiceRooms(client: Client, canConnect: () => boolean): Promise<void> {
  await Promise.all([...client.guilds.cache.values()].map(async (guild) => {
    if (stopping || !canConnect()) return;
    const state = getState(guild.id);
    const channelId = state.preferredVoiceChannelId;
    if (!channelId) {
      console.log("[Voice][" + guild.name + "] Chưa lưu phòng. Chạy /tts-room trong kênh chat cần đọc; bot sẽ không đọc kênh khác.");
      return;
    }
    try {
      const channel = await guild.channels.fetch(channelId);
      if (stopping || !canConnect()) return;
      if (!channel?.isVoiceBased()) {
        console.warn("[Voice][" + guild.name + "] Phòng đã lưu không còn tồn tại. Dùng /tts-room để chọn lại.");
        return;
      }
      await connectVoiceChannel(channel);
    } catch (error) {
      console.warn("[Voice][" + guild.name + "] Không thể tự vào phòng đã lưu; kiểm tra quyền hoặc dùng /tts-room:", error);
    }
  }));
}

export function stopRoomPlayback(guildId: string): void {
  const state = getState(guildId);
  state.playToken++;
  clearStateQueue(state);
  state.playing = false;
  state.processing = false;
  state.recentlyQueuedText.clear();
  try { state.player.stop(true); } catch {}
}

export function leaveVoice(guildId: string, reason = "manual"): void {
  const state = getState(guildId);
  touchState(guildId);
  stopRoomPlayback(guildId);
  state.reconnectAttempts = 0;
  const connection = state.connection;
  state.connection = null;
  state.channelId = null;
  state.textChannelId = null;
  state.connectionListenersAttached = false;
  try { connection?.destroy(); } catch {}
  console.log("[Voice] Left (reason: " + reason + ")");
}
