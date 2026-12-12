/**
 * Mirror of apps/api/src/lib/design.ts (types + defaults) plus client-side helpers for the live preview.
 * Positions are normalised (0..1, centre-based); font sizes are px on a 1080-wide canvas.
 */

import type { OpeningFrame } from "@shared/frames";

export const FONTS = ["Montserrat", "Poppins", "Anton", "Bebas Neue", "Bangers", "Inter"] as const;
export type FontName = (typeof FONTS)[number];
type Sound = "none" | "whoosh" | "ding" | "boom" | "riser" | "pop" | "asset";

export type ClipDesign = {
  background: { type: "blur" | "color" | "image"; color: string; assetId: string | null; blur: number; dim: number };
  /** reframe "face": the renderer moves the crop window to follow whoever is speaking. */
  video: { scale: number; x: number; y: number; crop: { x: number; y: number; w: number; h: number }; reframe: "off" | "face" };
  edit: { removeSilence: boolean; removeFillers: boolean };
  captions: {
    enabled: boolean;
    preset: string;
    font: FontName;
    size: number;
    color: string;
    highlight: boolean;
    highlightColor: string;
    outline: number;
    outlineColor: string;
    box: boolean;
    boxColor: string;
    y: number;
    uppercase: boolean;
    wordsPerChunk: number;
  };
  headline: { enabled: boolean; text: string; font: FontName; size: number; color: string; box: boolean; boxColor: string; y: number };
  watermark: {
    enabled: boolean;
    type: "text" | "image";
    text: string;
    assetId: string | null;
    font: FontName;
    size: number;
    color: string;
    x: number;
    y: number;
    scale: number;
    opacity: number;
  };
  opening: {
    enabled: boolean;
    template: (typeof OPENING_TEMPLATES)[number]["id"];
    text: string;
    duration: number;
    font: FontName;
    size: number;
    color: string;
    /** Box colour, or the outline colour when `box` is off. */
    bgColor: string;
    /** Vertical centre of the hook text, as a fraction of the canvas height. */
    y: number;
    /** true: the text sits on one box · false: outlined text without a box. */
    box: boolean;
    /** Frame style of the box, in `bgColor`; opacity applies to the box fill. */
    frame: OpeningFrame;
    boxOpacity: number;
    /** Corner radius of the box, px on a 1080-wide canvas (0 = square corners). */
    boxRadius: number;
    uppercase: boolean;
    animation: (typeof OPENING_ANIMATIONS)[number]["id"];
    sound: Sound;
    soundAssetId: string | null;
    volume: number;
    videoAssetId: string | null;
    voice: {
      enabled: boolean;
      provider: "google" | "edge" | "espeak";
      lang: "id" | "en";
      gender: "female" | "male";
      text: string;
      volume: number;
      duck: number;
    };
  };
};

export const CANVAS: Record<string, [number, number]> = {
  "9:16": [1080, 1920],
  "1:1": [1080, 1080],
  "16:9": [1920, 1080],
};

type CaptionPreset = { id: string; label: string; patch: Partial<ClipDesign["captions"]> };

export const CAPTION_PRESETS: CaptionPreset[] = [
  { id: "bold-classic", label: "Bold Classic", patch: { font: "Montserrat", color: "#ffffff", highlight: true, highlightColor: "#ffd60a", outline: 6, outlineColor: "#000000", box: false, uppercase: true, size: 64, wordsPerChunk: 3 } },
  { id: "hormozi", label: "Hormozi", patch: { font: "Anton", color: "#ffffff", highlight: true, highlightColor: "#22c55e", outline: 7, outlineColor: "#000000", box: false, uppercase: true, size: 80, wordsPerChunk: 2 } },
  { id: "boxed", label: "Boxed", patch: { font: "Poppins", color: "#ffffff", highlight: true, highlightColor: "#ffd60a", outline: 0, box: true, boxColor: "#000000", uppercase: false, size: 56, wordsPerChunk: 4 } },
  { id: "karaoke", label: "Karaoke", patch: { font: "Poppins", color: "#ffffff", highlight: true, highlightColor: "#ff4d6d", outline: 5, outlineColor: "#1a1a1a", box: false, uppercase: false, size: 62, wordsPerChunk: 4 } },
  { id: "comic", label: "Comic", patch: { font: "Bangers", color: "#fff200", highlight: true, highlightColor: "#ff3b30", outline: 7, outlineColor: "#000000", box: false, uppercase: true, size: 78, wordsPerChunk: 3 } },
  { id: "clean", label: "Minimal", patch: { font: "Inter", color: "#ffffff", highlight: false, outline: 2, outlineColor: "#000000", box: false, uppercase: false, size: 50, wordsPerChunk: 6 } },
  { id: "news", label: "News Bar", patch: { font: "Bebas Neue", color: "#111111", highlight: true, highlightColor: "#e11d48", outline: 0, box: true, boxColor: "#ffffff", uppercase: true, size: 70, wordsPerChunk: 4 } },
];

export const OPENING_TEMPLATES = [
  { id: "hook-overlay" as const, label: "Hook Overlay", desc: "Teks hook muncul di atas video selama 1–3 detik pertama." },
  { id: "freeze-frame" as const, label: "Jeda di awal", desc: "Video diam di frame pertama selama hook dan voice-over, lalu baru diputar." },
  { id: "hook-card" as const, label: "Title Card", desc: "Kartu judul terpisah sebelum clip dimulai — cocok untuk cerita dramatis." },
  { id: "intro-video" as const, label: "Intro Video", desc: "Pakai video intro/bumper milikmu dari Aset (menu Preset Gaya)." },
];

/** Picker labels of the hook's box frames (their shapes: apps/api/src/lib/frames.ts). */
export const OPENING_FRAME_LABELS: Record<OpeningFrame, string> = {
  solid: "Polos",
  shadow: "Bayangan",
  sticker: "Stiker",
  outline: "Garis",
  double: "Ganda",
  neon: "Neon",
  torn: "Kertas sobek",
  brush: "Spidol",
  stamp: "Prangko",
  tape: "Selotip",
  bubble: "Balon dialog",
  burst: "Ledakan",
};

/** How the opening hook text appears; it always fades out. */
export const OPENING_ANIMATIONS = [
  { id: "pop" as const, label: "Pop" },
  { id: "fade" as const, label: "Fade" },
  { id: "slide" as const, label: "Naik" },
  { id: "none" as const, label: "Langsung" },
];

/** Openings that hold the clip still while they play: the card or frozen first frame comes before the clip starts. */
export const HOLDING_OPENINGS: ReadonlySet<ClipDesign["opening"]["template"]> = new Set(["freeze-frame", "hook-card"]);

// Opening timing, mirrored from apps/api/src/lib/render.ts so the preview plays it like the render — keep in sync.
/** The voice-over starts this long after the opening. */
export const VOICE_DELAY = 0.2;
/** How long an opening hook stays up: its set duration, stretched so the voice-over can finish. */
export const openingLength = (o: ClipDesign["opening"], voiceDuration: number | null) =>
  Math.max(o.duration, voiceDuration !== null ? voiceDuration + VOICE_DELAY + 0.4 : 0);
/** How long the clip's own sound is turned down under a voice-over that plays over the clip. */
export const duckLength = (voiceDuration: number) => voiceDuration + VOICE_DELAY + 0.2;
/** What the voice-over says: its own text, else the hook text, else the clip's AI hook or title. */
export const openingVoiceText = (o: ClipDesign["opening"], fallback: string) => (o.voice.text || o.text || fallback).trim();

export const SOUNDS: { id: Sound; label: string; mood: string }[] = [
  { id: "none", label: "Tanpa suara", mood: "Tenang" },
  { id: "whoosh", label: "Whoosh", mood: "Energik" },
  { id: "boom", label: "Boom", mood: "Dramatis / tegang" },
  { id: "riser", label: "Riser", mood: "Membangun ketegangan" },
  { id: "pop", label: "Pop", mood: "Lucu" },
  { id: "ding", label: "Ding", mood: "Fakta / info" },
  { id: "asset", label: "Suara sendiri", mood: "Dari Aset" },
];

/** Source crop that fills the whole canvas (centered); auto-reframe then moves it sideways per moment. */
export function fillCrop(srcAspect: number, canvasAspect: number) {
  const w = Math.min(1, canvasAspect / srcAspect);
  const h = Math.min(1, srcAspect / canvasAspect);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Quick-start layout templates for the canvas. Full-frame layouts turn auto-reframe off: there is nothing to follow. */
export const LAYOUT_TEMPLATES: { id: string; label: string; patch: (d: ClipDesign, srcAspect: number, canvasAspect: number) => Partial<ClipDesign> }[] = [
  {
    id: "podcast",
    label: "Podcast (judul atas)",
    patch: () => ({
      video: { scale: 1, x: 0.5, y: 0.5, crop: { x: 0, y: 0, w: 1, h: 1 }, reframe: "off" },
      background: { type: "blur", color: "#0b0b10", assetId: null, blur: 28, dim: 0.3 },
    }),
  },
  {
    id: "fill",
    label: "Full screen (crop)",
    patch: (d, src, canvas) => ({ video: { scale: 1, x: 0.5, y: 0.5, crop: fillCrop(src, canvas), reframe: d.video.reframe } }),
  },
  {
    id: "zoom",
    label: "Zoom tengah",
    patch: (d, src, canvas) => {
      const w = Math.min(1, (canvas / src) * 1.6);
      return { video: { scale: 1, x: 0.5, y: 0.5, crop: { x: (1 - w) / 2, y: 0, w, h: 1 }, reframe: d.video.reframe } };
    },
  },
  {
    id: "card",
    label: "Kartu di tengah",
    patch: () => ({
      video: { scale: 0.9, x: 0.5, y: 0.47, crop: { x: 0, y: 0, w: 1, h: 1 }, reframe: "off" },
      background: { type: "color", color: "#111827", assetId: null, blur: 0, dim: 0 },
    }),
  },
];

/**
 * A clip's design restyled with a preset. The clip keeps its own hook text and voice-over text, which presets leave out
 * (presetDesign() in apps/api/src/lib/design.ts).
 */
export function applyPreset(preset: ClipDesign, clip: ClipDesign): ClipDesign {
  const d = structuredClone(preset);
  return { ...d, opening: { ...d.opening, text: clip.opening.text, voice: { ...d.opening.voice, text: clip.opening.voice.text } } };
}

export function patchDesign(d: ClipDesign, patch: Partial<ClipDesign>): ClipDesign {
  const out = { ...d } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) out[k] = { ...(d as Record<string, object>)[k], ...(v as object) };
  return out as ClipDesign;
}

// ───────────── caption timing (same algorithm as the renderer) ─────────────

type Word = { start: number; end: number; text: string };

export function wordsFromSegments(segments: { start: number; end: number; text: string }[], from: number, to: number): Word[] {
  const out: Word[] = [];
  for (const seg of segments) {
    if (seg.end <= from || seg.start >= to) continue;
    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const weights = words.map((w) => Math.max(2, w.length));
    const total = weights.reduce((a, b) => a + b, 0);
    let t = seg.start;
    const dur = Math.max(0.2, seg.end - seg.start);
    words.forEach((w, i) => {
      const d = (dur * weights[i]) / total;
      if (t + d > from && t < to) out.push({ start: Math.max(0, t - from), end: Math.min(t + d, to) - from, text: w });
      t += d;
    });
  }
  return out;
}

export function chunkWords(words: Word[], perChunk: number): Word[][] {
  const chunks: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length >= perChunk || gap > 0.8 || (cur.length >= 2 && /[.!?,]$/.test(cur[cur.length - 1].text))) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

/** CSS approximating ffmpeg/libass outlined text. */
// Mirrors of OPENING_OUTLINE, OPENING_PADDING, CARD_TEXT_SCALE and OPENING_LINE_HEIGHT (the lineHeight below) in
// apps/api/src/lib/render.ts — keep in sync.
const OPENING_OUTLINE = 6;
const OPENING_PADDING = 22;
const CARD_TEXT_SCALE = 1.1;

/** Canvas px per 1080-canvas px of the opening hook in a preview at scale `k` (title cards show it larger). */
export const openingScale = (o: ClipDesign["opening"], k: number) => k * (o.template === "hook-card" ? CARD_TEXT_SCALE : 1);

/**
 * Look of the opening hook text in a preview at canvas scale `k`, mirroring openingAss() in
 * apps/api/src/lib/render.ts: padded text for a box (OpeningText draws its frame), or outlined text. Title cards show it larger.
 */
export function openingTextStyle(o: ClipDesign["opening"], k: number): React.CSSProperties {
  const s = openingScale(o, k);
  return {
    display: "inline-block",
    fontFamily: o.font,
    fontWeight: 800,
    fontSize: o.size * s,
    lineHeight: 1.15,
    textAlign: "center",
    // The renderer breaks the hook into lines as even as possible (layoutOpening in apps/api/src/lib/render.ts).
    textWrap: "balance",
    textTransform: o.uppercase ? "uppercase" : undefined,
    ...(o.box
      ? { color: o.color, padding: OPENING_PADDING * s }
      : outlinedText(o.color, OPENING_OUTLINE, o.bgColor, s)),
    ["--slide" as string]: `${120 * k}px`,
  };
}

/** Font, size, colours, box and vertical position of a headline-like text (a compilation's title and labels too). */
export type TextLook = Omit<ClipDesign["headline"], "enabled" | "text">;

/** How a headline-like text looks on a canvas scaled by `k` (mirrors headlineStyle in apps/api/src/lib/render.ts). */
export function textLookStyle(l: TextLook, k: number, sizeScale = 1): React.CSSProperties {
  return {
    fontFamily: l.font,
    fontWeight: 800,
    fontSize: l.size * k * sizeScale,
    lineHeight: 1.2,
    padding: l.box ? `${10 * k * sizeScale}px ${18 * k * sizeScale}px` : undefined,
    background: l.box ? l.boxColor : undefined,
    boxDecorationBreak: "clone",
    WebkitBoxDecorationBreak: "clone",
    ...(l.box ? { color: l.color } : outlinedText(l.color, 2, l.boxColor, k)),
  };
}

// Mirrors compilationOverlayAss in apps/api/src/lib/render.ts — keep in sync.
/** Size of a compilation's moment labels relative to its title. */
export const LABEL_SCALE = 0.72;
/** Vertical centre of a compilation's moment labels, px on a canvas of height H scaled by `k`. */
export const labelCenterY = (l: TextLook, H: number, k: number) => l.y * H + l.size * k * (0.5 + LABEL_SCALE * 0.5) + 44 * k;

export function outlinedText(color: string, outline: number, outlineColor: string, k: number) {
  return {
    color,
    WebkitTextStroke: outline > 0 ? `${outline * 2 * k}px ${outlineColor}` : undefined,
    paintOrder: "stroke fill",
    textShadow: outline > 0 ? `0 ${2 * k}px ${4 * k}px rgba(0,0,0,.45)` : `0 ${2 * k}px ${6 * k}px rgba(0,0,0,.6)`,
  } as React.CSSProperties;
}
