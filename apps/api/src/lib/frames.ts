/**
 * Geometry of the opening hook's box frames, the one source for both drawings of it: the renderer turns the layers
 * into ASS drawings (apps/api/src/lib/render.ts) and the editor preview into SVG (apps/web/components/OpeningText.tsx
 * imports this file directly). Pure TypeScript without imports, so both apps compile it as it is.
 *
 * Shapes are in the box's own pixels: (0,0) is its top-left corner and (w,h) its bottom-right; layers may reach past
 * it. Contours run clockwise; a counter-clockwise contour inside another cuts a hole (nonzero fill, as libass and SVG).
 */

export const OPENING_FRAMES = ["solid", "shadow", "sticker", "outline", "double", "neon", "torn", "brush", "stamp", "tape", "bubble", "burst"] as const;
export type OpeningFrame = (typeof OPENING_FRAMES)[number];

/** Frames whose outline follows the box's corner radius; the others have their own edge. */
export const ROUNDED_FRAMES: ReadonlySet<OpeningFrame> = new Set(["solid", "shadow", "sticker", "outline", "double", "neon", "tape", "bubble"]);

type Pt = [number, number];
/** A closed contour: a start point, then straight segments ([x, y]) and cubic Béziers ([c1x, c1y, c2x, c2y, x, y]). */
export type Contour = { start: Pt; segs: number[][] };
/** One painted layer, bottom to top; `blur` softens its edge (px). */
export type FrameLayer = { contours: Contour[]; colour: string; opacity: number; blur: number };
/** The padded box around the hook text, in output pixels, and how it is painted. */
export type FrameBox = { w: number; h: number; radius: number; colour: string; opacity: number };

// Sizes in px on a 1080-wide canvas.
const SHADOW = 14;
const STICKER = 10;
const BORDER = 8;
const GAP = 12;
const RING = 6;
const NEON_GLOW = 14;
const NEON_BLUR = 12;
const NEON_CORE = 5;
const TORN_STEP = 7;
const TORN_DEPTH = 7;
const BRUSH_WAVE = 3;
const BRUSH_BRISTLE = 16;
const STAMP_PERIOD = 20;
const STAMP_NOTCH = 6;
const STAMP_INSET = 9;
const TAPE_W = 84;
const TAPE_H = 28;
const TAPE_TEETH = 4;
const TAPE_ANGLE = -40;
const BUBBLE_TAIL = 30;
const BUBBLE_TAIL_W = 28;
const COMIC_SHADOW = 8;
const BURST_MARGIN = 10;
const BURST_STEP = 26;
const BURST_SPIKE = 22;
/** Opacity of a dark fill behind light lines (outline, neon), at full box opacity. */
const DARK_FILL = 0.55;
/** Every frame draws the same edge on every render and in the preview. */
const SEED = 0x6b6c70;

/** Pseudo-random numbers in [0, 1) from a fixed seed (mulberry32). */
function random(seed = SEED) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A w×h rectangle at (x, y) with corners of radius r; `bottom` points (right to left) are spliced into its bottom edge. */
function roundRect(x: number, y: number, w: number, h: number, r: number, opts: { reverse?: boolean; bottom?: Pt[] } = {}): Contour {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  const c = r * 0.4477; // r·(1 − 0.5523): control points of a circular quarter arc
  const [x2, y2] = [x + w, y + h];
  if (opts.reverse) {
    return {
      start: [x + r, y],
      segs: [
        [x + c, y, x, y + c, x, y + r], [x, y2 - r],
        [x, y2 - c, x + c, y2, x + r, y2], [x2 - r, y2],
        [x2 - c, y2, x2, y2 - c, x2, y2 - r], [x2, y + r],
        [x2, y + c, x2 - c, y, x2 - r, y], [x + r, y],
      ],
    };
  }
  return {
    start: [x + r, y],
    segs: [
      [x2 - r, y], [x2 - c, y, x2, y + c, x2, y + r],
      [x2, y2 - r], [x2, y2 - c, x2 - c, y2, x2 - r, y2],
      ...(opts.bottom ?? []),
      [x + r, y2], [x + c, y2, x, y2 - c, x, y2 - r],
      [x, y + r], [x, y + c, x + c, y, x + r, y],
    ],
  };
}

/** A band `width` wide around the rectangle (x, y, w, h), corners concentric with its radius r. */
function ring(x: number, y: number, w: number, h: number, r: number, width: number): Contour[] {
  return [roundRect(x - width, y - width, w + 2 * width, h + 2 * width, r > 0 ? r + width : 0), roundRect(x, y, w, h, r, { reverse: true })];
}

const polygon = (pts: Pt[]): Contour => ({ start: pts[0], segs: [...pts.slice(1), pts[0]] });

/**
 * Points around the rectangle (x, y, w, h), clockwise from its top-left corner, each pushed out along the edge's
 * normal by `push(edge, u, length)` (edge 0 top, 1 right, 2 bottom, 3 left; u = distance along it). An edge gets about
 * one point per `step(edge)` px, spaced evenly so its corners land on points.
 */
function aroundRect(x: number, y: number, w: number, h: number, step: (edge: number) => number, push: (edge: number, u: number, length: number) => number): Pt[] {
  const edges: Array<{ from: Pt; dir: Pt; normal: Pt; length: number }> = [
    { from: [x, y], dir: [1, 0], normal: [0, -1], length: w },
    { from: [x + w, y], dir: [0, 1], normal: [1, 0], length: h },
    { from: [x + w, y + h], dir: [-1, 0], normal: [0, 1], length: w },
    { from: [x, y + h], dir: [0, -1], normal: [-1, 0], length: h },
  ];
  return edges.flatMap((e, edge) => {
    const n = Math.max(1, Math.round(e.length / step(edge)));
    return Array.from({ length: n }, (_, i): Pt => {
      const u = (e.length * i) / n;
      const d = push(edge, u, e.length);
      return [e.from[0] + e.dir[0] * u + e.normal[0] * d, e.from[1] + e.dir[1] * u + e.normal[1] * d];
    });
  });
}

const moved = (c: Contour, dx: number, dy: number): Contour => ({
  start: [c.start[0] + dx, c.start[1] + dy],
  segs: c.segs.map((s) => s.map((v, i) => v + (i % 2 ? dy : dx))),
});

function rotated(pts: Pt[], [cx, cy]: Pt, degrees: number): Pt[] {
  const a = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  return pts.map(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
}

/** A strip of tape centred on `at`: zigzag-torn short ends, laid at TAPE_ANGLE. */
function tape(at: Pt, s: number): Contour {
  const [w, h, teeth] = [TAPE_W * s, TAPE_H * s, TAPE_TEETH];
  const tooth = (i: number) => (i % 2 ? 4 * s : 0);
  const right = Array.from({ length: teeth * 2 + 1 }, (_, i): Pt => [w / 2 - tooth(i), -h / 2 + (h * i) / (teeth * 2)]);
  const left = right.map(([x, y]): Pt => [-x, -y]);
  return polygon(rotated([...right, ...left].map(([x, y]): Pt => [at[0] + x, at[1] + y]), at, TAPE_ANGLE));
}

/** The layers of `frame` around `box`, bottom to top; `s` converts 1080-canvas px to output px. */
export function frameLayers(frame: OpeningFrame, box: FrameBox, s: number): FrameLayer[] {
  const { w, h, colour, opacity } = box;
  const r = Math.max(0, Math.min(box.radius, w / 2, h / 2));
  const layer = (contours: Contour[], paint: string, alpha: number, blur = 0): FrameLayer => ({ contours, colour: paint, opacity: alpha, blur });
  const fill = layer([roundRect(0, 0, w, h, r)], colour, opacity);
  /** `shape` with a hard black shadow COMIC_SHADOW down-right of it. */
  const comic = (shape: Contour) => [layer([moved(shape, COMIC_SHADOW * s, COMIC_SHADOW * s)], "#000000", opacity), layer([shape], colour, opacity)];

  switch (frame) {
    case "solid":
      return [fill];
    case "shadow":
      return [layer([roundRect(SHADOW * s, SHADOW * s, w, h, r)], "#000000", opacity), fill];
    case "sticker":
      return [fill, layer(ring(0, 0, w, h, r, STICKER * s), "#ffffff", 1)];
    case "outline":
      return [layer([roundRect(0, 0, w, h, r)], "#000000", DARK_FILL * opacity), layer(ring(0, 0, w, h, r, BORDER * s), colour, 1)];
    case "double":
      return [fill, layer(ring(-GAP * s, -GAP * s, w + 2 * GAP * s, h + 2 * GAP * s, r > 0 ? r + GAP * s : 0, RING * s), colour, 1)];
    case "neon":
      return [
        layer([roundRect(0, 0, w, h, r)], "#000000", DARK_FILL * opacity),
        layer(ring(0, 0, w, h, r, NEON_GLOW * s), colour, 1, NEON_BLUR * s),
        layer(ring(0, 0, w, h, r, NEON_CORE * s), colour, 1),
        layer(ring(NEON_CORE * s * 0.35, NEON_CORE * s * 0.35, w - NEON_CORE * s * 0.7, h - NEON_CORE * s * 0.7, r, NEON_CORE * s * 0.3), "#ffffff", 0.85),
      ];
    case "torn": {
      const next = random();
      const paper = polygon(aroundRect(0, 0, w, h, () => TORN_STEP * s, () => TORN_DEPTH * s * (next() * 1.4 - 0.4)));
      return [layer([moved(paper, 0, 6 * s)], "#000000", 0.35 * opacity), layer([paper], colour, opacity)];
    }
    case "brush": {
      const next = random();
      const ends = (edge: number) => edge % 2 === 1;
      const stroke = polygon(
        aroundRect(
          0, 0, w, h,
          (edge) => (ends(edge) ? 5 : 18) * s,
          (edge, u, length) =>
            ends(edge) ? BRUSH_BRISTLE * s * (0.3 + 0.7 * next()) : BRUSH_WAVE * s * (Math.sin((u / length) * Math.PI * 3 + edge) + next() * 0.6),
        ),
      );
      return [layer([moved(stroke, 4 * s, -3 * s)], colour, 0.45 * opacity), layer([stroke], colour, opacity)];
    }
    case "stamp": {
      const notch = STAMP_NOTCH * s;
      const edge = polygon(
        aroundRect(0, 0, w, h, () => 1.5 * s, (_edge, u, length) => {
          const period = length / Math.max(1, Math.round(length / (STAMP_PERIOD * s)));
          const off = (u % period) - period / 2;
          return Math.abs(off) < notch ? -Math.sqrt(notch * notch - off * off) : 0;
        }),
      );
      const inset = STAMP_INSET * s;
      return [layer([edge], colour, opacity), layer(ring(inset, inset, w - 2 * inset, h - 2 * inset, 0, 2 * s), "#ffffff", 0.8)];
    }
    case "tape":
      // Opposite corners keep the frame centred on the box, so the pop entrance scales it in step with the text.
      return [fill, layer([tape([0, 0], s), tape([w, h], s)], "#f5ecd0", 0.8)];
    case "bubble": {
      const tw = BUBBLE_TAIL_W * s;
      const tx = Math.max(r, Math.min(w * 0.22, w - r - tw));
      return comic(roundRect(0, 0, w, h, r, { bottom: [[tx + tw, h], [tx - 6 * s, h + BUBBLE_TAIL * s], [tx, h]] }));
    }
    case "burst": {
      const next = random();
      let point = 0;
      const m = BURST_MARGIN * s;
      return comic(polygon(aroundRect(-m, -m, w + 2 * m, h + 2 * m, () => BURST_STEP * s, () => (point++ % 2 ? BURST_SPIKE * s * (0.7 + 0.6 * next()) : 0))));
    }
  }
}

/** Every point of a contour, Bézier control points included (they bound the curve). */
const points = (c: Contour): Pt[] => [c.start, ...c.segs.flatMap((seg) => Array.from({ length: seg.length / 2 }, (_, i): Pt => [seg[2 * i], seg[2 * i + 1]]))];

/** Bounding box of a layer's contours. */
export function layerBounds(l: FrameLayer) {
  const all = l.contours.flatMap(points);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

/** How far `frame` reaches past its box on any side, px on a 1080-wide canvas (blur included). */
export function frameReach(frame: OpeningFrame): number {
  const [w, h] = [400, 160];
  return Math.max(
    0,
    ...frameLayers(frame, { w, h, radius: 24, colour: "#000000", opacity: 1 }, 1).map((l) => {
      const b = layerBounds(l);
      return Math.max(-b.x1, -b.y1, b.x2 - w, b.y2 - h) + l.blur;
    }),
  );
}
