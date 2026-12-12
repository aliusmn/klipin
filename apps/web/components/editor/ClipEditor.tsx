"use client";

import { useEffect, useMemo, useRef } from "react";
import { Scissors } from "lucide-react";
import { api, mainTranscript, type Clip, type ProjectDetail } from "@/lib/api";
import { tc } from "@/lib/time";
import { Empty, toast } from "../ui";
import { Inspector, type InspectorTabs } from "./Inspector";
import { LeftPanel } from "./LeftPanel";
import { Stage } from "./Stage";
import { useEditor } from "./store";
import { Timeline } from "./Timeline";

const EDITOR_TABS: InspectorTabs = [
  { id: "clip", label: "Clip" },
  { id: "layout", label: "Layout" },
  { id: "text", label: "Teks" },
  { id: "brand", label: "Watermark" },
  { id: "opening", label: "Opening" },
  { id: "publish", label: "Publish" },
];

/**
 * The page of an imported video: AI suggestions, the transcript and the clips on the left, the video and its timeline
 * in the middle, the selected clip's settings on the right. `focusClip` is selected once it is loaded.
 */
export function ClipEditor({ data, reload, focusClip }: { data: ProjectDetail; reload: () => void; focusClip: string | null }) {
  const p = data.project;

  // Select the clip the link points at once it is loaded, a single time per link.
  const focused = useRef<string | null>(null);
  useEffect(() => {
    const clip = focusClip && focused.current !== focusClip ? data.clips.find((c) => c.id === focusClip) : undefined;
    if (!clip) return;
    focused.current = focusClip;
    useEditor.getState().setLeftTab("clips");
    useEditor.getState().select(clip);
  }, [focusClip, data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const st = useEditor.getState();
      if (e.code === "Space") {
        e.preventDefault();
        st.togglePlay();
      } else if (e.key === "j") st.seek(st.currentTime - 5);
      else if (e.key === "l") st.seek(st.currentTime + 5);
      else if (e.key === "ArrowLeft") st.seek(st.currentTime - (e.shiftKey ? 1 : 1 / 30));
      else if (e.key === "ArrowRight") st.seek(st.currentTime + (e.shiftKey ? 1 : 1 / 30));
      else if (e.key === "i") st.setMarks(st.currentTime, st.markOut !== null && st.markOut > st.currentTime ? st.markOut : null);
      else if (e.key === "o") st.setMarks(st.markIn !== null && st.markIn < st.currentTime ? st.markIn : null, st.currentTime);
      else if (e.key === "Escape") {
        st.select(null);
        st.setMarks(null, null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const segments = useMemo(() => mainTranscript(data)?.segments ?? [], [data]);
  // The preview shows the selected clip's translated captions, like the render will.
  const selectedId = useEditor((s) => s.selectedId);
  const captionSegments = data.clips.find((c) => c.id === selectedId)?.captionSegments ?? segments;

  async function createFromMarks(start: number, end: number) {
    try {
      const res = await api<{ clip: Clip }>(`/api/projects/${p.id}/clips`, {
        method: "POST",
        json: { startSec: start, endSec: end, title: `Clip ${tc(start, false)}` },
      });
      reload();
      useEditor.getState().setMarks(null, null);
      useEditor.getState().select(res.clip);
      useEditor.getState().setLeftTab("clips");
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="flex min-h-0 flex-1">
      <LeftPanel data={data} segments={segments} reload={reload} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
          <Stage project={p} segments={captionSegments} />
        </div>
        <div className="h-[230px] shrink-0">
          <Timeline project={p} segments={segments} clips={data.clips} onCreateFromMarks={data.momentsOf ? undefined : createFromMarks} />
        </div>
      </div>
      <Inspector data={data} reload={reload} tabs={EDITOR_TABS} empty={<EditorHint />} />
    </div>
  );
}

function EditorHint() {
  return (
    <>
      <div className="flex h-10 items-center border-b border-line px-4 text-xs font-semibold">Inspector</div>
      <Empty
        icon={<Scissors className="size-5" />}
        title="Pilih atau buat clip"
        desc="Klik saran AI, klik blok di timeline, atau tarik di waveform untuk memilih rentang manual."
      />
      <div className="mt-auto space-y-1 border-t border-line p-4 text-[11px] text-muted">
        <p className="font-semibold uppercase tracking-wider">Pintasan</p>
        <p>
          <kbd className="tc">Spasi</kbd> play/pause · <kbd className="tc">J/L</kbd> −/+5 dtk · <kbd className="tc">←/→</kbd> 1 frame
        </p>
        <p>
          <kbd className="tc">I</kbd>/<kbd className="tc">O</kbd> set in/out · <kbd className="tc">Esc</kbd> batal pilih
        </p>
      </div>
    </>
  );
}
