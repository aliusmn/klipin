import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { run } from "./proc.js";
import { ensureDir, exists, paths } from "./storage.js";

/** Crop window position over time: `left` is a fraction of the source width; `jump` = cut there instead of panning. */
export type ReframeKeyframe = { t: number; left: number; jump: boolean };

/** Analyses in progress in this process, so the preview and a render asking at once share one run. */
const running = new Map<string, Promise<ReframeKeyframe[]>>();

/**
 * Plan a crop window of `cropWidth` (fraction of the source width) that follows whoever is speaking
 * in [start, start + duration] of the project's source. Runs py/reframe.py (OpenCV face detection, no network).
 * Plans are cached next to the source, so the editor preview and the render of the same range reuse one analysis.
 */
export async function planReframe(projectId: string, start: number, duration: number, cropWidth: number): Promise<ReframeKeyframe[]> {
  const args = { start: start.toFixed(3), duration: duration.toFixed(3), cropWidth: cropWidth.toFixed(4) };
  const file = path.join(paths.reframeDir(projectId), `${args.start}_${args.duration}_${args.cropWidth}.json`);
  if (exists(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as ReframeKeyframe[];
  const pending = running.get(file);
  if (pending) return pending;

  const job = (async () => {
    const { stdout } = await run(
      config.bin.python,
      [config.reframeScript, "--input", paths.source(projectId), "--start", args.start, "--duration", args.duration, "--crop-width", args.cropWidth],
      { timeoutMs: 10 * 60_000 },
    );
    const { keyframes } = JSON.parse(stdout) as { keyframes: Array<[number, number, number]> };
    const plan = keyframes.map(([t, left, jump]) => ({ t, left, jump: jump === 1 }));
    ensureDir(path.dirname(file));
    // Write then rename: the API and the worker may read the cache while the other one writes it.
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(plan));
    fs.renameSync(tmp, file);
    return plan;
  })();
  running.set(file, job);
  try {
    return await job;
  } finally {
    running.delete(file);
  }
}

/**
 * Crop position at clip time `t`, following the same rule ffmpeg plays back: hold after a jump, glide between pans.
 * The editor preview mirrors this in apps/web/lib/reframe.ts — keep them in sync.
 */
export function leftAt(keyframes: ReframeKeyframe[], t: number): number {
  let i = 0;
  while (i + 1 < keyframes.length && keyframes[i + 1].t <= t) i++;
  const a = keyframes[i];
  const b = keyframes[i + 1];
  if (!b || b.jump || t <= a.t) return a.left;
  return a.left + ((b.left - a.left) * (t - a.t)) / (b.t - a.t);
}
