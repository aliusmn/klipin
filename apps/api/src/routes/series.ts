import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { sendFile } from "../http/sendFile.js";
import { narrationMaxWords } from "../lib/ai.js";
import { aiTaskCredentials } from "../lib/aiTask.js";
import { VIDEO_QUALITIES, videoEngine } from "../lib/genmedia/index.js";
import { assertHasCredits, deleteProjects, getWorkspace } from "../lib/jobs.js";
import { assembleCredits, characterSheetCredits, EPISODE_WRITE_CREDITS, NARRATION_WRITE_CREDITS, shotVideoCredits } from "../lib/plans.js";
import {
  loadCast,
  loadShots,
  queueEpisodeWrite,
  removeSeriesMedia,
  shotSpec,
  startAssemble,
  startCharacterSheet,
  startShotVideo,
  useAssetAsSheet,
  writeEpisodeNarration,
  type Character,
  type Episode,
  type Series,
  type Shot,
} from "../lib/series.js";
import { deleteRow, moveRow, openSlot } from "../lib/ordering.js";
import { paths } from "../lib/storage.js";
import { narratorSchema } from "../lib/tts/index.js";

const MAX_CHARACTERS_PER_SERIES = 8;

const seriesBody = z.object({
  title: z.string().trim().min(1).max(100),
  premise: z.string().trim().min(5).max(1000),
  style: z.string().trim().min(3).max(500),
  aspect: z.enum(["9:16", "16:9"]),
  language: z.enum(["id", "en"]),
});

const characterBody = z.object({
  name: z.string().trim().min(1).max(40),
  description: z.string().trim().min(5).max(1000),
});

const episodeBody = z.object({
  idea: z.string().trim().min(5).max(1500),
  targetSec: z.number().int().min(15).max(90),
  /** With a narrator the AI writes a storyteller line per shot and keeps the characters' own dialogue short. */
  narrator: narratorSchema.nullable().default(null),
});

const episodePatch = z.object({ title: z.string().trim().min(1).max(100), narrator: narratorSchema.nullable() }).partial();

const shotBody = z.object({
  prompt: z.string().trim().min(5).max(2000),
  characterIds: z.array(z.string().uuid()).max(videoEngine.maxCharacters),
  durationSec: z.number().int().min(videoEngine.minSec).max(videoEngine.maxSec),
  /** Spoken over the shot when the episode has a narrator; not part of the video, so editing it is free. */
  narration: z.string().trim().max(500),
});

// ───────────────────────────── Access ─────────────────────────────

async function loadSeries(userId: string, id: string) {
  const [s] = await db.select().from(schema.series).where(eq(schema.series.id, id));
  if (!s) throw new HttpError(404, "Serial tidak ditemukan");
  await requireMember(userId, s.workspaceId);
  return s;
}

async function loadCharacter(userId: string, id: string) {
  const [c] = await db.select().from(schema.seriesCharacters).where(eq(schema.seriesCharacters.id, id));
  if (!c) throw new HttpError(404, "Tokoh tidak ditemukan");
  return { character: c, series: await loadSeries(userId, c.seriesId) };
}

async function loadEpisode(userId: string, id: string) {
  const [e] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, id));
  if (!e) throw new HttpError(404, "Episode tidak ditemukan");
  return { episode: e, series: await loadSeries(userId, e.seriesId) };
}

async function loadShot(userId: string, id: string) {
  const [shot] = await db.select().from(schema.episodeShots).where(eq(schema.episodeShots.id, id));
  if (!shot) throw new HttpError(404, "Shot tidak ditemukan");
  return { shot, ...(await loadEpisode(userId, shot.episodeId)) };
}

const inEpisode = (episodeId: string) => eq(schema.episodeShots.episodeId, episodeId);

/** Shots change only while their episode is a draft (not being written or assembled). */
const assertDraft = (e: Episode) => {
  if (e.status !== "draft") throw new HttpError(409, e.status === "failed" ? "Tulis ulang episode ini dulu" : "Episode sedang diproses, tunggu sebentar");
};

const assertShotIdle = (shot: Shot) => {
  if (shot.status === "generating") throw new HttpError(409, "Shot ini sedang dibuat, tunggu sebentar");
};

/** Before queueing an AI write: the key it runs on must exist and, on Klipin AI, the credits must be there. */
async function assertCanWrite(workspaceId: string) {
  const ws = await getWorkspace(workspaceId);
  if (!aiTaskCredentials(ws).byok) assertHasCredits(ws, EPISODE_WRITE_CREDITS);
}

/** Every id must be a character of the series. */
function assertCast(ids: string[], cast: Character[]) {
  if (ids.some((id) => !cast.some((c) => c.id === id))) throw new HttpError(400, "Tokoh tidak ada di serial ini");
}

// ───────────────────────────── Views ─────────────────────────────

/** A shot as the studio shows it: whether its video is outdated, what generating it costs, how long its narration may be. */
const shotView = (s: Series, cast: Character[], shot: Shot) => ({
  ...shot,
  narrationMaxWords: narrationMaxWords(shot.durationSec),
  outdated: Boolean(shot.videoSpec) && shot.videoSpec !== shotSpec(s, shot, cast),
  credits: Object.fromEntries(VIDEO_QUALITIES.map((q) => [q, shotVideoCredits(shot.durationSec, q, shot.characterIds.length)])),
});

/** Limits and prices the studio needs to build its forms and estimates. */
const studioRules = () => ({
  shot: { minSec: videoEngine.minSec, maxSec: videoEngine.maxSec, maxCharacters: videoEngine.maxCharacters },
  maxCharacters: MAX_CHARACTERS_PER_SERIES,
  credits: { sheet: characterSheetCredits(), write: EPISODE_WRITE_CREDITS, narration: NARRATION_WRITE_CREDITS },
});

export async function seriesRoutes(app: FastifyInstance) {
  // ───── Series
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/series", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const rows = await db.select().from(schema.series).where(eq(schema.series.workspaceId, req.params.wid)).orderBy(desc(schema.series.createdAt));
    const ids = rows.map((s) => s.id);
    const [chars, eps, joined] = ids.length
      ? await Promise.all([
          db.select({ id: schema.seriesCharacters.seriesId, n: count() }).from(schema.seriesCharacters).where(inArray(schema.seriesCharacters.seriesId, ids)).groupBy(schema.seriesCharacters.seriesId),
          db.select({ id: schema.episodes.seriesId, n: count() }).from(schema.episodes).where(inArray(schema.episodes.seriesId, ids)).groupBy(schema.episodes.seriesId),
          db
            .select({ id: schema.episodes.seriesId, projectId: schema.episodes.projectId })
            .from(schema.episodes)
            .where(and(inArray(schema.episodes.seriesId, ids), isNotNull(schema.episodes.assembledAt)))
            .orderBy(desc(schema.episodes.assembledAt)),
        ])
      : [[], [], []];
    const n = (list: { id: string; n: number }[], id: string) => list.find((r) => r.id === id)?.n ?? 0;
    return {
      series: rows.map((s) => ({
        ...s,
        characters: n(chars, s.id),
        episodes: n(eps, s.id),
        /** The project of the latest joined episode, whose thumbnail stands for the series. */
        coverProjectId: joined.find((e) => e.id === s.id)?.projectId ?? null,
      })),
    };
  });

  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/series", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const body = seriesBody.parse(req.body);
    const [s] = await db.insert(schema.series).values({ ...body, workspaceId: req.params.wid, createdBy: userId }).returning();
    return { series: s };
  });

  app.get<{ Params: { id: string } }>("/api/series/:id", async (req) => {
    const userId = await requireUser(req);
    const s = await loadSeries(userId, req.params.id);
    const [characters, episodes] = await Promise.all([
      loadCast(s.id),
      db.select().from(schema.episodes).where(eq(schema.episodes.seriesId, s.id)).orderBy(desc(schema.episodes.createdAt)),
    ]);
    return { series: s, characters, episodes, rules: studioRules() };
  });

  /** Style and format changes mark every generated shot as outdated (they stay usable). */
  app.patch<{ Params: { id: string } }>("/api/series/:id", async (req) => {
    const userId = await requireUser(req);
    const current = await loadSeries(userId, req.params.id);
    const body = seriesBody.parse(req.body);
    const [s] = await db.update(schema.series).set({ ...body, updatedAt: new Date() }).where(eq(schema.series.id, current.id)).returning();
    return { series: s };
  });

  /** Deletes the series, its characters, episodes and their media; assembled videos stay in Projects. */
  app.delete<{ Params: { id: string } }>("/api/series/:id", async (req) => {
    const userId = await requireUser(req);
    const s = await loadSeries(userId, req.params.id);
    const cast = await loadCast(s.id);
    const shots = await db
      .select({ id: schema.episodeShots.id, status: schema.episodeShots.status })
      .from(schema.episodeShots)
      .innerJoin(schema.episodes, eq(schema.episodes.id, schema.episodeShots.episodeId))
      .where(eq(schema.episodes.seriesId, s.id));
    const [busyEpisode] = await db
      .select({ id: schema.episodes.id })
      .from(schema.episodes)
      .where(and(eq(schema.episodes.seriesId, s.id), inArray(schema.episodes.status, ["writing", "assembling"])));
    if (busyEpisode || shots.some((x) => x.status === "generating") || cast.some((c) => c.sheetStatus === "generating")) {
      throw new HttpError(409, "Masih ada yang sedang diproses di serial ini, tunggu sebentar");
    }
    // Each joined episode lives in its own project, reached only through the series.
    const episodeProjects = await db.select({ id: schema.episodes.projectId }).from(schema.episodes).where(eq(schema.episodes.seriesId, s.id));
    await db.delete(schema.series).where(eq(schema.series.id, s.id));
    await deleteProjects(episodeProjects.map((e) => e.id));
    removeSeriesMedia({ shotIds: shots.map((x) => x.id), characterIds: cast.map((c) => c.id) });
    return { ok: true };
  });

  // ───── Characters
  app.post<{ Params: { id: string } }>("/api/series/:id/characters", async (req) => {
    const userId = await requireUser(req);
    const s = await loadSeries(userId, req.params.id);
    const body = characterBody.parse(req.body);
    const cast = await loadCast(s.id);
    if (cast.length >= MAX_CHARACTERS_PER_SERIES) throw new HttpError(400, `Maksimal ${MAX_CHARACTERS_PER_SERIES} tokoh per serial`);
    if (cast.some((c) => c.name.toLowerCase() === body.name.toLowerCase())) throw new HttpError(400, "Nama tokoh sudah dipakai");
    const [character] = await db.insert(schema.seriesCharacters).values({ ...body, seriesId: s.id }).returning();
    return { character };
  });

  app.patch<{ Params: { id: string } }>("/api/series-characters/:id", async (req) => {
    const userId = await requireUser(req);
    const { character, series } = await loadCharacter(userId, req.params.id);
    const body = characterBody.parse(req.body);
    const cast = await loadCast(series.id);
    if (cast.some((c) => c.id !== character.id && c.name.toLowerCase() === body.name.toLowerCase())) throw new HttpError(400, "Nama tokoh sudah dipakai");
    const [updated] = await db
      .update(schema.seriesCharacters)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(schema.seriesCharacters.id, character.id))
      .returning();
    return { character: updated };
  });

  /** Removes the character from the series and from every shot it was in. */
  app.delete<{ Params: { id: string } }>("/api/series-characters/:id", async (req) => {
    const userId = await requireUser(req);
    const { character, series } = await loadCharacter(userId, req.params.id);
    if (character.sheetStatus === "generating") throw new HttpError(409, "Gambar tokoh sedang dibuat, tunggu sebentar");
    await db.transaction(async (tx) => {
      const shots = await tx
        .select({ id: schema.episodeShots.id, characterIds: schema.episodeShots.characterIds })
        .from(schema.episodeShots)
        .innerJoin(schema.episodes, eq(schema.episodes.id, schema.episodeShots.episodeId))
        .where(and(eq(schema.episodes.seriesId, series.id), sql`${schema.episodeShots.characterIds} ? ${character.id}`));
      for (const shot of shots) {
        await tx
          .update(schema.episodeShots)
          .set({ characterIds: shot.characterIds.filter((id) => id !== character.id), updatedAt: new Date() })
          .where(eq(schema.episodeShots.id, shot.id));
      }
      await tx.delete(schema.seriesCharacters).where(eq(schema.seriesCharacters.id, character.id));
    });
    removeSeriesMedia({ characterIds: [character.id] });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/series-characters/:id/sheet", async (req) => {
    const userId = await requireUser(req);
    const { character, series } = await loadCharacter(userId, req.params.id);
    await startCharacterSheet(character, await getWorkspace(series.workspaceId), userId);
    return { ok: true };
  });

  /** Use an image from the workspace's assets as the character's sheet. */
  app.put<{ Params: { id: string } }>("/api/series-characters/:id/sheet", async (req) => {
    const userId = await requireUser(req);
    const { character, series } = await loadCharacter(userId, req.params.id);
    const { assetId } = z.object({ assetId: z.string().uuid() }).parse(req.body);
    const [asset] = await db.select().from(schema.assets).where(eq(schema.assets.id, assetId));
    if (!asset || asset.workspaceId !== series.workspaceId || asset.kind !== "image") throw new HttpError(404, "Gambar tidak ditemukan di Aset");
    await useAssetAsSheet(character, asset);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/series-characters/:id/sheet", async (req, reply) => {
    const userId = await requireUser(req);
    const { character } = await loadCharacter(userId, req.params.id);
    if (!character.sheetVersion) throw new HttpError(404, "Tokoh belum punya gambar");
    return sendFile(req, reply, paths.characterSheet(character.id));
  });

  // ───── Episodes
  app.post<{ Params: { id: string } }>("/api/series/:id/episodes", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const userId = await requireUser(req);
    const s = await loadSeries(userId, req.params.id);
    const body = episodeBody.parse(req.body);
    await assertCanWrite(s.workspaceId);
    const [episode] = await db.insert(schema.episodes).values({ ...body, seriesId: s.id, workspaceId: s.workspaceId, createdBy: userId }).returning();
    await queueEpisodeWrite(episode.id);
    return { episode };
  });

  app.get<{ Params: { id: string } }>("/api/episodes/:id", async (req) => {
    const userId = await requireUser(req);
    const { episode, series } = await loadEpisode(userId, req.params.id);
    const [characters, shots] = await Promise.all([loadCast(series.id), loadShots(episode.id)]);
    return {
      episode,
      series,
      characters,
      shots: shots.map((shot) => shotView(series, characters, shot)),
      assembleCredits: assembleCredits(shots.reduce((n, x) => n + x.durationSec, 0)),
      rules: studioRules(),
    };
  });

  app.patch<{ Params: { id: string } }>("/api/episodes/:id", async (req) => {
    const userId = await requireUser(req);
    const { episode } = await loadEpisode(userId, req.params.id);
    const body = episodePatch.parse(req.body);
    const [updated] = await db.update(schema.episodes).set({ ...body, updatedAt: new Date() }).where(eq(schema.episodes.id, episode.id)).returning();
    return { episode: updated };
  });

  /** The AI writes every shot's narration from the shots as they are (replacing what is there). */
  app.post<{ Params: { id: string } }>("/api/episodes/:id/narration", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const userId = await requireUser(req);
    const { episode, series } = await loadEpisode(userId, req.params.id);
    assertDraft(episode);
    await writeEpisodeNarration(episode, series, await getWorkspace(series.workspaceId), userId);
    return { ok: true };
  });

  /** Write again after the AI failed (charged again by the job). */
  app.post<{ Params: { id: string } }>("/api/episodes/:id/write", async (req) => {
    const userId = await requireUser(req);
    const { episode } = await loadEpisode(userId, req.params.id);
    if (episode.status !== "failed") throw new HttpError(409, "Episode ini sudah ditulis");
    await assertCanWrite(episode.workspaceId);
    const [claimed] = await db
      .update(schema.episodes)
      .set({ status: "writing", error: null, updatedAt: new Date() })
      .where(and(eq(schema.episodes.id, episode.id), eq(schema.episodes.status, "failed")))
      .returning();
    if (!claimed) throw new HttpError(409, "Episode sedang diproses");
    await queueEpisodeWrite(episode.id);
    return { ok: true };
  });

  /** Deletes the episode and its shot videos; the assembled video stays in Projects. */
  app.delete<{ Params: { id: string } }>("/api/episodes/:id", async (req) => {
    const userId = await requireUser(req);
    const { episode } = await loadEpisode(userId, req.params.id);
    const shots = await loadShots(episode.id);
    if (episode.status === "writing" || episode.status === "assembling" || shots.some((x) => x.status === "generating")) {
      throw new HttpError(409, "Episode sedang diproses, tunggu sebentar");
    }
    await db.delete(schema.episodes).where(eq(schema.episodes.id, episode.id));
    await deleteProjects([episode.projectId]);
    removeSeriesMedia({ shotIds: shots.map((x) => x.id) });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/episodes/:id/assemble", async (req) => {
    const userId = await requireUser(req);
    const { episode, series } = await loadEpisode(userId, req.params.id);
    await startAssemble(episode, await getWorkspace(series.workspaceId), userId);
    return { ok: true };
  });

  // ───── Shots
  /** Add a shot at `position` (the end by default); later shots move one place down. */
  app.post<{ Params: { id: string } }>("/api/episodes/:id/shots", async (req) => {
    const userId = await requireUser(req);
    const { episode, series } = await loadEpisode(userId, req.params.id);
    assertDraft(episode);
    const body = shotBody.extend({ position: z.number().int().min(0).optional() }).parse(req.body);
    assertCast(body.characterIds, await loadCast(series.id));
    const shot = await db.transaction(async (tx) => {
      const position = await openSlot(tx, schema.episodeShots, inEpisode(episode.id), body.position);
      const [row] = await tx
        .insert(schema.episodeShots)
        .values({ ...body, episodeId: episode.id, position })
        .returning();
      return row;
    });
    return { shot };
  });

  app.patch<{ Params: { id: string } }>("/api/episode-shots/:id", async (req) => {
    const userId = await requireUser(req);
    const { shot, episode, series } = await loadShot(userId, req.params.id);
    assertDraft(episode);
    assertShotIdle(shot);
    const body = shotBody.parse(req.body);
    assertCast(body.characterIds, await loadCast(series.id));
    const [updated] = await db
      .update(schema.episodeShots)
      .set({ ...body, updatedAt: new Date() })
      .where(and(eq(schema.episodeShots.id, shot.id), eq(schema.episodeShots.status, shot.status)))
      .returning();
    if (!updated) throw new HttpError(409, "Shot ini sedang dibuat, tunggu sebentar");
    return { shot: updated };
  });

  app.delete<{ Params: { id: string } }>("/api/episode-shots/:id", async (req) => {
    const userId = await requireUser(req);
    const { shot, episode } = await loadShot(userId, req.params.id);
    assertDraft(episode);
    assertShotIdle(shot);
    await deleteRow(schema.episodeShots, inEpisode(episode.id), shot);
    removeSeriesMedia({ shotIds: [shot.id] });
    return { ok: true };
  });

  /** Swap a shot with its neighbour. */
  app.post<{ Params: { id: string } }>("/api/episode-shots/:id/move", async (req) => {
    const userId = await requireUser(req);
    const { shot, episode } = await loadShot(userId, req.params.id);
    assertDraft(episode);
    const { direction } = z.object({ direction: z.enum(["up", "down"]) }).parse(req.body);
    await moveRow(schema.episodeShots, inEpisode(episode.id), shot, direction);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/episode-shots/:id/video", async (req) => {
    const userId = await requireUser(req);
    const { shot, episode, series } = await loadShot(userId, req.params.id);
    assertDraft(episode);
    const { quality } = z.object({ quality: z.enum(VIDEO_QUALITIES) }).parse(req.body);
    await startShotVideo(shot, series, quality, await getWorkspace(series.workspaceId), userId);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/episode-shots/:id/video", async (req, reply) => {
    const userId = await requireUser(req);
    const { shot } = await loadShot(userId, req.params.id);
    if (!shot.quality) throw new HttpError(404, "Shot belum punya video");
    return sendFile(req, reply, paths.shotVideo(shot.id));
  });
}
