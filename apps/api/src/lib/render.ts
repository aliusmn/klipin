import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { run } from "./proc.js";
import { ensureDir, exists, paths, removeQuiet } from "./storage.js";
import { defaultCoverSec, probe } from "./media.js";
import type { ClipAspect, Segment } from "../db/schema.js";
import type { ClipDesign, FontName, TextLook } from "./design.js";
import { assFontScale } from "./fonts.js";
import { frameLayers, frameReach, layerBounds, type Contour, type FrameLayer } from "./frames.js";
import { synthesize } from "./tts/index.js";
import { segmentsBetween } from "./transcript.js";
import { CutTimeline, planCuts } from "./edit.js";
import { leftAt, planReframe, type ReframeKeyframe } from "./reframe.js";

/**
 * Clip compositor. Builds one ffmpeg filtergraph per clip:
 *   automatic cuts (silences, fillers) → background (blur / colour / image)
 *   → cropped (fixed, or following the speaker) + scaled video at (x,y) → image watermark
 *   → freeze of the first frame ("freeze-frame" opening)
 *   → ASS overlay (captions with active-word highlight, headline, text watermark, opening hook)
 * and, for "hook-card" / "intro-video" openings, renders the intro separately and concatenates.
 * Output is always H.264 High / yuv420p / 30 fps / AAC 44.1 kHz stereo — what TikTok, Shorts and Reels expect.
 */

export const CANVAS: Record<ClipAspect, [number, number] | null> = {
  "9:16": [1080, 1920],
  "1:1": [1080, 1080],
  "16:9": [1920, 1080],
  original: null,
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

// ───────────────────────────── Sound effects (synthesised, royalty-free) ─────────────────────────────

const SFX: Record<string, string[]> = {
  whoosh: ["-f", "lavfi", "-i", "anoisesrc=d=1.0:c=pink:a=0.6", "-af", "highpass=f=400,lowpass=f=4000,afade=t=in:d=0.45,afade=t=out:st=0.45:d=0.55"],
  ding: ["-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*1318*t)*exp(-3.5*t)+0.25*sin(2*PI*2637*t)*exp(-5*t)':d=1.6"],
  boom: ["-f", "lavfi", "-i", "aevalsrc='0.95*sin(2*PI*(55-25*t)*t)*exp(-2.5*t)+0.3*sin(2*PI*110*t)*exp(-6*t)':d=1.8"],
  riser: ["-f", "lavfi", "-i", "aevalsrc='0.35*sin(2*PI*(150+700*t*t)*t)*(t/1.6)':d=1.6", "-af", "afade=t=out:st=1.45:d=0.15"],
  pop: ["-f", "lavfi", "-i", "aevalsrc='0.8*sin(2*PI*(1000-700*t)*t)*exp(-22*t)':d=0.35"],
};

async function sfxFile(name: string): Promise<string | null> {
  if (!SFX[name]) return null;
  const file = path.join(ensureDir(paths.sfxDir()), `${name}.wav`);
  if (!exists(file)) {
    await run(config.bin.ffmpeg, ["-y", ...SFX[name], "-ac", "2", "-ar", "44100", file]);
  }
  return file;
}

/** Path of a workspace asset, or null. */
type AssetResolver = (assetId: string | null) => Promise<{ file: string; kind: string } | null>;

// ───────────────────────────── ASS subtitles ─────────────────────────────

/** ASS transparency byte (0 = opaque … FF = invisible) as two hex digits. */
const assAlpha = (alpha: number) =>
  Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();

/** "#RRGGBB" → ASS "BBGGRR". */
const assBgr = (hex: string) => {
  const h = hex.replace("#", "").toUpperCase();
  return `${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`;
};

function assColor(hex: string, alpha = 0) {
  return `&H${assAlpha(alpha)}${assBgr(hex)}&`;
}

function assTime(t: number) {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.min(99, Math.round((t - Math.floor(t)) * 100));
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

const esc = (s: string) => s.replace(/[{}\\]/g, "").replace(/\r?\n/g, "\\N");

type Word = { start: number; end: number; text: string };

/** Spread each segment's words over its duration (proportional to word length) → per-word timings. */
function wordsFromSegments(segments: Segment[], from: number, to: number): Word[] {
  const out: Word[] = [];
  for (const seg of segmentsBetween(segments, from, to)) {
    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const weights = words.map((w) => Math.max(2, w.length));
    const total = weights.reduce((a, b) => a + b, 0);
    let t = seg.start;
    const dur = Math.max(0.2, seg.end - seg.start);
    words.forEach((w, i) => {
      const d = (dur * weights[i]) / total;
      if (t + d > from && t < to) out.push({ start: t - from, end: Math.min(t + d, to) - from, text: w });
      t += d;
    });
  }
  return out.map((w) => ({ ...w, start: Math.max(0, w.start) }));
}

function chunkWords(words: Word[], perChunk: number): Word[][] {
  const chunks: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length >= perChunk || gap > 0.8 || (cur.length && /[.!?,]$/.test(cur[cur.length - 1].text) && cur.length >= 2)) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

const STYLE_FORMAT =
  "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding";

/** Left and right margin of every style: the widest a line of text may be is the canvas width minus twice this. */
const ASS_MARGIN = 70;

/**
 * An ASS style; `size` is the CSS-like font size of the design, converted to libass's by assFontScale(), and `weight`
 * the font weight the editor preview uses for the same text (800 unless given).
 */
function style(name: string, o: { font: FontName; size: number; weight?: number; color: string; outlineColor: string; outline: number; box: boolean; shadow?: number; alpha?: number }) {
  return `Style: ${name},${o.font},${Math.round(o.size * assFontScale(o.font))},${assColor(o.color, o.alpha ?? 0)},${assColor(o.color)},${assColor(o.outlineColor, o.alpha ?? 0)},${assColor(o.box ? o.outlineColor : "#000000", o.box ? o.alpha ?? 0 : 0.6)},${o.weight ?? 800},0,0,0,100,100,0,0,${o.box ? 3 : 1},${o.outline},${o.shadow ?? 0},5,${ASS_MARGIN},${ASS_MARGIN},0,1`;
}

function assHeader(W: number, H: number, styles: string[]) {
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
${STYLE_FORMAT}
${styles.join("\n")}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}

/** The headline look; compilations draw their title and moment labels with it too. */
function headlineStyle(name: string, h: TextLook, k: number, sizeScale = 1) {
  return style(name, {
    font: h.font,
    size: h.size * k * sizeScale,
    color: h.color,
    outlineColor: h.boxColor,
    outline: h.box ? Math.round(18 * k * sizeScale) : Math.round(4 * k),
    box: h.box,
  });
}

/** Size of a compilation's moment labels relative to its title. */
const LABEL_SCALE = 0.72;

/**
 * Text drawn over a joined compilation: the title for the whole video and, under it, each moment's label while
 * that moment plays.
 */
export function compilationOverlayAss(o: { W: number; H: number; look: TextLook; title: string; labels: { start: number; end: number; text: string }[] }) {
  const k = o.W / 1080;
  const x = Math.round(o.W / 2);
  const titleY = Math.round(o.look.y * o.H);
  const labelY = Math.round(titleY + o.look.size * k * (0.5 + LABEL_SCALE * 0.5) + 44 * k);
  const end = Math.max(0, ...o.labels.map((l) => l.end));
  const events = [
    `Dialogue: 2,${assTime(0)},${assTime(end)},Title,,0,0,0,,{\\an5\\pos(${x},${titleY})}${esc(o.title)}`,
    ...o.labels.map((l) => `Dialogue: 2,${assTime(l.start)},${assTime(l.end)},Label,,0,0,0,,{\\an5\\pos(${x},${labelY})}${esc(l.text)}`),
  ];
  return assHeader(o.W, o.H, [headlineStyle("Title", o.look, k), headlineStyle("Label", o.look, k, LABEL_SCALE)]) + events.join("\n") + "\n";
}

function buildMainAss(opts: {
  design: ClipDesign;
  W: number;
  H: number;
  duration: number;
  /** Caption words in output time. */
  words: Word[];
  title: string;
  /** The hook shown over the clip ("hook-overlay" / "freeze-frame" openings); null = none. */
  opening: OpeningText | null;
  /** Free plan: small "Dibuat dengan Klipin" mark that the user cannot turn off. */
  branding?: boolean;
}) {
  const { design: d, W, H, duration } = opts;
  const k = W / 1080;
  const styles: string[] = [];
  const events: string[] = [];
  const dlg = (layer: number, s: number, e: number, st: string, text: string) =>
    events.push(`Dialogue: ${layer},${assTime(s)},${assTime(e)},${st},,0,0,0,,${text}`);

  if (d.captions.enabled && opts.words.length) {
    const c = d.captions;
    styles.push(
      style("Caption", {
        font: c.font,
        size: c.size * k,
        color: c.color,
        outlineColor: c.box ? c.boxColor : c.outlineColor,
        outline: c.box ? Math.round(14 * k) : c.outline * k,
        box: c.box,
        shadow: c.box ? 0 : Math.round(2 * k),
      }),
    );
    const pos = `\\an5\\pos(${Math.round(W / 2)},${Math.round(c.y * H)})`;
    for (const chunk of chunkWords(opts.words, c.wordsPerChunk)) {
      const txt = (w: Word) => esc(c.uppercase ? w.text.toUpperCase() : w.text);
      const chunkEnd = chunk[chunk.length - 1].end;
      if (c.highlight) {
        chunk.forEach((w, i) => {
          const end = i < chunk.length - 1 ? chunk[i + 1].start : chunkEnd;
          const text = chunk
            .map((x, j) => (j === i ? `{\\c${assColor(c.highlightColor)}\\fscx108\\fscy108}${txt(x)}{\\c${assColor(c.color)}\\fscx100\\fscy100}` : txt(x)))
            .join(" ");
          dlg(1, w.start, end, "Caption", `{${pos}}${text}`);
        });
      } else {
        dlg(1, chunk[0].start, chunkEnd, "Caption", `{${pos}}${chunk.map(txt).join(" ")}`);
      }
    }
  }

  if (d.headline.enabled) {
    const h = d.headline;
    styles.push(headlineStyle("Headline", h, k));
    dlg(2, 0, duration, "Headline", `{\\an5\\pos(${Math.round(W / 2)},${Math.round(h.y * H)})}${esc(h.text || opts.title)}`);
  }

  if (d.watermark.enabled && d.watermark.type === "text" && d.watermark.text.trim()) {
    const w = d.watermark;
    styles.push(
      style("Watermark", {
        font: w.font,
        size: w.size * k,
        weight: 700,
        color: w.color,
        outlineColor: "#000000",
        outline: Math.round(2 * k),
        box: false,
        alpha: 1 - w.opacity,
      }),
    );
    dlg(3, 0, duration, "Watermark", `{\\an5\\pos(${Math.round(w.x * W)},${Math.round(w.y * H)})}${esc(w.text)}`);
  }

  if (opts.branding) {
    styles.push(
      style("Branding", { font: "Inter", size: 30 * k, color: "#FFFFFF", outlineColor: "#000000", outline: Math.round(2 * k), box: false, alpha: 0.25 }),
    );
    dlg(4, 0, duration, "Branding", `{\\an3\\pos(${Math.round(W - 28 * k)},${Math.round(H - 28 * k)})}Dibuat dengan Klipin`);
  }

  if (opts.opening) {
    const o = openingAss("Opening", d.opening, W, H, opts.opening, 1);
    styles.push(o.style);
    o.lines.forEach((line, i) => dlg(5 + i, 0, Math.min(d.opening.duration, duration), "Opening", line));
  }

  return assHeader(W, H, styles) + events.join("\n") + "\n";
}

/** Where libass draws a piece of text on the canvas, in pixels. */
type TextBox = { x1: number; y1: number; x2: number; y2: number };
/** The opening hook broken into lines (ASS-escaped), and where its inked text lands (null without a box or text). */
type OpeningText = { lines: string[]; ink: TextBox | null };

// The editor preview mirrors these (openingTextStyle in apps/web/lib/design.ts) — keep in sync.
/** Outline width of hook text without a box, px on a 1080-wide canvas. */
const OPENING_OUTLINE = 6;
/** Space between the hook text and the edge of its box, px on a 1080-wide canvas. */
const OPENING_PADDING = 22;
/** A title card shows the hook this much larger than the overlay does. */
const CARD_TEXT_SCALE = 1.1;
/** Distance between lines of hook text and height of each in its box, in font sizes (CSS line-height). */
const OPENING_LINE_HEIGHT = 1.15;

/**
 * Vertical centres of `count` lines of hook text, OPENING_LINE_HEIGHT apart around the hook's position. Each line is
 * its own ASS event: libass spaces the lines of one event by the font's own line height, much wider than the preview.
 */
function openingLineCentres(o: ClipDesign["opening"], W: number, H: number, sizeScale: number, count: number) {
  const lineHeight = OPENING_LINE_HEIGHT * o.size * (W / 1080) * sizeScale;
  return Array.from({ length: count }, (_, i) => Math.round(o.y * H + (i - (count - 1) / 2) * lineHeight));
}

/**
 * An opening frame's contours as an ASS drawing, moved so their bounds start at (0, 0): libass shifts drawings that
 * reach into negative coordinates.
 */
const assDrawing = (contours: Contour[], left: number, top: number) => {
  const n = (v: number, i: number) => Math.round((v - (i % 2 ? top : left)) * 10) / 10;
  const pair = (p: number[]) => p.map(n).join(" ");
  return contours.map((c) => [`m ${pair(c.start)}`, ...c.segs.map((seg) => `${seg.length === 2 ? "l" : "b"} ${pair(seg)}`)].join(" ")).join(" ");
};

/** The hook text's ASS style; `colour` overrides text and outline colour (white, for measuring). */
function openingStyle(name: string, o: ClipDesign["opening"], W: number, sizeScale: number, colour?: string) {
  const k = W / 1080;
  const s = k * sizeScale;
  return style(name, {
    font: o.font,
    size: o.size * s,
    color: colour ?? o.color,
    outlineColor: colour ?? o.bgColor,
    outline: o.box ? 0 : Math.round(OPENING_OUTLINE * s),
    box: false,
    shadow: o.box ? 0 : Math.round(2 * k),
  });
}

/**
 * The opening hook's style and its positioned, animated events: the layers of its frame (frames.ts) when it has a box,
 * then one event per line of text. Wrapping is off (\q2): the lines were broken in layoutOpening(), so the pop entrance,
 * which scales the text, cannot re-wrap it away from its box. Every event enters from the same centre (the hook's
 * position), so the pieces scale and slide as one. The editor preview draws the same frame geometry and mirrors the text
 * look and the entrances (OpeningText in apps/web/components, the opening-* animations in apps/web/app/globals.css) —
 * keep them in sync.
 */
function openingAss(name: string, o: ClipDesign["opening"], W: number, H: number, opening: OpeningText, sizeScale: number) {
  const k = W / 1080;
  const ms = Math.round(o.duration * 1000);
  const [gx, gy] = [Math.round(W / 2), Math.round(o.y * H)];
  /** Where a piece centred on (x, y) enters from: pop grows everything out of the hook's centre. */
  const entrance = (x: number, y: number) => {
    const from = (v: number, centre: number) => Math.round(centre + (v - centre) * 0.7);
    return {
      pop: `\\move(${from(x, gx)},${from(y, gy)},${x},${y},0,180)\\fad(120,220)\\fscx70\\fscy70\\t(0,180,\\fscx106\\fscy106)\\t(180,280,\\fscx100\\fscy100)\\t(${Math.max(300, ms - 300)},${ms},\\fscx92\\fscy92)`,
      fade: `\\pos(${x},${y})\\fad(300,220)`,
      slide: `\\move(${x},${y + Math.round(120 * k)},${x},${y},0,300)\\fad(200,220)`,
      none: `\\pos(${x},${y})\\fad(0,220)`,
    }[o.animation];
  };
  const centres = openingLineCentres(o, W, H, sizeScale, opening.lines.length);
  const text = opening.lines.map((line, i) => `{\\an5\\q2${entrance(gx, centres[i])}}${line}`);
  const textStyle = openingStyle(name, o, W, sizeScale);
  const ink = o.box ? opening.ink : null;
  if (!ink) return { style: textStyle, lines: text };

  const pad = OPENING_PADDING * k * sizeScale;
  // As wide as the inked text and as tall as its lines (the preview's CSS line boxes), centred on the ink.
  const w = ink.x2 - ink.x1 + 2 * pad;
  const h = opening.lines.length * OPENING_LINE_HEIGHT * o.size * k * sizeScale + 2 * pad;
  const cx = Math.round((ink.x1 + ink.x2) / 2);
  const cy = Math.round((ink.y1 + ink.y2) / 2);
  const layers = frameLayers(o.frame, { w, h, radius: o.boxRadius * k * sizeScale, colour: o.bgColor, opacity: o.boxOpacity }, k * sizeScale);
  // libass centres each drawing (\an5) on its own bounds, so a layer sits at the box centre plus its bounds' offset.
  const layer = (l: FrameLayer) => {
    const lb = layerBounds(l);
    const at = entrance(cx + Math.round((lb.x1 + lb.x2 - w) / 2), cy + Math.round((lb.y1 + lb.y2 - h) / 2));
    const blur = l.blur ? `\\blur${Math.round(l.blur)}` : "";
    return `{\\an5${at}\\bord0\\shad0${blur}\\1c&H${assBgr(l.colour)}&\\1a&H${assAlpha(1 - l.opacity)}&\\p1}${assDrawing(l.contours, lb.x1, lb.y1)}`;
  };
  return { style: textStyle, lines: [...layers.map(layer), ...text] };
}

/**
 * Where libass draws each of `frames` (the lines of a text, laid out as openingAss() does) in the hook's style: one
 * video frame each, white on black and standing still, read back with ffmpeg's bbox filter (null = nothing drawn).
 * Measuring with libass itself matches the render exactly — fonts, synthetic bold and all.
 */
async function measureOpening(o: ClipDesign["opening"], W: number, H: number, sizeScale: number, frames: string[][], work: string): Promise<(TextBox | null)[]> {
  const fps = 10;
  const file = path.join(work, "opening-measure.ass");
  const events = frames.flatMap((lines, i) =>
    openingLineCentres(o, W, H, sizeScale, lines.length).map(
      (y, n) => `Dialogue: 0,${assTime((i - 0.4) / fps)},${assTime((i + 0.4) / fps)},Measure,,0,0,0,,{\\an5\\q2\\pos(${Math.round(W / 2)},${y})}${lines[n]}`,
    ),
  );
  fs.writeFileSync(file, assHeader(W, H, [openingStyle("Measure", o, W, sizeScale, "#ffffff")]) + events.join("\n") + "\n");
  const { stderr } = await run(config.bin.ffmpeg, [
    "-hide_banner", "-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${fps}`, "-vf", `${subtitlesFilter(file)},bbox`, "-frames:v", String(frames.length), "-f", "null", "-",
  ]);
  const boxes: (TextBox | null)[] = frames.map(() => null);
  for (const m of stderr.matchAll(/n:(\d+) .*?x1:(\d+) x2:(\d+) y1:(\d+) y2:(\d+)/g)) {
    boxes[Number(m[1])] = { x1: Number(m[2]), x2: Number(m[3]), y1: Number(m[4]), y2: Number(m[5]) };
  }
  return boxes;
}

/**
 * The hook text of a render (own text, else the AI hook, else the title) broken into lines by the measured width of
 * every word: as few lines as fit between the margins (and inside the box), made as even as possible — like libass's
 * own smart wrapping. With a box, the lines are then measured where they land.
 */
async function layoutOpening(j: RenderJob, d: ClipDesign, W: number, H: number, sizeScale: number, work: string): Promise<OpeningText> {
  const o = d.opening;
  const raw = o.text || j.hook || j.title;
  const paragraphs = (o.uppercase ? raw.toUpperCase() : raw).split(/\r?\n/).map((p) => esc(p).split(/\s+/).filter(Boolean));
  const words = [...new Set(paragraphs.flat())];
  const [x, xx, ...sizes] = await measureOpening(o, W, H, sizeScale, [["x"], ["x x"], ...words.map((w) => [w])], work);
  const width = (b: TextBox | null | undefined) => (b ? b.x2 - b.x1 + 1 : 0);
  const space = Math.max(0, width(xx) - 2 * width(x));
  const wordWidth = new Map(words.map((w, i) => [w, width(sizes[i])]));
  const max = W - 2 * ASS_MARGIN - (o.box ? 2 * (OPENING_PADDING + frameReach(o.frame)) * (W / 1080) * sizeScale : 0);

  /** Greedy breaks: each line takes words while it stays within `limit` (a single wider word gets a line of its own). */
  const breakLines = (para: string[], limit: number) => {
    const lines: string[][] = [];
    let lineWidth = 0;
    for (const w of para) {
      const line = lines[lines.length - 1];
      const grown = lineWidth + space + wordWidth.get(w)!;
      if (line && grown <= limit) {
        line.push(w);
        lineWidth = grown;
      } else {
        lines.push([w]);
        lineWidth = wordWidth.get(w)!;
      }
    }
    return lines;
  };
  const lines = paragraphs.flatMap((para) => {
    const count = breakLines(para, max).length;
    // The narrowest limit that still needs no more lines gives the most even ones.
    let lo = 0;
    let hi = max;
    while (hi - lo > 1) {
      const mid = (lo + hi) / 2;
      if (breakLines(para, mid).length <= count) hi = mid;
      else lo = mid;
    }
    return breakLines(para, hi).map((line) => line.join(" "));
  });
  return { lines, ink: o.box && lines.length ? (await measureOpening(o, W, H, sizeScale, [lines], work))[0] : null };
}

function buildCardAss(d: ClipDesign, W: number, H: number, opening: OpeningText) {
  const o = openingAss("Card", d.opening, W, H, opening, CARD_TEXT_SCALE);
  return assHeader(W, H, [o.style]) + o.lines.map((line, i) => `Dialogue: ${i},${assTime(0)},${assTime(d.opening.duration)},Card,,0,0,0,,${line}`).join("\n") + "\n";
}

// ───────────────────────────── ffmpeg helpers ─────────────────────────────

const ENCODE = [
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", "30",
  "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-ac", "2",
  "-video_track_timescale", "15360",
];

function quotePath(p: string) {
  if (p.includes("'")) throw new Error("Path tidak boleh mengandung tanda kutip");
  return `'${p}'`;
}

export function subtitlesFilter(assFile: string) {
  return `subtitles=filename=${quotePath(assFile)}:fontsdir=${quotePath(config.fontsDir)}`;
}

/** Background chain → label [bg]. `vIn` is the stream to blur, `imgIn` an image input. */
function backgroundChain(d: ClipDesign, W: number, H: number, duration: number, vIn: string, imgIn: string | null) {
  const b = d.background;
  const dim = b.dim > 0 ? `,drawbox=x=0:y=0:w=iw:h=ih:color=black@${b.dim.toFixed(2)}:t=fill` : "";
  const blur = (r: number) => (r > 0 ? `,scale=${even(W / 4)}:${even(H / 4)},boxblur=${Math.max(1, Math.round(r / 4))}:2,scale=${W}:${H}` : "");
  if (b.type === "color" || (b.type === "image" && !imgIn)) {
    return `color=c=0x${b.color.slice(1)}:s=${W}x${H}:r=30:d=${duration.toFixed(3)}${dim}[bg]`;
  }
  const src = b.type === "image" ? imgIn! : vIn;
  return `${src}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1${blur(b.blur)}${dim}[bg]`;
}

async function openingVoice(d: ClipDesign, fallbackText: string) {
  const v = d.opening.voice;
  if (!d.opening.enabled || !v.enabled) return null;
  const text = (v.text || d.opening.text || fallbackText).trim();
  if (!text) return null;
  return synthesize({ text, provider: v.provider, lang: v.lang, gender: v.gender, style: "plain" });
}

// Opening timing; the editor preview mirrors it in apps/web/lib/design.ts — keep in sync.
const VOICE_DELAY = 0.2;

/** How long an opening hook stays up: its set duration, stretched so the voice-over can finish. */
function openingLength(d: ClipDesign, voice: { duration: number } | null) {
  return Math.max(d.opening.duration, voice ? voice.duration + VOICE_DELAY + 0.4 : 0);
}

/** One second in, a hook is fully on screen: every entrance is over by 0.3 s, and it leaves only at the end of its hold. */
const HOOK_COVER_SEC = 1;

// ───────────────────────────── Main render ─────────────────────────────

type RenderJob = {
  clipId: string;
  /** The project whose source video is cut (and whose reframe plans are cached). */
  projectId: string;
  srcWidth: number;
  srcHeight: number;
  start: number;
  end: number;
  aspect: ClipAspect;
  design: ClipDesign;
  /** Caption lines in source time (the transcript, or the clip's translation). */
  segments: Segment[];
  /** Spoken language, for filler detection. */
  language: "id" | "en" | "auto";
  title: string;
  hook: string | null;
  output: string;
  resolveAsset: AssetResolver;
  onProgress?: (pct: number) => void;
  branding?: boolean;
};

export async function renderClip(j: RenderJob) {
  const d = j.design;
  const source = paths.source(j.projectId);
  const sourceDuration = Math.max(0.5, j.end - j.start);
  const [W, H] = CANVAS[j.aspect] ?? [even(j.srcWidth), even(j.srcHeight)];
  const work = ensureDir(paths.clipWork(j.clipId));
  const opening = d.opening.enabled ? d.opening.template : null;
  /** Openings drawn inside the main render (the others are rendered apart and concatenated in front). */
  const inMain = opening === "hook-overlay" || opening === "freeze-frame";
  const voice = await openingVoice(d, j.hook || j.title);

  try {
    const timeline =
      d.edit.removeSilence || d.edit.removeFillers
        ? await planCuts({
            source,
            start: j.start,
            duration: sourceDuration,
            language: j.language,
            work,
            removeSilence: d.edit.removeSilence,
            removeFillers: d.edit.removeFillers,
          })
        : CutTimeline.whole(sourceDuration);
    const hold = inMain ? openingLength(d, voice) : 0;
    /** Seconds the first frame is held before the clip plays. */
    const pause = opening === "freeze-frame" ? hold : 0;
    const duration = timeline.duration + pause;
    /** The rendered second used as the clip's cover: its hook, when the video opens with one. */
    const coverSec = inMain || opening === "hook-card" ? Math.min(HOOK_COVER_SEC, openingLength(d, voice) / 2) : defaultCoverSec(duration);

    // Inputs
    const inputs: string[] = ["-ss", j.start.toFixed(3), "-t", sourceDuration.toFixed(3), "-i", source];
    let idx = 1;
    let bgImg: string | null = null;
    if (d.background.type === "image") {
      const a = await j.resolveAsset(d.background.assetId);
      if (a?.kind === "image") {
        inputs.push("-loop", "1", "-t", duration.toFixed(3), "-i", a.file);
        bgImg = `[${idx++}:v]`;
      }
    }
    let wmImg: string | null = null;
    if (d.watermark.enabled && d.watermark.type === "image") {
      const a = await j.resolveAsset(d.watermark.assetId);
      if (a?.kind === "image") {
        inputs.push("-loop", "1", "-t", duration.toFixed(3), "-i", a.file);
        wmImg = `[${idx++}:v]`;
      }
    }
    let voiceIn: string | null = null;
    if (inMain && voice) {
      inputs.push("-i", voice.file);
      voiceIn = `[${idx++}:a]`;
    }
    let sfx: string | null = null;
    if (inMain && d.opening.sound !== "none") {
      const f = d.opening.sound === "asset" ? (await j.resolveAsset(d.opening.soundAssetId))?.file ?? null : await sfxFile(d.opening.sound);
      if (f) {
        inputs.push("-i", f);
        sfx = `[${idx++}:a]`;
      }
    }

    // Video layer geometry
    const cr = d.video.crop;
    const cx = Math.min(cr.x, 1 - cr.w);
    const cy = Math.min(cr.y, 1 - cr.h);
    const cwPx = even(j.srcWidth * cr.w);
    const chPx = even(j.srcHeight * cr.h);
    const vw = even(W * d.video.scale);
    const vh = even((vw * chPx) / cwPx);
    const ox = Math.round(d.video.x * W - vw / 2);
    const oy = Math.round(d.video.y * H - vh / 2);

    const f: string[] = [];
    // Automatic cuts: keep the planned pieces and play them back to back.
    let vIn = "[0:v]";
    let aIn = "[0:a]";
    if (timeline.isCut) {
      const n = timeline.keep.length;
      f.push(`[0:v]split=${n}${timeline.keep.map((_, i) => `[vs${i}]`).join("")}`);
      f.push(`[0:a]asplit=${n}${timeline.keep.map((_, i) => `[as${i}]`).join("")}`);
      timeline.keep.forEach((k, i) => {
        f.push(`[vs${i}]trim=start=${k.from.toFixed(3)}:end=${k.to.toFixed(3)},setpts=PTS-STARTPTS[vk${i}]`);
        f.push(`[as${i}]atrim=start=${k.from.toFixed(3)}:end=${k.to.toFixed(3)},asetpts=PTS-STARTPTS[ak${i}]`);
      });
      f.push(`${timeline.keep.map((_, i) => `[vk${i}][ak${i}]`).join("")}concat=n=${n}:v=1:a=1[vcut][acut]`);
      vIn = "[vcut]";
      aIn = "[acut]";
    }
    f.push(`${vIn}split=2[src][bgsrc]`);
    f.push(backgroundChain(d, W, H, duration, "[bgsrc]", bgImg));
    if (d.background.type !== "blur") f.push(`[bgsrc]nullsink`);
    const cropY = Math.round(j.srcHeight * cy);
    if (d.video.reframe === "face" && cr.w < 1) {
      // Follow the speaker: crop.x changes over time through crop commands, planned in clip time and replayed in output time.
      const keyframes = await planReframe(j.projectId, j.start, sourceDuration, cr.w);
      const cmdFile = path.join(work, "reframe.cmd");
      fs.writeFileSync(cmdFile, reframeCommands(keyframes, timeline, j.srcWidth, cwPx));
      f.push(`[src]sendcmd=f=${quotePath(cmdFile)},crop@rf=${cwPx}:${chPx}:${Math.round(j.srcWidth * cx)}:${cropY},scale=${vw}:${vh},setsar=1[fg]`);
    } else {
      f.push(`[src]crop=${cwPx}:${chPx}:${Math.round(j.srcWidth * cx)}:${cropY},scale=${vw}:${vh},setsar=1[fg]`);
    }
    f.push(`[bg][fg]overlay=x=${ox}:y=${oy}:shortest=1${pause ? `,tpad=start_duration=${pause.toFixed(3)}:start_mode=clone` : ""}[l1]`);
    let last = "[l1]";
    if (wmImg) {
      const ww = even(W * d.watermark.scale);
      f.push(`${wmImg}scale=${ww}:-2,format=rgba,colorchannelmixer=aa=${d.watermark.opacity.toFixed(2)}[wm]`);
      f.push(`${last}[wm]overlay=x=${Math.round(d.watermark.x * W)}-w/2:y=${Math.round(d.watermark.y * H)}-h/2:shortest=1[l2]`);
      last = "[l2]";
    }
    // The hook overlay stays on screen at least as long as the voice-over.
    const ass = buildMainAss({
      design: inMain ? { ...d, opening: { ...d.opening, duration: hold } } : d,
      W,
      H,
      duration,
      words: wordsFromSegments(j.segments, j.start, j.end).flatMap((w) => {
        const span = timeline.mapSpan({ from: w.start, to: w.end });
        return span ? [{ text: w.text, start: span.from + pause, end: span.to + pause }] : [];
      }),
      title: j.title,
      opening: inMain ? await layoutOpening(j, d, W, H, 1, work) : null,
      branding: j.branding,
    });
    const assFile = path.join(work, "main.ass");
    fs.writeFileSync(assFile, ass);
    f.push(`${last}${subtitlesFilter(assFile)},format=yuv420p[v]`);

    // The clip's own sound waits out the freeze, or is ducked under a voice-over that plays over it.
    const delay = pause ? `,adelay=${Math.round(pause * 1000)}:all=1` : "";
    const duck = voiceIn && voice && !pause
      ? `,volume=${d.opening.voice.duck.toFixed(2)}:enable='between(t,0,${(voice.duration + VOICE_DELAY + 0.2).toFixed(2)})'`
      : "";
    f.push(`${aIn}aformat=sample_rates=44100:channel_layouts=stereo${delay}${duck}[a0]`);
    const mix = ["[a0]"];
    if (sfx) {
      f.push(`${sfx}aformat=sample_rates=44100:channel_layouts=stereo,volume=${d.opening.volume.toFixed(2)}[sx]`);
      mix.push("[sx]");
    }
    if (voiceIn) {
      const ms = Math.round(VOICE_DELAY * 1000);
      f.push(`${voiceIn}aformat=sample_rates=44100:channel_layouts=stereo,adelay=${ms}|${ms},volume=${d.opening.voice.volume.toFixed(2)}[vo]`);
      mix.push("[vo]");
    }
    if (mix.length > 1) f.push(`${mix.join("")}amix=inputs=${mix.length}:duration=first:normalize=0[a]`);
    else f.push(`[a0]anull[a]`);

    const mainOut = opening === "hook-card" || opening === "intro-video" ? path.join(work, "main.mp4") : `${j.output}`;
    const weight = mainOut === j.output ? 1 : 0.85;
    await run(
      config.bin.ffmpeg,
      ["-y", ...inputs, "-filter_complex", f.join(";"), "-map", "[v]", "-map", "[a]", ...ENCODE, "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", mainOut],
      {
        onStdout: (line) => {
          const m = line.match(/^out_time_us=(\d+)/);
          if (m) j.onProgress?.(Math.min(99, (Number(m[1]) / 1e6 / duration) * 100 * weight));
        },
      },
    );
    if (mainOut === j.output) return { width: W, height: H, coverSec };

    // Intro part (card or user intro video), then concat.
    const intro = path.join(work, "intro.mp4");
    if (opening === "hook-card") await renderCard(j, W, H, intro, work, voice);
    else {
      const a = await j.resolveAsset(d.opening.videoAssetId);
      if (!a || a.kind !== "video") throw new Error("Video intro belum dipilih di pengaturan Opening");
      await renderIntroVideo(a.file, d, W, H, intro);
    }
    j.onProgress?.(95);
    const list = path.join(work, "concat.txt");
    fs.writeFileSync(list, `file ${quotePath(intro)}\nfile ${quotePath(mainOut)}\n`);
    await run(config.bin.ffmpeg, ["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", j.output]);
    return { width: W, height: H, coverSec };
  } finally {
    removeQuiet(work);
  }
}

/** ffmpeg sendcmd script that moves the reframe crop (15 updates per second of output, only when it moves). */
function reframeCommands(keyframes: ReframeKeyframe[], timeline: CutTimeline, srcWidth: number, cropPx: number) {
  const lines: string[] = [];
  let last = -1;
  for (let t = 0; t < timeline.duration; t += 1 / 15) {
    const x = Math.round(Math.min(Math.max(0, leftAt(keyframes, timeline.unmap(t)) * srcWidth), srcWidth - cropPx));
    if (x !== last) lines.push(`${t.toFixed(3)} crop@rf x ${x};`);
    last = x;
  }
  return lines.join("\n") + "\n";
}

async function renderCard(
  j: RenderJob,
  W: number,
  H: number,
  output: string,
  work: string,
  voice: { file: string; duration: number } | null,
) {
  const dur = openingLength(j.design, voice);
  const d = { ...j.design, opening: { ...j.design.opening, duration: dur } };
  const inputs: string[] = [];
  let bgChain: string;
  if (d.background.type === "color") {
    bgChain = backgroundChain(d, W, H, dur, "", null);
  } else {
    let img: string | null = null;
    if (d.background.type === "image") img = (await j.resolveAsset(d.background.assetId))?.file ?? null;
    if (!img) {
      img = path.join(work, "card-frame.jpg");
      await run(config.bin.ffmpeg, ["-y", "-ss", j.start.toFixed(3), "-i", paths.source(j.projectId), "-frames:v", "1", img]);
    }
    inputs.push("-loop", "1", "-t", dur.toFixed(3), "-i", img);
    const blurDesign = { ...d, background: { ...d.background, type: "blur" as const, blur: Math.max(d.background.blur, 20) } };
    bgChain = backgroundChain(blurDesign, W, H, dur, "[0:v]", null);
  }
  const vIdx = inputs.length ? 1 : 0;
  inputs.push("-f", "lavfi", "-t", dur.toFixed(3), "-i", "anullsrc=r=44100:cl=stereo");
  let sfx: string | null = null;
  if (d.opening.sound !== "none") {
    const f = d.opening.sound === "asset" ? (await j.resolveAsset(d.opening.soundAssetId))?.file ?? null : await sfxFile(d.opening.sound);
    if (f) {
      inputs.push("-i", f);
      sfx = `[${vIdx + 1}:a]`;
    }
  }
  let voiceIn: string | null = null;
  if (voice) {
    inputs.push("-i", voice.file);
    voiceIn = `[${vIdx + (sfx ? 2 : 1)}:a]`;
  }
  const assFile = path.join(work, "card.ass");
  fs.writeFileSync(assFile, buildCardAss(d, W, H, await layoutOpening(j, d, W, H, CARD_TEXT_SCALE, work)));
  const f = [bgChain, `[bg]${subtitlesFilter(assFile)},format=yuv420p,fps=30[v]`];
  const mix = [`[${vIdx}:a]`];
  if (sfx) {
    f.push(`${sfx}aformat=sample_rates=44100:channel_layouts=stereo,volume=${d.opening.volume.toFixed(2)}[sx]`);
    mix.push("[sx]");
  }
  if (voiceIn) {
    const ms = Math.round(VOICE_DELAY * 1000);
    f.push(`${voiceIn}aformat=sample_rates=44100:channel_layouts=stereo,adelay=${ms}|${ms},volume=${d.opening.voice.volume.toFixed(2)}[vo]`);
    mix.push("[vo]");
  }
  if (mix.length > 1) f.push(`${mix.join("")}amix=inputs=${mix.length}:duration=first:normalize=0[a]`);
  else f.push(`${mix[0]}anull[a]`);
  await run(config.bin.ffmpeg, ["-y", ...inputs, "-filter_complex", f.join(";"), "-map", "[v]", "-map", "[a]", "-t", dur.toFixed(3), ...ENCODE, output]);
}

async function renderIntroVideo(file: string, d: ClipDesign, W: number, H: number, output: string) {
  const info = await probe(file);
  const dur = Math.min(info.durationSec || 5, 15);
  const inputs = ["-t", dur.toFixed(3), "-i", file];
  const f = [
    `[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=0x${d.background.color.slice(1)},setsar=1,fps=30,format=yuv420p[v]`,
  ];
  if (info.hasAudio) f.push(`[0:a]aformat=sample_rates=44100:channel_layouts=stereo[a]`);
  else {
    inputs.push("-f", "lavfi", "-t", dur.toFixed(3), "-i", "anullsrc=r=44100:cl=stereo");
    f.push(`[1:a]anull[a]`);
  }
  await run(config.bin.ffmpeg, ["-y", ...inputs, "-filter_complex", f.join(";"), "-map", "[v]", "-map", "[a]", "-t", dur.toFixed(3), ...ENCODE, output]);
}
