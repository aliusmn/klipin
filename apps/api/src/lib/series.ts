import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { config } from "../config.js";
import { db, schema } from "../db/index.js";
import type { CharacterSheetStatus, EpisodeStatus, ShotStatus } from "../db/schema.js";
import { HttpError } from "../http/guard.js";
import { writeEpisode, writeNarration } from "./ai.js";
import { runAiTask } from "./aiTask.js";
import { refundCharge } from "./credits.js";
import { imageEngine, videoEngine, type ImageData, type VideoQuality } from "./genmedia/index.js";
import { joinVideos, storeAssembledVideo } from "./assemble.js";
import { chargeAndQueue, getWorkspace } from "./jobs.js";
import { probe } from "./media.js";
import { assembleCredits, characterSheetCredits, EPISODE_WRITE_CREDITS, NARRATION_WRITE_CREDITS, shotVideoCredits } from "./plans.js";
import { run } from "./proc.js";
import { enqueue } from "./queue.js";
import { ensureDir, paths, removeQuiet } from "./storage.js";
import { synthesize } from "./tts/index.js";

/**
 * AI series: a series holds a style and a cast of characters with reference sheets; each episode is written by the
 * AI as shots, every shot is generated as a video by the video engine, and the shots are joined into a project with
 * one clip that is edited, scheduled and posted like any other clip.
 */

export type Series = typeof schema.series.$inferSelect;
export type Character = typeof schema.seriesCharacters.$inferSelect;
export type Episode = typeof schema.episodes.$inferSelect;
export type Shot = typeof schema.episodeShots.$inferSelect;
type Workspace = typeof schema.workspaces.$inferSelect;

/** Pixel size the joined episode is encoded at: the shots' own 720p. */
const EPISODE_SIZE = { "9:16": { w: 720, h: 1280 }, "16:9": { w: 1280, h: 720 } } as const;

// ───────────────────────────── Prompts and fingerprints ─────────────────────────────

const sheetPrompt = (s: Series, c: Character) =>
  `Character reference sheet for an original video series. ${c.name}: ${c.description}
One single full-body view of ${c.name} only, standing, facing the camera, centred, whole figure visible from head to feet,
neutral friendly pose, plain light grey background, no other characters, no text, no logos.
Visual style: ${s.style}.`;

/** The text the video engine receives for a shot: the shot itself plus the series' style. */
const shotPrompt = (s: Series, shot: Shot) =>
  `${shot.prompt}\n\nVisual style: ${s.style}. One continuous shot. No on-screen text, captions, logos or watermarks.`;

/** What a shot's video is generated from; when it changes, the current video is outdated. */
export function shotSpec(s: Series, shot: Pick<Shot, "prompt" | "characterIds" | "durationSec">, cast: Character[]) {
  const sheets = shot.characterIds.map((id) => `${id}:${cast.find((c) => c.id === id)?.sheetVersion ?? 0}`);
  return crypto.createHash("sha1").update(JSON.stringify([s.style, s.aspect, shot.prompt, shot.durationSec, sheets])).digest("hex");
}

// ───────────────────────────── Loading and state ─────────────────────────────

export async function loadCast(seriesId: string) {
  return db.select().from(schema.seriesCharacters).where(eq(schema.seriesCharacters.seriesId, seriesId)).orderBy(asc(schema.seriesCharacters.createdAt));
}

export async function loadShots(episodeId: string) {
  return db.select().from(schema.episodeShots).where(eq(schema.episodeShots.episodeId, episodeId)).orderBy(asc(schema.episodeShots.position));
}

async function loadSeries(id: string) {
  const [s] = await db.select().from(schema.series).where(eq(schema.series.id, id));
  if (!s) throw new Error("Serial sudah dihapus");
  return s;
}

/** Move a row's status from one of `from` to `to`; false when another request got there first. */
async function claimCharacter(id: string, from: CharacterSheetStatus[], to: CharacterSheetStatus) {
  const rows = await db
    .update(schema.seriesCharacters)
    .set({ sheetStatus: to, sheetError: null, updatedAt: new Date() })
    .where(and(eq(schema.seriesCharacters.id, id), inArray(schema.seriesCharacters.sheetStatus, from)))
    .returning({ id: schema.seriesCharacters.id });
  return rows.length > 0;
}

async function claimShot(id: string, to: ShotStatus) {
  const rows = await db
    .update(schema.episodeShots)
    .set({ status: to, error: null, updatedAt: new Date() })
    .where(and(eq(schema.episodeShots.id, id), ne(schema.episodeShots.status, "generating")))
    .returning({ id: schema.episodeShots.id });
  return rows.length > 0;
}

async function claimEpisode(id: string, from: EpisodeStatus[], to: EpisodeStatus) {
  const rows = await db
    .update(schema.episodes)
    .set({ status: to, error: null, updatedAt: new Date() })
    .where(and(eq(schema.episodes.id, id), inArray(schema.episodes.status, from)))
    .returning({ id: schema.episodes.id });
  return rows.length > 0;
}

const setCharacter = (id: string, patch: Partial<typeof schema.seriesCharacters.$inferInsert>) =>
  db.update(schema.seriesCharacters).set({ ...patch, updatedAt: new Date() }).where(eq(schema.seriesCharacters.id, id));
const setShot = (id: string, patch: Partial<typeof schema.episodeShots.$inferInsert>) =>
  db.update(schema.episodeShots).set({ ...patch, updatedAt: new Date() }).where(eq(schema.episodeShots.id, id));
const setEpisode = (id: string, patch: Partial<typeof schema.episodes.$inferInsert>) =>
  db.update(schema.episodes).set({ ...patch, updatedAt: new Date() }).where(eq(schema.episodes.id, id));

/** Write a JPEG character sheet from any image ffmpeg reads (generated, or a workspace image asset). */
async function storeSheet(characterId: string, input: string) {
  const out = paths.characterSheet(characterId);
  ensureDir(path.dirname(out));
  const tmp = `${out}.tmp.jpg`;
  await run(config.bin.ffmpeg, ["-y", "-i", input, "-frames:v", "1", "-vf", "scale='min(1024,iw)':-2", "-q:v", "3", tmp]);
  fs.renameSync(tmp, out);
}

// ───────────────────────────── API actions ─────────────────────────────

/** Charge and queue a new sheet for a character. */
export async function startCharacterSheet(c: Character, ws: Workspace, userId: string) {
  const prev = c.sheetStatus;
  if (!(await claimCharacter(c.id, ["none", "ready", "failed"], "generating"))) throw new HttpError(409, "Gambar tokoh sedang dibuat");
  await chargeAndQueue(
    { workspaceId: ws.id, userId, amount: characterSheetCredits(), reason: "character_sheet", refType: "series_character", refId: c.id },
    (chargeId) => ({ kind: "character-sheet", characterId: c.id, chargeId }),
    ws,
    () => setCharacter(c.id, { sheetStatus: prev }),
  );
}

/** Use one of the workspace's image assets as the character's sheet (free). */
export async function useAssetAsSheet(c: Character, asset: typeof schema.assets.$inferSelect) {
  if (!(await claimCharacter(c.id, ["none", "ready", "failed"], "generating"))) throw new HttpError(409, "Gambar tokoh sedang dibuat");
  try {
    await storeSheet(c.id, paths.asset(asset.id, asset.ext));
    await setCharacter(c.id, { sheetStatus: "ready", sheetVersion: c.sheetVersion + 1 });
  } catch (err) {
    await setCharacter(c.id, { sheetStatus: c.sheetStatus, sheetError: `Gambar tidak bisa dipakai: ${(err as Error).message}`.slice(0, 1000) });
    throw new HttpError(400, "Gambar ini tidak bisa dipakai sebagai referensi tokoh");
  }
}

/** Queue the AI write of a new or failed episode (charged by the job, refunded when it fails). */
export async function queueEpisodeWrite(episodeId: string) {
  await enqueue({ kind: "episode-write", episodeId });
}

/**
 * The AI writes the narration of the episode's shots now (charged, refunded when it fails); each line replaces its
 * shot's narration. A shot added meanwhile keeps its own; one deleted meanwhile is simply skipped.
 */
export async function writeEpisodeNarration(e: Episode, s: Series, ws: Workspace, userId: string) {
  const [shots, cast] = await Promise.all([loadShots(e.id), loadCast(s.id)]);
  if (!shots.length) throw new HttpError(409, "Episode belum punya shot");
  const { result } = await runAiTask(
    { ws, userId, credits: NARRATION_WRITE_CREDITS, reason: "narration_write", refType: "episode", refId: e.id },
    (creds) => writeNarration({ creds, series: s, characters: cast, title: e.title ?? s.title, idea: e.idea, shots }),
  );
  await db.transaction(async (tx) => {
    for (const [i, shot] of shots.entries()) {
      await tx.update(schema.episodeShots).set({ narration: result.lines[i], updatedAt: new Date() }).where(eq(schema.episodeShots.id, shot.id));
    }
  });
}

/** Charge and queue a shot's video at the given quality. Every character in it needs a ready sheet. */
export async function startShotVideo(shot: Shot, s: Series, quality: VideoQuality, ws: Workspace, userId: string) {
  const cast = await loadCast(s.id);
  const missing = shot.characterIds.map((id) => cast.find((c) => c.id === id)).filter((c) => c?.sheetStatus !== "ready");
  if (missing.length) throw new HttpError(409, `Buat dulu gambar tokoh ${missing.map((c) => c?.name ?? "(sudah dihapus)").join(", ")}`);
  const prev = shot.status;
  if (!(await claimShot(shot.id, "generating"))) throw new HttpError(409, "Shot ini sedang dibuat");
  await chargeAndQueue(
    {
      workspaceId: ws.id,
      userId,
      amount: shotVideoCredits(shot.durationSec, quality, shot.characterIds.length),
      reason: "shot_video",
      refType: "episode_shot",
      refId: shot.id,
      meta: { seconds: shot.durationSec, quality },
    },
    (chargeId) => ({ kind: "shot-video", shotId: shot.id, quality, chargeId }),
    ws,
    () => setShot(shot.id, { status: prev }),
  );
}

/** Charge and queue joining the episode's shot videos. Every shot needs a video and none may be generating. */
export async function startAssemble(e: Episode, ws: Workspace, userId: string) {
  const shots = await loadShots(e.id);
  if (!shots.length) throw new HttpError(409, "Episode belum punya shot");
  if (shots.some((s) => s.status === "generating")) throw new HttpError(409, "Tunggu semua shot selesai dibuat");
  const without = shots.filter((s) => !s.quality).map((s) => s.position + 1);
  if (without.length) throw new HttpError(409, `Shot ${without.join(", ")} belum punya video`);
  if (!(await claimEpisode(e.id, ["draft"], "assembling"))) throw new HttpError(409, "Episode sedang diproses");
  const seconds = shots.reduce((n, s) => n + s.durationSec, 0);
  await chargeAndQueue(
    { workspaceId: ws.id, userId, amount: assembleCredits(seconds), reason: "assemble", refType: "episode", refId: e.id, meta: { seconds } },
    (chargeId) => ({ kind: "episode-assemble", episodeId: e.id, chargeId }),
    ws,
    () => setEpisode(e.id, { status: "draft" }),
  );
}

// ───────────────────────────── Worker jobs ─────────────────────────────

const failMessage = (prefix: string, err: unknown) => `${prefix}: ${(err as Error).message}`.slice(0, 1000);

/** Draw a character's sheet. A failure refunds and keeps the previous sheet, if any. */
export async function characterSheetJob(characterId: string, chargeId: string | null) {
  const [c] = await db.select().from(schema.seriesCharacters).where(eq(schema.seriesCharacters.id, characterId));
  if (!c) return refundCharge(chargeId, "character deleted");
  try {
    const s = await loadSeries(c.seriesId);
    const img = await imageEngine.generate(sheetPrompt(s, c));
    const raw = `${paths.characterSheet(c.id)}.raw`;
    ensureDir(path.dirname(raw));
    fs.writeFileSync(raw, img.data);
    try {
      await storeSheet(c.id, raw);
    } finally {
      removeQuiet(raw);
    }
    await setCharacter(c.id, { sheetStatus: "ready", sheetVersion: c.sheetVersion + 1 });
  } catch (err) {
    await refundCharge(chargeId, "character sheet failed");
    await setCharacter(c.id, { sheetStatus: c.sheetVersion > 0 ? "ready" : "failed", sheetError: failMessage("Gambar gagal dibuat", err) });
    throw err;
  }
}

/** The AI writes the episode's shots. A failure leaves the episode "failed" (retryable). */
export async function writeEpisodeJob(episodeId: string) {
  const [e] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId));
  if (!e) return;
  try {
    const [s, cast, ws] = await Promise.all([loadSeries(e.seriesId), loadCast(e.seriesId), getWorkspace(e.workspaceId)]);
    const { result } = await runAiTask(
      { ws, userId: e.createdBy, credits: EPISODE_WRITE_CREDITS, reason: "episode_write", refType: "episode", refId: e.id },
      (creds) =>
        writeEpisode({
          creds,
          series: s,
          characters: cast,
          idea: e.idea,
          targetSec: e.targetSec,
          narrated: Boolean(e.narrator),
          shot: { minSec: videoEngine.minSec, maxSec: videoEngine.maxSec, maxCharacters: videoEngine.maxCharacters },
        }),
    );
    const byName = new Map(cast.map((c) => [c.name, c.id]));
    await db.transaction(async (tx) => {
      await tx.delete(schema.episodeShots).where(eq(schema.episodeShots.episodeId, e.id));
      await tx.insert(schema.episodeShots).values(
        result.episode.shots.map((shot, position) => ({
          episodeId: e.id,
          position,
          prompt: shot.prompt,
          narration: shot.narration,
          characterIds: [...new Set(shot.characters.map((n) => byName.get(n)!))],
          durationSec: shot.durationSec,
        })),
      );
      await tx.update(schema.episodes).set({ title: result.episode.title, status: "draft", error: null, updatedAt: new Date() }).where(eq(schema.episodes.id, e.id));
    });
  } catch (err) {
    await setEpisode(e.id, { status: "failed", error: failMessage("AI gagal menulis episode", err) });
    throw err;
  }
}

const readSheet = (c: Character): ImageData => ({ data: fs.readFileSync(paths.characterSheet(c.id)), mime: "image/jpeg" });

/** Generate a shot's video. A failure refunds and keeps the previous video, if any. */
export async function shotVideoJob(shotId: string, quality: VideoQuality, chargeId: string | null) {
  const [shot] = await db.select().from(schema.episodeShots).where(eq(schema.episodeShots.id, shotId));
  if (!shot) return refundCharge(chargeId, "shot deleted");
  try {
    const [e] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, shot.episodeId));
    const s = await loadSeries(e.seriesId);
    const cast = await loadCast(s.id);
    const characters = shot.characterIds.map((id) => {
      const c = cast.find((x) => x.id === id && x.sheetStatus === "ready");
      if (!c) throw new Error("Tokoh di shot ini belum punya gambar referensi");
      return { name: c.name, image: readSheet(c) };
    });
    const video = await videoEngine.generate({ prompt: shotPrompt(s, shot), characters, aspect: s.aspect, durationSec: shot.durationSec, quality });
    const out = paths.shotVideo(shot.id);
    ensureDir(path.dirname(out));
    fs.writeFileSync(`${out}.tmp`, video);
    await probe(`${out}.tmp`); // a broken file fails here, before it replaces the previous video
    fs.renameSync(`${out}.tmp`, out);
    await setShot(shot.id, { status: "ready", quality, videoVersion: shot.videoVersion + 1, videoSpec: shotSpec(s, shot, cast) });
  } catch (err) {
    removeQuiet(`${paths.shotVideo(shot.id)}.tmp`);
    await refundCharge(chargeId, "shot video failed");
    await setShot(shot.id, { status: shot.quality ? "ready" : "failed", error: failMessage("Video gagal dibuat", err) });
    throw err;
  }
}

/**
 * Join the shot videos, with the narrator reading each shot's narration over it, then store the result as the
 * episode's project and clip. A failure refunds.
 */
export async function assembleEpisodeJob(episodeId: string, chargeId: string | null) {
  const [e] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId));
  if (!e) return refundCharge(chargeId, "episode deleted");
  const work = ensureDir(path.join(paths.tmp(), `episode-${e.id}`));
  try {
    const s = await loadSeries(e.seriesId);
    const shots = await loadShots(e.id);
    const video = path.join(work, "episode.mp4");
    const { narrator } = e;
    // One voice at a time: the text-to-speech services throttle bursts of requests.
    const parts = [];
    for (const shot of shots) {
      const voice = narrator && shot.narration ? await synthesize({ text: shot.narration, lang: s.language, style: "story", ...narrator }) : null;
      parts.push({ file: paths.shotVideo(shot.id), voice });
    }
    await joinVideos(parts, EPISODE_SIZE[s.aspect], video);
    const { projectId, clipId } = await storeAssembledVideo(
      {
        workspaceId: e.workspaceId,
        createdBy: e.createdBy,
        projectId: e.projectId,
        clipId: e.clipId,
        title: e.title ?? s.title,
        sourceType: "series",
        language: s.language,
        aspect: s.aspect,
        link: (projectId) => setEpisode(e.id, { projectId }),
      },
      video,
    );
    await setEpisode(e.id, { status: "draft", projectId, clipId, assembledAt: new Date() });
  } catch (err) {
    await refundCharge(chargeId, "episode assemble failed");
    await setEpisode(e.id, { status: "draft", error: failMessage("Video episode gagal digabung", err) });
    throw err;
  } finally {
    removeQuiet(work);
  }
}

// ───────────────────────────── Cleanup ─────────────────────────────

/** Delete the media files of shots and characters whose rows were deleted (projects and clips stay). */
export function removeSeriesMedia(o: { shotIds?: string[]; characterIds?: string[] }) {
  for (const id of o.shotIds ?? []) removeQuiet(paths.shotVideo(id));
  for (const id of o.characterIds ?? []) removeQuiet(paths.characterSheet(id));
}
