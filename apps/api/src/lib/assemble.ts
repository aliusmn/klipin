import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { config } from "../config.js";
import { db, schema } from "../db/index.js";
import type { ClipAspect, ProjectSource } from "../db/schema.js";
import { DEFAULT_DESIGN, mergeDesign } from "./design.js";
import { defaultCoverSec, makeThumbnail, prepareProjectMedia, probe } from "./media.js";
import { run } from "./proc.js";
import { subtitlesFilter } from "./render.js";
import { ensureDir, paths } from "./storage.js";

/**
 * Joining videos into one (AI series episodes, compilations of moments) and storing the result as a project with one
 * rendered clip, so it is edited, scheduled and posted like any other clip.
 */

type FrameSize = { w: number; h: number };

/** Clip design of an assembled video: it has no transcript, so captions start off. */
const ASSEMBLED_CLIP_DESIGN = mergeDesign({ captions: { ...DEFAULT_DESIGN.captions, enabled: false } });

/** A video to join, optionally with a voice (an AI series episode's narration) spoken over it. */
export type JoinPart = { file: string; voice?: { file: string; duration: number } | null };

/** A voice starts this long after its part does. */
const VOICE_DELAY = 0.3;
/** A voice longer than its part is sped up at most this much; what still does not fit is cut. */
const MAX_VOICE_TEMPO = 1.25;

/**
 * Scale every part to `size` and concatenate them (a part without sound gets silence). A part's voice plays over it
 * with the part's own sound ducked while the voice speaks. When `overlay` returns ASS subtitles for the parts'
 * durations, they are drawn over the result.
 */
export async function joinVideos(parts: JoinPart[], size: FrameSize, output: string, overlay?: (durations: number[]) => string) {
  const { w, h } = size;
  const infos = await Promise.all(parts.map((p) => probe(p.file)));
  const inputs: string[] = [];
  const filters: string[] = [];
  let next = 0;
  infos.forEach((info, i) => {
    const v = next++;
    inputs.push("-i", parts[i].file);
    const dur = info.durationSec.toFixed(3);
    filters.push(`[${v}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,trim=0:${dur},setpts=PTS-STARTPTS[v${i}]`);
    const voice = parts[i].voice;
    const own = voice ? `s${i}` : `a${i}`;
    if (info.hasAudio) {
      filters.push(`[${v}:a]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:${dur},apad=whole_dur=${dur},asetpts=PTS-STARTPTS[${own}]`);
    } else {
      const a = next++;
      inputs.push("-f", "lavfi", "-t", dur, "-i", "anullsrc=r=44100:cl=stereo");
      filters.push(`[${a}:a]asetpts=PTS-STARTPTS[${own}]`);
    }
    if (voice) {
      const n = next++;
      inputs.push("-i", voice.file);
      const room = Math.max(0.5, info.durationSec - VOICE_DELAY - 0.2);
      const tempo = Math.min(MAX_VOICE_TEMPO, Math.max(1, voice.duration / room));
      const ms = Math.round(VOICE_DELAY * 1000);
      filters.push(
        `[${n}:a]aformat=sample_rates=44100:channel_layouts=stereo${tempo > 1 ? `,atempo=${tempo.toFixed(3)}` : ""},adelay=${ms}|${ms},apad,atrim=0:${dur},asetpts=PTS-STARTPTS,asplit=2[n${i}][k${i}]`,
        `[${own}][k${i}]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=350[d${i}]`,
        `[d${i}][n${i}]amix=inputs=2:duration=first:normalize=0[a${i}]`,
      );
    }
  });
  const ass = overlay?.(infos.map((i) => i.durationSec));
  const assFile = path.join(path.dirname(output), "overlay.ass");
  if (ass) fs.writeFileSync(assFile, ass);
  filters.push(`${parts.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${parts.length}:v=1:a=1${ass ? "[joined]" : "[v]"}[a]`);
  if (ass) filters.push(`[joined]${subtitlesFilter(assFile)}[v]`);
  await run(config.bin.ffmpeg, [
    "-y",
    ...inputs,
    "-filter_complex",
    filters.join(";"),
    "-map", "[v]",
    "-map", "[a]",
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "20",
    "-c:a", "aac",
    "-b:a", "192k",
    "-movflags", "+faststart",
    output,
  ]);
}

/**
 * Put a joined video in its project (created on the first assembly) as the source, and in the project's one clip as
 * the rendered output. `link` stores the project id on the owner (episode, compilation) as soon as the project
 * exists, so a failure further on never leaves an orphan project behind.
 */
export async function storeAssembledVideo(
  o: {
    workspaceId: string;
    createdBy: string | null;
    projectId: string | null;
    clipId: string | null;
    title: string;
    sourceType: ProjectSource;
    language: "id" | "en" | "auto";
    aspect: ClipAspect;
    /** Called once a new project exists (projectId null), before anything can fail. */
    link?: (projectId: string) => Promise<unknown>;
    /** Post text for the clip (title, caption, hashtags); otherwise a new clip gets `title` and an existing one keeps its text. */
    post?: { title: string; caption: string; hashtags: string[] };
  },
  video: string,
) {
  const projectId =
    o.projectId ??
    (
      await db
        .insert(schema.projects)
        .values({ workspaceId: o.workspaceId, createdBy: o.createdBy, title: o.title, sourceType: o.sourceType, language: o.language, status: "processing" })
        .returning({ id: schema.projects.id })
    )[0].id;
  await o.link?.(projectId);

  ensureDir(paths.projectDir(projectId));
  fs.renameSync(video, paths.source(projectId));
  const info = await probe(paths.source(projectId));
  const media = await prepareProjectMedia(projectId, info.durationSec);
  await db
    .update(schema.projects)
    .set({
      title: o.title,
      language: o.language,
      status: "ready",
      stage: null,
      progress: 100,
      error: null,
      durationSec: info.durationSec,
      width: info.width,
      height: info.height,
      fps: info.fps,
      sourceExpiredAt: null,
      ...media,
      updatedAt: new Date(),
    })
    .where(eq(schema.projects.id, projectId));

  // A new clip is named after the video; an existing one keeps the post text the user gave it.
  const clipValues = { ...o.post, startSec: 0, endSec: info.durationSec, aspect: o.aspect, status: "rendered" as const, progress: 100, error: null, coverSec: defaultCoverSec(info.durationSec) };
  const [existing] = o.clipId
    ? await db.select({ id: schema.clips.id }).from(schema.clips).where(and(eq(schema.clips.id, o.clipId), eq(schema.clips.projectId, projectId)))
    : [];
  const clipId =
    existing?.id ??
    (
      await db
        .insert(schema.clips)
        .values({ projectId, createdBy: o.createdBy, origin: "manual", design: ASSEMBLED_CLIP_DESIGN, title: o.title, ...clipValues })
        .returning({ id: schema.clips.id })
    )[0].id;
  fs.copyFileSync(paths.source(projectId), paths.clip(clipId));
  await makeThumbnail(paths.clip(clipId), paths.clipThumb(clipId), clipValues.coverSec).catch(() => {});
  await db
    .update(schema.clips)
    .set({ ...clipValues, renderedAt: new Date(), outputBytes: fs.statSync(paths.clip(clipId)).size, fileExpiredAt: null, updatedAt: new Date() })
    .where(eq(schema.clips.id, clipId));
  return { projectId, clipId };
}
