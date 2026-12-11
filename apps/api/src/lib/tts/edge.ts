import { config } from "../../config.js";
import { run } from "../proc.js";
import type { TtsEngine, TtsGender, TtsLang, TtsStyle } from "./engine.js";

/**
 * Microsoft Edge neural voices via the `edge-tts` CLI (pip install edge-tts): one voice per style, language and
 * gender, with its speaking rate and pitch.
 */

type Voice = { name: string; prosody: string[] };

const plain = (name: string): Voice => ({ name, prosody: [] });
/** A storyteller's read: slower and brighter than the voice's own. */
const told = (name: string): Voice => ({ name, prosody: ["--rate=-12%", "--pitch=+8Hz"] });
/** Emma reads warmly and cheerfully on her own (Indonesian too), so she is only slowed down a little. */
const EMMA: Voice = { name: "en-US-EmmaMultilingualNeural", prosody: ["--rate=-8%"] };

const VOICES: Record<TtsStyle, Record<TtsLang, Record<TtsGender, Voice>>> = {
  plain: {
    id: { female: plain("id-ID-GadisNeural"), male: plain("id-ID-ArdiNeural") },
    en: { female: plain("en-US-JennyNeural"), male: plain("en-US-GuyNeural") },
  },
  story: {
    id: { female: EMMA, male: told("id-ID-ArdiNeural") },
    en: { female: EMMA, male: told("en-US-GuyNeural") },
  },
};

/** The service now and then closes the connection before any audio (rate limiting); a later try usually works. */
const ATTEMPTS = 3;

export const edgeEngine: TtsEngine = {
  async speak({ text, lang, gender, style }, out) {
    for (let attempt = 1; ; attempt++) {
      try {
        const voice = VOICES[style][lang][gender];
        await run(config.bin.edgeTts, ["--voice", voice.name, ...voice.prosody, "--text", text, "--write-media", out], { timeoutMs: 60_000 });
        return;
      } catch (err) {
        if (attempt >= ATTEMPTS) throw err;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  },
};
