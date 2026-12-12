import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { FINISHED_STATUSES } from "../db/schema.js";
import { HttpError, isUuid, loadProject, requireMember, requireUser } from "../http/guard.js";
import { sendFile } from "../http/sendFile.js";
import { enqueue } from "../lib/queue.js";
import { ensureDir, paths, removeQuiet } from "../lib/storage.js";
import { isYoutubeUrl } from "../lib/media.js";
import { sourceSettled } from "../lib/compilations.js";
import { projectSourceCredit } from "../lib/sourceCredit.js";
import { isMomentOf, isProjectClip } from "../lib/clipScope.js";
import { toSrt } from "../lib/transcript.js";
import { chargeCredits, refundCharge } from "../lib/credits.js";
import {
  assertHasCredits,
  closeClipProject,
  deleteProjects,
  GALLERY_SOURCES,
  getWorkspace,
  importYoutube,
  openClipProject,
  queuePriority,
  sourceGone,
  startSuggestRun,
} from "../lib/jobs.js";
import { whisperCredits } from "../lib/plans.js";
import { regeneratePromptVideo } from "../lib/promptVideos.js";

const language = z.enum(["id", "en", "auto"]).default("auto");

const suggestBody = z.object({
  prompt: z.string().trim().max(2000).default(""),
  count: z.coerce.number().int().min(1).max(20).default(5),
  minSec: z.coerce.number().min(5).max(600).default(20),
  maxSec: z.coerce.number().min(5).max(600).default(60),
  /** Auto-cut: render every suggestion right away. */
  autoRender: z.boolean().default(false),
});

const segmentSchema = z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(2000) });

/** What a video made in Klipin was made from (series episode, compilation, prompt), for its page; null for imports. */
async function assembledFrom(project: { id: string; sourceType: string }) {
  if (project.sourceType === "series") {
    const [e] = await db
      .select({ seriesId: schema.episodes.seriesId, episodeId: schema.episodes.id, seriesTitle: schema.series.title, episodeTitle: schema.episodes.title })
      .from(schema.episodes)
      .innerJoin(schema.series, eq(schema.series.id, schema.episodes.seriesId))
      .where(eq(schema.episodes.projectId, project.id));
    return e ? { kind: "series" as const, ...e } : null;
  }
  if (project.sourceType === "compilation") {
    const [c] = await db
      .select({ compilationId: schema.compilations.id, title: schema.compilations.title, theme: schema.compilations.theme })
      .from(schema.compilations)
      .where(eq(schema.compilations.projectId, project.id));
    return c ? { kind: "compilation" as const, ...c } : null;
  }
  if (project.sourceType === "prompt") {
    const [v] = await db
      .select({ promptVideoId: schema.promptVideos.id, prompt: schema.promptVideos.prompt, aspect: schema.promptVideos.aspect, durationSec: schema.promptVideos.durationSec })
      .from(schema.promptVideos)
      .where(eq(schema.promptVideos.projectId, project.id));
    return v ? { kind: "prompt" as const, ...v } : null;
  }
  return null;
}

export async function projectRoutes(app: FastifyInstance) {
  // ───── Create from YouTube link
  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/projects/youtube", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const body = z
      .object({ url: z.string().trim().url(), language, title: z.string().trim().max(200).optional(), clipProject: z.boolean().default(false) })
      .parse(req.body);
    if (!isYoutubeUrl(body.url)) throw new HttpError(400, "Link harus berupa URL YouTube");
    const project = await importYoutube(await getWorkspace(req.params.wid), userId, body);
    return { project };
  });

  // ───── Create from file upload (streamed straight to disk; fields must precede the file part)
  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/projects/upload", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const ws = await getWorkspace(req.params.wid);
    assertHasCredits(ws);
    const fields: Record<string, string> = {};
    let projectId: string | null = null;

    for await (const part of req.parts()) {
      if (part.type === "field") {
        fields[part.fieldname] = String(part.value ?? "");
        continue;
      }
      if (projectId) {
        part.file.resume();
        continue;
      }
      const ext = path.extname(part.filename || "").toLowerCase();
      if (!/^video\//.test(part.mimetype) && ![".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"].includes(ext)) {
        part.file.resume();
        throw new HttpError(400, "File harus berupa video (mp4, mov, mkv, webm)");
      }
      const lang = language.parse(fields.language || "auto");
      const title = (fields.title || part.filename || "Video").replace(/\.[^.]+$/, "").slice(0, 200);
      const [project] = await db
        .insert(schema.projects)
        .values({
          workspaceId: req.params.wid,
          createdBy: userId,
          title,
          sourceType: "upload",
          language: lang,
          stage: "uploading",
          clipProject: fields.clipProject === "true",
        })
        .returning();
      projectId = project.id;
      const dir = ensureDir(paths.projectDir(project.id));
      const target = path.join(dir, `upload${ext || ".mp4"}`);
      try {
        await pipeline(part.file, fs.createWriteStream(target));
        if (part.file.truncated) throw new HttpError(413, "File terlalu besar");
      } catch (err) {
        await db.delete(schema.projects).where(eq(schema.projects.id, project.id));
        removeQuiet(dir);
        throw err;
      }
    }
    if (!projectId) throw new HttpError(400, "Tidak ada file video yang diupload");
    await db.update(schema.projects).set({ stage: null }).where(eq(schema.projects.id, projectId));
    await enqueue({ kind: "ingest", projectId }, { priority: queuePriority(ws) });
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
    return { project };
  });

  // ───── Project detail (everything the editor needs in one call)
  // `compilation`: open the video to fine-tune that compilation's moments on it, instead of the clip project's clips.
  app.get<{ Params: { pid: string }; Querystring: { compilation?: string } }>("/api/projects/:pid", async (req) => {
    const userId = await requireUser(req);
    if (!isUuid(req.params.pid)) throw new HttpError(404, "Project tidak ditemukan");
    const { project, member } = await loadProject(userId, req.params.pid);
    const cid = req.query.compilation;
    let momentsOf: { id: string; title: string } | null = null;
    if (cid) {
      if (!isUuid(cid)) throw new HttpError(404, "Kompilasi tidak ditemukan");
      [momentsOf] = await db
        .select({ id: schema.compilations.id, title: schema.compilations.title })
        .from(schema.compilations)
        .where(and(eq(schema.compilations.id, cid), eq(schema.compilations.workspaceId, project.workspaceId)));
      if (!momentsOf) throw new HttpError(404, "Kompilasi tidak ditemukan");
    }
    const [transcriptRows, clips, runs] = await Promise.all([
      db.select().from(schema.transcripts).where(eq(schema.transcripts.projectId, project.id)),
      db
        .select()
        .from(schema.clips)
        .where(and(eq(schema.clips.projectId, project.id), momentsOf ? isMomentOf(momentsOf.id) : isProjectClip()))
        .orderBy(asc(schema.clips.startSec)),
      db
        .select()
        .from(schema.suggestionRuns)
        .where(eq(schema.suggestionRuns.projectId, project.id))
        .orderBy(desc(schema.suggestionRuns.createdAt))
        .limit(20),
    ]);
    const clipIds = clips.map((c) => c.id);
    const pubs = clipIds.length
      ? await db
          .select({
            id: schema.publications.id,
            clipId: schema.publications.clipId,
            platform: schema.publications.platform,
            status: schema.publications.status,
            url: schema.publications.url,
            error: schema.publications.error,
            warning: schema.publications.warning,
            scheduledAt: schema.publications.scheduledAt,
            createdAt: schema.publications.createdAt,
            method: schema.publications.method,
            stats: schema.publications.stats,
            socialAccountId: schema.publications.socialAccountId,
            accountName: schema.socialAccounts.displayName,
          })
          .from(schema.publications)
          .leftJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.publications.socialAccountId))
          .where(inArray(schema.publications.clipId, clipIds))
          .orderBy(desc(schema.publications.createdAt))
      : [];
    return {
      project,
      role: member.role,
      transcripts: transcriptRows,
      clips,
      runs,
      publications: pubs,
      sourceCredit: await projectSourceCredit(project),
      origin: await assembledFrom(project),
      momentsOf,
    };
  });

  app.patch<{ Params: { pid: string } }>("/api/projects/:pid", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    const body = z.object({ title: z.string().trim().min(1).max(200) }).parse(req.body);
    const [updated] = await db
      .update(schema.projects)
      .set({ title: body.title, updatedAt: new Date() })
      .where(eq(schema.projects.id, project.id))
      .returning();
    return { project: updated };
  });

  app.delete<{ Params: { pid: string } }>("/api/projects/:pid", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    await deleteProjects([project.id]);
    await sourceSettled(project.id);
    return { ok: true };
  });

  // ───── Clip project of a Gallery video
  app.post<{ Params: { pid: string } }>("/api/projects/:pid/clip-project", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    if (!GALLERY_SOURCES.includes(project.sourceType)) throw new HttpError(400, "Video ini bukan video galeri");
    await openClipProject(project.id);
    return { ok: true };
  });

  app.delete<{ Params: { pid: string } }>("/api/projects/:pid/clip-project", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    if (!project.clipProject) throw new HttpError(400, "Video ini bukan proyek klip");
    await closeClipProject(project.id);
    return { ok: true };
  });

  app.post<{ Params: { pid: string } }>("/api/projects/:pid/retry", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    if (project.status !== "failed") throw new HttpError(400, "Project tidak dalam status gagal");
    if (project.sourceType === "series") throw new HttpError(400, "Video episode dibuat ulang dengan menggabung ulang di halaman episodenya");
    if (project.sourceType === "compilation") throw new HttpError(400, "Video kompilasi dibuat ulang dengan menggabung ulang di halaman kompilasinya");
    const ws = await getWorkspace(project.workspaceId);
    if (project.sourceType === "prompt") {
      await regeneratePromptVideo(project.id, null, ws, userId);
      return { ok: true };
    }
    sourceGone(project, ws);
    await db
      .update(schema.projects)
      .set({ status: "queued", error: null, progress: 0, updatedAt: new Date() })
      .where(eq(schema.projects.id, project.id));
    await enqueue({ kind: "ingest", projectId: project.id }, { priority: queuePriority(ws) });
    return { ok: true };
  });

  // ───── Transcript
  app.post<{ Params: { pid: string } }>("/api/projects/:pid/transcribe", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    const body = z.object({ language }).parse(req.body ?? {});
    if (!FINISHED_STATUSES.includes(project.status)) throw new HttpError(409, "Project masih diproses");
    const ws = await getWorkspace(project.workspaceId);
    sourceGone(project, ws);
    if (!project.durationSec) throw new HttpError(409, "Video belum selesai diproses");
    const chargeId = await chargeCredits({
      workspaceId: ws.id,
      userId,
      amount: whisperCredits(project.durationSec),
      reason: "whisper",
      refType: "project",
      refId: project.id,
    });
    await db
      .update(schema.projects)
      .set({ language: body.language, status: "transcribing", stage: "transcribing", progress: 0, error: null })
      .where(eq(schema.projects.id, project.id));
    try {
      await enqueue({ kind: "transcribe", projectId: project.id, force: true, chargeId }, { priority: queuePriority(ws) });
    } catch (err) {
      await refundCharge(chargeId, "enqueue failed");
      throw err;
    }
    return { ok: true };
  });

  app.put<{ Params: { pid: string } }>("/api/projects/:pid/transcript", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    const body = z
      .object({ language: z.string().min(2).max(10), segments: z.array(segmentSchema).max(20000) })
      .parse(req.body);
    const segments = body.segments
      .filter((s) => s.end > s.start)
      .sort((a, b) => a.start - b.start)
      .map((s) => ({ ...s, text: s.text.trim() }));
    await db
      .insert(schema.transcripts)
      .values({ projectId: project.id, language: body.language, source: "manual", segments })
      .onConflictDoUpdate({
        target: [schema.transcripts.projectId, schema.transcripts.language],
        set: { segments, source: "manual", updatedAt: new Date() },
      });
    return { ok: true };
  });

  app.get<{ Params: { pid: string }; Querystring: { lang?: string; format?: string } }>(
    "/api/projects/:pid/transcript/download",
    async (req, reply) => {
      const userId = await requireUser(req);
      const { project } = await loadProject(userId, req.params.pid);
      const rows = await db.select().from(schema.transcripts).where(eq(schema.transcripts.projectId, project.id));
      const t = rows.find((r) => r.language === req.query.lang) ?? rows[0];
      if (!t) throw new HttpError(404, "Transkrip belum tersedia");
      const safe = project.title.replace(/[^\w\- ]+/g, "").slice(0, 60) || "transcript";
      if (req.query.format === "txt") {
        reply.header("content-type", "text/plain; charset=utf-8");
        reply.header("content-disposition", `attachment; filename="${safe}.${t.language}.txt"`);
        return t.segments.map((s) => s.text).join("\n");
      }
      reply.header("content-type", "application/x-subrip; charset=utf-8");
      reply.header("content-disposition", `attachment; filename="${safe}.${t.language}.srt"`);
      return toSrt(t.segments);
    },
  );

  // ───── Media
  app.get<{ Params: { pid: string } }>("/api/projects/:pid/video", async (req, reply) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    if (project.sourceExpiredAt) throw new HttpError(410, "Video sumber sudah dihapus karena melewati masa simpan plan");
    return sendFile(req, reply, paths.source(project.id));
  });

  app.get<{ Params: { pid: string } }>("/api/projects/:pid/thumb", async (req, reply) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    return sendFile(req, reply, paths.thumb(project.id));
  });

  // ───── AI suggestions
  app.post<{ Params: { pid: string } }>("/api/projects/:pid/suggest", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    const body = suggestBody.parse(req.body ?? {});
    const run = await startSuggestRun(project, await getWorkspace(project.workspaceId), userId, body);
    return { run };
  });

  app.delete<{ Params: { pid: string } }>("/api/projects/:pid/suggestions", async (req) => {
    const userId = await requireUser(req);
    const { project } = await loadProject(userId, req.params.pid);
    await db
      .delete(schema.clips)
      .where(and(eq(schema.clips.projectId, project.id), inArray(schema.clips.status, ["suggested", "rejected"]), isProjectClip()));
    return { ok: true };
  });
}
