import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { config } from "../../config.js";
import { probe } from "../media.js";
import { run } from "../proc.js";
import { ensureDir, exists } from "../storage.js";
import type { SpeechRequest, TtsEngine } from "./engine.js";

export { TTS_STYLES } from "./engine.js";
import { edgeEngine } from "./edge.js";
import { espeakEngine } from "./espeak.js";
import { googleEngine } from "./google.js";

/** The free engines a clip's opening voice-over and a series episode's narrator can pick from (no credits charged). */
export const TTS_PROVIDERS = ["google", "edge", "espeak"] as const;
type TtsProvider = (typeof TTS_PROVIDERS)[number];

/** The voice reading an AI series episode's narration; its language is the series' language. */
export const narratorSchema = z.object({ provider: z.enum(TTS_PROVIDERS), gender: z.enum(["female", "male"]) });
export type Narrator = z.infer<typeof narratorSchema>;

/**
 * Text-to-speech engines by provider id. Adding one is a file implementing TtsEngine plus its entry here; every
 * synthesis goes through `synthesize`, which normalises the audio and caches it on disk.
 */
const ENGINES: Record<TtsProvider, TtsEngine> = {
  google: googleEngine,
  edge: edgeEngine,
  espeak: espeakEngine,
};

type TtsOptions = SpeechRequest & { provider: TtsProvider };

const ttsText = (text: string) => text.trim().slice(0, 600);

/** Cache key of a synthesis: the same options always give the same voice file. */
const ttsKey = (opts: TtsOptions) => crypto.createHash("sha1").update(JSON.stringify({ ...opts, text: ttsText(opts.text) })).digest("hex");

const ttsFile = (key: string) => path.join(config.storageDir, "tts", `${key}.wav`);

/** Speak `text` with the provider's engine and return the cached WAV (leading silence trimmed, loudness normalised). */
export async function synthesize(opts: TtsOptions): Promise<{ file: string; duration: number }> {
  const text = ttsText(opts.text);
  if (!text) throw new Error("Teks voice-over kosong");
  const wav = ttsFile(ttsKey(opts));
  if (!exists(wav)) {
    ensureDir(path.dirname(wav));
    const raw = wav.replace(/\.wav$/, ".raw");
    try {
      await ENGINES[opts.provider].speak({ text, lang: opts.lang, gender: opts.gender, style: opts.style }, raw);
      await run(config.bin.ffmpeg, ["-y", "-i", raw, "-af", "silenceremove=start_periods=1:start_threshold=-50dB,loudnorm=I=-16:TP=-1.5", "-ar", "44100", "-ac", "2", wav]);
    } finally {
      fs.rmSync(raw, { force: true });
    }
  }
  return { file: wav, duration: await probeAudioDuration(wav) };
}

async function probeAudioDuration(file: string) {
  try {
    const { stdout } = await run(config.bin.ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    return Number(stdout.trim()) || 0;
  } catch {
    return (await probe(file)).durationSec;
  }
}
