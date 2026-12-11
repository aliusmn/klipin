import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";

export const paths = {
  projectDir: (projectId: string) => path.join(config.storageDir, "projects", projectId),
  source: (projectId: string) => path.join(paths.projectDir(projectId), "source.mp4"),
  audio: (projectId: string) => path.join(paths.projectDir(projectId), "audio.wav"),
  thumb: (projectId: string) => path.join(paths.projectDir(projectId), "thumb.jpg"),
  subsDir: (projectId: string) => path.join(paths.projectDir(projectId), "subs"),
  /** Cached auto-reframe plans of the source, one file per analysed range and crop width. */
  reframeDir: (projectId: string) => path.join(paths.projectDir(projectId), "reframe"),
  clipDir: () => path.join(config.storageDir, "clips"),
  clip: (clipId: string) => path.join(paths.clipDir(), `${clipId}.mp4`),
  clipThumb: (clipId: string) => path.join(paths.clipDir(), `${clipId}.jpg`),
  clipAss: (clipId: string) => path.join(paths.clipDir(), `${clipId}.ass`),
  clipWork: (clipId: string) => path.join(config.storageDir, "clips", `${clipId}.work`),
  assetDir: () => path.join(config.storageDir, "assets"),
  asset: (assetId: string, ext: string) => path.join(config.storageDir, "assets", `${assetId}${ext}`),
  sfxDir: () => path.join(config.storageDir, "sfx"),
  /** AI series media: one reference sheet per character and one video per shot, replaced when regenerated. */
  characterSheet: (characterId: string) => path.join(config.storageDir, "series", "characters", `${characterId}.jpg`),
  shotVideo: (shotId: string) => path.join(config.storageDir, "series", "shots", `${shotId}.mp4`),
  tmp: () => path.join(config.storageDir, "tmp"),
};

export function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function exists(p: string) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

export function removeQuiet(p: string) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** Remove a clip's rendered video, thumbnail and caption file. */
export function removeClipFiles(clipId: string) {
  removeQuiet(paths.clip(clipId));
  removeQuiet(paths.clipThumb(clipId));
  removeQuiet(paths.clipAss(clipId));
}
