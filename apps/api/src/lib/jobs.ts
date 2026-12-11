import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { ProjectSource } from "../db/schema.js";
import { HttpError } from "../http/guard.js";
import { balanceOf, chargeCredits, effectivePlan, refundCharge, type ChargeInput } from "./credits.js";
import { config } from "../config.js";
import { enqueue, PRIORITY_HIGH, PRIORITY_NORMAL, type JobData } from "./queue.js";
import { renderCredits, suggestCredits } from "./plans.js";
import { byokCredentials, platformAiConfigured, platformCredentials } from "./ai.js";
import { analysisTier } from "./aiTask.js";
import type { ClipDesign } from "./design.js";
import { paths, removeClipFiles, removeQuiet } from "./storage.js";
import { isProjectClip } from "./clipScope.js";

type Workspace = typeof schema.workspaces.$inferSelect;

/** Delete clips and remove their files. */
export async function deleteClips(clipIds: string[]) {
  if (!clipIds.length) return;
  await db.delete(schema.clips).where(inArray(schema.clips.id, clipIds));
  for (const id of clipIds) removeClipFiles(id);
}

/** Delete projects with their clips, and remove their files. */
export async function deleteProjects(projectIds: (string | null)[]) {
  const ids = projectIds.filter((id): id is string => Boolean(id));
  if (!ids.length) return;
  const clipRows = await db.select({ id: schema.clips.id }).from(schema.clips).where(inArray(schema.clips.projectId, ids));
  await db.delete(schema.projects).where(inArray(schema.projects.id, ids));
  for (const id of ids) removeQuiet(paths.projectDir(id));
  for (const c of clipRows) removeClipFiles(c.id);
}

export async function getWorkspace(id: string) {
  const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, id));
  if (!ws) throw new HttpError(404, "Workspace tidak ditemukan");
  return ws;
}

export const queuePriority = (ws: Workspace) => (effectivePlan(ws).priorityQueue ? PRIORITY_HIGH : PRIORITY_NORMAL);

/** The transcript the studio works from: the one in the project's language, otherwise the only one there is. */
export async function mainTranscript(project: { id: string; language: string }) {
  const rows = await db.select().from(schema.transcripts).where(eq(schema.transcripts.projectId, project.id));
  return rows.find((t) => t.language === project.language) ?? rows[0] ?? null;
}

/**
 * Charge, then queue a job; when queueing fails the charge is refunded and `restore` puts the row back. The job
 * refunds the charge itself when it fails.
 */
export async function chargeAndQueue(charge: ChargeInput, job: (chargeId: string | null) => JobData, ws: Workspace, restore: () => Promise<unknown>) {
  let chargeId: string | null = null;
  try {
    chargeId = await chargeCredits(charge);
    await enqueue(job(chargeId), { priority: queuePriority(ws) });
  } catch (err) {
    await refundCharge(chargeId, "enqueue failed");
    await restore();
    throw err;
  }
}

/** Fail fast (before an upload or download) when the workspace has no credits at all. */
export function assertHasCredits(ws: Workspace, min = 1) {
  if (!config.billingEnabled) return;
  const { total } = balanceOf(ws);
  if (total < min) {
    throw new HttpError(402, `Kredit tidak cukup (sisa ${total}). Top-up atau upgrade plan di menu Langganan.`, "INSUFFICIENT_CREDITS");
  }
}

export function sourceGone(project: { sourceExpiredAt: Date | null }, ws: Workspace) {
  if (!project.sourceExpiredAt) return;
  throw new HttpError(
    410,
    `Video sumber sudah dihapus otomatis (masa simpan plan ${effectivePlan(ws).name} ${effectivePlan(ws).keepSourceDays} hari). Import ulang videonya untuk membuat clip baru.`,
  );
}

/** Charge the render, mark the clip as rendering and queue it. The worker refunds the charge if rendering fails. */
export async function startRender(
  clip: { id: string; startSec: number; endSec: number; design: ClipDesign },
  project: { sourceExpiredAt: Date | null },
  ws: Workspace,
  userId: string | null,
) {
  sourceGone(project, ws);
  const chargeId = await chargeCredits({
    workspaceId: ws.id,
    userId,
    amount: renderCredits(clip),
    reason: "render",
    refType: "clip",
    refId: clip.id,
    meta: { seconds: Math.round((clip.endSec - clip.startSec) * 10) / 10 },
  });
  try {
    await db
      .update(schema.clips)
      .set({ status: "rendering", progress: 0, error: null, updatedAt: new Date() })
      .where(eq(schema.clips.id, clip.id));
    await enqueue({ kind: "render", clipId: clip.id, chargeId }, { priority: queuePriority(ws) });
  } catch (err) {
    await refundCharge(chargeId, "enqueue failed");
    throw err;
  }
}

/** Create a project from a YouTube link and queue its import. */
export async function importYoutube(
  ws: Workspace,
  userId: string | null,
  v: { url: string; language: "id" | "en" | "auto"; title?: string; clipProject: boolean },
) {
  assertHasCredits(ws);
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: ws.id,
      createdBy: userId,
      title: v.title || "Video YouTube",
      sourceType: "youtube",
      sourceUrl: v.url,
      language: v.language,
      clipProject: v.clipProject,
    })
    .returning();
  await enqueue({ kind: "ingest", projectId: project.id }, { priority: queuePriority(ws) });
  return project;
}

type SuggestOptions = {
  /** Empty = the workspace default prompt. */
  prompt: string;
  count: number;
  minSec: number;
  maxSec: number;
  /** Auto-cut: render every suggestion right away. */
  autoRender: boolean;
  /** Style preset for the new clips; absent = the workspace default preset. */
  presetId?: string | null;
};

const FALLBACK_PROMPT = "Pilih momen paling menarik dan paling berpotensi viral, dengan hook kuat di awal.";

/** Charge and queue an AI suggestion run on a ready project. The model is decided here, never by the client. */
export async function startSuggestRun(
  project: { id: string; status: string; durationSec: number | null; sourceExpiredAt: Date | null },
  ws: Workspace,
  userId: string | null,
  o: SuggestOptions,
) {
  if (project.status !== "ready") throw new HttpError(409, "Video belum siap. Tunggu transkrip selesai.");
  if (o.maxSec < o.minSec) throw new HttpError(400, "Durasi maksimal harus ≥ durasi minimal");
  sourceGone(project, ws);
  // Klipin AI tiers map to fixed models on our key.
  const mode = ws.aiMode === "byok" && effectivePlan(ws).byok ? "byok" : analysisTier(ws);
  let creds;
  if (mode === "byok") {
    try {
      creds = byokCredentials(ws);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  } else {
    if (!platformAiConfigured(mode)) throw new HttpError(503, "Klipin AI belum dikonfigurasi di server (ANTHROPIC_API_KEY)");
    creds = platformCredentials(mode);
  }
  const credits = suggestCredits(mode, project.durationSec ?? 0, o.count);
  const [run] = await db
    .insert(schema.suggestionRuns)
    .values({
      projectId: project.id,
      userId,
      prompt: o.prompt || ws.defaultPrompt || FALLBACK_PROMPT,
      provider: creds.provider,
      model: creds.model,
      mode,
      credits,
      options: { count: o.count, minSec: o.minSec, maxSec: o.maxSec, autoRender: o.autoRender, presetId: o.presetId },
    })
    .returning();
  let chargeId: string | null;
  try {
    chargeId = await chargeCredits({
      workspaceId: ws.id,
      userId,
      amount: credits,
      reason: "suggest",
      refType: "run",
      refId: run.id,
      meta: { mode, model: creds.model, count: o.count },
    });
  } catch (err) {
    await db.delete(schema.suggestionRuns).where(eq(schema.suggestionRuns.id, run.id));
    throw err;
  }
  await db.update(schema.suggestionRuns).set({ chargeId }).where(eq(schema.suggestionRuns.id, run.id));
  try {
    await enqueue({ kind: "suggest", runId: run.id });
  } catch (err) {
    await refundCharge(chargeId, "enqueue failed");
    throw err;
  }
  await openClipProject(project.id);
  return { ...run, chargeId };
}

/** Imported videos make up the Gallery; joined series/compilation videos belong to their episode or compilation. */
export const GALLERY_SOURCES: ProjectSource[] = ["upload", "youtube"];

/** Clip work started on a Gallery video: list it under Projects. */
export async function openClipProject(projectId: string) {
  await db
    .update(schema.projects)
    .set({ clipProject: true, updatedAt: new Date() })
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.clipProject, false), inArray(schema.projects.sourceType, GALLERY_SOURCES)));
}

/**
 * Remove a clip project: its clips (compilation moments excepted, they belong to their compilation) and AI runs go,
 * the video stays in the Gallery.
 */
export async function closeClipProject(projectId: string) {
  const [busy] = await db
    .select({ id: schema.suggestionRuns.id })
    .from(schema.suggestionRuns)
    .where(and(eq(schema.suggestionRuns.projectId, projectId), inArray(schema.suggestionRuns.status, ["queued", "running"])))
    .limit(1);
  if (busy) throw new HttpError(409, "AI masih mencari momen di proyek ini. Tunggu sampai selesai.");
  const own = await db
    .select({ id: schema.clips.id })
    .from(schema.clips)
    .where(and(eq(schema.clips.projectId, projectId), isProjectClip()));
  await deleteClips(own.map((c) => c.id));
  await db.delete(schema.suggestionRuns).where(eq(schema.suggestionRuns.projectId, projectId));
  await db.update(schema.projects).set({ clipProject: false, updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
}

/** Number of members incl. the owner. */
export async function memberCount(workspaceId: string) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.workspaceMembers)
    .where(eq(schema.workspaceMembers.workspaceId, workspaceId));
  return n;
}
