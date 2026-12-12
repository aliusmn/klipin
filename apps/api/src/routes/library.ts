import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gte, or, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { sendFile } from "../http/sendFile.js";
import { ensureDir, paths, removeQuiet } from "../lib/storage.js";
import { probe } from "../lib/media.js";
import { upcomingSlots } from "../lib/schedule.js";
import { TTS_PROVIDERS, TTS_STYLES, synthesize } from "../lib/tts/index.js";
import { assertPrivacySupported, PRIVACIES } from "../lib/platforms.js";
import { takeDailyQuota } from "../lib/quota.js";
import { config } from "../config.js";

const KINDS: Record<string, "image" | "audio" | "video"> = {
  ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image",
  ".mp3": "audio", ".wav": "audio", ".m4a": "audio", ".ogg": "audio",
  ".mp4": "video", ".mov": "video", ".webm": "video",
};

const scheduleBody = z.object({
  socialAccountId: z.string().uuid(),
  times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).max(24),
  days: z.array(z.number().int().min(0).max(6)).max(7),
  timezone: z.string().min(1).max(60).refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Zona waktu tidak valid"),
  privacy: z.enum(PRIVACIES).default("public"),
  autoQueue: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

export async function libraryRoutes(app: FastifyInstance) {
  // ───────────── Brand assets (logo/watermark, backgrounds, intro sounds/videos)
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/assets", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const assets = await db.select().from(schema.assets).where(eq(schema.assets.workspaceId, req.params.wid)).orderBy(desc(schema.assets.createdAt));
    return { assets };
  });

  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/assets", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const file = await req.file({ limits: { fileSize: 200 * 1024 * 1024 } });
    if (!file) throw new HttpError(400, "Tidak ada file");
    const ext = path.extname(file.filename || "").toLowerCase();
    const kind = KINDS[ext];
    if (!kind) {
      file.file.resume();
      throw new HttpError(400, "Format tidak didukung (png, jpg, webp, mp3, wav, m4a, mp4, mov, webm)");
    }
    const [asset] = await db
      .insert(schema.assets)
      .values({ workspaceId: req.params.wid, kind, name: (file.filename || "asset").slice(0, 120), ext, bytes: 0, createdBy: userId })
      .returning();
    ensureDir(paths.assetDir());
    const target = paths.asset(asset.id, ext);
    try {
      await pipeline(file.file, fs.createWriteStream(target));
      if (file.file.truncated) throw new HttpError(413, "File terlalu besar (maks 200 MB)");
      let meta: { durationSec?: number; width?: number; height?: number } = {};
      if (kind === "video") meta = await probe(target);
      const [updated] = await db
        .update(schema.assets)
        .set({ bytes: fs.statSync(target).size, durationSec: meta.durationSec ?? null, width: meta.width ?? null, height: meta.height ?? null })
        .where(eq(schema.assets.id, asset.id))
        .returning();
      return { asset: updated };
    } catch (err) {
      await db.delete(schema.assets).where(eq(schema.assets.id, asset.id));
      removeQuiet(target);
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>("/api/assets/:id/file", async (req, reply) => {
    const userId = await requireUser(req);
    const [a] = await db.select().from(schema.assets).where(eq(schema.assets.id, req.params.id));
    if (!a) throw new HttpError(404, "Asset tidak ditemukan");
    await requireMember(userId, a.workspaceId);
    return sendFile(req, reply, paths.asset(a.id, a.ext));
  });

  app.delete<{ Params: { id: string } }>("/api/assets/:id", async (req) => {
    const userId = await requireUser(req);
    const [a] = await db.select().from(schema.assets).where(eq(schema.assets.id, req.params.id));
    if (!a) throw new HttpError(404, "Asset tidak ditemukan");
    await requireMember(userId, a.workspaceId);
    await db.delete(schema.assets).where(eq(schema.assets.id, a.id));
    removeQuiet(paths.asset(a.id, a.ext));
    return { ok: true };
  });

  // ───────────── Voice-over preview (TTS)
  app.post("/api/tts/preview", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const userId = await requireUser(req);
    const body = z
      .object({
        text: z.string().trim().min(1).max(600),
        provider: z.enum(TTS_PROVIDERS),
        lang: z.enum(["id", "en"]),
        gender: z.enum(["female", "male"]),
        style: z.enum(TTS_STYLES),
      })
      .parse(req.body);
    await takeDailyQuota(
      "tts-preview",
      userId,
      config.ttsPreviewsPerDay,
      `Batas ${config.ttsPreviewsPerDay} pratinjau suara per hari tercapai. Voice-over di clip tetap ikut saat render.`,
    );
    const { file } = await synthesize(body);
    reply.header("content-type", "audio/wav");
    return reply.send(fs.createReadStream(file));
  });

  // ───────────── Posting schedules (auto upload at chosen hours)
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/schedules", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const schedules = await db.select().from(schema.postingSchedules).where(eq(schema.postingSchedules.workspaceId, req.params.wid));
    return {
      schedules: schedules.map((s) => ({ ...s, nextSlots: s.enabled ? upcomingSlots(s).slice(0, 5) : [] })),
    };
  });

  app.put<{ Params: { wid: string } }>("/api/workspaces/:wid/schedules", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid, "admin");
    const body = scheduleBody.parse(req.body);
    const [acc] = await db
      .select()
      .from(schema.socialAccounts)
      .where(and(eq(schema.socialAccounts.id, body.socialAccountId), eq(schema.socialAccounts.workspaceId, req.params.wid)));
    if (!acc) throw new HttpError(404, "Akun tidak ditemukan");
    assertPrivacySupported(acc.platform, body.privacy);
    const times = [...new Set(body.times)].sort();
    const [schedule] = await db
      .insert(schema.postingSchedules)
      .values({ ...body, times, workspaceId: req.params.wid })
      .onConflictDoUpdate({
        target: [schema.postingSchedules.socialAccountId],
        set: { times, days: body.days, timezone: body.timezone, privacy: body.privacy, autoQueue: body.autoQueue, enabled: body.enabled, updatedAt: new Date() },
      })
      .returning();
    return { schedule };
  });

  /** Upcoming + recent posts of the whole workspace (content calendar). */
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/publications", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const projectIds = (
      await db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.workspaceId, req.params.wid))
    ).map((p) => p.id);
    if (!projectIds.length) return { publications: [] };
    const since = new Date(Date.now() - 14 * 86400_000);
    const publications = await db
      .select({
        id: schema.publications.id,
        clipId: schema.publications.clipId,
        clipTitle: schema.clips.title,
        projectId: schema.clips.projectId,
        platform: schema.publications.platform,
        method: schema.publications.method,
        status: schema.publications.status,
        scheduledAt: schema.publications.scheduledAt,
        url: schema.publications.url,
        error: schema.publications.error,
        warning: schema.publications.warning,
        socialAccountId: schema.publications.socialAccountId,
        accountName: schema.socialAccounts.displayName,
      })
      .from(schema.publications)
      .innerJoin(schema.clips, eq(schema.clips.id, schema.publications.clipId))
      .leftJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.publications.socialAccountId))
      .where(
        and(
          inArray(schema.clips.projectId, projectIds),
          or(gte(schema.publications.scheduledAt, since), inArray(schema.publications.status, ["scheduled", "queued", "failed"])),
        ),
      )
      .orderBy(schema.publications.scheduledAt);
    return { publications };
  });
}
