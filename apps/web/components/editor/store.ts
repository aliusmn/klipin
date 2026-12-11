"use client";

import { create } from "zustand";
import type { Clip } from "@/lib/api";

type EditorState = {
  video: HTMLVideoElement | null;
  currentTime: number;
  playing: boolean;
  duration: number;
  selectedId: string | null;
  /** Local, editable copy of the selected clip (saved to the API with debounce). */
  draft: Clip | null;
  saving: boolean;
  markIn: number | null;
  markOut: number | null;
  pxPerSec: number;
  leftTab: "transcript" | "ai" | "clips";
  /** The clip's opening playing in the preview: `holding` = the video waits on its first frame; `stop` ends it early. */
  opening: { holding: boolean; stop: () => void } | null;

  setVideo: (v: HTMLVideoElement | null) => void;
  seek: (t: number) => void;
  togglePlay: () => void;
  select: (clip: Clip | null, opts?: { seek?: boolean }) => void;
  updateDraft: (patch: Partial<Clip>) => void;
  setMarks: (i: number | null, o: number | null) => void;
  setZoom: (pxPerSec: number) => void;
  setLeftTab: (t: EditorState["leftTab"]) => void;
};

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saver: ((clip: Clip) => Promise<void>) | null = null;
export function registerSaver(fn: (clip: Clip) => Promise<void>) {
  saver = fn;
}
export async function flushSave() {
  const { draft } = useEditor.getState();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (draft && saver) {
      useEditor.setState({ saving: true });
      await saver(draft).finally(() => useEditor.setState({ saving: false }));
    }
  }
}

export const useEditor = create<EditorState>((set, get) => ({
  video: null,
  currentTime: 0,
  playing: false,
  duration: 0,
  selectedId: null,
  draft: null,
  saving: false,
  markIn: null,
  markOut: null,
  pxPerSec: 20,
  leftTab: "ai",
  opening: null,

  setVideo: (v) => set({ video: v }),
  seek: (t) => {
    get().opening?.stop();
    const v = get().video;
    const d = get().duration || v?.duration || 0;
    const clamped = Math.max(0, d ? Math.min(t, d - 0.01) : t);
    if (v) v.currentTime = clamped;
    set({ currentTime: clamped });
  },
  togglePlay: () => {
    const v = get().video;
    if (!v) return;
    // Pausing while an opening holds the video: the video is already paused, only the opening has to stop.
    const opening = get().opening;
    if (opening?.holding) return opening.stop();
    if (v.paused) {
      const c = get().draft;
      // Restart from the clip start when playing past its end.
      if (c && (v.currentTime >= c.endSec - 0.05 || v.currentTime < c.startSec - 0.5)) v.currentTime = c.startSec;
      void v.play();
    } else v.pause();
  },
  select: (clip, opts = { seek: true }) => {
    void flushSave();
    get().opening?.stop();
    set({ selectedId: clip?.id ?? null, draft: clip ? structuredClone(clip) : null });
    if (clip && opts.seek !== false) get().seek(clip.startSec);
  },
  updateDraft: (patch) => {
    const d = get().draft;
    if (!d) return;
    const next = { ...d, ...patch };
    set({ draft: next });
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = null;
      const cur = get().draft;
      if (!cur || !saver) return;
      set({ saving: true });
      try {
        await saver(cur);
      } finally {
        set({ saving: false });
      }
    }, 600);
  },
  setMarks: (i, o) => set({ markIn: i, markOut: o }),
  setZoom: (pxPerSec) => set({ pxPerSec: Math.max(2, Math.min(400, pxPerSec)) }),
  setLeftTab: (t) => set({ leftTab: t }),
}));
