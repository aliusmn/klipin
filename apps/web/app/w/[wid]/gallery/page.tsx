"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Film, Images, Plus, Scissors, Trash2 } from "lucide-react";
import { api, openClipProject, type Project } from "@/lib/api";
import { useVideos } from "@/lib/videos";
import { dur } from "@/lib/time";
import { Shell } from "@/components/Shell";
import { CardGrid, type CardAction } from "@/components/MediaCard";
import { ImportVideoModal, retryActions, videoCardBase, VIDEO_STATUS } from "@/components/video";
import { Badge, Button, Empty, Modal, Spinner, toast } from "@/components/ui";

/** Every downloaded or uploaded video of the workspace; projects (clips, compilations) are made from these. */
export default function GalleryPage() {
  const { wid } = useParams<{ wid: string }>();
  const router = useRouter();
  const { videos, mutate } = useVideos(wid);
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const viewed = videos?.find((v) => v.id === viewing) ?? null;

  /** Open the video's clip project, starting it first when there is none. */
  const clips = async (v: Project) => {
    if (!v.clipProject) {
      const ok = await openClipProject(v.id).then(
        () => true,
        (e) => (toast.error(e), false),
      );
      if (!ok) return;
    }
    router.push(`/w/${wid}/p/${v.id}`);
  };

  const remove = async (v: Project) => {
    const also = v.clipProject ? " Proyek klip dan semua clip-nya ikut terhapus." : "";
    if (!confirm(`Hapus video "${v.title}" dari galeri?${also} Momen kompilasi dari video ini juga ikut terhapus.`)) return;
    await api(`/api/projects/${v.id}`, { method: "DELETE" }).catch(toast.error);
    setViewing(null);
    mutate();
  };

  const actions = (v: Project): CardAction[] => [
    ...retryActions(v, mutate),
    ...(v.status === "failed" || v.sourceExpiredAt ? [] : [{ label: v.clipProject ? "Buka proyek klip" : "Buat klip", icon: <Scissors className="size-3.5" />, run: () => clips(v) }]),
    { label: "Hapus video", icon: <Trash2 className="size-3.5" />, danger: true, run: () => remove(v) },
  ];

  return (
    <Shell
      wid={wid}
      title="Galeri"
      actions={
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
          Tambah video
        </Button>
      }
    >
      <div className="space-y-4 p-6">
        {!videos ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : !videos.length ? (
          <Empty
            icon={<Images className="size-5" />}
            title="Galeri masih kosong"
            desc="Semua video yang kamu upload atau unduh dari YouTube ada di sini, siap dipakai untuk proyek klip atau kompilasi."
            action={
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
                Tambah video
              </Button>
            }
          />
        ) : (
          <CardGrid
            cards={videos.map((v) => ({
              ...videoCardBase(v),
              open: () => setViewing(v.id),
              meta: [v.durationSec ? dur(v.durationSec) : null, v.clipProject ? "Proyek klip" : null, v.sourceExpiredAt ? "File dihapus" : null].filter(Boolean).join(" · ") || null,
              actions: actions(v),
            }))}
          />
        )}
      </div>
      <ImportVideoModal wid={wid} mode="gallery" open={adding} onClose={() => setAdding(false)} onImported={() => mutate()} />
      {viewed && (
        <Modal open onClose={() => setViewing(null)} title={viewed.title} width="max-w-3xl">
          <div className="space-y-4">
            {viewed.status === "ready" && !viewed.sourceExpiredAt ? (
              <video src={`/api/projects/${viewed.id}/video`} controls className="max-h-[60vh] w-full rounded-lg bg-black" />
            ) : (
              <div className="flex aspect-video items-center justify-center rounded-lg bg-panel-3 text-sm text-muted">
                {viewed.sourceExpiredAt ? "File video sudah dihapus karena melewati masa simpan plan." : viewed.status === "failed" ? viewed.error : <Spinner />}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <Badge tone={VIDEO_STATUS[viewed.status].tone}>{VIDEO_STATUS[viewed.status].label}</Badge>
              {viewed.durationSec !== null && <span>{dur(viewed.durationSec)}</span>}
              {viewed.sourceUrl && (
                <a href={viewed.sourceUrl} target="_blank" rel="noreferrer" className="truncate hover:text-fg hover:underline">
                  {viewed.sourceUrl}
                </a>
              )}
              {viewed.clipProject && (
                <span className="flex items-center gap-1">
                  <Film className="size-3" /> Proyek klip · {viewed.clipCount ?? 0} clip
                </span>
              )}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {actions(viewed).map((a) => (
                <Button key={a.label} variant={a.danger ? "danger" : "primary"} icon={a.icon} onClick={() => void a.run()}>
                  {a.label}
                </Button>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </Shell>
  );
}
