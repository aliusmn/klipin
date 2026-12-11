import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { sendFile } from "../http/sendFile.js";
import { decideReview, fetchFeed, reviewDetails, videoForReviewToken } from "../lib/channels.js";
import { effectivePlan } from "../lib/credits.js";
import { getWorkspace } from "../lib/jobs.js";
import { isYoutubeUrl, ytChannel } from "../lib/media.js";
import { paths } from "../lib/storage.js";

const settings = z.object({
  enabled: z.boolean(),
  mode: z.enum(["review", "auto"]),
  timing: z.enum(["queue", "now"]),
  targetAccountIds: z.array(z.string().uuid()).min(1, "Pilih minimal satu akun tujuan").max(30),
  presetId: z.string().uuid().nullable(),
  prompt: z
    .string()
    .trim()
    .max(2000)
    .nullable()
    .transform((v) => v || null),
  clipCount: z.number().int().min(1).max(10),
  minSec: z.number().int().min(5).max(600),
  maxSec: z.number().int().min(5).max(600),
  language: z.enum(["id", "en", "auto"]),
  maxVideoMin: z.number().int().min(1).max(600).nullable(),
  keywords: z.array(z.string().trim().min(1).max(60)).max(20),
  dailyLimit: z.number().int().min(1).max(20),
});
const createBody = settings.partial().required({ targetAccountIds: true }).extend({ url: z.string().trim().url() });
const patchBody = settings.partial();
const decisionBody = z.object({ publish: z.boolean() });

/** Every target account and the preset must belong to the workspace. */
async function assertOwnRefs(workspaceId: string, v: { targetAccountIds?: string[]; presetId?: string | null }) {
  if (v.targetAccountIds) {
    const ids = [...new Set(v.targetAccountIds)];
    const found = await db
      .select({ id: schema.socialAccounts.id })
      .from(schema.socialAccounts)
      .where(and(eq(schema.socialAccounts.workspaceId, workspaceId), inArray(schema.socialAccounts.id, ids)));
    if (found.length !== ids.length) throw new HttpError(400, "Akun tujuan tidak ditemukan di workspace ini");
  }
  if (v.presetId) {
    const [p] = await db
      .select({ id: schema.designPresets.id })
      .from(schema.designPresets)
      .where(and(eq(schema.designPresets.id, v.presetId), eq(schema.designPresets.workspaceId, workspaceId)));
    if (!p) throw new HttpError(400, "Preset tidak ditemukan");
  }
}

function assertDurations(v: { minSec: number; maxSec: number }) {
  if (v.maxSec < v.minSec) throw new HttpError(400, "Durasi clip maksimal harus ≥ durasi minimal");
}

async function loadWatch(userId: string, id: string) {
  const [w] = await db.select().from(schema.channelWatches).where(eq(schema.channelWatches.id, id));
  if (!w) throw new HttpError(404, "Channel tidak ditemukan");
  await requireMember(userId, w.workspaceId);
  return w;
}

/** Channel video columns for the app; the review token hash stays on the server. */
const videoColumns = {
  id: schema.channelVideos.id,
  watchId: schema.channelVideos.watchId,
  videoId: schema.channelVideos.videoId,
  title: schema.channelVideos.title,
  publishedAt: schema.channelVideos.publishedAt,
  projectId: schema.channelVideos.projectId,
  status: schema.channelVideos.status,
  note: schema.channelVideos.note,
  reviewExpiresAt: schema.channelVideos.reviewExpiresAt,
  createdAt: schema.channelVideos.createdAt,
};

/** Videos listed per channel. */
const RECENT_VIDEOS = 10;

/** The review link of a video waiting for a decision, or 404 once it was decided or ran out. */
async function reviewOr404(token: string) {
  const row = await videoForReviewToken(token);
  if (!row) throw new HttpError(404, "Link review sudah tidak berlaku: clip sudah diputuskan atau link kedaluwarsa.");
  return row;
}

/** A rendered clip of the video under review; nothing else is reachable through the link. */
async function reviewClipFile(token: string, clipId: string) {
  const { video } = await reviewOr404(token);
  const [clip] = await db.select().from(schema.clips).where(eq(schema.clips.id, clipId));
  if (!clip || clip.projectId !== video.projectId || clip.status !== "rendered") throw new HttpError(404, "Clip tidak ditemukan");
  return clip;
}

export async function channelRoutes(app: FastifyInstance) {
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/channels", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const ws = await getWorkspace(req.params.wid);
    const watches = await db
      .select()
      .from(schema.channelWatches)
      .where(eq(schema.channelWatches.workspaceId, ws.id))
      .orderBy(asc(schema.channelWatches.createdAt));
    const videos = watches.length
      ? await db
          .select(videoColumns)
          .from(schema.channelVideos)
          .where(inArray(schema.channelVideos.watchId, watches.map((w) => w.id)))
          .orderBy(desc(schema.channelVideos.createdAt))
          .limit(watches.length * RECENT_VIDEOS * 3)
      : [];
    return {
      limit: effectivePlan(ws).channels,
      watches: watches.map((w) => ({ ...w, videos: videos.filter((v) => v.watchId === w.id).slice(0, RECENT_VIDEOS) })),
    };
  });

  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/channels", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const { url, ...body } = createBody.parse(req.body);
    const ws = await getWorkspace(req.params.wid);
    const plan = effectivePlan(ws);
    const [{ n }] = await db.select({ n: count() }).from(schema.channelWatches).where(eq(schema.channelWatches.workspaceId, ws.id));
    if (n >= plan.channels) {
      throw new HttpError(
        402,
        plan.channels ? `Plan ${plan.name} bisa memantau ${plan.channels} channel. Upgrade di menu Langganan.` : "Pantau channel tersedia mulai plan Kreator. Upgrade di menu Langganan.",
        "PLAN_LIMIT",
      );
    }
    if (!isYoutubeUrl(url)) throw new HttpError(400, "Link harus berupa link channel atau video YouTube");
    await assertOwnRefs(ws.id, body);
    assertDurations({ minSec: body.minSec ?? 20, maxSec: body.maxSec ?? 60 });
    let channel;
    try {
      channel = await ytChannel(url);
      await fetchFeed(channel.channelId);
    } catch (err) {
      throw new HttpError(400, `Channel tidak bisa dibaca: ${(err as Error).message}`);
    }
    const [watch] = await db
      .insert(schema.channelWatches)
      .values({ ...body, workspaceId: ws.id, createdBy: userId, channelId: channel.channelId, channelTitle: channel.title })
      .onConflictDoNothing()
      .returning();
    if (!watch) throw new HttpError(409, `Channel ${channel.title} sudah dipantau di workspace ini`);
    return { watch };
  });

  app.patch<{ Params: { id: string } }>("/api/channels/:id", async (req) => {
    const userId = await requireUser(req);
    const current = await loadWatch(userId, req.params.id);
    const body = patchBody.parse(req.body);
    await assertOwnRefs(current.workspaceId, body);
    assertDurations({ ...current, ...body });
    const [watch] = await db
      .update(schema.channelWatches)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(schema.channelWatches.id, current.id))
      .returning();
    return { watch };
  });

  app.delete<{ Params: { id: string } }>("/api/channels/:id", async (req) => {
    const userId = await requireUser(req);
    const watch = await loadWatch(userId, req.params.id);
    // Projects and clips made from the channel stay; only the watch and its video history go.
    await db.delete(schema.channelWatches).where(eq(schema.channelWatches.id, watch.id));
    return { ok: true };
  });

  /** Check on the worker's next tick (within a minute) instead of waiting for the hour. */
  app.post<{ Params: { id: string } }>("/api/channels/:id/check", async (req) => {
    const userId = await requireUser(req);
    const watch = await loadWatch(userId, req.params.id);
    if (!watch.enabled) throw new HttpError(409, "Aktifkan channel ini dulu");
    await db.update(schema.channelWatches).set({ lastCheckedAt: null }).where(eq(schema.channelWatches.id, watch.id));
    return { ok: true };
  });

  /** The in-app review decision, for members (the email link does the same without login). */
  app.post<{ Params: { id: string } }>("/api/channel-videos/:id/decision", async (req) => {
    const userId = await requireUser(req);
    const { publish } = decisionBody.parse(req.body);
    const [video] = await db.select().from(schema.channelVideos).where(eq(schema.channelVideos.id, req.params.id));
    if (!video) throw new HttpError(404, "Video tidak ditemukan");
    await loadWatch(userId, video.watchId);
    if (!(await decideReview(video.id, publish))) throw new HttpError(409, "Video ini sudah diputuskan atau masa review-nya habis");
    return { ok: true };
  });

  // ───── Review link (no login: the secret token in the link is the access)
  const limited = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } };

  app.get<{ Params: { token: string } }>("/api/review/:token", limited, async (req) => {
    const { video, watch } = await reviewOr404(req.params.token);
    return reviewDetails(video, watch);
  });

  app.get<{ Params: { token: string; cid: string } }>("/api/review/:token/clips/:cid/video", limited, async (req, reply) => {
    const clip = await reviewClipFile(req.params.token, req.params.cid);
    return sendFile(req, reply, paths.clip(clip.id));
  });

  app.get<{ Params: { token: string; cid: string } }>("/api/review/:token/clips/:cid/thumb", limited, async (req, reply) => {
    const clip = await reviewClipFile(req.params.token, req.params.cid);
    return sendFile(req, reply, paths.clipThumb(clip.id));
  });

  app.post<{ Params: { token: string } }>("/api/review/:token", limited, async (req) => {
    const { publish } = decisionBody.parse(req.body);
    const { video } = await reviewOr404(req.params.token);
    if (!(await decideReview(video.id, publish))) throw new HttpError(409, "Clip ini sudah diputuskan");
    return { ok: true, published: publish };
  });
}
