import { z } from "zod";
import { OPENING_FRAMES } from "./frames.js";
import { TTS_PROVIDERS } from "./tts/index.js";

/**
 * A clip's visual design. All positions are normalised to the output canvas (0..1, centre-based),
 * all font sizes are in px relative to a 1080-px-wide canvas so they scale for any aspect ratio.
 * The web editor mirrors this file in apps/web/lib/design.ts — keep them in sync.
 */

export const FONTS = ["Montserrat", "Poppins", "Anton", "Bebas Neue", "Bangers", "Inter"] as const;
export type FontName = (typeof FONTS)[number];
const SOUNDS = ["none", "whoosh", "ding", "boom", "riser", "pop", "asset"] as const;
/** hook-overlay: hook over the playing clip · freeze-frame: the first frame holds still under the hook (and voice-over), then the clip plays
 *  · hook-card: separate title card · intro-video: the workspace's own intro clip. */
export const OPENING_TEMPLATES = ["hook-overlay", "freeze-frame", "hook-card", "intro-video"] as const;
/** How the opening hook text appears (it always fades out). */
const OPENING_ANIMATIONS = ["pop", "fade", "slide", "none"] as const;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const unit = z.number().min(-0.5).max(1.5);
const font = z.enum(FONTS);

export const designSchema = z.object({
  background: z.object({
    type: z.enum(["blur", "color", "image"]),
    color: hex,
    assetId: z.string().uuid().nullable(),
    blur: z.number().min(0).max(60),
    dim: z.number().min(0).max(0.9),
  }),
  video: z.object({
    /** Video width as a fraction of canvas width. */
    scale: z.number().min(0.1).max(4),
    x: unit,
    y: unit,
    /** Normalised crop of the source frame. */
    crop: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.05).max(1), h: z.number().min(0.05).max(1) }),
    /** "face": the crop window follows whoever is speaking (crop.x is then chosen per moment by the renderer). */
    reframe: z.enum(["off", "face"]),
  }),
  /** Automatic cuts inside the clip. */
  edit: z.object({
    /** Cut pauses longer than ~0.7 s (a short breath of silence is kept on each side). */
    removeSilence: z.boolean(),
    /** Cut hesitation sounds ("eh", "emm", "uh", "um"). */
    removeFillers: z.boolean(),
  }),
  captions: z.object({
    enabled: z.boolean(),
    preset: z.string().max(40),
    font,
    size: z.number().min(20).max(200),
    color: hex,
    highlight: z.boolean(),
    highlightColor: hex,
    outline: z.number().min(0).max(20),
    outlineColor: hex,
    box: z.boolean(),
    boxColor: hex,
    y: unit,
    uppercase: z.boolean(),
    wordsPerChunk: z.number().int().min(1).max(12),
  }),
  headline: z.object({
    enabled: z.boolean(),
    /** Empty = use the clip title. */
    text: z.string().max(200),
    font,
    size: z.number().min(20).max(200),
    color: hex,
    box: z.boolean(),
    boxColor: hex,
    y: unit,
  }),
  watermark: z.object({
    enabled: z.boolean(),
    type: z.enum(["text", "image"]),
    text: z.string().max(120),
    assetId: z.string().uuid().nullable(),
    font,
    size: z.number().min(10).max(200),
    color: hex,
    x: unit,
    y: unit,
    /** Image width as a fraction of canvas width. */
    scale: z.number().min(0.03).max(1),
    opacity: z.number().min(0).max(1),
  }),
  opening: z.object({
    enabled: z.boolean(),
    template: z.enum(OPENING_TEMPLATES),
    /** Empty = use the AI hook, then the clip title. */
    text: z.string().max(200),
    duration: z.number().min(0.5).max(6),
    font,
    size: z.number().min(20).max(220),
    color: hex,
    /** Box colour, or the outline colour when `box` is off. */
    bgColor: hex,
    /** Vertical centre of the hook text, as a fraction of the canvas height. */
    y: unit,
    /** true: the text sits on one box · false: outlined text without a box. */
    box: z.boolean(),
    /** Frame style of the box (shapes in frames.ts), in `bgColor`; opacity applies to the box fill. */
    frame: z.enum(OPENING_FRAMES),
    boxOpacity: z.number().min(0.1).max(1),
    /** Corner radius of the box, px on a 1080-wide canvas (0 = square corners). */
    boxRadius: z.number().min(0).max(80),
    uppercase: z.boolean(),
    animation: z.enum(OPENING_ANIMATIONS),
    sound: z.enum(SOUNDS),
    soundAssetId: z.string().uuid().nullable(),
    volume: z.number().min(0).max(2),
    videoAssetId: z.string().uuid().nullable(),
    /** Spoken voice-over of the hook (text-to-speech, "Google Translate" style). */
    voice: z.object({
      enabled: z.boolean(),
      provider: z.enum(TTS_PROVIDERS),
      lang: z.enum(["id", "en"]),
      gender: z.enum(["female", "male"]),
      /** Empty = speak the opening text. */
      text: z.string().max(600),
      volume: z.number().min(0).max(2),
      /** Original audio volume while the voice speaks. */
      duck: z.number().min(0).max(1),
    }),
  }),
});

export type ClipDesign = z.infer<typeof designSchema>;

/** Font, size, colours, box and vertical position of a headline-like text (a compilation's title and labels too). */
export const textLookSchema = designSchema.shape.headline.omit({ enabled: true, text: true });
export type TextLook = z.infer<typeof textLookSchema>;

export const DEFAULT_DESIGN: ClipDesign = {
  background: { type: "blur", color: "#0b0b10", assetId: null, blur: 28, dim: 0.25 },
  video: { scale: 1, x: 0.5, y: 0.5, crop: { x: 0, y: 0, w: 1, h: 1 }, reframe: "off" },
  edit: { removeSilence: false, removeFillers: false },
  captions: {
    enabled: true,
    preset: "bold-classic",
    font: "Montserrat",
    size: 64,
    color: "#ffffff",
    highlight: true,
    highlightColor: "#ffd60a",
    outline: 6,
    outlineColor: "#000000",
    box: false,
    boxColor: "#000000",
    y: 0.74,
    uppercase: true,
    wordsPerChunk: 3,
  },
  headline: {
    enabled: false,
    text: "",
    font: "Poppins",
    size: 58,
    color: "#111111",
    box: true,
    boxColor: "#ffffff",
    y: 0.2,
  },
  watermark: {
    enabled: false,
    type: "text",
    text: "@channelkamu",
    assetId: null,
    font: "Inter",
    size: 34,
    color: "#ffffff",
    x: 0.5,
    y: 0.93,
    scale: 0.18,
    opacity: 0.6,
  },
  opening: {
    enabled: false,
    template: "hook-overlay",
    text: "",
    duration: 2,
    font: "Anton",
    size: 92,
    color: "#ffffff",
    bgColor: "#e11d48",
    y: 0.42,
    box: true,
    frame: "solid",
    boxOpacity: 1,
    boxRadius: 0,
    uppercase: false,
    animation: "pop",
    sound: "whoosh",
    soundAssetId: null,
    volume: 0.8,
    videoAssetId: null,
    voice: { enabled: false, provider: "google", lang: "id", gender: "female", text: "", volume: 1, duck: 0.2 },
  },
};

/** Deep-merge partial designs onto the defaults and validate; with no parts, a copy of the default design. */
export function mergeDesign(...parts: Array<Partial<ClipDesign> | null | undefined>): ClipDesign {
  const out = structuredClone(DEFAULT_DESIGN) as Record<string, Record<string, unknown>>;
  for (const p of parts) {
    if (!p) continue;
    for (const [k, v] of Object.entries(p)) {
      if (v && typeof v === "object" && k in out) {
        const merged: Record<string, unknown> = { ...out[k], ...(v as Record<string, unknown>) };
        // one more level for nested objects (video.crop, opening.voice)
        for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
          const base = out[k][k2];
          if (v2 && typeof v2 === "object" && !Array.isArray(v2) && base && typeof base === "object") {
            merged[k2] = { ...(base as object), ...(v2 as object) };
          }
        }
        out[k] = merged;
      }
    }
  }
  const parsed = designSchema.safeParse(out);
  return parsed.success ? parsed.data : structuredClone(DEFAULT_DESIGN);
}

/**
 * A design as a style preset: the per-clip content (hook text and its spoken version) is left out, so applying the
 * preset keeps each clip's own hook. The editor mirrors this in applyPreset() (apps/web/lib/design.ts).
 */
export function presetDesign(d: ClipDesign): ClipDesign {
  return { ...d, opening: { ...d.opening, text: "", voice: { ...d.opening.voice, text: "" } } };
}

/** Map the AI's mood choice onto an opening sound. */
export function soundForMood(sound: unknown): ClipDesign["opening"]["sound"] {
  const s = String(sound ?? "").toLowerCase();
  return (SOUNDS as readonly string[]).includes(s) && s !== "asset" ? (s as ClipDesign["opening"]["sound"]) : "whoosh";
}
