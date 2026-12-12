import fs from "node:fs";
import path from "node:path";
import { Worker, type Job } from "bullmq";
import { eq } from "drizzle-orm";
import { config } from "./config.js";
import { db, schema } from "./db/index.js";
import { FINISHED_STATUSES, type Segment } from "./db/schema.js";
import { QUEUE_HEAVY, QUEUE_LIGHT, redisConnection, type JobData } from "./lib/queue.js";
import { ensureDir, exists, paths, removeQuiet } from "./lib/storage.js";
import {
  defaultCoverSec,
  extractAudio,
  makeThumbnail,
  normaliseSource,
  prepareProjectMedia,
  probe,
  ytDownload,
  ytMetadata,
  ytSubtitles,
} from "./lib/media.js";
import { parseVtt, whisperTranscribe } from "./lib/transcript.js";
import { byokCredentials, platformCredentials, suggestClips } from "./lib/ai.js";
import { chargeCredits, effectivePlan, expireTopups, refundCharge, renewDuePeriods } from "./lib/credits.js";
import { getWorkspace, mainTranscript, startRender } from "./lib/jobs.js";
import { aiCostUsd, importCredits, PLANS, whisperCredits, type AiUsage } from "./lib/plans.js";
import { PUBLISHERS } from "./lib/social.js";
import { accessTokenFor } from "./lib/accounts.js";
import { notifyClipsReady, notifyLowCredits, notifyPlanExpiring, notifyPublishFailed, notifySafely } from "./lib/notify.js";
import { refreshPostStats } from "./lib/stats.js";
import { renderClip } from "./lib/render.js";
import { mergeDesign, soundForMood } from "./lib/design.js";
import { loadPresetDesign } from "./lib/presets.js";
import { failChannelVideo, isChannelProject, settleChannelVideo, startChannelClips, tickChannels } from "./lib/channels.js";
import { queueClipIntoSchedules } from "./lib/schedule.js";
import { postDescription } from "./lib/sourceCredit.js";
import { analyzeCompilationJob, sourceSettled, assembleCompilationJob } from "./lib/compilations.js";
import { isCompilationMoment } from "./lib/clipScope.js";
import { assembleEpisodeJob, characterSheetJob, shotVideoJob, writeEpisodeJob } from "./lib/series.js";
import { promptVideoJob } from "./lib/promptVideos.js";
import { enqueue } from "./lib/queue.js";
import { and, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";

ensureDir(config.storageDir);
ensureDir(paths.clipDir());

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

/** Throttled progress writer so ffmpeg/whisper output doesn't hammer the database. */
function progressWriter(update: (pct: number) => Promise<unknown>) {
  let last = -1;
  let lastAt = 0;
  return (pct: number) => {
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    const now = Date.now();
    if (p !== last && now - lastAt > 800) {
      last = p;
      lastAt = now;
      update(p).catch(() => {});
    }
  };
}

/** Channel-watch follow-ups never fail the job that triggered them; problems are logged. */
const channelStep = (task: Promise<unknown>) => task.catch((err) => log("channel watch error", err));

async function setProject(id: string, patch: Partial<typeof schema.projects.$inferInsert>) {
  await db.update(schema.projects).set({ ...patch, updatedAt: new Date() }).where(eq(schema.projects.id, id));
}

// ───────────────────────────── Ingest ─────────────────────────────

async function ingest(projectId: string, charges: string[]) {
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
  if (!project) return;
  const dir = ensureDir(paths.projectDir(projectId));
  const source = paths.source(projectId);
  let raw: string;
  const ws = await getWorkspace(project.workspaceId);
  const plan = effectivePlan(ws);
  let charged = false;
  /** Enforce the plan's max length and take the import credits once the duration is known (before heavy work). */
  const chargeImport = async (durationSec: number) => {
    if (charged || !(durationSec > 0)) return;
    if (durationSec > plan.maxVideoMin * 60) {
      throw new Error(
        `Durasi video ${Math.ceil(durationSec / 60)} menit melebihi batas plan ${plan.name} (${plan.maxVideoMin} menit). Upgrade plan atau potong videonya dulu.`,
      );
    }
    const id = await chargeCredits({
      workspaceId: ws.id,
      userId: project.createdBy,
      amount: importCredits(durationSec),
      reason: "import",
      refType: "project",
      refId: projectId,
      meta: { minutes: Math.ceil(durationSec / 60) },
    });
    if (id) charges.push(id);
    charged = true;
  };

  if (project.sourceType === "youtube") {
    await setProject(projectId, { status: "downloading", stage: "Mengambil info video", progress: 0, error: null });
    const meta = await ytMetadata(project.sourceUrl!);
    if (project.title === "Video YouTube") await setProject(projectId, { title: meta.title.slice(0, 200) });
    await chargeImport(meta.duration);
    await setProject(projectId, { stage: "Mengunduh dari YouTube" });
    const prog = progressWriter((p) => setProject(projectId, { progress: p }));
    raw = await ytDownload(project.sourceUrl!, path.join(dir, "download.mp4"), prog);
  } else {
    const upload = fs.readdirSync(dir).find((f) => f.startsWith("upload."));
    if (!upload) {
      if (exists(source)) raw = source;
      else throw new Error("File upload tidak ditemukan");
    } else raw = path.join(dir, upload);
  }

  if (raw !== source) {
    const info = await probe(raw);
    await chargeImport(info.durationSec);
    await setProject(projectId, { status: "processing", stage: "Menyiapkan video", progress: 0 });
    const prog = progressWriter((p) => setProject(projectId, { progress: p }));
    await normaliseSource(raw, source, prog, info.durationSec);
    removeQuiet(raw);
  }

  const info = await probe(source);
  await chargeImport(info.durationSec);
  if (!info.hasAudio) throw new Error("Video tidak memiliki audio sehingga tidak bisa ditranskrip");
  await setProject(projectId, {
    status: "processing",
    stage: "Membuat waveform",
    durationSec: info.durationSec,
    width: info.width,
    height: info.height,
    fps: info.fps,
  });
  await setProject(projectId, await prepareProjectMedia(projectId, info.durationSec));

  await transcribe(projectId, false, charges);
}

// ───────────────────────────── Transcribe ─────────────────────────────

/** `force` runs are prepaid by the API; otherwise a whisper run is charged here, right before it starts. */
async function transcribe(projectId: string, force: boolean, charges: string[]) {
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
  if (!project) return;
  await setProject(projectId, { status: "transcribing", stage: "Membuat transkrip", progress: 0 });

  let segments: Segment[] | null = null;
  let language: string = project.language;
  let source: "youtube" | "whisper" = "whisper";

  // 1) YouTube captions (free, instant) when available.
  // `force` = user asked to re-transcribe locally, so skip YouTube captions.
  if (!force && project.sourceType === "youtube" && project.sourceUrl) {
    const langs: Array<"id" | "en"> = project.language === "auto" ? ["id", "en"] : [project.language];
    for (const lang of langs) {
      await setProject(projectId, { stage: `Mencari caption YouTube (${lang.toUpperCase()})` });
      removeQuiet(paths.subsDir(projectId));
      const vtt = await ytSubtitles(project.sourceUrl, lang, paths.subsDir(projectId));
      if (vtt) {
        const parsed = parseVtt(fs.readFileSync(vtt, "utf8"));
        if (parsed.length > 3) {
          segments = parsed;
          language = lang;
          source = "youtube";
          break;
        }
      }
    }
  }

  // 2) Local whisper.cpp — offline speech-to-text for uploads or videos without captions.
  if (!segments) {
    if (!force && project.durationSec) {
      const id = await chargeCredits({
        workspaceId: project.workspaceId,
        userId: project.createdBy,
        amount: whisperCredits(project.durationSec),
        reason: "whisper",
        refType: "project",
        refId: projectId,
      });
      if (id) charges.push(id);
    }
    if (!exists(paths.audio(projectId))) await extractAudio(paths.source(projectId), paths.audio(projectId));
    await setProject(projectId, { stage: "Transkripsi lokal (whisper.cpp)" });
    const prog = progressWriter((p) => setProject(projectId, { progress: p }));
    const res = await whisperTranscribe(
      paths.audio(projectId),
      project.language,
      paths.projectDir(projectId),
      prog,
    );
    segments = res.segments;
    language = res.language === "auto" ? "id" : res.language;
  }

  await db
    .insert(schema.transcripts)
    .values({ projectId, language, source, segments })
    .onConflictDoUpdate({
      target: [schema.transcripts.projectId, schema.transcripts.language],
      set: { segments, source, updatedAt: new Date() },
    });
  await setProject(projectId, { status: "ready", stage: null, progress: 100, error: null });
  log(`project ${projectId}: transcript ready (${source}, ${language}, ${segments.length} segments)`);
}

// ───────────────────────────── AI suggestions ─────────────────────────────

async function suggest(runId: string) {
  const [run] = await db.select().from(schema.suggestionRuns).where(eq(schema.suggestionRuns.id, runId));
  if (!run) return;
  await db.update(schema.suggestionRuns).set({ status: "running" }).where(eq(schema.suggestionRuns.id, runId));
  try {
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, run.projectId));
    const t = await mainTranscript(project);
    if (!t || !t.segments.length) throw new Error("Transkrip kosong — tidak ada yang bisa dianalisis");

    const ws = await getWorkspace(project.workspaceId);
    const creds =
      run.mode === "byok"
        ? { ...byokCredentials(ws), model: run.model }
        : run.mode === "premium" || run.mode === "standard"
          ? platformCredentials(run.mode)
          : platformCredentials("standard");
    const result = await suggestClips({
      creds,
      prompt: run.prompt,
      segments: t.segments,
      durationSec: project.durationSec ?? t.segments[t.segments.length - 1].end,
      title: project.title,
      count: run.options.count,
      minSec: run.options.minSec,
      maxSec: run.options.maxSec,
    });
    await logUsage(runId, run.mode, result.model, result.usage);
    const suggestions = result.suggestions;
    if (!suggestions.length) throw new Error("AI tidak menemukan clip yang cocok. Coba ubah prompt atau rentang durasi.");

    const autoRender = Boolean(run.options.autoRender);
    // A style preset is the user's choice of opening too; without one, the AI picks template and sound per clip.
    const preset = await loadPresetDesign(ws.id, run.options.presetId ?? ws.defaultPresetId);
    const inserted = await db.insert(schema.clips).values(
      suggestions.map((s) => {
        const design = preset ? structuredClone(preset) : mergeDesign();
        if (!preset) design.opening = { ...design.opening, template: s.openingTemplate, sound: soundForMood(s.openingSound) };
        return {
        projectId: run.projectId,
        runId: run.id,
        createdBy: run.userId,
        origin: "ai" as const,
        status: "suggested" as const,
        title: s.title,
        reason: s.reason,
        score: s.score,
        startSec: s.startSec,
        endSec: s.endSec,
        caption: s.caption,
        hashtags: s.hashtags,
        hook: s.hook,
        design,
        };
      }),
    ).returning({ id: schema.clips.id, startSec: schema.clips.startSec, endSec: schema.clips.endSec, design: schema.clips.design });
    // Auto-cut: render every suggestion immediately, as long as the credits last.
    let note: string | null = null;
    if (autoRender) {
      for (const [i, c] of inserted.entries()) {
        try {
          await startRender(c, project, ws, run.userId);
        } catch (err) {
          note = `Auto-cut berhenti setelah ${i} clip: ${(err as Error).message}`;
          break;
        }
      }
    }
    await db
      .update(schema.suggestionRuns)
      .set({ status: "done", error: note, updatedAt: new Date() })
      .where(eq(schema.suggestionRuns.id, runId));
    await channelStep(settleChannelVideo(run.projectId));
  } catch (err) {
    const usage = (err as { usage?: AiUsage }).usage;
    if (usage) await logUsage(runId, run.mode, run.model, usage);
    await refundCharge(run.chargeId, "suggest failed");
    await db
      .update(schema.suggestionRuns)
      .set({ status: "failed", error: (err as Error).message.slice(0, 1000), updatedAt: new Date() })
      .where(eq(schema.suggestionRuns.id, runId));
    await channelStep(failChannelVideo(run.projectId, (err as Error).message));
    throw err;
  }
}

async function logUsage(runId: string, mode: string | null, model: string, u: AiUsage) {
  await db
    .update(schema.suggestionRuns)
    .set({
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      cacheReadTokens: u.cacheReadTokens,
      cacheWriteTokens: u.cacheWriteTokens,
      // BYOK runs are paid by the customer, so there is no cost to us.
      costUsd: mode === "byok" ? null : aiCostUsd(model, u),
    })
    .where(eq(schema.suggestionRuns.id, runId));
}

// ───────────────────────────── Render ─────────────────────────────

async function render(clipId: string, chargeId: string | null | undefined) {
  const [clip] = await db.select().from(schema.clips).where(eq(schema.clips.id, clipId));
  if (!clip) return;
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, clip.projectId));
  const ws = await getWorkspace(project.workspaceId);
  const setClip = (patch: Partial<typeof schema.clips.$inferInsert>) =>
    db.update(schema.clips).set({ ...patch, updatedAt: new Date() }).where(eq(schema.clips.id, clipId));

  try {
    await setClip({ status: "rendering", progress: 0, error: null });
    const t = await mainTranscript(project);
    const out = paths.clip(clipId);
    const tmpOut = `${out}.part.mp4`;
    const prog = progressWriter((p) => setClip({ progress: p }));
    const { coverSec } = await renderClip({
      clipId,
      projectId: project.id,
      srcWidth: project.width ?? 1920,
      srcHeight: project.height ?? 1080,
      start: clip.startSec,
      end: clip.endSec,
      aspect: clip.aspect,
      design: clip.design,
      segments: clip.captionSegments ?? t?.segments ?? [],
      language: project.language,
      title: clip.title,
      hook: clip.hook,
      output: tmpOut,
      onProgress: prog,
      branding: effectivePlan(ws).watermark,
      resolveAsset: async (assetId) => {
        if (!assetId) return null;
        const [a] = await db.select().from(schema.assets).where(eq(schema.assets.id, assetId));
        if (!a || a.workspaceId !== project.workspaceId) return null;
        const file = paths.asset(a.id, a.ext);
        return exists(file) ? { file, kind: a.kind } : null;
      },
    });
    fs.renameSync(tmpOut, out);
    await makeThumbnail(out, paths.clipThumb(clipId), coverSec).catch(() => {});
    await setClip({ status: "rendered", progress: 100, coverSec, renderedAt: new Date(), outputBytes: fs.statSync(out).size, fileExpiredAt: null });

    // Auto-queue into posting schedules that ask for it (only once per clip). A watched channel's clips are posted
    // by its watch instead (see settleChannelVideo), and a compilation's moments only as part of the compilation.
    const already = await db.select({ id: schema.publications.id }).from(schema.publications).where(eq(schema.publications.clipId, clipId));
    if (!already.length && !(await isChannelProject(project.id)) && !(await isCompilationMoment(clipId))) {
      const auto = await db
        .select({ id: schema.postingSchedules.id })
        .from(schema.postingSchedules)
        .where(
          and(
            eq(schema.postingSchedules.workspaceId, project.workspaceId),
            eq(schema.postingSchedules.autoQueue, true),
            eq(schema.postingSchedules.enabled, true),
          ),
        );
      if (auto.length) {
        const pubs = await queueClipIntoSchedules(clipId, auto.map((a) => a.id), clip.createdBy);
        log(`clip ${clipId}: auto-queued into ${pubs.length} schedule slot(s)`);
      }
    }
  } catch (err) {
    removeQuiet(`${paths.clip(clipId)}.part.mp4`);
    await refundCharge(chargeId, "render failed");
    await setClip({ status: "failed", error: (err as Error).message.slice(0, 1000) });
    throw err;
  } finally {
    if (await isChannelProject(project.id)) await channelStep(settleChannelVideo(project.id));
    else await notifySafely(notifyClipsReady(project.id), "clips ready");
  }
}

// ───────────────────────────── Publish ─────────────────────────────

/** Spoken language of a clip ("id"/"en"), from the project setting or, when it was auto-detected, its transcript. */
async function clipLanguage(clipId: string): Promise<string | null> {
  const [project] = await db
    .select({ id: schema.projects.id, language: schema.projects.language })
    .from(schema.clips)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.clips.projectId))
    .where(eq(schema.clips.id, clipId));
  if (!project) return null;
  if (project.language !== "auto") return project.language;
  const t = await mainTranscript(project);
  return t && /^[a-z]{2}$/.test(t.language) ? t.language : null;
}

async function publish(publicationId: string, job: Job) {
  const [pub] = await db.select().from(schema.publications).where(eq(schema.publications.id, publicationId));
  if (!pub || pub.status === "published") return;
  const setPub = (patch: Partial<typeof schema.publications.$inferInsert>) =>
    db.update(schema.publications).set({ ...patch, updatedAt: new Date() }).where(eq(schema.publications.id, publicationId));
  const coverFile = path.join(ensureDir(paths.tmp()), `${publicationId}.cover.jpg`);

  try {
    if (pub.method === "manual" || !pub.socialAccountId) return;
    const [acc] = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, pub.socialAccountId));
    if (!acc) throw new Error("Akun sosial media sudah diputus");
    const file = paths.clip(pub.clipId);
    if (!exists(file)) throw new Error("File clip belum dirender");
    const [clip] = await db
      .select({ coverSec: schema.clips.coverSec, startSec: schema.clips.startSec, endSec: schema.clips.endSec })
      .from(schema.clips)
      .where(eq(schema.clips.id, pub.clipId));
    // Clips rendered before covers were recorded fall back to the default moment.
    const coverAt = clip.coverSec ?? defaultCoverSec(clip.endSec - clip.startSec);
    await makeThumbnail(file, coverFile, coverAt, null);

    const accessToken = await accessTokenFor(acc);
    await setPub({ status: "uploading", error: null, warning: null });
    const input = {
      file,
      title: pub.title,
      description: await postDescription(pub.clipId, pub.description ?? ""),
      privacy: pub.privacy,
      tags: pub.tags,
      language: await clipLanguage(pub.clipId),
      accessToken,
      externalId: acc.externalId,
      cover: { file: coverFile, atSec: coverAt },
      onStatus: async (s: "uploading" | "processing") => {
        await setPub({ status: s });
      },
    };
    const result = await PUBLISHERS[acc.platform](input);
    await setPub({ status: "published", externalId: result.externalId, url: result.url, warning: result.warning ?? null });
    log(`publication ${publicationId}: published to ${acc.platform} → ${result.url}${result.warning ? ` (${result.warning})` : ""}`);
  } catch (err) {
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    await setPub({ status: lastAttempt ? "failed" : "queued", error: (err as Error).message.slice(0, 1000) });
    if (lastAttempt) await notifySafely(notifyPublishFailed(publicationId), "publish failed");
    throw err;
  } finally {
    removeQuiet(coverFile);
  }
}

// ───────────────────────────── Workers ─────────────────────────────

async function handle(job: Job<JobData>) {
  const d = job.data;
  log(`▶ ${d.kind}`, JSON.stringify(d));
  switch (d.kind) {
    case "ingest":
    case "transcribe": {
      // Everything charged by a failed ingest/transcribe job is given back, so "retry" charges again cleanly.
      const charges: string[] = d.kind === "transcribe" && d.chargeId ? [d.chargeId] : [];
      const work = d.kind === "ingest" ? ingest(d.projectId, charges) : transcribe(d.projectId, Boolean(d.force), charges);
      return work.then(
        // A watched channel's video goes on to the AI by itself; if that cannot start, the channel video fails.
        async () => {
          // A compilation waiting for this video may go on; that never fails the import itself.
          await sourceSettled(d.projectId).catch((e) => log("compilation source error", e));
          if (d.kind === "ingest") await channelStep(startChannelClips(d.projectId).catch((err) => failChannelVideo(d.projectId, (err as Error).message)));
        },
        async (err) => {
          for (const c of charges) await refundCharge(c, `${d.kind} failed`).catch((e) => log("refund error", e));
          await setProject(d.projectId, { status: "failed", error: (err as Error).message.slice(0, 1000), stage: null });
          // A compilation waiting for this video may go on; that never fails the import itself.
          await sourceSettled(d.projectId).catch((e) => log("compilation source error", e));
          await channelStep(failChannelVideo(d.projectId, (err as Error).message));
          throw err;
        },
      );
    }
    case "suggest":
      return suggest(d.runId);
    case "render":
      return render(d.clipId, d.chargeId);
    case "publish":
      return publish(d.publicationId, job);
    case "character-sheet":
      return characterSheetJob(d.characterId, d.chargeId);
    case "episode-write":
      return writeEpisodeJob(d.episodeId);
    case "shot-video":
      return shotVideoJob(d.shotId, d.quality, d.chargeId);
    case "episode-assemble":
      return assembleEpisodeJob(d.episodeId, d.chargeId);
    case "prompt-video":
      return promptVideoJob(d.promptVideoId, d.chargeId);
    case "compilation-analyze":
      return analyzeCompilationJob(d.compilationId);
    case "compilation-assemble":
      return assembleCompilationJob(d.compilationId, d.chargeId);
  }
}

const heavy = new Worker<JobData>(QUEUE_HEAVY, handle, {
  connection: redisConnection(),
  concurrency: config.worker.concurrency,
  lockDuration: 10 * 60_000,
});
const light = new Worker<JobData>(QUEUE_LIGHT, handle, {
  connection: redisConnection(),
  concurrency: 4,
  lockDuration: 10 * 60_000,
});

for (const w of [heavy, light]) {
  w.on("completed", (job) => log(`✔ ${job.name}`));
  w.on("failed", (job, err) => log(`✖ ${job?.name}: ${err.message}`));
}

// ───────────────────────────── Scheduler ─────────────────────────────
// Every 30s, move due "scheduled" publications into the upload queue. The database is the source of truth,
// so schedules survive Redis restarts and can be edited/cancelled freely until they are due.
async function tickScheduler() {
  const due = await db
    .update(schema.publications)
    .set({ status: "queued", updatedAt: new Date() })
    .where(and(eq(schema.publications.status, "scheduled"), lte(schema.publications.scheduledAt, new Date())))
    .returning({ id: schema.publications.id });
  for (const p of due) await enqueue({ kind: "publish", publicationId: p.id });
  if (due.length) log(`scheduler: ${due.length} post(s) due → queued`);
}
setInterval(() => tickScheduler().catch((e) => log("scheduler error", e)), 30_000);
tickScheduler().catch(() => {});

// ───────────────────────────── Channel watches ─────────────────────────────
// Every minute, check the watched YouTube channels that are due (each one hourly, or right after "Cek sekarang").
let checkingChannels = false;
async function tickChannelWatches() {
  if (checkingChannels) return;
  checkingChannels = true;
  try {
    const n = await tickChannels();
    if (n) log(`channels: ${n} channel(s) checked`);
  } finally {
    checkingChannels = false;
  }
}
setInterval(() => tickChannelWatches().catch((e) => log("channels tick error", e)), 60_000);
tickChannelWatches().catch((e) => log("channels tick error", e));

// ───────────────────────────── Billing housekeeping ─────────────────────────────
// Credit periods (monthly allowance, rollover, plan expiry → free), top-up expiry and billing emails.
async function tickBilling() {
  const n = await renewDuePeriods();
  await expireTopups();
  await notifyLowCredits();
  await notifyPlanExpiring();
  if (n) log(`billing: ${n} credit period(s) renewed`);
}
setInterval(() => tickBilling().catch((e) => log("billing tick error", e)), 60_000);
tickBilling().catch((e) => log("billing tick error", e));

// ───────────────────────────── Post statistics ─────────────────────────────
async function tickStats() {
  const n = await refreshPostStats();
  if (n) log(`stats: ${n} post(s) updated`);
}
setInterval(() => tickStats().catch((e) => log("stats error", e)), 15 * 60_000);
tickStats().catch((e) => log("stats error", e));

/** Delete source videos and rendered clips that are older than the workspace plan keeps them. */
async function enforceRetention() {
  if (!config.billingEnabled) return;
  const day = 86_400_000;
  for (const plan of Object.values(PLANS)) {
    const sources = await db
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.projects.workspaceId))
      .where(
        and(
          eq(schema.workspaces.plan, plan.id),
          isNull(schema.projects.sourceExpiredAt),
          inArray(schema.projects.status, FINISHED_STATUSES),
          lt(schema.projects.createdAt, new Date(Date.now() - plan.keepSourceDays * day)),
        ),
      )
      .limit(200);
    for (const { id } of sources) {
      removeQuiet(paths.source(id));
      removeQuiet(paths.audio(id));
      removeQuiet(paths.reframeDir(id));
      await setProject(id, { sourceExpiredAt: new Date() });
    }
    const clipRows = await db
      .select({ id: schema.clips.id })
      .from(schema.clips)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.clips.projectId))
      .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.projects.workspaceId))
      .where(
        and(
          eq(schema.workspaces.plan, plan.id),
          isNull(schema.clips.fileExpiredAt),
          isNotNull(schema.clips.renderedAt),
          lt(schema.clips.renderedAt, new Date(Date.now() - plan.keepClipDays * day)),
        ),
      )
      .limit(500);
    for (const { id } of clipRows) {
      removeQuiet(paths.clip(id));
      await db.update(schema.clips).set({ fileExpiredAt: new Date() }).where(eq(schema.clips.id, id));
    }
    if (sources.length || clipRows.length) log(`retention (${plan.id}): ${sources.length} source(s), ${clipRows.length} clip file(s) removed`);
  }
}
setInterval(() => enforceRetention().catch((e) => log("retention error", e)), 30 * 60_000);
enforceRetention().catch((e) => log("retention error", e));

log(`Klipin worker ready (heavy concurrency=${config.worker.concurrency})`);

const shutdown = async () => {
  await Promise.all([heavy.close(), light.close()]);
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
