import { Queue } from "bullmq";
import { config } from "../config.js";
import type { VideoQuality } from "./genmedia/engine.js";

export function redisConnection() {
  const u = new URL(config.redisUrl);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname && u.pathname.length > 1 ? Number(u.pathname.slice(1)) : undefined,
    tls: u.protocol === "rediss:" ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

export type JobData =
  | { kind: "ingest"; projectId: string }
  | { kind: "transcribe"; projectId: string; force?: boolean; chargeId?: string | null }
  | { kind: "suggest"; runId: string }
  | { kind: "render"; clipId: string; chargeId?: string | null }
  | { kind: "publish"; publicationId: string }
  | { kind: "character-sheet"; characterId: string; chargeId: string | null }
  | { kind: "episode-write"; episodeId: string }
  | { kind: "shot-video"; shotId: string; quality: VideoQuality; chargeId: string | null }
  | { kind: "episode-assemble"; episodeId: string; chargeId: string | null }
  | { kind: "compilation-analyze"; compilationId: string }
  | { kind: "compilation-assemble"; compilationId: string; chargeId: string | null }
  | { kind: "prompt-video"; promptVideoId: string; chargeId: string | null };

/** Jobs that mostly wait on the network (LLM, media generation, uploads) run on the light queue; everything else is heavy. */
const LIGHT_JOBS = new Set<JobData["kind"]>(["suggest", "publish", "character-sheet", "episode-write", "shot-video", "prompt-video", "compilation-analyze"]);

export const QUEUE_HEAVY = "klipin-media"; // ffmpeg, whisper, yt-dlp
export const QUEUE_LIGHT = "klipin-net"; // LLM calls, uploads

let heavy: Queue<JobData> | null = null;
let light: Queue<JobData> | null = null;

function queues() {
  if (!heavy) heavy = new Queue<JobData>(QUEUE_HEAVY, { connection: redisConnection() });
  if (!light) light = new Queue<JobData>(QUEUE_LIGHT, { connection: redisConnection() });
  return { heavy, light };
}

/** Heavy-queue priority: 1 for plans with a priority queue, 10 otherwise (lower runs first in BullMQ). */
export const PRIORITY_HIGH = 1;
export const PRIORITY_NORMAL = 10;

export async function enqueue(data: JobData, opts: { delayMs?: number; priority?: number } = {}) {
  const light = LIGHT_JOBS.has(data.kind);
  const q = light ? queues().light : queues().heavy;
  await q.add(data.kind, data, {
    delay: opts.delayMs,
    // Every heavy job gets an explicit priority so paid and free jobs are ordered consistently.
    priority: light ? undefined : (opts.priority ?? PRIORITY_NORMAL),
    attempts: data.kind === "publish" ? 3 : 1,
    backoff: { type: "exponential", delay: 30_000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  });
}
