"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as RPE } from "react";
import { Maximize2, Scissors, ZoomIn, ZoomOut } from "lucide-react";
import type { Clip, Project, Segment } from "@/lib/api";
import { tc } from "@/lib/time";
import { Button, cn, IconButton } from "../ui";
import { useEditor } from "./store";

const RULER = 22;
const CLIPS = 38;
const WAVE = 64;
const TEXT = 26;

function niceStep(pps: number) {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
  return steps.find((s) => s * pps >= 70) ?? 3600;
}

export function Timeline({
  project,
  segments,
  clips,
  onCreateFromMarks,
}: {
  project: Project;
  segments: Segment[];
  clips: Clip[];
  /** Absent when no new clip may be made here (compilation moments). */
  onCreateFromMarks?: (start: number, end: number) => void;
}) {
  const { pxPerSec, setZoom, currentTime, seek, draft, select, updateDraft, markIn, markOut, setMarks } = useEditor();
  const scroller = useRef<HTMLDivElement>(null);
  const waveCanvas = useRef<HTMLCanvasElement>(null);
  const rulerCanvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ left: 0, width: 1000 });
  const duration = project.durationSec ?? 0;
  const total = Math.max(view.width, duration * pxPerSec);

  // Fit-to-width on first load
  const fit = useCallback(() => {
    const w = scroller.current?.clientWidth ?? 1000;
    if (duration) setZoom((w - 24) / duration);
  }, [duration, setZoom]);
  useEffect(() => {
    fit();
  }, [fit]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  // Keep playhead in view while playing
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const x = currentTime * pxPerSec;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - 80);
  }, [currentTime, pxPerSec]);

  // Draw waveform + ruler for the visible window only (works for multi-hour videos).
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const css = getComputedStyle(document.documentElement);
    const fg = css.getPropertyValue("--muted").trim() || "#888";
    const accent = css.getPropertyValue("--accent").trim() || "#f60";

    const wc = waveCanvas.current;
    if (wc) {
      wc.width = view.width * dpr;
      wc.height = WAVE * dpr;
      const ctx = wc.getContext("2d")!;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, view.width, WAVE);
      const wf = project.waveform;
      if (wf) {
        const mid = WAVE / 2;
        for (let x = 0; x < view.width; x += 2) {
          const t0 = (view.left + x) / pxPerSec;
          const t1 = (view.left + x + 2) / pxPerSec;
          const i0 = Math.floor(t0 / wf.bucketSec);
          const i1 = Math.max(i0 + 1, Math.floor(t1 / wf.bucketSec));
          let peak = 0;
          for (let i = i0; i < i1 && i < wf.peaks.length; i++) peak = Math.max(peak, wf.peaks[i]);
          const h = Math.max(1, peak * (WAVE - 10));
          const inSel = draft && t0 >= draft.startSec && t0 <= draft.endSec;
          ctx.fillStyle = inSel ? accent : fg;
          ctx.globalAlpha = inSel ? 0.9 : 0.45;
          ctx.fillRect(x, mid - h / 2, 1.4, h);
        }
      }
    }
    const rc = rulerCanvas.current;
    if (rc) {
      rc.width = view.width * dpr;
      rc.height = RULER * dpr;
      const ctx = rc.getContext("2d")!;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, view.width, RULER);
      const step = niceStep(pxPerSec);
      const start = Math.floor(view.left / pxPerSec / step) * step;
      ctx.font = "10px ui-monospace, monospace";
      ctx.fillStyle = fg;
      ctx.strokeStyle = fg;
      ctx.globalAlpha = 0.7;
      for (let t = start; t * pxPerSec < view.left + view.width; t += step) {
        const x = t * pxPerSec - view.left;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, RULER - 7);
        ctx.lineTo(x + 0.5, RULER);
        ctx.stroke();
        ctx.fillText(tc(t, false), x + 3, 11);
        for (let s = 1; s < 5; s++) {
          const sx = x + (s * step * pxPerSec) / 5;
          ctx.beginPath();
          ctx.moveTo(sx + 0.5, RULER - 3);
          ctx.lineTo(sx + 0.5, RULER);
          ctx.stroke();
        }
      }
    }
  }, [view, pxPerSec, project.waveform, draft?.startSec, draft?.endSec, draft]);

  const timeAt = (clientX: number) => {
    const el = scroller.current!;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(duration, (clientX - rect.left + el.scrollLeft) / pxPerSec));
  };

  /** Click = seek; drag = select a range (in/out marks). */
  function onScrub(e: RPE) {
    const t0 = timeAt(e.clientX);
    seek(t0);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const t = timeAt(ev.clientX);
      if (Math.abs(t - t0) * pxPerSec > 4) moved = true;
      if (moved) setMarks(Math.min(t0, t), Math.max(t0, t));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function dragEdge(e: RPE, edge: "start" | "end" | "move") {
    if (!draft) return;
    e.stopPropagation();
    e.preventDefault();
    const sx = e.clientX;
    const { startSec, endSec } = draft;
    const move = (ev: PointerEvent) => {
      const dt = (ev.clientX - sx) / pxPerSec;
      const r = (n: number) => Math.round(n * 10) / 10;
      if (edge === "start") updateDraft({ startSec: r(Math.max(0, Math.min(endSec - 1, startSec + dt))) });
      else if (edge === "end") updateDraft({ endSec: r(Math.min(duration, Math.max(startSec + 1, endSec + dt))) });
      else {
        const len = endSec - startSec;
        const s = r(Math.max(0, Math.min(duration - len, startSec + dt)));
        updateDraft({ startSec: s, endSec: r(s + len) });
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const visibleSegs = segments.filter((s) => s.end * pxPerSec >= view.left - 50 && s.start * pxPerSec <= view.left + view.width + 50);
  const shown = clips.filter((c) => c.status !== "rejected").map((c) => (draft && c.id === draft.id ? { ...c, ...draft, status: c.status, progress: c.progress } : c));

  return (
    <div className="flex h-full flex-col border-t border-line bg-panel">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
        <span className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Timeline</span>
        <div className="mx-2 h-4 w-px bg-line" />
        <Button size="xs" variant="ghost" onClick={() => setMarks(currentTime, markOut && markOut > currentTime ? markOut : null)} title="Set In (I)">
          In <span className="tc">{markIn !== null ? tc(markIn) : "—"}</span>
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setMarks(markIn !== null && markIn < currentTime ? markIn : null, currentTime)} title="Set Out (O)">
          Out <span className="tc">{markOut !== null ? tc(markOut) : "—"}</span>
        </Button>
        {onCreateFromMarks && (
          <Button
            size="xs"
            variant="primary"
            icon={<Scissors className="size-3" />}
            disabled={markIn === null || markOut === null || markOut - markIn < 1}
            onClick={() => markIn !== null && markOut !== null && onCreateFromMarks(markIn, markOut)}
          >
            Buat clip manual
          </Button>
        )}
        <span className="ml-2 hidden truncate text-[11px] text-muted 2xl:inline">Tarik di waveform untuk memilih rentang · I/O untuk in/out · Spasi play</span>
        <div className="ml-auto flex items-center gap-1">
          <IconButton onClick={() => setZoom(pxPerSec / 1.5)} title="Zoom out">
            <ZoomOut className="size-4" />
          </IconButton>
          <input className="slider w-28" type="range" min={Math.log(2)} max={Math.log(400)} step={0.01} value={Math.log(pxPerSec)} onChange={(e) => setZoom(Math.exp(Number(e.target.value)))} />
          <IconButton onClick={() => setZoom(pxPerSec * 1.5)} title="Zoom in">
            <ZoomIn className="size-4" />
          </IconButton>
          <IconButton onClick={fit} title="Muat semua">
            <Maximize2 className="size-3.5" />
          </IconButton>
        </div>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-x-auto overflow-y-hidden">
        <div className="relative" style={{ width: total + 24, height: RULER + CLIPS + WAVE + TEXT + 12 }}>
          {/* Ruler */}
          <div className="absolute inset-x-0 top-0 cursor-pointer border-b border-line" style={{ height: RULER }} onPointerDown={onScrub}>
            <canvas ref={rulerCanvas} className="absolute top-0" style={{ left: view.left, width: view.width, height: RULER }} />
          </div>

          {/* Clips track */}
          <div className="absolute inset-x-0" style={{ top: RULER + 4, height: CLIPS }}>
            {shown.map((c) => {
              const sel = draft?.id === c.id;
              return (
                <div
                  key={c.id}
                  onPointerDown={(e) => {
                    if (!sel) {
                      select(c);
                      return;
                    }
                    dragEdge(e, "move");
                  }}
                  className={cn(
                    "group absolute top-0 flex h-full cursor-pointer items-center overflow-hidden rounded-md border text-[11px] font-medium transition-colors",
                    c.status === "suggested" && "border-dashed border-ai/70 bg-ai-soft text-ai",
                    c.status === "approved" && "border-accent/60 bg-accent-soft text-accent",
                    c.status === "rendered" && "border-ok/60 bg-ok/15 text-ok",
                    c.status === "rendering" && "border-warn/60 bg-warn/15 text-warn",
                    c.status === "failed" && "border-bad/60 bg-bad/10 text-bad",
                    sel && "z-10 ring-2 ring-fg",
                  )}
                  style={{ left: c.startSec * pxPerSec, width: Math.max(6, (c.endSec - c.startSec) * pxPerSec) }}
                  title={c.title}
                >
                  {c.status === "rendering" && <div className="absolute inset-y-0 left-0 bg-warn/20" style={{ width: `${c.progress}%` }} />}
                  <span className="relative truncate px-2">{c.title}</span>
                  {sel && (
                    <>
                      <span onPointerDown={(e) => dragEdge(e, "start")} className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-fg" />
                      <span onPointerDown={(e) => dragEdge(e, "end")} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-fg" />
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Waveform */}
          <div className="absolute inset-x-0 cursor-crosshair" style={{ top: RULER + CLIPS + 8, height: WAVE }} onPointerDown={onScrub}>
            <canvas ref={waveCanvas} className="absolute top-0" style={{ left: view.left, width: view.width, height: WAVE }} />
            {markIn !== null && markOut !== null && (
              <div className="absolute inset-y-0 border-x-2 border-fg/70 bg-fg/10" style={{ left: markIn * pxPerSec, width: (markOut - markIn) * pxPerSec }} />
            )}
          </div>

          {/* Transcript track */}
          <div className="absolute inset-x-0" style={{ top: RULER + CLIPS + WAVE + 10, height: TEXT }}>
            {visibleSegs.map((s, i) => (
              <button
                key={`${s.start}-${i}`}
                onClick={() => seek(s.start)}
                className="absolute top-0 h-full truncate rounded border border-line bg-panel-2 px-1.5 text-left text-[10px] text-muted hover:text-fg"
                style={{ left: s.start * pxPerSec, width: Math.max(2, (s.end - s.start) * pxPerSec - 2) }}
                title={s.text}
              >
                {s.text}
              </button>
            ))}
          </div>

          {/* Playhead */}
          <div className="pointer-events-none absolute top-0 z-20 h-full w-px bg-accent" style={{ left: currentTime * pxPerSec }}>
            <div className="absolute -left-[5px] top-0 size-[11px] rotate-45 rounded-[2px] bg-accent" />
          </div>
        </div>
      </div>
    </div>
  );
}
