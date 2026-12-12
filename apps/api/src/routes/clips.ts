import { isDeepStrictEqual } from "node:util";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, loadClip, loadProject, requireUser } from "../http/guard.js";
import { sendFile } from "../http/sendFile.js";
import { enqueue } from "../lib/queue.js";
import { exists, paths } from "../lib/storage.js";
import { planReframe } from "../lib/reframe.js";
import { designSchema, mergeDesign } from "../lib/design.js";
import { loadPresetDesign } from "../lib/presets.js";
import { addPublication, queueClipIntoSchedules } from "../lib/schedule.js";
import { deleteClips, getWorkspace, mainTranscript, openClipProject, startRender } from "../lib/jobs.js";
import { balanceOf } from "../lib/credits.js";
import { PUBLISH_META_CREDITS, TRANSLATE_CREDITS, renderCredits } from "../lib/plans.js";
import { CAPTION_LANGUAGES, suggestPublishMeta, translateSegments, type CaptionLanguage } from "../lib/ai.js";
import { runAiTask } from "../lib/aiTask.js";
import { segmentsBetween } from "../lib/transcript.js";
import type { ClipStatus, Segment } from "../db/schema.js";
import { config } from "../config.js";
import { assertPrivacySupported, PLATFORM_NAMES, PLATFORMS, PRIVACIES } from "../lib/platforms.js";

const CAPTION_LANGUAGE_CODES = Object.keys(CAPTION_LANGUAGES) as [CaptionLanguage, ...CaptionLanguage[]];

/** A rendered clip no longer matches its settings once its range, format, design or captions change. */
const staleStatus = (status: ClipStatus): ClipStatus => (status === "rendered" ? "approved" : status);

const clipFields = {
  title: z.string().trim().min(1).max(200),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
  caption: z.string().max(2200).nullable(),
  hashtags: z.array(z.string().trim().max(60)).max(20),
  creditSource: z.boolean(),
  hook: z.string().max(300).nullable(),
  aspect: z.enum(["9:16", "1:1", "16:9", "original"]),
  design: designSchema,
};

const createBody = z.object({
  ...clipFields,
  title: clipFields.title.default("Clip manual"),
  caption: clipFields.caption.optional(),
  hashtags: clipFields.hashtags.default([]),
  creditSource: clipFields.creditSource.default(true),
  hook: clipFields.hook.optional(),
  aspect: clipFields.aspect.default("9:16"),
  design: designSchema.optional(),
  render: z.boolean().default(false),
});

// The hook is the AI's suggestion and is not edited: a clip shows its own text through design.opening.text.
const patchBody = z.object(clipFields).omit({ hook: true }).partial();

const reframeQuery = z.object({
  start: z.coerce.number().min(0),
  end: z.coerce.number().min(0),
  cropWidth: z.coerce.number().min(0.05).max(1),
});

const publishBody = z.object({
  targets: z
    .array(
      z.object({
        accountId: z.string().uuid(),
        title: z.string().trim().min(1).max(150),
        description: z.string().max(4900).default(""),
        tags: z.array(z.string().trim().min(1).max(100)).max(60).default([]),
        privacy: z.enum(PRIVACIES).default("public"),
      }),
    )
    .min(1)
    .max(10),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  allowRepost: z.boolean().default(false),
});

/**
 * Refuse to post a clip again to an account it already went to (or is waiting to go to), unless the user confirmed
 * the re-upload. Failed attempts do not count. Manual posts carry no account, so they never match.
 */
async function assertNotPostedTo(clipId: string, accountIds: string[], allowRepost: boolean) {
  if (allowRepost || !accountIds.length) return;
  const earlier = await db
    .selectDistinct({ name: schema.socialAccounts.displayName, platform: schema.socialAccounts.platform })
    .from(schema.publications)
    .innerJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.publications.socialAccountId))
    .where(
      and(
        eq(schema.publications.clipId, clipId),
        inArray(schema.publications.socialAccountId, accountIds),
        ne(schema.publications.status, "failed"),
      ),
    );
  if (earlier.length) {
    const names = earlier.map((a) => `${a.name} (${PLATFORM_NAMES[a.platform]})`).join(", ");
    throw new HttpError(409, `Clip ini sudah pernah diposting atau dijadwalkan ke ${names}. Konfirmasi upload ulang untuk tetap mengirim.`);
  }
}

function validateRange(start: number, end: number, duration: number | null) {
  if (end <= start) throw new HttpError(400, "Waktu akhir harus setelah waktu mulai");
  if (end - start < 1) throw new HttpError(400, "Durasi clip minimal 1 detik");
  if (end - start > 600) throw new HttpError(400, "Durasi clip maksimal 10 menit");
  if (duration && start >= duration) throw new HttpError(400, "Waktu mulai melebihi durasi video");
}

export async function clipRoutes(app: FastifyInstance) {
  app.post<{ Params: { pid: string } }>("/api/projects/:pid/clips", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    const body = createBody.parse(req.body);
    const end = project.durationSec ? Math.min(body.endSec, project.durationSec) : body.endSec;
    validateRange(body.startSec, end, project.durationSec);
    const { render, ...fields } = body;
    const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, project.workspaceId));
    const [clip] = await db
      .insert(schema.clips)
      .values({
        ...fields,
        design: fields.design ?? (await loadPresetDesign(ws.id, ws.defaultPresetId)) ?? mergeDesign(),
        hook: fields.hook ?? null,
        endSec: end,
        caption: fields.caption ?? null,
        projectId: project.id,
        createdBy: userId,
        origin: "manual",
        status: "approved",
      })
      .returning();
    await openClipProject(project.id);
    if (render) {
      await startRender(clip, project, ws, userId);
      return { clip: { ...clip, status: "rendering" as const } };
    }
    return { clip };
  });

  // Auto-reframe plan for a range, so the editor preview follows the speaker the way the render will (shared cache).
  app.get<{ Params: { pid: string } }>("/api/projects/:pid/reframe", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    const q = reframeQuery.parse(req.query);
    validateRange(q.start, q.end, project.durationSec);
    if (!exists(paths.source(project.id))) throw new HttpError(410, "Video sumber sudah tidak tersedia");
    return { keyframes: await planReframe(project.id, q.start, q.end - q.start, q.cropWidth) };
  });

  app.patch<{ Params: { cid: string } }>("/api/clips/:cid", async (req) => {
    const userId = await requireUser(req);
    const { clip, project } = await loadClip(userId, req.params.cid);
    const body = patchBody.parse(req.body);
    const start = body.startSec ?? clip.startSec;
    let end = body.endSec ?? clip.endSec;
    if (project.durationSec) end = Math.min(end, project.durationSec);
    validateRange(start, end, project.durationSec);
    const rangeChanged = start !== clip.startSec || end !== clip.endSec;
    // The editor saves every field each time: only a value that differs makes the rendered file outdated.
    const changesOutput =
      rangeChanged ||
      (body.aspect !== undefined && body.aspect !== clip.aspect) ||
      (body.design !== undefined && !isDeepStrictEqual(body.design, clip.design));
    const [updated] = await db
      .update(schema.clips)
      .set({
        ...body,
        endSec: end,
        status: changesOutput ? staleStatus(clip.status) : clip.status,
        // A translation covers the old range only; the new range starts from the original captions again.
        ...(rangeChanged ? { captionSegments: null, captionLang: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.clips.id, clip.id))
      .returning();
    return { clip: updated };
  });

  app.post<{ Params: { cid: string } }>("/api/clips/:cid/approve", async (req) => {
    const userId = await requireUser(req);
    const { clip, project } = await loadClip(userId, req.params.cid);
    const { render } = z.object({ render: z.boolean().default(false) }).parse(req.body ?? {});
    if (render) {
      if (clip.status === "rendering") throw new HttpError(409, "Clip sedang dirender");
      await startRender(clip, project, await getWorkspace(project.workspaceId), userId);
    } else {
      await db
        .update(schema.clips)
        .set({ status: "approved", progress: 0, error: null, updatedAt: new Date() })
        .where(eq(schema.clips.id, clip.id));
    }
    const [updated] = await db.select().from(schema.clips).where(eq(schema.clips.id, clip.id));
    return { clip: updated };
  });

  app.post<{ Params: { cid: string } }>("/api/clips/:cid/reject", async (req) => {
    const userId = await requireUser(req);
    const { clip } = await loadClip(userId, req.params.cid);
    const [updated] = await db
      .update(schema.clips)
      .set({ status: "rejected", updatedAt: new Date() })
      .where(eq(schema.clips.id, clip.id))
      .returning();
    return { clip: updated };
  });

  app.post<{ Params: { cid: string } }>("/api/clips/:cid/render", async (req) => {
    const userId = await requireUser(req);
    const { clip, project } = await loadClip(userId, req.params.cid);
    if (clip.status === "rendering") throw new HttpError(409, "Clip sedang dirender");
    await startRender(clip, project, await getWorkspace(project.workspaceId), userId);
    const [updated] = await db.select().from(schema.clips).where(eq(schema.clips.id, clip.id));
    return { clip: updated };
  });

  /** Approve + render several suggestions at once. */
  app.post<{ Params: { pid: string } }>("/api/projects/:pid/clips/bulk", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    const body = z
      .object({ ids: z.array(z.string().uuid()).min(1).max(50), action: z.enum(["approve", "reject", "render"]) })
      .parse(req.body);
    const rows = await db
      .select()
      .from(schema.clips)
      .where(and(eq(schema.clips.projectId, project.id), inArray(schema.clips.id, body.ids)));
    const ws = await getWorkspace(project.workspaceId);
    if (body.action === "render" && config.billingEnabled) {
      // All or nothing: check the whole batch up front instead of stopping halfway.
      const need = rows.filter((c) => c.status !== "rendering").reduce((n, c) => n + renderCredits(c), 0);
      const have = balanceOf(ws).total;
      if (need > have) {
        throw new HttpError(402, `Kredit tidak cukup untuk render ${rows.length} clip: butuh ${need}, sisa ${have}.`, "INSUFFICIENT_CREDITS");
      }
    }
    for (const c of rows) {
      if (body.action === "reject") {
        await db.update(schema.clips).set({ status: "rejected" }).where(eq(schema.clips.id, c.id));
      } else if (body.action === "approve") {
        await db.update(schema.clips).set({ status: "approved" }).where(eq(schema.clips.id, c.id));
      } else if (c.status !== "rendering") {
        await startRender(c, project, ws, userId);
      }
    }
    return { ok: true, count: rows.length };
  });

  app.delete<{ Params: { cid: string } }>("/api/clips/:cid", async (req) => {
    const userId = await requireUser(req);
    const { clip } = await loadClip(userId, req.params.cid);
    await deleteClips([clip.id]);
    return { ok: true };
  });

  app.get<{ Params: { cid: string }; Querystring: { download?: string } }>("/api/clips/:cid/video", async (req, reply) => {
    const userId = await requireUser(req);
    const { clip } = await loadClip(userId, req.params.cid);
    if (clip.fileExpiredAt) throw new HttpError(410, "File clip sudah dihapus otomatis karena melewati masa simpan plan. Render ulang jika video sumber masih ada.");
    const name = `${clip.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "clip"}.mp4`;
    return sendFile(req, reply, paths.clip(clip.id), { download: req.query.download ? name : undefined });
  });

  app.get<{ Params: { cid: string } }>("/api/clips/:cid/thumb", async (req, reply) => {
    const userId = await requireUser(req);
    const { clip } = await loadClip(userId, req.params.cid);
    return sendFile(req, reply, paths.clipThumb(clip.id));
  });

  // ───── Publish to connected social accounts (now or at a specific time)
  app.post<{ Params: { cid: string } }>("/api/clips/:cid/publish", async (req) => {
    const userId = await requireUser(req);
    const { clip, project } = await loadClip(userId, req.params.cid);
    if (clip.status !== "rendered") throw new HttpError(409, "Render clip terlebih dahulu sebelum dipublikasikan");
    const body = publishBody.parse(req.body);
    const accounts = await db
      .select()
      .from(schema.socialAccounts)
      .where(
        and(
          eq(schema.socialAccounts.workspaceId, project.workspaceId),
          inArray(
            schema.socialAccounts.id,
            body.targets.map((t) => t.accountId),
          ),
        ),
      );
    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    // Check every target before posting to any of them.
    const targets = body.targets.map((t) => {
      const acc = accounts.find((a) => a.id === t.accountId);
      if (!acc) throw new HttpError(400, "Akun sosial media tidak ditemukan di workspace ini");
      assertPrivacySupported(acc.platform, t.privacy);
      return { t, acc };
    });
    await assertNotPostedTo(clip.id, accounts.map((a) => a.id), body.allowRepost);
    const created = [];
    for (const { t, acc } of targets) {
      created.push(
        await addPublication({ clipId: clip.id, account: acc, title: t.title, description: t.description, tags: t.tags, privacy: t.privacy, at: scheduledAt, userId }),
      );
    }
    return { publications: created };
  });

  /**
   * AI upload metadata for the publish form: title, description, hashtags and YouTube tags, written from the
   * clip's own transcript. Uses the workspace's own key when it has BYOK, otherwise the Standard model for 1 credit.
   */
  app.post<{ Params: { cid: string } }>(
    "/api/clips/:cid/publish-suggest",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req) => {
      const userId = await requireUser(req);
      const { clip, project } = await loadClip(userId, req.params.cid);
      const body = z
        .object({
          platforms: z.array(z.enum(PLATFORMS)).max(PLATFORMS.length).default([]),
          hint: z.string().trim().max(300).optional(),
        })
        .parse(req.body ?? {});

      const t = await mainTranscript(project);
      const transcript = segmentsBetween(t?.segments ?? [], clip.startSec, clip.endSec)
        .map((seg) => seg.text.trim())
        .join(" ")
        .slice(0, 6000);
      const { result, credits } = await runAiTask(
        { ws: await getWorkspace(project.workspaceId), userId, credits: PUBLISH_META_CREDITS, reason: "publish_meta", refType: "clip", refId: clip.id },
        (creds) =>
          suggestPublishMeta({
            creds,
            platforms: body.platforms,
            videoTitle: project.title,
            clip: { title: clip.title, hook: clip.hook, reason: clip.reason, hashtags: clip.hashtags, durationSec: clip.endSec - clip.startSec },
            transcript,
            hint: body.hint,
          }),
      );
      return { meta: result.meta, credits };
    },
  );

  /**
   * Translate this clip's captions (Klipin AI Standard for 1 credit, free with BYOK). The translated lines keep
   * the transcript's timings and are stored on the clip; the next render uses them. `to: null` restores the original.
   */
  app.post<{ Params: { cid: string } }>(
    "/api/clips/:cid/translate-captions",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req) => {
      const userId = await requireUser(req);
      const { clip, project } = await loadClip(userId, req.params.cid);
      const { to } = z.object({ to: z.enum(CAPTION_LANGUAGE_CODES).nullable() }).parse(req.body);
      const setCaptions = async (captionSegments: Segment[] | null, captionLang: string | null) => {
        const [updated] = await db
          .update(schema.clips)
          .set({ captionSegments, captionLang, status: staleStatus(clip.status), updatedAt: new Date() })
          .where(eq(schema.clips.id, clip.id))
          .returning();
        return updated;
      };
      if (!to) return { clip: await setCaptions(null, null), credits: 0 };

      const t = await mainTranscript(project);
      const segments = segmentsBetween(t?.segments ?? [], clip.startSec, clip.endSec);
      if (!segments.length) throw new HttpError(400, "Clip ini tidak punya transkrip untuk diterjemahkan");
      if (t?.language === to) return { clip: await setCaptions(null, null), credits: 0 };
      const { result, credits } = await runAiTask(
        { ws: await getWorkspace(project.workspaceId), userId, credits: TRANSLATE_CREDITS, reason: "translate", refType: "clip", refId: clip.id },
        (creds) => translateSegments({ creds, segments, to }),
      );
      return { clip: await setCaptions(result.segments, to), credits };
    },
  );

  /** Put a rendered clip into the next free slot of one or more posting schedules. */
  app.post<{ Params: { cid: string } }>("/api/clips/:cid/queue", async (req) => {
    const userId = await requireUser(req);
    const { clip, project } = await loadClip(userId, req.params.cid);
    if (clip.status !== "rendered") throw new HttpError(409, "Render clip terlebih dahulu");
    const { scheduleIds, ...meta } = z
      .object({
        scheduleIds: z.array(z.string().uuid()).min(1),
        title: z.string().trim().max(150).optional(),
        description: z.string().max(4900).optional(),
        tags: z.array(z.string().trim().min(1).max(100)).max(60).optional(),
        allowRepost: z.boolean().default(false),
      })
      .parse(req.body);
    const { allowRepost, ...queueMeta } = meta;
    const owned = await db
      .select({ id: schema.postingSchedules.id, accountId: schema.postingSchedules.socialAccountId })
      .from(schema.postingSchedules)
      .where(and(eq(schema.postingSchedules.workspaceId, project.workspaceId), inArray(schema.postingSchedules.id, scheduleIds)));
    await assertNotPostedTo(clip.id, owned.map((o) => o.accountId), allowRepost);
    const pubs = await queueClipIntoSchedules(clip.id, owned.map((o) => o.id), userId, queueMeta);
    if (!pubs.length) throw new HttpError(400, "Tidak ada slot jadwal yang tersedia. Periksa jam posting di Pengaturan.");
    return { publications: pubs };
  });

  /** Manual posting: user downloaded the clip and uploaded it themselves — just record it. */
  app.post<{ Params: { cid: string } }>("/api/clips/:cid/manual-post", async (req) => {
    const userId = await requireUser(req);
    const { clip } = await loadClip(userId, req.params.cid);
    const body = z
      .object({ platform: z.enum(PLATFORMS), url: z.string().trim().url().or(z.literal("")).default("") })
      .parse(req.body);
    const [pub] = await db
      .insert(schema.publications)
      .values({
        clipId: clip.id,
        method: "manual",
        platform: body.platform,
        title: clip.title,
        description: clip.caption,
        status: "published",
        scheduledAt: new Date(),
        url: body.url || null,
        createdBy: userId,
      })
      .returning();
    return { publication: pub };
  });

  app.delete<{ Params: { id: string } }>("/api/publications/:id", async (req) => {
    const userId = await requireUser(req);
    const [pub] = await db.select().from(schema.publications).where(eq(schema.publications.id, req.params.id));
    if (!pub) throw new HttpError(404, "Publikasi tidak ditemukan");
    await loadClip(userId, pub.clipId);
    if (["uploading", "processing"].includes(pub.status)) throw new HttpError(409, "Sedang diupload, tidak bisa dibatalkan");
    await db.delete(schema.publications).where(eq(schema.publications.id, pub.id));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/publications/:id/retry", async (req) => {
    const userId = await requireUser(req);
    const [pub] = await db.select().from(schema.publications).where(eq(schema.publications.id, req.params.id));
    if (!pub) throw new HttpError(404, "Publikasi tidak ditemukan");
    await loadClip(userId, pub.clipId);
    if (pub.status !== "failed") throw new HttpError(400, "Hanya publikasi yang gagal yang bisa diulang");
    await db
      .update(schema.publications)
      .set({ status: "queued", error: null, updatedAt: new Date() })
      .where(eq(schema.publications.id, pub.id));
    await enqueue({ kind: "publish", publicationId: pub.id });
    return { ok: true };
  });
}
