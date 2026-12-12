import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { FINISHED_STATUSES } from "../db/schema.js";
import { HttpError } from "../http/guard.js";
import { suggestPublishMeta } from "./ai.js";
import { runAiTask } from "./aiTask.js";
import { storeAssembledVideo } from "./assemble.js";
import { refundCharge } from "./credits.js";
import { videoEngine } from "./genmedia/index.js";
import { chargeAndQueue, deleteProjects, getWorkspace } from "./jobs.js";
import { probe } from "./media.js";
import { PUBLISH_META_CREDITS, promptVideoCredits } from "./plans.js";
import { ensureDir, paths, removeQuiet } from "./storage.js";

/**
 * Videos from a prompt: the video engine turns the user's prompt into one video, stored in the project created with
 * it as its one clip, with a title, caption and hashtags the AI writes from the prompt. The project's status is the
 * video's: "downloading" while it is generated, then "ready" or "failed".
 */

type PromptVideo = typeof schema.promptVideos.$inferSelect;
type Workspace = typeof schema.workspaces.$inferSelect;
export type PromptSpec = Pick<PromptVideo, "prompt" | "aspect" | "durationSec">;

/** Longest project title taken from the prompt. */
const TITLE_CHARS = 60;
const GENERATING = { status: "downloading" as const, stage: "AI membuat video, biasanya 1–3 menit", progress: 0, error: null };

function promptTitle(prompt: string) {
  const line = prompt.trim().split("\n")[0].trim();
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1).trimEnd()}…` : line;
}

const setProject = (id: string, patch: Partial<typeof schema.projects.$inferInsert>) =>
  db.update(schema.projects).set({ ...patch, updatedAt: new Date() }).where(eq(schema.projects.id, id));
const setPromptVideo = (id: string, patch: Partial<typeof schema.promptVideos.$inferInsert>) =>
  db.update(schema.promptVideos).set({ ...patch, updatedAt: new Date() }).where(eq(schema.promptVideos.id, id)).returning();

/** Charge and queue a video's generation; `restore` undoes the caller's change when charging or queueing fails. */
function queuePromptVideo(v: PromptVideo, ws: Workspace, userId: string, restore: () => Promise<unknown>) {
  return chargeAndQueue(
    {
      workspaceId: ws.id,
      userId,
      amount: promptVideoCredits(v.durationSec),
      reason: "prompt_video",
      refType: "prompt_video",
      refId: v.id,
      meta: { seconds: v.durationSec },
    },
    (chargeId) => ({ kind: "prompt-video", promptVideoId: v.id, chargeId }),
    ws,
    restore,
  );
}

/** Create the video with its project and queue it. Nothing is left behind when the charge fails. */
export async function createPromptVideo(ws: Workspace, userId: string, spec: PromptSpec) {
  const v = await db.transaction(async (tx) => {
    const [project] = await tx
      .insert(schema.projects)
      .values({ workspaceId: ws.id, createdBy: userId, title: promptTitle(spec.prompt), sourceType: "prompt", language: "auto", ...GENERATING })
      .returning({ id: schema.projects.id });
    const [row] = await tx.insert(schema.promptVideos).values({ workspaceId: ws.id, createdBy: userId, projectId: project.id, ...spec }).returning();
    return row;
  });
  await queuePromptVideo(v, ws, userId, () => deleteProjects([v.projectId]));
  return v;
}

/**
 * Generate a project's video again (charged again), from a new prompt, length or format when `spec` is given. Only a
 * finished video (ready or failed) is generated again; the post text the user has is kept.
 */
export async function regeneratePromptVideo(projectId: string, spec: PromptSpec | null, ws: Workspace, userId: string) {
  const [v] = await db.select().from(schema.promptVideos).where(eq(schema.promptVideos.projectId, projectId));
  if (!v) throw new HttpError(404, "Video tidak ditemukan");
  const [before] = await db.select({ status: schema.projects.status, error: schema.projects.error }).from(schema.projects).where(eq(schema.projects.id, projectId));
  const claimed = await db
    .update(schema.projects)
    .set({ ...GENERATING, updatedAt: new Date() })
    .where(and(eq(schema.projects.id, projectId), inArray(schema.projects.status, FINISHED_STATUSES)))
    .returning({ id: schema.projects.id });
  if (!claimed.length) throw new HttpError(409, "Video sedang dibuat, tunggu sebentar");
  const next = spec ? (await setPromptVideo(v.id, spec))[0] : v;
  await queuePromptVideo(next, ws, userId, async () => {
    await setPromptVideo(v.id, { prompt: v.prompt, aspect: v.aspect, durationSec: v.durationSec });
    await setProject(projectId, { status: before.status, stage: null, error: before.error });
  });
}

/** The post text the AI writes from the prompt; a failure (refunded) only leaves it to the user. */
async function writePost(v: PromptVideo, ws: Workspace) {
  try {
    const { result } = await runAiTask(
      { ws, userId: v.createdBy, credits: PUBLISH_META_CREDITS, reason: "publish_meta", refType: "prompt_video", refId: v.id },
      (creds) =>
        suggestPublishMeta({
          creds,
          platforms: [],
          videoTitle: promptTitle(v.prompt),
          clip: { title: promptTitle(v.prompt), hook: null, reason: null, hashtags: [], durationSec: v.durationSec },
          transcript: "",
          prompt: v.prompt,
        }),
    );
    return { title: result.meta.title, caption: result.meta.description, hashtags: result.meta.hashtags };
  } catch {
    return undefined;
  }
}

/** Generate the video (and its post text alongside) and store it as the project's clip. A failure refunds the video. */
export async function promptVideoJob(promptVideoId: string, chargeId: string | null) {
  const [v] = await db.select().from(schema.promptVideos).where(eq(schema.promptVideos.id, promptVideoId));
  if (!v) return refundCharge(chargeId, "prompt video deleted");
  const work = ensureDir(path.join(paths.tmp(), `prompt-${v.id}`));
  try {
    const ws = await getWorkspace(v.workspaceId);
    const file = path.join(work, "video.mp4");
    const [video, post] = await Promise.all([
      videoEngine.generate({ prompt: v.prompt, characters: [], aspect: v.aspect, durationSec: v.durationSec, quality: "final" }),
      // The post text is written for the first video only; after that it is the user's.
      v.clipId ? undefined : writePost(v, ws),
    ]);
    fs.writeFileSync(file, video);
    await probe(file); // a broken file fails here, before it is stored
    const { clipId } = await storeAssembledVideo(
      {
        workspaceId: v.workspaceId,
        createdBy: v.createdBy,
        projectId: v.projectId,
        clipId: v.clipId,
        title: promptTitle(v.prompt),
        sourceType: "prompt",
        language: "auto",
        aspect: v.aspect,
        post,
      },
      file,
    );
    await setPromptVideo(v.id, { clipId });
  } catch (err) {
    await refundCharge(chargeId, "prompt video failed");
    await setProject(v.projectId, { status: "failed", stage: null, error: `Video gagal dibuat: ${(err as Error).message}`.slice(0, 1000) });
    throw err;
  } finally {
    removeQuiet(work);
  }
}
