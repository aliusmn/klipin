import path from "node:path";
import { config } from "../config.js";
import { run } from "./proc.js";
import { extractAudio } from "./media.js";
import { whisperWords } from "./transcript.js";

/** A span of time in seconds, relative to the start of the clip. */
type Span = { from: number; to: number };

/**
 * The parts of a clip that stay after cutting, played back to back. Maps clip time to output time,
 * so captions and reframe keyframes land on the right frame after silences and fillers are removed.
 */
export class CutTimeline {
  private constructor(readonly keep: Span[]) {}

  /** No cuts: the clip plays as it is. */
  static whole(duration: number) {
    return new CutTimeline([{ from: 0, to: duration }]);
  }

  /** Keep everything in [0, duration] except `removed` (overlapping spans are fine). */
  static without(duration: number, removed: Span[]) {
    const keep: Span[] = [];
    let at = 0;
    for (const r of [...removed].sort((a, b) => a.from - b.from)) {
      if (r.from - at >= MIN_KEEP) keep.push({ from: at, to: r.from });
      at = Math.max(at, r.to);
    }
    if (duration - at >= MIN_KEEP) keep.push({ from: at, to: duration });
    return new CutTimeline(keep.length ? keep : [{ from: 0, to: duration }]);
  }

  get isCut() {
    return this.keep.length > 1 || this.keep[0].from > 0;
  }

  get duration() {
    return this.keep.reduce((n, k) => n + (k.to - k.from), 0);
  }

  /** Output time of clip time `t`, or null when `t` was cut out. */
  map(t: number): number | null {
    let out = 0;
    for (const k of this.keep) {
      if (t < k.from) return null;
      if (t <= k.to) return out + (t - k.from);
      out += k.to - k.from;
    }
    return null;
  }

  /** Clip time shown at output time `t` (the inverse of `map`). */
  unmap(t: number): number {
    let out = 0;
    for (const k of this.keep) {
      const len = k.to - k.from;
      if (t <= out + len) return k.from + Math.max(0, t - out);
      out += len;
    }
    const last = this.keep[this.keep.length - 1];
    return last.to;
  }

  /** Output span of a clip-time span; null when less than half of it survives the cuts. */
  mapSpan(s: Span): Span | null {
    const parts = this.keep.map((k) => ({ from: Math.max(k.from, s.from), to: Math.min(k.to, s.to) })).filter((p) => p.to > p.from);
    const kept = parts.reduce((n, p) => n + (p.to - p.from), 0);
    if (!parts.length || kept < (s.to - s.from) / 2) return null;
    return { from: this.map(parts[0].from)!, to: this.map(parts[parts.length - 1].to)! };
  }
}

/** Shorter leftovers between two cuts are dropped too: a 0.05 s fragment only sounds like a glitch. */
const MIN_KEEP = 0.12;
/** Silence kept on each side of a cut, so speech never starts or ends abruptly. */
const SILENCE_PAD = 0.15;
/** Pauses shorter than this stay: they are part of natural speech rhythm. */
const MIN_SILENCE = 0.7;
const FILLER_PAD = 0.04;
/** ffmpeg's concat graph gets heavy with hundreds of pieces; the shortest cuts are skipped beyond this. */
const MAX_CUTS = 80;

/** Hesitation sounds only. Words that can carry meaning ("jadi", "ya", "gitu", "like") are never cut. */
const FILLER = /^(e+h*|e+m+|eh+m+|h+m+|m+|u+h+|u+m+|uh+m+|e+r+m+|a+h+|anu)$/;

async function silences(source: string, start: number, duration: number): Promise<Span[]> {
  const { stderr } = await run(config.bin.ffmpeg, [
    "-hide_banner", "-ss", start.toFixed(3), "-t", duration.toFixed(3), "-i", source,
    "-vn", "-af", `silencedetect=noise=-35dB:d=${MIN_SILENCE}`, "-f", "null", "-",
  ]);
  const out: Span[] = [];
  let open: number | null = null;
  for (const line of stderr.split("\n")) {
    const s = line.match(/silence_start: (-?[\d.]+)/);
    const e = line.match(/silence_end: ([\d.]+)/);
    if (s) open = Math.max(0, Number(s[1]));
    if (e && open !== null) {
      out.push({ from: open, to: Number(e[1]) });
      open = null;
    }
  }
  if (open !== null) out.push({ from: open, to: duration });
  return out
    .map((s) => ({ from: s.from === 0 ? 0 : s.from + SILENCE_PAD, to: s.to >= duration ? duration : s.to - SILENCE_PAD }))
    .filter((s) => s.to - s.from > 0.2);
}

async function fillers(source: string, start: number, duration: number, language: "id" | "en" | "auto", work: string): Promise<Span[]> {
  const wav = path.join(work, "edit.wav");
  await extractAudio(source, wav, { start, duration });
  const words = await whisperWords(wav, language, path.join(work, "edit-words"));
  // The padding never reaches into the neighbouring words.
  return words.flatMap((w, i) =>
    FILLER.test(w.text.toLowerCase().replace(/[^\p{L}]/gu, ""))
      ? [{ from: Math.max(w.start - FILLER_PAD, words[i - 1]?.end ?? 0), to: Math.min(w.end + FILLER_PAD, words[i + 1]?.start ?? duration) }]
      : [],
  );
}

/** Find what to cut from one clip of `source` and return the resulting timeline. */
export async function planCuts(o: {
  source: string;
  start: number;
  duration: number;
  language: "id" | "en" | "auto";
  work: string;
  removeSilence: boolean;
  removeFillers: boolean;
}): Promise<CutTimeline> {
  const removed = [
    ...(o.removeSilence ? await silences(o.source, o.start, o.duration) : []),
    ...(o.removeFillers ? await fillers(o.source, o.start, o.duration, o.language, o.work) : []),
  ];
  // Keep the longest cuts when there are too many: they save the most time.
  const kept = removed.sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, MAX_CUTS);
  return CutTimeline.without(o.duration, kept);
}
