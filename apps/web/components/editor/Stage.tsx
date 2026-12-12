"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { Pause, Play, Repeat, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import type { Project, Segment } from "@/lib/api";
import { CANVAS, chunkWords, HOLDING_OPENINGS, openingLength, outlinedText, patchDesign, textLookStyle, wordsFromSegments, type ClipDesign } from "@/lib/design";
import { leftAt, useReframePlan } from "@/lib/reframe";
import { tc } from "@/lib/time";
import { OpeningText, openingWrapWidth } from "../OpeningText";
import { cn, IconButton } from "../ui";
import { useEditor } from "./store";
import { useOpeningPreview } from "./useOpeningPreview";

const assetUrl = (id: string | null) => (id ? `/api/assets/${id}/file` : "");

export function Stage({ project, segments }: { project: Project; segments: Segment[] }) {
  const draft = useEditor((s) => s.draft);
  const updateDraft = useEditor((s) => s.updateDraft);
  const setVideo = useEditor((s) => s.setVideo);
  const currentTime = useEditor((s) => s.currentTime);
  const playing = useEditor((s) => s.playing);
  const holding = useEditor((s) => s.opening?.holding ?? false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const bgRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 800, h: 450 });
  const [loop, setLoop] = useState(true);
  const [muted, setMuted] = useState(false);
  const opening = useOpeningPreview(useEditor((s) => s.video), muted);
  const { onPlay: openingOnPlay, restart: openingRestart } = opening;

  const srcW = project.width ?? 1920;
  const srcH = project.height ?? 1080;
  const [W, H] = draft ? CANVAS[draft.aspect] ?? [srcW, srcH] : [srcW, srcH];
  const scale = Math.min(box.w / W, box.h / H);
  const k = W / 1080;
  const d = draft?.design;

  // Fit canvas to available space
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width - 40, h: e.contentRect.height - 64 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Video element wiring + smooth time updates
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    setVideo(v);
    let raf = 0;
    const tick = () => {
      const st = useEditor.getState();
      const t = v.currentTime;
      if (Math.abs(t - st.currentTime) > 0.01) useEditor.setState({ currentTime: t });
      const c = st.draft;
      if (c && !v.paused && t >= c.endSec) {
        if (loop) {
          v.currentTime = c.startSec;
          openingRestart(v);
        } else v.pause();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onPlay = () => {
      useEditor.setState({ playing: true });
      openingOnPlay(v);
    };
    const onPause = () => {
      // An opening that holds the first frame pauses the video itself; the clip still counts as playing.
      const op = useEditor.getState().opening;
      if (op?.holding) return;
      op?.stop();
      useEditor.setState({ playing: false });
    };
    const onMeta = () => useEditor.setState({ duration: v.duration });
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("loadedmetadata", onMeta);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("loadedmetadata", onMeta);
      setVideo(null);
    };
  }, [setVideo, loop, openingOnPlay, openingRestart]);

  // Blurred background: paint the current frame into a small canvas each animation frame.
  useEffect(() => {
    if (!d || d.background.type !== "blur") return;
    const v = videoRef.current;
    const c = bgRef.current;
    if (!v || !c) return;
    const ctx = c.getContext("2d");
    let raf = 0;
    const draw = () => {
      if (ctx && v.readyState >= 2) {
        const cw = c.width;
        const ch = c.height;
        const s = Math.max(cw / v.videoWidth, ch / v.videoHeight);
        const dw = v.videoWidth * s;
        const dh = v.videoHeight * s;
        ctx.drawImage(v, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [d?.background.type, d]);

  // Captions for the current time
  const rel = draft ? currentTime - draft.startSec : 0;
  const inClip = draft ? currentTime >= draft.startSec - 0.05 && currentTime <= draft.endSec : false;
  const chunks = useMemo(() => {
    if (!draft || !d?.captions.enabled) return [];
    return chunkWords(wordsFromSegments(segments, draft.startSec, draft.endSec), d.captions.wordsPerChunk);
  }, [segments, draft?.startSec, draft?.endSec, d?.captions.enabled, d?.captions.wordsPerChunk, draft, d]);
  // No captions while an opening holds the clip: the rendered clip only starts talking after it.
  const activeChunk = inClip && !holding ? chunks.find((c) => rel >= c[0].start && rel < c[c.length - 1].end + 0.05) : undefined;

  // Auto-reframe: move the crop the way the render will, from the same server-side plan.
  const reframing = !!draft && d?.video.reframe === "face" && d.video.crop.w < 1;
  const reframe = useReframePlan(project.id, reframing ? { start: draft.startSec, end: draft.endSec, cropWidth: d.video.crop.w } : null);

  // Video layer geometry (same maths as the renderer)
  let layer = { left: 0, top: 0, width: W, height: H, innerW: W, innerH: H, innerL: 0, innerT: 0 };
  if (d) {
    const plan = reframe.keyframes && inClip ? reframe.keyframes : null;
    const cr = plan ? { ...d.video.crop, x: Math.min(Math.max(0, leftAt(plan, rel)), 1 - d.video.crop.w) } : d.video.crop;
    const cw = srcW * cr.w;
    const ch = srcH * cr.h;
    const vw = W * d.video.scale;
    const vh = (vw * ch) / cw;
    const innerW = vw / cr.w;
    const innerH = vh / cr.h;
    layer = {
      left: d.video.x * W - vw / 2,
      top: d.video.y * H - vh / 2,
      width: vw,
      height: vh,
      innerW,
      innerH,
      innerL: -Math.min(cr.x, 1 - cr.w) * innerW,
      innerT: -Math.min(cr.y, 1 - cr.h) * innerH,
    };
  }

  /** Generic drag helper in canvas-normalised coordinates. */
  function drag(e: RPE, onMove: (dx: number, dy: number) => void) {
    if (!draft) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev: PointerEvent) => onMove((ev.clientX - sx) / scale / W, (ev.clientY - sy) / scale / H);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  const snap = (v: number) => (Math.abs(v - 0.5) < 0.012 ? 0.5 : Math.round(v * 1000) / 1000);
  const setD = (patch: Partial<ClipDesign>) => draft && updateDraft({ design: patchDesign(draft.design, patch) });

  const openingText = d ? d.opening.text || draft?.hook || draft?.title || "" : "";
  // Same timing as the render: a holding opening shows while the clip waits (or when parked on the clip start);
  // the hook overlay stays as long as the voice-over needs; an intro video plays for its set duration.
  const showOpening =
    !!d?.opening.enabled &&
    inClip &&
    (HOLDING_OPENINGS.has(d.opening.template)
      ? holding || (!playing && rel < 0.05)
      : rel < (d.opening.template === "hook-overlay" ? openingLength(d.opening, opening.voiceDuration) : d.opening.duration));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={wrapRef} className="grain relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-stage">
        <div className="relative shrink-0 shadow-2xl" style={{ width: W * scale, height: H * scale }}>
          <div
            className="absolute left-0 top-0 origin-top-left overflow-hidden"
            style={{ width: W, height: H, transform: `scale(${scale})`, background: d?.background.type === "color" ? d.background.color : "#000" }}
          >
            {/* Background */}
            {d?.background.type === "blur" && (
              <canvas ref={bgRef} width={Math.round(W / 8)} height={Math.round(H / 8)} className="absolute inset-0 h-full w-full" style={{ filter: `blur(${Math.max(0, d.background.blur * 0.12)}px)`, transform: "scale(1.08)" }} />
            )}
            {d?.background.type === "image" && d.background.assetId && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={assetUrl(d.background.assetId)} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ filter: d.background.blur ? `blur(${d.background.blur * 0.5}px)` : undefined }} />
            )}
            {d && d.background.dim > 0 && <div className="absolute inset-0 bg-black" style={{ opacity: d.background.dim }} />}

            {/* Video layer */}
            <div
              className={cn("absolute overflow-hidden", d && "cursor-move outline-offset-0 hover:outline hover:outline-[3px] hover:outline-accent/70")}
              style={{ left: layer.left, top: layer.top, width: layer.width, height: layer.height }}
              onPointerDown={(e) => {
                if (!d) return;
                const { x, y } = d.video;
                drag(e, (dx, dy) => setD({ video: { ...d.video, x: snap(x + dx), y: snap(y + dy) } }));
              }}
              onDoubleClick={() => useEditor.getState().togglePlay()}
            >
              <video
                ref={videoRef}
                src={`/api/projects/${project.id}/video`}
                className="absolute max-w-none"
                style={{ width: layer.innerW, height: layer.innerH, left: layer.innerL, top: layer.innerT }}
                playsInline
                muted={muted}
                preload="auto"
                crossOrigin="use-credentials"
              />
              {d && (
                <div
                  className="absolute bottom-0 right-0 size-10 cursor-nwse-resize bg-accent/90"
                  style={{ clipPath: "polygon(100% 0, 100% 100%, 0 100%)" }}
                  onPointerDown={(e) => {
                    const s0 = d.video.scale;
                    drag(e, (dx) => setD({ video: { ...d.video, scale: Math.max(0.1, Math.min(4, s0 + dx * 2)) } }));
                  }}
                  title="Tarik untuk ubah ukuran"
                />
              )}
            </div>

            {/* Headline */}
            {d?.headline.enabled && (
              <div
                className="absolute left-1/2 cursor-ns-resize text-center"
                style={{ top: d.headline.y * H, transform: "translate(-50%,-50%)", maxWidth: W - 140 * k }}
                onPointerDown={(e) => {
                  const y0 = d.headline.y;
                  drag(e, (_dx, dy) => setD({ headline: { ...d.headline, y: Math.round((y0 + dy) * 1000) / 1000 } }));
                }}
              >
                <span style={textLookStyle(d.headline, k)}>
                  {d.headline.text || draft?.title}
                </span>
              </div>
            )}

            {/* Captions */}
            {d?.captions.enabled && (
              <div
                className="absolute left-1/2 cursor-ns-resize text-center"
                style={{ top: d.captions.y * H, transform: "translate(-50%,-50%)", width: W - 140 * k }}
                onPointerDown={(e) => {
                  const y0 = d.captions.y;
                  drag(e, (_dx, dy) => setD({ captions: { ...d.captions, y: Math.round((y0 + dy) * 1000) / 1000 } }));
                }}
              >
                <span
                  style={{
                    fontFamily: d.captions.font,
                    fontWeight: 800,
                    fontSize: d.captions.size * k,
                    lineHeight: 1.25,
                    padding: d.captions.box ? `${6 * k}px ${14 * k}px` : undefined,
                    background: d.captions.box ? d.captions.boxColor : undefined,
                    boxDecorationBreak: "clone",
                    WebkitBoxDecorationBreak: "clone",
                    ...(d.captions.box ? { color: d.captions.color } : outlinedText(d.captions.color, d.captions.outline, d.captions.outlineColor, k)),
                  }}
                >
                  {(activeChunk ?? [{ start: 0, end: 0, text: chunks.length ? "" : "Caption muncul di sini" }]).map((w, i) => {
                    const active = d.captions.highlight && activeChunk && rel >= w.start && (i === activeChunk.length - 1 ? true : rel < activeChunk[i + 1].start);
                    const text = d.captions.uppercase ? w.text.toUpperCase() : w.text;
                    return (
                      <span
                        key={i}
                        style={{
                          display: "inline-block",
                          marginRight: i < (activeChunk?.length ?? 1) - 1 ? "0.28em" : 0,
                          ...(active ? { color: d.captions.highlightColor, transform: "scale(1.08)" } : {}),
                        }}
                      >
                        {text}
                      </span>
                    );
                  })}
                </span>
              </div>
            )}

            {/* Watermark */}
            {d?.watermark.enabled && (
              <div
                className="absolute cursor-move"
                style={{ left: d.watermark.x * W, top: d.watermark.y * H, transform: "translate(-50%,-50%)", opacity: d.watermark.opacity }}
                onPointerDown={(e) => {
                  const { x, y } = d.watermark;
                  drag(e, (dx, dy) => setD({ watermark: { ...d.watermark, x: snap(x + dx), y: snap(y + dy) } }));
                }}
              >
                {d.watermark.type === "image" && d.watermark.assetId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={assetUrl(d.watermark.assetId)} alt="" draggable={false} style={{ width: d.watermark.scale * W }} />
                ) : (
                  <span className="whitespace-nowrap" style={{ fontFamily: d.watermark.font, fontWeight: 700, fontSize: d.watermark.size * k, ...outlinedText(d.watermark.color, 1, "#000000", k) }}>
                    {d.watermark.text}
                  </span>
                )}
              </div>
            )}

            {/* Opening preview */}
            {showOpening && d.opening.template === "hook-card" && <div className="absolute inset-0" style={{ background: "rgba(0,0,0,.55)", backdropFilter: "blur(18px)" }} />}
            {showOpening && d.opening.template !== "intro-video" && openingText && (
              <div
                className="absolute left-1/2 cursor-ns-resize text-center"
                style={{ top: d.opening.y * H, transform: "translate(-50%,-50%)", width: openingWrapWidth(d.opening, W) }}
                onPointerDown={(e) => {
                  const y0 = d.opening.y;
                  drag(e, (_dx, dy) => setD({ opening: { ...d.opening, y: Math.round((y0 + dy) * 1000) / 1000 } }));
                }}
              >
                <OpeningText key={`${draft?.id}-${opening.session}-${rel < 0.1 ? 0 : 1}`} className={`opening-${d.opening.animation}`} o={d.opening} k={k}>
                  {openingText}
                </OpeningText>
              </div>
            )}
            {reframing && (reframe.analysing || reframe.failed) && (
              <div className="absolute right-0 top-0 m-[2%] rounded-full bg-black/60 px-4 py-1.5 text-white" style={{ fontSize: 26 * k }}>
                {reframe.failed ? "Auto-reframe gagal dianalisis · preview memakai crop tengah" : "Menganalisis wajah untuk auto-reframe…"}
              </div>
            )}
            {showOpening && d.opening.template === "intro-video" && (
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xl bg-black/70 px-6 py-3 text-white" style={{ fontSize: 40 * k }}>
                ▶ Intro video diputar sebelum clip
              </div>
            )}
          </div>
          {draft && (
            <div className="pointer-events-none absolute -top-6 left-0 flex w-full justify-between text-[10px] text-muted">
              <span className="tc">{W}×{H} · {draft.aspect}</span>
              <span>Tarik elemen untuk mengatur posisi</span>
            </div>
          )}
        </div>
      </div>

      {/* Transport */}
      <Transport loop={loop} setLoop={setLoop} muted={muted} setMuted={setMuted} />
    </div>
  );
}

function Transport({ loop, setLoop, muted, setMuted }: { loop: boolean; setLoop: (v: boolean) => void; muted: boolean; setMuted: (v: boolean) => void }) {
  const { currentTime, duration, playing, togglePlay, seek, draft } = useEditor();
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-t border-line bg-panel px-3">
      <IconButton onClick={() => seek(draft ? draft.startSec : currentTime - 5)} title={draft ? "Ke awal clip" : "Mundur 5 dtk"}>
        <SkipBack className="size-4" />
      </IconButton>
      <button onClick={togglePlay} className="flex size-9 items-center justify-center rounded-full bg-fg text-bg transition hover:scale-105" title="Play/Pause (Spasi)">
        {playing ? <Pause className="size-4" fill="currentColor" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
      </button>
      <IconButton onClick={() => seek(currentTime + 5)} title="Maju 5 dtk">
        <SkipForward className="size-4" />
      </IconButton>
      <div className="tc ml-2 text-sm">
        {tc(currentTime)} <span className="text-muted">/ {tc(duration, false)}</span>
      </div>
      {draft && (
        <span className="tc ml-3 rounded-md bg-accent-soft px-2 py-0.5 text-[11px] text-accent">
          clip {tc(Math.max(0, currentTime - draft.startSec))} / {tc(draft.endSec - draft.startSec)}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1">
        <IconButton active={loop} onClick={() => setLoop(!loop)} title="Loop clip">
          <Repeat className="size-4" />
        </IconButton>
        <IconButton onClick={() => setMuted(!muted)} title="Mute">
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </IconButton>
      </div>
    </div>
  );
}
