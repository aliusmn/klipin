import fs from "node:fs";
import type { TtsEngine } from "./engine.js";

/**
 * The "Google Translate" voice: unofficial translate_tts endpoint, one voice per language, ≤200 chars per request.
 * It has no rate or pitch control, so every style reads the same.
 */

function splitText(text: string, max = 180): string[] {
  const parts: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if ((cur + " " + word).trim().length > max) {
      if (cur) parts.push(cur);
      cur = word.slice(0, max);
    } else cur = (cur + " " + word).trim();
  }
  if (cur) parts.push(cur);
  return parts;
}

export const googleEngine: TtsEngine = {
  async speak({ text, lang }, out) {
    const buffers: Buffer[] = [];
    const chunks = splitText(text);
    for (let i = 0; i < chunks.length; i++) {
      const q = new URLSearchParams({ ie: "UTF-8", tl: lang, client: "tw-ob", q: chunks[i], total: String(chunks.length), idx: String(i), textlen: String(chunks[i].length) });
      const res = await fetch(`https://translate.google.com/translate_tts?${q}`, {
        headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36", referer: "https://translate.google.com/" },
      });
      if (!res.ok) throw new Error(`Google TTS gagal (${res.status}). Coba engine Edge atau eSpeak.`);
      buffers.push(Buffer.from(await res.arrayBuffer()));
    }
    fs.writeFileSync(out, Buffer.concat(buffers)); // MP3 frames can be concatenated directly
  },
};
