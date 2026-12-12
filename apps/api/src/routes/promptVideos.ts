import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { desc, eq, getTableColumns } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { videoEngine } from "../lib/genmedia/index.js";
import { deleteProjects, getWorkspace } from "../lib/jobs.js";
import { PUBLISH_META_CREDITS, promptVideoCredits } from "../lib/plans.js";
import { FINISHED_STATUSES } from "../db/schema.js";
import { createPromptVideo, regeneratePromptVideo } from "../lib/promptVideos.js";

const specBody = z.object({
  prompt: z.string().trim().min(10).max(2000),
  aspect: z.enum(["9:16", "16:9"]),
  durationSec: z.number().int().min(videoEngine.minSec).max(videoEngine.maxSec),
});

async function loadPromptVideo(userId: string, id: string) {
  const [v] = await db.select().from(schema.promptVideos).where(eq(schema.promptVideos.id, id));
  if (!v) throw new HttpError(404, "Video tidak ditemukan");
  await requireMember(userId, v.workspaceId);
  return v;
}

/** Length limits, the credits of every allowed length and of the AI post text, for the form. */
function promptVideoRules() {
  const seconds = Array.from({ length: videoEngine.maxSec - videoEngine.minSec + 1 }, (_, i) => videoEngine.minSec + i);
  return {
    minSec: videoEngine.minSec,
    maxSec: videoEngine.maxSec,
    credits: Object.fromEntries(seconds.map((s) => [s, promptVideoCredits(s)])),
    postCredits: PUBLISH_META_CREDITS,
  };
}

export async function promptVideoRoutes(app: FastifyInstance) {
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/prompt-videos", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    // A video's progress is its project's.
    const promptVideos = await db
      .select({ ...getTableColumns(schema.promptVideos), status: schema.projects.status, error: schema.projects.error })
      .from(schema.promptVideos)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.promptVideos.projectId))
      .where(eq(schema.promptVideos.workspaceId, req.params.wid))
      .orderBy(desc(schema.promptVideos.createdAt));
    return { promptVideos, rules: promptVideoRules() };
  });

  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/prompt-videos", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const body = specBody.parse(req.body);
    const promptVideo = await createPromptVideo(await getWorkspace(req.params.wid), userId, body);
    return { promptVideo };
  });

  /** Generate the video again from an edited prompt, length or format (charged again). */
  app.patch<{ Params: { id: string } }>("/api/prompt-videos/:id", async (req) => {
    const userId = await requireUser(req);
    const v = await loadPromptVideo(userId, req.params.id);
    await regeneratePromptVideo(v.projectId, specBody.parse(req.body), await getWorkspace(v.workspaceId), userId);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/prompt-videos/:id", async (req) => {
    const userId = await requireUser(req);
    const v = await loadPromptVideo(userId, req.params.id);
    const [project] = await db.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, v.projectId));
    if (project && !FINISHED_STATUSES.includes(project.status)) throw new HttpError(409, "Video sedang dibuat, tunggu sebentar");
    // The prompt video goes with its project.
    await deleteProjects([v.projectId]);
    return { ok: true };
  });
}
