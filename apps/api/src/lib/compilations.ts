import path from "node:path";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { CompilationStatus, Segment } from "../db/schema.js";
import { HttpError } from "../http/guard.js";
import { pickMoments } from "./ai.js";
import { analysisTier, runAiTask } from "./aiTask.js";
import { joinVideos, storeAssembledVideo } from "./assemble.js";
import { refundCharge } from "./credits.js";
import { mergeDesign, type ClipDesign, type TextLook } from "./design.js";
import { chargeAndQueue, getWorkspace, mainTranscript, startRender } from "./jobs.js";
import { assembleCredits, suggestCredits } from "./plans.js";
import { loadPresetDesign } from "./presets.js";
import { enqueue } from "./queue.js";
import { CANVAS, compilationOverlayAss } from "./render.js";
import { ensureDir, paths, removeQuiet } from "./storage.js";

/**
 * Compilations ("5 funniest moments"): the AI picks moments on a theme across several projects; each moment becomes a
 * clip in its own project (rendered like any clip, so it can be fine-tuned in the studio), and the rendered clips are
 * joined into one video with the compilation's title and numbered labels on top.
 */

export type Compilation = typeof schema.compilations.$inferSelect;
type Workspace = typeof schema.workspaces.$inferSelect;

/** Look of a new compilation's title and labels: bold comic text on a yellow box near the top. */
export const DEFAULT_LOOK: TextLook = { font: "Bangers", size: 76, color: "#111111", box: true, boxColor: "#FFD60A", y: 0.11 };

/** The text shown while moment `index` plays (apps/web/components/compilation.tsx mirrors it). */
const momentLabel = (index: number, label: string) => `${index + 1}. ${label}`;

/** A moment with its clip, in play order. */
export async function loadItems(compilationId: string) {
  return db
    .select({
      id: schema.compilationItems.id,
      position: schema.compilationItems.position,
      label: schema.compilationItems.label,
      clipId: schema.clips.id,
      projectId: schema.clips.projectId,
      startSec: schema.clips.startSec,
      endSec: schema.clips.endSec,
      status: schema.clips.status,
      progress: schema.clips.progress,
      error: schema.clips.error,
      renderedAt: schema.clips.renderedAt,
      fileExpiredAt: schema.clips.fileExpiredAt,
      design: schema.clips.design,
    })
    .from(schema.compilationItems)
    .innerJoin(schema.clips, eq(schema.clips.id, schema.compilationItems.clipId))
    .where(eq(schema.compilationItems.compilationId, compilationId))
    .orderBy(asc(schema.compilationItems.position));
}
type Item = Awaited<ReturnType<typeof loadItems>>[number];

const isPlayable = (i: Item) => i.status === "rendered" && !i.fileExpiredAt;

/**
 * Design of a moment clip: the compilation's preset (or the workspace default) without an opening hook or headline,
 * which would clash with the compilation's own title and labels.
 */
export async function momentDesign(ws: Workspace, presetId: string | null): Promise<ClipDesign> {
  const base = (await loadPresetDesign(ws.id, presetId ?? ws.defaultPresetId)) ?? mergeDesign();
  return { ...base, opening: { ...base.opening, enabled: false }, headline: { ...base.headline, enabled: false } };
}

const setCompilation = (id: string, patch: Partial<typeof schema.compilations.$inferInsert>) =>
  db.update(schema.compilations).set({ ...patch, updatedAt: new Date() }).where(eq(schema.compilations.id, id));

/** Move the compilation's status from one of `from` to `to`; false when another request got there first. */
async function claim(id: string, from: CompilationStatus[], to: CompilationStatus) {
  const rows = await db
    .update(schema.compilations)
    .set({ status: to, error: null, updatedAt: new Date() })
    .where(and(eq(schema.compilations.id, id), inArray(schema.compilations.status, from)))
    .returning({ id: schema.compilations.id });
  return rows.length > 0;
}

const failMessage = (prefix: string, err: unknown) => `${prefix}: ${(err as Error).message}`.slice(0, 1000);

// ───────────────────────────── API actions ─────────────────────────────

/**
 * Queue the AI analysis of a waiting compilation once every source video is imported. Until then it keeps waiting
 * (called again whenever one of them finishes or fails); a source that failed to import fails the compilation.
 */
export async function analyseWhenReady(compilationId: string) {
  const [c] = await db.select().from(schema.compilations).where(eq(schema.compilations.id, compilationId));
  if (c?.status !== "waiting") return;
  // Source videos deleted meanwhile are left out.
  const sources = c.sourceProjectIds.length
    ? await db
        .select({ title: schema.projects.title, status: schema.projects.status })
        .from(schema.projects)
        .where(inArray(schema.projects.id, c.sourceProjectIds))
    : [];
  const failed = sources.find((s) => s.status === "failed");
  if (!sources.length || failed) {
    const error = failed
      ? `Video "${failed.title}" gagal diimport. Coba lagi video itu di Galeri, lalu analisis ulang.`
      : "Semua video sumber sudah dihapus";
    await db
      .update(schema.compilations)
      .set({ status: "failed", error, updatedAt: new Date() })
      .where(and(eq(schema.compilations.id, c.id), eq(schema.compilations.status, "waiting")));
    return;
  }
  if (sources.some((s) => s.status !== "ready")) return;
  if (await claim(c.id, ["waiting"], "analyzing")) await enqueue({ kind: "compilation-analyze", compilationId: c.id });
}

/** A source video finished importing, failed, or was deleted: compilations waiting for it may go on. */
export async function sourceSettled(projectId: string) {
  const waiting = await db
    .select({ id: schema.compilations.id })
    .from(schema.compilations)
    .where(and(eq(schema.compilations.status, "waiting"), sql`${schema.compilations.sourceProjectIds} @> ${JSON.stringify([projectId])}::jsonb`));
  for (const c of waiting) await analyseWhenReady(c.id);
}

/** Analyse again after the AI (or a source import) failed. */
export async function retryAnalysis(c: Compilation) {
  if (!(await claim(c.id, ["failed"], "waiting"))) throw new HttpError(409, "Kompilasi sedang diproses");
  await analyseWhenReady(c.id);
}

/** Render every moment clip that has no current video yet; stops at the first one the credits do not cover. */
export async function renderMoments(c: Compilation, ws: Workspace, userId: string) {
  const todo = (await loadItems(c.id)).filter((i) => i.status !== "rendering" && !isPlayable(i));
  for (const [n, item] of todo.entries()) {
    const [clip] = await db.select().from(schema.clips).where(eq(schema.clips.id, item.clipId));
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, clip.projectId));
    try {
      await startRender(clip, project, ws, userId);
    } catch (err) {
      if (n === 0) throw err;
      return { started: n, note: `Render berhenti setelah ${n} momen: ${(err as Error).message}` };
    }
  }
  return { started: todo.length, note: null };
}

/** Charge and queue joining the moments. Every moment clip needs a current rendered video. */
export async function startCompilationAssemble(c: Compilation, ws: Workspace, userId: string) {
  const items = await loadItems(c.id);
  if (!items.length) throw new HttpError(409, "Kompilasi belum punya momen");
  const missing = items.filter((i) => !isPlayable(i)).map((i) => i.position + 1);
  if (missing.length) throw new HttpError(409, `Render dulu momen ${missing.join(", ")}`);
  if (!(await claim(c.id, ["draft"], "assembling"))) throw new HttpError(409, "Kompilasi sedang diproses");
  const seconds = Math.round(items.reduce((n, i) => n + i.endSec - i.startSec, 0));
  await chargeAndQueue(
    { workspaceId: ws.id, userId, amount: assembleCredits(seconds), reason: "assemble", refType: "compilation", refId: c.id, meta: { seconds } },
    (chargeId) => ({ kind: "compilation-assemble", compilationId: c.id, chargeId }),
    ws,
    () => setCompilation(c.id, { status: "draft" }),
  );
}

// ───────────────────────────── Worker jobs ─────────────────────────────

/** The AI picks the moments; each becomes a clip in its project. A failure leaves the compilation "failed". */
export async function analyzeCompilationJob(compilationId: string) {
  const [c] = await db.select().from(schema.compilations).where(eq(schema.compilations.id, compilationId));
  if (!c) return;
  try {
    const ws = await getWorkspace(c.workspaceId);
    const projects = await db
      .select()
      .from(schema.projects)
      .where(and(inArray(schema.projects.id, c.sourceProjectIds), eq(schema.projects.workspaceId, c.workspaceId), eq(schema.projects.status, "ready")));
    // In the order the user chose; projects that went away or lost their source are skipped.
    const sources: { project: (typeof projects)[number]; segments: Segment[]; durationSec: number }[] = [];
    for (const id of c.sourceProjectIds) {
      const p = projects.find((x) => x.id === id);
      const t = p && !p.sourceExpiredAt ? await mainTranscript(p) : null;
      if (p && t?.segments.length) sources.push({ project: p, segments: t.segments, durationSec: p.durationSec ?? t.segments[t.segments.length - 1].end });
    }
    if (!sources.length) throw new Error("Tidak ada video sumber yang siap dengan transkrip");

    const tier = analysisTier(ws);
    const totalSec = sources.reduce((n, s) => n + s.durationSec, 0);
    const { result } = await runAiTask(
      { ws, userId: c.createdBy, tier, credits: suggestCredits(tier, totalSec, c.count), reason: "suggest", refType: "compilation", refId: c.id },
      (creds) =>
        pickMoments({
          creds,
          theme: c.theme,
          videos: sources.map((s) => ({ title: s.project.title, durationSec: s.durationSec, segments: s.segments })),
          count: c.count,
          minSec: c.minSec,
          maxSec: c.maxSec,
        }),
    );
    if (!result.moments.length) throw new Error("AI tidak menemukan momen yang cocok. Coba ubah tema atau tambah video.");

    const design = await momentDesign(ws, c.presetId);
    await db.transaction(async (tx) => {
      const clips = await tx
        .insert(schema.clips)
        .values(
          result.moments.map((m) => ({
            projectId: sources[m.video].project.id,
            createdBy: c.createdBy,
            origin: "ai" as const,
            status: "approved" as const,
            title: m.label,
            score: m.score,
            startSec: m.startSec,
            endSec: m.endSec,
            aspect: c.aspect,
            design,
          })),
        )
        .returning({ id: schema.clips.id });
      await tx.insert(schema.compilationItems).values(result.moments.map((m, position) => ({ compilationId: c.id, clipId: clips[position].id, position, label: m.label })));
      await tx.update(schema.compilations).set({ status: "draft", error: null, updatedAt: new Date() }).where(eq(schema.compilations.id, c.id));
    });
  } catch (err) {
    await setCompilation(c.id, { status: "failed", error: failMessage("AI gagal memilih momen", err) });
    throw err;
  }
}

/** Join the rendered moment clips under the title and labels, then store the result. A failure refunds. */
export async function assembleCompilationJob(compilationId: string, chargeId: string | null) {
  const [c] = await db.select().from(schema.compilations).where(eq(schema.compilations.id, compilationId));
  if (!c) return refundCharge(chargeId, "compilation deleted");
  const work = ensureDir(path.join(paths.tmp(), `compilation-${c.id}`));
  try {
    const items = await loadItems(c.id);
    if (!items.length || !items.every(isPlayable)) throw new Error("Ada momen yang belum dirender");
    const [W, H] = CANVAS[c.aspect]!;
    const video = path.join(work, "compilation.mp4");
    await joinVideos(
      items.map((i) => ({ file: paths.clip(i.clipId) })),
      { w: W, h: H },
      video,
      (durations) => {
        let t = 0;
        const labels = items.map((item, i) => {
          const start = t;
          t += durations[i];
          return { start, end: t, text: momentLabel(i, item.label) };
        });
        return compilationOverlayAss({ W, H, look: c.look, title: c.title, labels });
      },
    );
    const { projectId, clipId } = await storeAssembledVideo(
      {
        workspaceId: c.workspaceId,
        createdBy: c.createdBy,
        projectId: c.projectId,
        clipId: c.clipId,
        title: c.title,
        sourceType: "compilation",
        language: "auto",
        aspect: c.aspect,
        link: (projectId) => setCompilation(c.id, { projectId }),
      },
      video,
    );
    await setCompilation(c.id, { status: "draft", projectId, clipId, assembledAt: new Date() });
  } catch (err) {
    await refundCharge(chargeId, "compilation assemble failed");
    await setCompilation(c.id, { status: "draft", error: failMessage("Video kompilasi gagal digabung", err) });
    throw err;
  } finally {
    removeQuiet(work);
  }
}
