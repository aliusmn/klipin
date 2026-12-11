import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { aiTaskCredentials, analysisTier } from "../lib/aiTask.js";
import { analyseWhenReady, DEFAULT_LOOK, loadItems, momentDesign, renderMoments, retryAnalysis, startCompilationAssemble, type Compilation } from "../lib/compilations.js";
import { isProjectClip } from "../lib/clipScope.js";
import { textLookSchema } from "../lib/design.js";
import { assertHasCredits, deleteClips, deleteProjects, GALLERY_SOURCES, getWorkspace, sourceGone } from "../lib/jobs.js";
import { deleteRow, moveRow, openSlot } from "../lib/ordering.js";
import { assembleCredits, renderCredits, suggestCredits } from "../lib/plans.js";
import { loadPresetDesign } from "../lib/presets.js";
import { compilationSourceCredit } from "../lib/sourceCredit.js";

/** Most source videos and moments one compilation may have. */
const MAX_SOURCES = 10;
const MAX_MOMENTS = 10;

const createBody = z
  .object({
    title: z.string().trim().min(1).max(80),
    theme: z.string().trim().min(3).max(500),
    projectIds: z.array(z.string().uuid()).min(1).max(MAX_SOURCES),
    count: z.number().int().min(2).max(MAX_MOMENTS),
    minSec: z.number().int().min(3).max(60),
    maxSec: z.number().int().min(5).max(90),
    aspect: z.enum(["9:16", "1:1", "16:9"]),
    presetId: z.string().uuid().nullable(),
  })
  .refine((b) => b.maxSec >= b.minSec, { message: "Durasi maksimal harus ≥ durasi minimal", path: ["maxSec"] });

const editBody = z.object({ title: z.string().trim().min(1).max(80), look: textLookSchema });

async function loadCompilation(userId: string, id: string) {
  const [c] = await db.select().from(schema.compilations).where(eq(schema.compilations.id, id));
  if (!c) throw new HttpError(404, "Kompilasi tidak ditemukan");
  await requireMember(userId, c.workspaceId);
  return c;
}

async function loadItem(userId: string, id: string) {
  const [item] = await db.select().from(schema.compilationItems).where(eq(schema.compilationItems.id, id));
  if (!item) throw new HttpError(404, "Momen tidak ditemukan");
  return { item, compilation: await loadCompilation(userId, item.compilationId) };
}

/** Moments change only while the compilation is a draft (not being analysed or joined). */
function assertDraft(c: Compilation) {
  if (c.status !== "draft") throw new HttpError(409, c.status === "failed" ? "Analisis AI gagal, coba analisis ulang" : "Kompilasi sedang diproses, tunggu sebentar");
}

const inCompilation = (compilationId: string) => eq(schema.compilationItems.compilationId, compilationId);

export async function compilationRoutes(app: FastifyInstance) {
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/compilations", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const rows = await db.select().from(schema.compilations).where(eq(schema.compilations.workspaceId, req.params.wid)).orderBy(desc(schema.compilations.createdAt));
    const counts = rows.length
      ? await db
          .select({ id: schema.compilationItems.compilationId, n: count() })
          .from(schema.compilationItems)
          .where(inArray(schema.compilationItems.compilationId, rows.map((c) => c.id)))
          .groupBy(schema.compilationItems.compilationId)
      : [];
    return { compilations: rows.map((c) => ({ ...c, moments: counts.find((r) => r.id === c.id)?.n ?? 0 })) };
  });

  /**
   * Create a compilation from imported videos. Videos still being imported (added from the create form as a new
   * upload or YouTube link) are waited for; the AI analysis starts once they are all ready.
   */
  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/compilations", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const body = createBody.parse(req.body);
    const ws = await getWorkspace(req.params.wid);
    const ids = [...new Set(body.projectIds)];
    const projects = await db
      .select()
      .from(schema.projects)
      .where(and(inArray(schema.projects.id, ids), eq(schema.projects.workspaceId, ws.id)));
    if (projects.length !== ids.length) throw new HttpError(404, "Ada video yang tidak ditemukan");
    for (const p of projects) {
      if (!GALLERY_SOURCES.includes(p.sourceType)) throw new HttpError(409, `"${p.title}" bukan video galeri`);
      if (p.status === "failed") throw new HttpError(409, `"${p.title}" gagal diimport. Coba lagi video itu dulu di Galeri.`);
      if (p.status === "ready") sourceGone(p, ws);
    }
    if (body.presetId && !(await loadPresetDesign(ws.id, body.presetId))) throw new HttpError(404, "Preset gaya tidak ditemukan");
    // Fail now rather than in the worker when the AI is not set up or the credits are short (videos still importing
    // have no length yet).
    const tier = analysisTier(ws);
    if (!aiTaskCredentials(ws, tier).byok) assertHasCredits(ws, suggestCredits(tier, projects.reduce((n, p) => n + (p.durationSec ?? 0), 0), body.count));

    const [compilation] = await db
      .insert(schema.compilations)
      .values({
        workspaceId: ws.id,
        createdBy: userId,
        title: body.title,
        theme: body.theme,
        count: body.count,
        minSec: body.minSec,
        maxSec: body.maxSec,
        aspect: body.aspect,
        presetId: body.presetId,
        look: DEFAULT_LOOK,
        sourceProjectIds: ids,
        status: "waiting",
      })
      .returning();
    await analyseWhenReady(compilation.id);
    return { compilation };
  });

  app.get<{ Params: { id: string } }>("/api/compilations/:id", async (req) => {
    const userId = await requireUser(req);
    const c = await loadCompilation(userId, req.params.id);
    const [items, sources, sourceCredit, [resultClip]] = await Promise.all([
      loadItems(c.id),
      db
        .select({ id: schema.projects.id, title: schema.projects.title, status: schema.projects.status, stage: schema.projects.stage, progress: schema.projects.progress })
        .from(schema.projects)
        .where(and(inArray(schema.projects.id, c.sourceProjectIds), eq(schema.projects.workspaceId, c.workspaceId))),
      compilationSourceCredit(c.id),
      c.clipId ? db.select({ id: schema.clips.id, creditSource: schema.clips.creditSource }).from(schema.clips).where(eq(schema.clips.id, c.clipId)) : [],
    ]);
    const pending = items.filter((i) => i.status !== "rendered" || i.fileExpiredAt);
    return {
      compilation: c,
      items,
      sources,
      /** The joined video's clip, whose "credit source" setting the page toggles. */
      resultClip: resultClip ?? null,
      sourceCredit,
      credits: {
        render: pending.reduce((n, i) => n + renderCredits(i), 0),
        assemble: assembleCredits(Math.round(items.reduce((n, i) => n + i.endSec - i.startSec, 0))),
      },
    };
  });

  app.patch<{ Params: { id: string } }>("/api/compilations/:id", async (req) => {
    const userId = await requireUser(req);
    const c = await loadCompilation(userId, req.params.id);
    const body = editBody.parse(req.body);
    const [updated] = await db.update(schema.compilations).set({ ...body, updatedAt: new Date() }).where(eq(schema.compilations.id, c.id)).returning();
    return { compilation: updated };
  });

  /** Deletes the compilation; its moment clips stay in their projects and the joined video stays in Projects. */
  app.delete<{ Params: { id: string } }>("/api/compilations/:id", async (req) => {
    const userId = await requireUser(req);
    const c = await loadCompilation(userId, req.params.id);
    if (c.status === "analyzing" || c.status === "assembling") throw new HttpError(409, "Kompilasi sedang diproses, tunggu sebentar");
    // The moments and the joined video belong to the compilation and go with it; the source videos stay.
    const moments = await db.select({ clipId: schema.compilationItems.clipId }).from(schema.compilationItems).where(inCompilation(c.id));
    await db.delete(schema.compilations).where(eq(schema.compilations.id, c.id));
    await deleteClips(moments.map((m) => m.clipId));
    await deleteProjects([c.projectId]);
    return { ok: true };
  });

  /** Analyse again after the AI or a source import failed (charged again). */
  app.post<{ Params: { id: string } }>("/api/compilations/:id/analyze", async (req) => {
    const userId = await requireUser(req);
    const c = await loadCompilation(userId, req.params.id);
    if (c.status !== "failed") throw new HttpError(409, "Momen kompilasi ini sudah dipilih");
    await retryAnalysis(c);
    return { ok: true };
  });

  /** Render every moment that has no current video. */
  app.post<{ Params: { id: string } }>("/api/compilations/:id/render", async (req) => {
    const userId = await requireUser(req);
    const c = await loadCompilation(userId, req.params.id);
    assertDraft(c);
    return renderMoments(c, await getWorkspace(c.workspaceId), userId);
  });

  app.post<{ Params: { id: string } }>("/api/compilations/:id/assemble", async (req) => {
    const userId = await requireUser(req);
    const c = await loadCompilation(userId, req.params.id);
    await startCompilationAssemble(c, await getWorkspace(c.workspaceId), userId);
    return { ok: true };
  });

  /** Add one of the workspace's clips as a moment, at the end. */
  app.post<{ Params: { id: string } }>("/api/compilations/:id/items", async (req) => {
    const userId = await requireUser(req);
    const c = await loadCompilation(userId, req.params.id);
    assertDraft(c);
    const body = z.object({ clipId: z.string().uuid(), label: z.string().trim().min(1).max(60) }).parse(req.body);
    // A clip project's clip: the moment is a copy of its range, so the clip stays with its project.
    const [clip] = await db
      .select({ projectId: schema.clips.projectId, startSec: schema.clips.startSec, endSec: schema.clips.endSec })
      .from(schema.clips)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.clips.projectId))
      .where(and(eq(schema.clips.id, body.clipId), eq(schema.projects.workspaceId, c.workspaceId), isProjectClip()));
    if (!clip) throw new HttpError(404, "Clip tidak ditemukan");
    const [{ n }] = await db.select({ n: count() }).from(schema.compilationItems).where(inCompilation(c.id));
    if (n >= MAX_MOMENTS) throw new HttpError(400, `Maksimal ${MAX_MOMENTS} momen per kompilasi`);
    const design = await momentDesign(await getWorkspace(c.workspaceId), c.presetId);
    const item = await db.transaction(async (tx) => {
      const [moment] = await tx
        .insert(schema.clips)
        .values({ ...clip, createdBy: userId, origin: "manual", status: "approved", title: body.label, aspect: c.aspect, design })
        .returning({ id: schema.clips.id });
      const position = await openSlot(tx, schema.compilationItems, inCompilation(c.id), undefined);
      const [row] = await tx.insert(schema.compilationItems).values({ compilationId: c.id, clipId: moment.id, position, label: body.label }).returning();
      return row;
    });
    return { item };
  });

  app.patch<{ Params: { id: string } }>("/api/compilation-items/:id", async (req) => {
    const userId = await requireUser(req);
    const { item, compilation } = await loadItem(userId, req.params.id);
    assertDraft(compilation);
    const { label } = z.object({ label: z.string().trim().min(1).max(60) }).parse(req.body);
    await db.update(schema.compilationItems).set({ label, updatedAt: new Date() }).where(eq(schema.compilationItems.id, item.id));
    return { ok: true };
  });

  /** Removes the moment, and its clip with it: the clip belongs to the compilation. */
  app.delete<{ Params: { id: string } }>("/api/compilation-items/:id", async (req) => {
    const userId = await requireUser(req);
    const { item, compilation } = await loadItem(userId, req.params.id);
    assertDraft(compilation);
    await deleteRow(schema.compilationItems, inCompilation(compilation.id), item);
    await deleteClips([item.clipId]);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/compilation-items/:id/move", async (req) => {
    const userId = await requireUser(req);
    const { item, compilation } = await loadItem(userId, req.params.id);
    assertDraft(compilation);
    const { direction } = z.object({ direction: z.enum(["up", "down"]) }).parse(req.body);
    await moveRow(schema.compilationItems, inCompilation(compilation.id), item, direction);
    return { ok: true };
  });
}
