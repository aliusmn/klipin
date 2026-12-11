"use client";

import { useParams, useRouter } from "next/navigation";
import useSWR from "swr";
import { useState, type ComponentType } from "react";
import { Clapperboard, Film, ListOrdered, Plus, Trash2, Tv } from "lucide-react";
import { api, fetcher, type CompilationSummary, type SeriesSummary } from "@/lib/api";
import { useVideos } from "@/lib/videos";
import { dur } from "@/lib/time";
import { Shell } from "@/components/Shell";
import { CardGrid, type CardData } from "@/components/MediaCard";
import { ImportVideoModal, retryActions, videoCardBase } from "@/components/video";
import { COMPILATION_STATUS, CompilationFormModal } from "@/components/compilation";
import { SeriesFormModal } from "@/components/series";
import { Button, cn, Empty, Modal, Spinner, toast } from "@/components/ui";

/** The work a project is: chosen when creating it, and the filter of the list. Videos themselves live in the Gallery. */
type Kind = "video" | "compilation" | "series";

const KINDS: Record<Kind, { label: string; filter: string; icon: ComponentType<{ className?: string }>; desc: string }> = {
  video: {
    label: "Klip dari video",
    filter: "Klip",
    icon: Film,
    desc: "Upload video, tempel link YouTube, atau pilih dari galeri. AI menyarankan bagian terbaik untuk dijadikan banyak clip.",
  },
  compilation: {
    label: "Kompilasi momen",
    filter: "Kompilasi",
    icon: ListOrdered,
    desc: "Gabungkan momen terbaik dari beberapa video (baru atau dari galeri) jadi satu short bernomor, misalnya \"5 Momen Lucu\".",
  },
  series: { label: "Serial AI", filter: "Serial", icon: Tv, desc: "Cerita bersambung dari nol dengan tokoh AI yang sama di setiap episode." },
};
const KIND_ORDER: Kind[] = ["video", "compilation", "series"];

export default function ProjectsPage() {
  const { wid } = useParams<{ wid: string }>();
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const [creating, setCreating] = useState<Kind | null>(null);
  const [filter, setFilter] = useState<Kind | "all">("all");
  const videos = useVideos(wid);
  const compilations = useSWR<{ compilations: CompilationSummary[] }>(`/api/workspaces/${wid}/compilations`, fetcher, {
    refreshInterval: (d) => (d?.compilations.some((c) => ["waiting", "analyzing", "assembling"].includes(c.status)) ? 3000 : 0),
  });
  const series = useSWR<{ series: SeriesSummary[] }>(`/api/workspaces/${wid}/series`, fetcher);
  const loaded = videos.videos && compilations.data && series.data;

  const remove = (url: string, question: string, reload: () => unknown) => async () => {
    if (!confirm(question)) return;
    await api(url, { method: "DELETE" }).catch(toast.error);
    reload();
  };

  const cards: (CardData & { kind: Kind })[] = [
    ...(videos.videos ?? [])
      .filter((v) => v.clipProject)
      .map((v) => ({
        ...videoCardBase(v),
        kind: "video" as const,
        open: `/w/${wid}/p/${v.id}`,
        meta: [v.durationSec ? dur(v.durationSec) : null, v.status === "ready" ? `${v.clipCount ?? 0} clip` : null].filter(Boolean).join(" · ") || null,
        actions: [
          ...retryActions(v, videos.mutate),
          {
            label: "Hapus proyek",
            icon: <Trash2 className="size-3.5" />,
            danger: true,
            run: remove(
              `/api/projects/${v.id}/clip-project`,
              `Hapus proyek klip "${v.title}" beserta semua clip-nya? Videonya tetap ada di Galeri.`,
              videos.mutate,
            ),
          },
        ],
      })),
    ...(compilations.data?.compilations ?? []).map((c) => ({
      key: c.id,
      kind: "compilation" as const,
      createdAt: c.createdAt,
      open: `/w/${wid}/compilations/${c.id}`,
      thumb: c.projectId ? `/api/projects/${c.projectId}/thumb` : null,
      icon: ListOrdered,
      tag: (
        <>
          <ListOrdered className="size-3" /> {c.aspect}
        </>
      ),
      title: c.title,
      status: COMPILATION_STATUS[c.status],
      meta: `${c.moments} momen · ${c.sourceProjectIds.length} video`,
      progress: null,
      error: c.status === "failed" ? c.error : null,
      actions: [
        {
          label: "Hapus",
          icon: <Trash2 className="size-3.5" />,
          danger: true,
          run: remove(
            `/api/compilations/${c.id}`,
            `Hapus kompilasi "${c.title}" beserta momen dan video gabungannya? Video sumbernya tetap ada di Galeri.`,
            compilations.mutate,
          ),
        },
      ],
    })),
    ...(series.data?.series ?? []).map((s) => ({
      key: s.id,
      kind: "series" as const,
      createdAt: s.createdAt,
      open: `/w/${wid}/series/${s.id}`,
      thumb: s.coverProjectId ? `/api/projects/${s.coverProjectId}/thumb` : null,
      icon: Tv,
      tag: (
        <>
          <Tv className="size-3" /> {s.aspect}
        </>
      ),
      title: s.title,
      status: { label: "Serial", tone: "neutral" as const },
      meta: `${s.episodes} episode · ${s.characters} tokoh`,
      progress: null,
      error: null,
      actions: [
        {
          label: "Hapus",
          icon: <Trash2 className="size-3.5" />,
          danger: true,
          run: remove(`/api/series/${s.id}`, `Hapus serial "${s.title}" beserta semua tokoh, episode dan videonya?`, series.mutate),
        },
      ],
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shown = filter === "all" ? cards : cards.filter((c) => c.kind === filter);

  const start = (kind: Kind) => {
    setChoosing(false);
    setCreating(kind);
  };

  return (
    <Shell
      wid={wid}
      title="Proyek"
      actions={
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setChoosing(true)}>
          Buat baru
        </Button>
      }
    >
      <div className="space-y-4 p-6">
        {!loaded ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : !cards.length ? (
          <div className="mx-auto mt-10 max-w-2xl space-y-4 rounded-2xl border border-dashed border-line bg-panel p-6">
            <Empty icon={<Clapperboard className="size-5" />} title="Belum ada proyek" desc="Pilih apa yang ingin kamu buat." />
            <KindChoices onPick={start} />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(["all", ...KIND_ORDER] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setFilter(k)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium transition",
                    filter === k ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:text-fg",
                  )}
                >
                  {k === "all" ? "Semua" : KINDS[k].filter} <span className="text-muted">{k === "all" ? cards.length : cards.filter((c) => c.kind === k).length}</span>
                </button>
              ))}
            </div>
            {shown.length ? (
              <CardGrid cards={shown} />
            ) : (
              <Empty
                icon={(() => {
                  const Icon = KINDS[filter as Kind].icon;
                  return <Icon className="size-5" />;
                })()}
                title={`Belum ada ${KINDS[filter as Kind].label.toLowerCase()}`}
                desc={KINDS[filter as Kind].desc}
                action={
                  <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => start(filter as Kind)}>
                    Buat {KINDS[filter as Kind].label.toLowerCase()}
                  </Button>
                }
              />
            )}
          </>
        )}
      </div>
      <Modal open={choosing} onClose={() => setChoosing(false)} title="Buat baru" width="max-w-2xl">
        <KindChoices onPick={start} />
      </Modal>
      <ImportVideoModal wid={wid} mode="project" open={creating === "video"} onClose={() => setCreating(null)} onImported={() => videos.mutate()} />
      {creating === "compilation" && (
        <CompilationFormModal wid={wid} onClose={() => setCreating(null)} onCreated={(c) => router.push(`/w/${wid}/compilations/${c.id}`)} />
      )}
      {creating === "series" && <SeriesFormModal open wid={wid} onClose={() => setCreating(null)} onSaved={(s) => router.push(`/w/${wid}/series/${s.id}`)} />}
    </Shell>
  );
}

function KindChoices({ onPick }: { onPick: (kind: Kind) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {KIND_ORDER.map((k) => {
        const { label, icon: Icon, desc } = KINDS[k];
        return (
          <button
            key={k}
            onClick={() => onPick(k)}
            className="flex flex-col items-start gap-2 rounded-xl border border-line bg-panel-2 p-4 text-left transition hover:border-accent hover:bg-accent-soft"
          >
            <span className="flex size-9 items-center justify-center rounded-lg bg-panel-3">
              <Icon className="size-4" />
            </span>
            <span className="text-sm font-medium">{label}</span>
            <span className="text-xs text-muted">{desc}</span>
          </button>
        );
      })}
    </div>
  );
}
