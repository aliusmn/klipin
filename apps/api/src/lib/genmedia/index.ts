import { config } from "../../config.js";
import type { ImageEngine, VideoEngine } from "./engine.js";
import { geminiImageEngine, geminiVideoEngine } from "./gemini.js";

export * from "./engine.js";

/**
 * Engines by provider id. Adding a provider is a file implementing ImageEngine and/or VideoEngine plus its entry
 * here; SERIES_IMAGE_PROVIDER and SERIES_VIDEO_PROVIDER pick one. An unknown id stops the server at start.
 */
const IMAGE_ENGINES: Record<string, ImageEngine> = { gemini: geminiImageEngine };
const VIDEO_ENGINES: Record<string, VideoEngine> = { gemini: geminiVideoEngine };

function pick<T>(kind: string, engines: Record<string, T>, id: string): T {
  if (!Object.hasOwn(engines, id)) throw new Error(`Unknown ${kind} provider "${id}" (expected ${Object.keys(engines).join(", ")})`);
  return engines[id];
}

export const imageEngine = pick("SERIES_IMAGE_PROVIDER", IMAGE_ENGINES, config.genmedia.imageProvider);
export const videoEngine = pick("SERIES_VIDEO_PROVIDER", VIDEO_ENGINES, config.genmedia.videoProvider);
