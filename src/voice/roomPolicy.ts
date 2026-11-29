import type { BotState } from "../state";

type Room = Pick<BotState, "preferredTextChannelId" | "preferredVoiceChannelId">;

export function roomProblem(room: Room, textChannelId: string | null, voiceChannelId: string | null): string | null {
  if (!room.preferredTextChannelId || !room.preferredVoiceChannelId) {
    return "Chưa chọn phòng đọc. Vào phòng thoại muốn dùng và chạy /tts-room ở kênh chat cần đọc.";
  }
  if (textChannelId !== room.preferredTextChannelId) {
    return "Bot chỉ đọc tin nhắn và lệnh TTS trong kênh chat đã chọn bằng /tts-room.";
  }
  if (voiceChannelId !== room.preferredVoiceChannelId) {
    return "Bạn cần ở cùng phòng thoại đã chọn bằng /tts-room để dùng TTS.";
  }
  return null;
}
