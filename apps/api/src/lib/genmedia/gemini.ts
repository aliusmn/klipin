import { config } from "../../config.js";
import type { ImageData, ImageEngine, VideoEngine, VideoQuality } from "./engine.js";

/**
 * Google Gemini through the Interactions API: Nano Banana 3 draws the character sheets, Gemini Omni Flash makes the
 * shot videos from up to two characters' reference images. Prices from ai.google.dev pricing (paid tier, Dec 2026).
 */

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION = "2026-05-20";
const IMAGE_MODEL = "gemini-nano-banana-3";
const VIDEO_MODEL = "gemini-omni-1.2-flash";
const RESOLUTION: Record<VideoQuality, string> = { draft: "360p", final: "720p" };

/** A request succeeds or fails within this; video generation is synchronous and takes minutes. */
const TIMEOUT_MS = 8 * 60_000;
const ATTEMPTS = 3;

type OutputItem = { type: string; mime_type?: string; data?: string };
type Interaction = { steps?: { type: string; content?: OutputItem[] }[]; error?: { message?: string } };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** POST one interaction and return the base64 output of `type`; rate limits and server errors are retried. */
async function interact(body: Record<string, unknown>, type: "image" | "video"): Promise<OutputItem & { data: string }> {
  if (!config.genmedia.geminiKey) throw new Error("GEMINI_API_KEY belum diisi di server");
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "x-goog-api-key": config.genmedia.geminiKey, "content-type": "application/json", "Api-Revision": API_REVISION },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as Interaction;
    if (res.ok) {
      const item = json.steps?.find((s) => s.type === "model_output")?.content?.find((c) => c.type === type && c.data);
      if (!item?.data) throw new Error(`Gemini tidak mengembalikan ${type === "image" ? "gambar" : "video"} (kemungkinan diblokir filter keamanan; ubah deskripsinya)`);
      return item as OutputItem & { data: string };
    }
    const message = json.error?.message ?? `HTTP ${res.status}`;
    if ((res.status === 429 || res.status >= 500) && attempt < ATTEMPTS) {
      await sleep(5000 * 2 ** (attempt - 1));
      continue;
    }
    throw new Error(`Gemini: ${message}`);
  }
}

const imageItem = (img: ImageData) =>({ type: "image", data: img.data.toString("base64"), mime_type: img.mime });

export const geminiImageEngine: ImageEngine = {
  usdPerImage: 0.0336,
  async generate(prompt) {
    const out = await interact(
      {
        model: IMAGE_MODEL,
        input: [{ type: "text", text: prompt }],
        response_format: { type: "image", mime_type: "image/jpeg", aspect_ratio: "3:4", image_size: "1K" },
      },
      "image",
    );
    return { data: Buffer.from(out.data, "base64"), mime: out.mime_type === "image/png" ? "image/png" : "image/jpeg" };
  },
};

export const geminiVideoEngine: VideoEngine = {
  minSec: 3,
  maxSec: 15,
  maxCharacters: 2,
  usdPerSecond: { draft: 0.023, final: 0.07 },
  // A 1K reference image is ≈ 1,120 input tokens at $1.50 per 1M.
  usdPerReference: 0.002,
  async generate({ prompt, characters, aspect, durationSec, quality }) {
    // Omni reads from the prompt which reference image is whom.
    const legend = characters.map((c, i) => `Reference image ${i + 1} shows ${c.name}.`).join(" ");
    const text = characters.length ? `${legend} Keep every character exactly as in their reference image.\n\n${prompt}` : prompt;
    const out = await interact(
      {
        model: VIDEO_MODEL,
        input: [...characters.map((c) => imageItem(c.image)), { type: "text", text }],
        response_format: { type: "video", aspect_ratio: aspect, resolution: RESOLUTION[quality], duration: `${durationSec}s` },
      },
      "video",
    );
    return Buffer.from(out.data, "base64");
  },
};
