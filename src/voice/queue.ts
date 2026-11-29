import { clearStateQueue, decGlobalQueue, getState, touchState } from "../state";
import { withTimeout } from "../utils/promise";
import { sleep } from "../utils/sleep";
import { isAbortErr, isTTSConnectionReady as isConnectionReady } from "../utils/voiceUtils";
import { speakTTS } from "../tts/speak";
import { voiceConnectionsStopping } from "./connection";

export async function processQueue(guildId: string): Promise<void> {
  const state = getState(guildId);

  if (state.processing || voiceConnectionsStopping()) return;
  const token = state.playToken;

  state.processing = true;
  state.playing = true;
  touchState(guildId);

  try {
    while (state.queue.length > 0 && state.playToken === token && !voiceConnectionsStopping()) {
      const text = state.queue.shift();
      if (!text) continue;

      try {
        await withTimeout(speakTTS(guildId, text), 150_000, "speakTTS");
      } catch (e) {
        if (state.playToken !== token || voiceConnectionsStopping()) break;
        if ((e as { code?: string })?.code === "VOICE_NOT_READY") {
          console.warn("VOICE_NOT_READY -> stop queue");
          clearStateQueue(state);
          break;
        }

        if (isAbortErr(e)) {
          console.warn("TTS aborted; skip current item");

          try {
            state.player.stop();
          } catch {}

          if (!isConnectionReady(state)) {
            console.warn("Voice not ready after abort -> stop queue");
            clearStateQueue(state);
            break;
          }

          await sleep(100);
          continue;
        }

        console.error("TTS error:", e);

        if (!isConnectionReady(state)) {
          console.warn("Voice not ready after error -> stop queue");
          clearStateQueue(state);
          break;
        }

        await sleep(200);
      } finally {
        decGlobalQueue();
        touchState(guildId);
      }
    }
  } finally {
    if (state.playToken === token) {
      state.playing = false;
      state.processing = false;
      state.recentlyQueuedText.clear();
    }
  }
}
