import { Events, type Client, type VoiceState } from "discord.js";
import type { BotState } from "../state";

export async function disconnectVoiceForShutdown(
  client: Client,
  states: Map<string, BotState>,
  leave: (guildId: string, reason: string) => void,
  reason: string,
): Promise<void> {
  // Only disconnect guilds owned by this process. A rejected second host must
  // never disconnect the real host's voice session.
  const pending = new Set([...states].filter(([, state]) => state.connection || state.channelId)
    .map(([id]) => id));
  let finish = () => {};
  const acknowledged = new Promise<void>((resolve) => { finish = resolve; });
  const listener = (_old: VoiceState, next: VoiceState) => {
    if (next.id === client.user?.id && next.channelId === null) {
      pending.delete(next.guild.id);
      if (!pending.size) finish();
    }
  };
  client.on(Events.VoiceStateUpdate, listener);
  const timer = setTimeout(() => {
    if (pending.size) console.warn("[shutdown] Discord chưa xác nhận rời voice; kết nối sẽ được đóng.");
    finish();
  }, 4000);
  try {
    for (const [guildId] of states) {
      try { leave(guildId, `shutdown:${reason}`); }
      catch (error) { console.error(`[shutdown] Không thể rời voice ${guildId}`, error); }
      if (pending.has(guildId)) {
        client.guilds.cache.get(guildId)?.shard.send({
          op: 4, d: { guild_id: guildId, channel_id: null, self_mute: false, self_deaf: false },
        });
      }
    }
    if (pending.size) await acknowledged;
  } finally {
    clearTimeout(timer);
    client.off(Events.VoiceStateUpdate, listener);
  }
}
