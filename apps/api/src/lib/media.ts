import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { run, runBuffer } from "./proc.js";
import { exists, paths } from "./storage.js";

type ProbeResult = { durationSec: number; width: number; height: number; fps: number; hasAudio: boolean };

export async function probe(file: string): Promise<ProbeResult> {
  const { stdout } = await run(config.bin.ffprobe, [
    "-v", "error",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type: string; width?: number; height?: number; r_frame_rate?: string; duration?: string; tags?: { rotate?: string }; side_data_list?: Array<{ rotation?: number }> }>;
  };
  const v = info.streams?.find((s) => s.codec_type === "video");
  if (!v) throw new Error("File tidak memiliki stream video");
  const [n, d] = (v.r_frame_rate ?? "30/1").split("/").map(Number);
  let width = v.width ?? 0;
  let height = v.height ?? 0;
  const rotation = Math.abs(Number(v.tags?.rotate ?? v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0));
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  return {
    durationSec: Number(info.format?.duration ?? v.duration ?? 0),
    width,
    height,
    fps: d ? n / d : 30,
    hasAudio: Boolean(info.streams?.some((s) => s.codec_type === "audio")),
  };
}

/** Normalise any input into a browser-friendly H.264/AAC MP4 with fast-start (only re-encodes when needed). */
export async function normaliseSource(input: string, output: string, onProgress: (pct: number) => void, durationSec: number) {
  const { stdout } = await run(config.bin.ffprobe, [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", input,
  ]);
  const [codec, pixFmt] = stdout.trim().split(",");
  const browserSafe = codec === "h264" && (pixFmt === "yuv420p" || pixFmt === "yuvj420p") && input.endsWith(".mp4");
  const args = browserSafe
    ? ["-y", "-i", input, "-c", "copy", "-movflags", "+faststart", output]
    : [
        "-y", "-i", input,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k",
        "-movflags", "+faststart",
        "-progress", "pipe:1", "-nostats",
        output,
      ];
  await run(config.bin.ffmpeg, args, {
    onStdout: (line) => {
      const m = line.match(/^out_time_us=(\d+)/);
      if (m && durationSec > 0) onProgress(Math.min(99, (Number(m[1]) / 1e6 / durationSec) * 100));
    },
  });
}

/** 16 kHz mono WAV for whisper and analysis; `range` cuts out one part (seconds) instead of the whole file. */
export async function extractAudio(input: string, output: string, range?: { start: number; duration: number }) {
  const seek = range ? ["-ss", range.start.toFixed(3), "-t", range.duration.toFixed(3)] : [];
  await run(config.bin.ffmpeg, ["-y", ...seek, "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output]);
}

/** The cover second of a video that has no better moment (such as its hook on screen): early, but past any fade-in. */
export const defaultCoverSec = (durationSec: number) => Math.min(2.5, durationSec / 2);

/** Grab one frame as a JPEG: 640 px wide for Klipin's own previews, or full size (width null) for a post's thumbnail. */
export async function makeThumbnail(input: string, output: string, atSec: number, width: number | null = 640) {
  await run(config.bin.ffmpeg, [
    "-y", "-ss", String(Math.max(0, atSec)), "-i", input, "-frames:v", "1",
    ...(width ? ["-vf", `scale=${width}:-2`, "-q:v", "4"] : ["-q:v", "2"]),
    output,
  ]);
}

/** Compute a compact waveform (one peak per bucket) from the 16 kHz mono WAV. */
async function computeWaveform(audioWav: string, durationSec: number) {
  // Aim for ~ 20 buckets/sec for short videos, fewer for long ones, max 12k points.
  const bucketSec = Math.max(0.05, durationSec / 12000);
  const sampleRate = 4000;
  const pcm = await runBuffer(config.bin.ffmpeg, [
    "-v", "error", "-i", audioWav, "-ac", "1", "-ar", String(sampleRate), "-f", "s16le", "-",
  ]);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  const perBucket = Math.max(1, Math.round(bucketSec * sampleRate));
  const peaks: number[] = [];
  let max = 1;
  for (let i = 0; i < samples.length; i += perBucket) {
    let peak = 0;
    const end = Math.min(samples.length, i + perBucket);
    for (let j = i; j < end; j++) {
      const v = Math.abs(samples[j]);
      if (v > peak) peak = v;
    }
    peaks.push(peak);
    if (peak > max) max = peak;
  }
  return { bucketSec: perBucket / sampleRate, peaks: peaks.map((p) => Math.round((p / max) * 1000) / 1000) };
}

/** Thumbnail, analysis audio and waveform of a project's normalised source, as the studio needs them. */
export async function prepareProjectMedia(projectId: string, durationSec: number) {
  const source = paths.source(projectId);
  await makeThumbnail(source, paths.thumb(projectId), Math.min(durationSec * 0.1, 30)).catch(() => {});
  await extractAudio(source, paths.audio(projectId));
  const waveform = await computeWaveform(paths.audio(projectId), durationSec);
  return { waveform, hasThumbnail: exists(paths.thumb(projectId)) };
}

// ───────────────────────────── yt-dlp ─────────────────────────────

export function isYoutubeUrl(url: string) {
  try {
    const u = new URL(url);
    return /(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Run yt-dlp. YouTube serves most formats only after a JavaScript challenge, which yt-dlp solves with
 * an external runtime (deno by default); point it at the Node binary running this process instead.
 */
function ytdlp(args: string[], opts?: Parameters<typeof run>[2]) {
  return run(config.bin.ytdlp, ["--js-runtimes", `node:${process.execPath}`, ...args], opts);
}

/** yt-dlp's live_status: anything but "not_live" / "was_live" is a stream that is not a finished video yet. */
type YtLiveStatus = "not_live" | "is_live" | "is_upcoming" | "was_live" | "post_live";

export async function ytMetadata(url: string): Promise<{ title: string; duration: number; language?: string; liveStatus?: YtLiveStatus }> {
  const { stdout } = await ytdlp(["--no-playlist", "--dump-single-json", "--no-warnings", url], {
    timeoutMs: 120_000,
  });
  const j = JSON.parse(stdout) as { title?: string; duration?: number; language?: string; live_status?: YtLiveStatus };
  return { title: j.title ?? "YouTube video", duration: j.duration ?? 0, language: j.language, liveStatus: j.live_status };
}

/** The channel behind any YouTube link (channel page, @handle, or one of its videos). */
export async function ytChannel(url: string): Promise<{ channelId: string; title: string }> {
  const { stdout } = await ytdlp(["--flat-playlist", "--playlist-items", "1", "--dump-single-json", "--no-warnings", url], {
    timeoutMs: 120_000,
  });
  const j = JSON.parse(stdout) as { channel_id?: string; channel?: string; uploader?: string };
  if (!j.channel_id) throw new Error("Channel tidak ditemukan dari link ini");
  return { channelId: j.channel_id, title: j.channel ?? j.uploader ?? j.channel_id };
}

export async function ytDownload(url: string, outFile: string, onProgress: (pct: number) => void) {
  const base = outFile.replace(/\.mp4$/, "");
  await ytdlp(
    [
      "--no-playlist",
      "--newline",
      "-f", "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b",
      "--merge-output-format", "mp4",
      "-o", `${base}.%(ext)s`,
      url,
    ],
    {
      onStdout: (line) => {
        const m = line.match(/\[download\]\s+([\d.]+)%/);
        if (m) onProgress(Number(m[1]));
      },
    },
  );
  if (!fs.existsSync(outFile)) {
    const dir = path.dirname(outFile);
    const found = fs.readdirSync(dir).find((f) => f.startsWith(path.basename(base) + ".") && /\.(mp4|mkv|webm)$/.test(f));
    if (!found) throw new Error("yt-dlp selesai tapi file video tidak ditemukan");
    return path.join(dir, found);
  }
  return outFile;
}

/** Download YouTube captions (manual first, then auto-generated) as VTT. Returns path or null. */
export async function ytSubtitles(url: string, lang: "id" | "en", dir: string): Promise<string | null> {
  fs.mkdirSync(dir, { recursive: true });
  const outBase = path.join(dir, "yt");
  const tryFetch = async (auto: boolean) => {
    try {
      await ytdlp(
        [
          "--no-playlist", "--skip-download",
          auto ? "--write-auto-subs" : "--write-subs",
          "--sub-langs", lang === "id" ? "id,id-*,in" : "en,en-*",
          "--sub-format", "vtt",
          "-o", `${outBase}-${auto ? "auto" : "manual"}.%(ext)s`,
          url,
        ],
        { timeoutMs: 120_000 },
      );
    } catch {
      return null;
    }
    const prefix = `yt-${auto ? "auto" : "manual"}.`;
    const file = fs.readdirSync(dir).find((f) => f.startsWith(prefix) && f.endsWith(".vtt"));
    return file ? path.join(dir, file) : null;
  };
  return (await tryFetch(false)) ?? (await tryFetch(true));
}

