"use client";

import { useRef, useState } from "react";

/**
 * Plays only `startSec`–`endSec` of a project's source video: a quick look at a clip's cut before it is rendered
 * (no style, captions or reframing yet). Replaying starts the range over.
 */
export function RangePreview({ projectId, startSec, endSec }: { projectId: string; startSec: number; endSec: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="mt-3 text-xs text-muted">Video sumber tidak tersedia untuk pratinjau.</p>;
  return (
    <div className="mt-3 space-y-1">
      <video
        ref={ref}
        // The media fragment makes the browser fetch from the start of the range.
        src={`/api/projects/${projectId}/video#t=${startSec},${endSec}`}
        controls
        autoPlay
        playsInline
        className="max-h-96 w-full rounded-lg bg-black"
        onError={() => setFailed(true)}
        onPlay={(e) => {
          const v = e.currentTarget;
          if (v.currentTime < startSec || v.currentTime >= endSec - 0.05) v.currentTime = startSec;
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (v.currentTime >= endSec) v.pause();
        }}
      />
      <p className="text-[11px] text-muted">Pratinjau potongan dari video sumber, belum dirender: gaya, caption, dan format 9:16 muncul setelah render.</p>
    </div>
  );
}
