import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { run } from "./proc.js";
import type { Segment } from "../db/schema.js";

function parseTs(ts: string): number {
  const parts = ts.trim().replace(",", ".").split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? 0;
}

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

/**
 * Parse WebVTT (incl. YouTube auto-captions, whose cues "roll" and repeat the previous line)
 * into clean, de-duplicated segments.
 */
export function parseVtt(vtt: string): Segment[] {
  const blocks = vtt.replace(/\r/g, "").split(/\n\n+/);
  const raw: Segment[] = [];
  let lastLine = "";
  for (const block of blocks) {
    const lines = block.split("\n");
    const tIdx = lines.findIndex((l) => l.includes("-->"));
    if (tIdx < 0) continue;
    const [a, b] = lines[tIdx].split("-->");
    const start = parseTs(a);
    const end = parseTs(b.trim().split(/\s+/)[0]);
    if (end - start < 0.05) continue; // YouTube's 10ms "transition" cues
    const textLines = lines
      .slice(tIdx + 1)
      .map((l) => decodeEntities(l.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim())
      .filter(Boolean);
    for (const line of textLines) {
      if (line === lastLine) continue;
      raw.push({ start, end, text: line });
      lastLine = line;
    }
  }
  return mergeSegments(raw);
}

/** Merge tiny caption fragments into readable segments (sentence end or ~7s / ~120 chars). */
function mergeSegments(input: Segment[], maxSec = 7, maxChars = 120): Segment[] {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  for (const s of input) {
    if (!cur) {
      cur = { ...s };
      continue;
    }
    const tooLong = s.end - cur.start > maxSec || cur.text.length + s.text.length > maxChars;
    const sentenceEnd = /[.!?…]$/.test(cur.text);
    const gap = s.start - cur.end > 1.5;
    if (tooLong || sentenceEnd || gap) {
      out.push(cur);
      cur = { ...s };
    } else {
      cur.text = `${cur.text} ${s.text}`;
      cur.end = Math.max(cur.end, s.end);
    }
  }
  if (cur) out.push(cur);
  // Ensure monotonic, non-overlapping timings.
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].end > out[i + 1].start) out[i].end = out[i + 1].start;
  }
  return out.map((s) => ({ start: round(s.start), end: round(s.end), text: s.text.trim() })).filter((s) => s.text);
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Run whisper.cpp (local, free, offline) on a 16 kHz mono WAV and return its timed pieces of text.
 * `extra` sets how the text is cut (sentence-sized pieces for transcripts, single words for edits).
 */
async function runWhisper(
  audioWav: string,
  language: "id" | "en" | "auto",
  outBase: string,
  extra: string[],
  onProgress?: (pct: number) => void,
): Promise<{ pieces: Segment[]; language: string }> {
  if (!fs.existsSync(config.whisper.model)) {
    throw new Error(
      `Model whisper tidak ditemukan di ${config.whisper.model}. Jalankan scripts/setup-whisper.sh atau atur WHISPER_MODEL.`,
    );
  }
  await run(
    config.bin.whisper,
    ["-m", config.whisper.model, "-f", audioWav, "-l", language, "-t", String(config.whisper.threads), ...extra, "-oj", "-of", outBase, "-pp"],
    {
      onStderr: (line) => {
        const m = line.match(/progress\s*=\s*(\d+)%/);
        if (m) onProgress?.(Number(m[1]));
      },
    },
  );
  const json = JSON.parse(fs.readFileSync(`${outBase}.json`, "utf8")) as {
    result?: { language?: string };
    transcription: Array<{ offsets: { from: number; to: number }; text: string }>;
  };
  const pieces = json.transcription
    .map((t) => ({ start: t.offsets.from / 1000, end: t.offsets.to / 1000, text: t.text.trim() }))
    .filter((s) => s.text && !/^\[.*\]$/.test(s.text)); // drop "[Music]" style markers
  return { pieces, language: json.result?.language ?? language };
}

/** Full transcript of a project's audio (Indonesian, English or auto-detect). */
export async function whisperTranscribe(
  audioWav: string,
  language: "id" | "en" | "auto",
  workDir: string,
  onProgress: (pct: number) => void,
): Promise<{ segments: Segment[]; language: string }> {
  const res = await runWhisper(audioWav, language, path.join(workDir, "whisper"), ["-ml", "90", "-sow"], onProgress);
  return { segments: mergeSegments(res.pieces, 8, 140), language: res.language };
}

/**
 * Word-by-word timings of a short piece of audio, written verbatim. Whisper normally leaves hesitations out;
 * a prompt full of them makes it keep "eh", "emm", "uh" as words, which is what filler removal needs.
 */
export async function whisperWords(audioWav: string, language: "id" | "en" | "auto", outBase: string) {
  const prompt = "Umm, eh, jadi, eee, emm... uh, hmm, ya, ehm, gitu.";
  const res = await runWhisper(audioWav, language, outBase, ["-ml", "1", "-sow", "--prompt", prompt]);
  return res.pieces;
}

/** Segments that overlap [from, to) — the spoken lines of one clip. */
export const segmentsBetween = (segments: Segment[], from: number, to: number) => segments.filter((s) => s.end > from && s.start < to);

export function formatTime(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function toSrt(segments: Segment[]) {
  const ts = (t: number) => {
    const ms = Math.round(t * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  };
  return segments.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.end)}\n${s.text}\n`).join("\n");
}
