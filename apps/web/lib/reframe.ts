"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { fetcher } from "./api";

/** Crop window position over time (see apps/api/src/lib/reframe.ts): `left` is a fraction of the source width. */
type ReframeKeyframe = { t: number; left: number; jump: boolean };

/** Wait this long after the range or crop stops changing before asking for a new analysis. */
const SETTLE_MS = 800;

/**
 * Crop position at clip time `t`: hold after a jump, glide between pans.
 * Mirrors leftAt() in apps/api/src/lib/reframe.ts, which the renderer uses — keep them in sync.
 */
export function leftAt(keyframes: ReframeKeyframe[], t: number): number {
  let i = 0;
  while (i + 1 < keyframes.length && keyframes[i + 1].t <= t) i++;
  const a = keyframes[i];
  const b = keyframes[i + 1];
  if (!b || b.jump || t <= a.t) return a.left;
  return a.left + ((b.left - a.left) * (t - a.t)) / (b.t - a.t);
}

/**
 * The server's speaker-following plan for a clip range, the same one the render uses (cached server-side).
 * `range` null = auto-reframe is off. Changes are debounced so dragging the range does not start an analysis per step.
 */
export function useReframePlan(projectId: string, range: { start: number; end: number; cropWidth: number } | null) {
  const want = range ? `/api/projects/${projectId}/reframe?${new URLSearchParams({ start: String(range.start), end: String(range.end), cropWidth: String(range.cropWidth) })}` : null;
  const [key, setKey] = useState(want);
  useEffect(() => {
    if (!want) return setKey(null);
    const id = setTimeout(() => setKey(want), SETTLE_MS);
    return () => clearTimeout(id);
  }, [want]);
  const settled = key === want;
  const { data, error } = useSWR<{ keyframes: ReframeKeyframe[] }>(settled ? key : null, fetcher, { revalidateOnFocus: false });
  return {
    keyframes: settled ? data?.keyframes ?? null : null,
    analysing: !!want && !error && !(settled && data),
    failed: settled && !!error,
  };
}
