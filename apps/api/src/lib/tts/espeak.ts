import { config } from "../../config.js";
import { run } from "../proc.js";
import type { TtsEngine, TtsStyle } from "./engine.js";

/** espeak-ng: fully offline fallback (robotic). */
/** Words per minute and pitch (0-99, default 50) per style. */
const PROSODY: Record<TtsStyle, string[]> = { plain: ["-s", "155"], story: ["-s", "135", "-p", "62"] };

export const espeakEngine: TtsEngine = {
  async speak({ text, lang, gender, style }, out) {
    await run(config.bin.espeak, ["-v", `${lang}${gender === "female" ? "+f3" : "+m3"}`, ...PROSODY[style], "-w", out, text]);
  },
};
