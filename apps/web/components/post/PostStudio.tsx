"use client";

import { useEffect } from "react";
import { Film } from "lucide-react";
import type { ProjectDetail } from "@/lib/api";
import { Inspector, type InspectorTabs } from "../editor/Inspector";
import { Stage } from "../editor/Stage";
import { useEditor } from "../editor/store";
import { Empty } from "../ui";
import { OriginPanel } from "./OriginPanel";

/** A finished video has nothing to cut: it is posted, with a watermark and a hook on top if wanted. */
const POST_TABS: InspectorTabs = [
  { id: "publish", label: "Posting" },
  { id: "brand", label: "Watermark" },
  { id: "opening", label: "Hook" },
];

/**
 * The page of a video made in Klipin (prompt video, series episode, compilation): what it was made from, the video
 * with a live preview of its watermark and hook, and posting. Its one clip is selected on arrival.
 */
export function PostStudio({ data, reload }: { data: ProjectDetail; reload: () => void }) {
  const clip = data.clips[0];

  useEffect(() => {
    const st = useEditor.getState();
    if (clip && st.selectedId !== clip.id) st.select(clip);
  }, [clip]);

  return (
    <div className="flex min-h-0 flex-1">
      {data.origin && <OriginPanel wid={data.project.workspaceId} origin={data.origin} reload={reload} />}
      <div className="flex min-w-0 flex-1">
        <Stage project={data.project} segments={[]} />
      </div>
      <Inspector data={data} reload={reload} tabs={POST_TABS} empty={<Empty icon={<Film className="size-5" />} title="Video belum tersedia" desc="Tunggu sampai videonya selesai dibuat." />} />
    </div>
  );
}
