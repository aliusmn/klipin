"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { frameLayers, frameReach, type Contour } from "@shared/frames";
import { openingScale, openingTextStyle, type ClipDesign } from "@/lib/design";

// Mirror of ASS_MARGIN in apps/api/src/lib/render.ts — keep in sync.
const ASS_MARGIN = 70;

/**
 * Width the opening hook may take on a canvas W px wide, padding included: the room the renderer breaks its lines in
 * (layoutOpening in apps/api/src/lib/render.ts), so the preview wraps the hook where the video does.
 */
export function openingWrapWidth(o: ClipDesign["opening"], W: number) {
  return W - 2 * ASS_MARGIN - (o.box ? 2 * frameReach(o.frame) * openingScale(o, W / 1080) : 0);
}

/** A frame's contours as an SVG path (nonzero fill, like libass: counter-clockwise contours cut holes). */
const svgPath = (contours: Contour[]) =>
  contours.map((c) => [`M${c.start.join(" ")}`, ...c.segs.map((seg) => `${seg.length === 2 ? "L" : "C"}${seg.join(" ")}`), "Z"].join("")).join("");

/** Width of the widest line of the text in `el`, in its own (untransformed) pixels. */
function widestLine(el: HTMLElement, text: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(text);
  const lines = new Map<number, { left: number; right: number }>();
  for (const r of range.getClientRects()) {
    const line = lines.get(Math.round(r.top)) ?? { left: r.left, right: r.right };
    lines.set(Math.round(r.top), { left: Math.min(line.left, r.left), right: Math.max(line.right, r.right) });
  }
  // getClientRects() includes transforms (the entrance animations scale the hook); offsetWidth does not.
  const scale = el.getBoundingClientRect().width / el.offsetWidth || 1;
  return Math.max(0, ...[...lines.values()].map((l) => l.right - l.left)) / scale;
}

/**
 * The opening hook as the render draws it, at canvas scale `k`: the text, and with a box the layers of its frame from
 * the geometry the renderer uses (apps/api/src/lib/frames.ts), as wide as the widest line and as tall as the lines,
 * like the rendered box.
 */
export function OpeningText({ o, k, className, children }: { o: ClipDesign["opening"]; k: number; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ x: number; w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const text = textRef.current;
    if (!el || !text) return;
    const measure = () => {
      const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const w = Math.min(el.offsetWidth, widestLine(el, text) + 2 * pad);
      setBox({ x: (el.offsetWidth - w) / 2, w, h: el.offsetHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    void document.fonts.ready.then(measure);
    return () => observer.disconnect();
  }, []);

  const s = openingScale(o, k);
  const layers = o.box && box ? frameLayers(o.frame, { w: box.w, h: box.h, radius: o.boxRadius * s, colour: o.bgColor, opacity: o.boxOpacity }, s) : [];
  return (
    <span ref={ref} className={className} style={{ ...openingTextStyle(o, k), position: "relative", isolation: "isolate" }}>
      {box && layers.length > 0 && (
        <svg aria-hidden width={box.w} height={box.h} className="pointer-events-none absolute top-0 -z-10 overflow-visible" style={{ left: box.x }}>
          {layers.map((l, i) => (
            <path key={i} d={svgPath(l.contours)} fill={l.colour} fillOpacity={l.opacity} style={l.blur ? { filter: `blur(${l.blur / 2}px)` } : undefined} />
          ))}
        </svg>
      )}
      <span ref={textRef}>{children}</span>
    </span>
  );
}
