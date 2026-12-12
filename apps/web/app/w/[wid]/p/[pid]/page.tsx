"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import useSWR from "swr";
import { AlertTriangle, ArrowLeft, RotateCw } from "lucide-react";
import { api, compilationHref, fetcher, isAssembled, isWorking, originHref, retriesInPlace, retryProject, type Clip, type ProjectDetail, type ProjectSource } from "@/lib/api";
import { tc } from "@/lib/time";
import { Badge, Button, Logo, Progress, Spinner, ThemeToggle, toast } from "@/components/ui";
import { ClipEditor } from "@/components/editor/ClipEditor";
import { registerSaver, useEditor } from "@/components/editor/store";
import { PostStudio } from "@/components/post/PostStudio";

export default function EditorPage() {
  const { wid, pid } = useParams<{ wid: string; pid: string }>();
  // Opened from a compilation: edit its moments on this video, not the clip project; `clip` is selected on arrival.
  const params = useSearchParams();
  const compilation = params.get("compilation");
  const focusClip = params.get("clip");
  const { data, error, mutate } = useSWR<ProjectDetail>(`/api/projects/${pid}${compilation ? `?compilation=${compilation}` : ""}`, fetcher, {
    refreshInterval: (d) => {
      if (!d) return 0;
      const busy =
        isWorking(d.project.status) ||
        d.clips.some((c) => c.status === "rendering") ||
        d.runs.some((r) => r.status === "queued" || r.status === "running") ||
        d.publications.some((p) => ["queued", "uploading", "processing"].includes(p.status));
      return busy ? 2000 : 15000;
    },
  });
  const reload = useCallback(() => void mutate(), [mutate]);

  // Persist draft edits of the selected clip.
  useEffect(() => {
    registerSaver(async (c: Clip) => {
      try {
        await api(`/api/clips/${c.id}`, {
          method: "PATCH",
          json: {
            title: c.title || "Clip",
            startSec: c.startSec,
            endSec: c.endSec,
            caption: c.caption,
            hashtags: c.hashtags,
            aspect: c.aspect,
            design: c.design,
          },
        });
        void mutate();
      } catch (e) {
        toast.error(e);
      }
    });
  }, [mutate]);

  // Reset editor state when leaving
  useEffect(() => () => useEditor.setState({ selectedId: null, draft: null, markIn: null, markOut: null }), []);

  if (error) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3">
        <p className="text-sm text-muted">{error.message}</p>
        <Link href={`/w/${wid}`}>
          <Button>Kembali</Button>
        </Link>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const p = data.project;
  // Compilation moments go back to their compilation, a joined video to its episode or compilation, a clip project
  // to Projects, any other Gallery video to the Gallery.
  const back = data.momentsOf
    ? { href: compilationHref(wid, data.momentsOf.id), label: ORIGIN_LABEL.compilation }
    : data.origin
      ? { href: originHref(wid, data.origin), label: ORIGIN_LABEL[data.origin.kind] }
      : p.clipProject
        ? { href: `/w/${wid}`, label: "proyek" }
        : { href: `/w/${wid}/gallery`, label: "galeri" };
  const mediaReady = Boolean(p.durationSec) && (p.status === "ready" || p.status === "transcribing" || (p.status === "failed" && p.durationSec));

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
        <Link
          href={back.href}
          className="flex size-8 items-center justify-center rounded-lg text-muted hover:bg-panel-3 hover:text-fg"
          title={`Kembali ke ${back.label}`}
        >
          <ArrowLeft className="size-4" />
        </Link>
        <Logo className="hidden text-sm md:inline-flex" />
        <div className="mx-1 h-5 w-px bg-line" />
        <input
          defaultValue={p.title}
          key={p.title}
          onBlur={async (e) => {
            const title = e.target.value.trim();
            if (title && title !== p.title) await api(`/api/projects/${p.id}`, { method: "PATCH", json: { title } }).catch(toast.error);
            reload();
          }}
          className="min-w-0 max-w-md flex-1 truncate rounded-md bg-transparent px-2 py-1 text-sm font-medium outline-none hover:bg-panel-2 focus:bg-panel-2"
        />
        {data.momentsOf && <Badge tone="ai">Momen kompilasi: {data.momentsOf.title}</Badge>}
        {p.status === "ready" ? (
          <Badge tone="ok">Siap</Badge>
        ) : p.status === "failed" ? (
          <>
            <Badge tone="bad">Gagal</Badge>
            {retriesInPlace(p.sourceType) && <RetryButton project={p} reload={reload} size="xs" />}
          </>
        ) : (
          <Badge tone="warn">{p.stage ?? p.status}</Badge>
        )}
        <span className="tc hidden text-xs text-muted lg:inline">
          {p.width}×{p.height} · {tc(p.durationSec ?? 0, false)}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
        </div>
      </header>

      {p.sourceExpiredAt && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-warn/10 px-4 py-2 text-xs">
          <AlertTriangle className="size-3.5 text-warn" />
          Video sumber sudah dihapus otomatis karena melewati masa simpan plan. Transkrip dan clip yang sudah dirender tetap ada, tapi clip baru
          tidak bisa dirender. Import ulang videonya untuk lanjut mengedit.
        </div>
      )}
      {!mediaReady ? (
        <Processing data={data} reload={reload} />
      ) : isAssembled(p.sourceType) ? (
        <PostStudio data={data} reload={reload} />
      ) : (
        <ClipEditor data={data} reload={reload} focusClip={focusClip} />
      )}
    </div>
  );
}

function RetryButton({ project, reload, size }: { project: ProjectDetail["project"]; reload: () => void; size?: "xs" }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="primary"
      size={size}
      loading={busy}
      icon={<RotateCw className={size ? "size-3" : "size-4"} />}
      title={project.sourceType === "prompt" ? "Buat ulang video dari prompt yang sama (kredit ditagih lagi)" : "Import ulang video ini dari awal"}
      onClick={async () => {
        setBusy(true);
        await retryProject(project.id).catch(toast.error);
        setBusy(false);
        reload();
      }}
    >
      Coba lagi
    </Button>
  );
}

const ORIGIN_LABEL: Record<NonNullable<ProjectDetail["origin"]>["kind"], string> = { series: "episode", compilation: "kompilasi", prompt: "proyek" };

const PROCESS_ORDER = ["queued", "downloading", "processing", "transcribing", "ready"];

const FIRST_STEP: Record<ProjectSource, string> = {
  youtube: "Unduh dari YouTube",
  upload: "Upload diterima",
  series: "Shot episode digabung",
  compilation: "Momen digabung",
  prompt: "Video dibuat AI",
};

function Processing({ data, reload }: { data: ProjectDetail; reload: () => void }) {
  const p = data.project;
  // A video made in Klipin is not transcribed.
  const steps = [
    { id: "downloading", label: FIRST_STEP[p.sourceType] },
    { id: "processing", label: "Siapkan video & waveform" },
    ...(isAssembled(p.sourceType) ? [] : [{ id: "transcribing", label: "Transkrip bertimestamp" }]),
    { id: "ready", label: "Siap diedit" },
  ];
  const at = PROCESS_ORDER.indexOf(p.status);
  return (
    <div className="grain flex flex-1 items-center justify-center bg-stage p-6">
      <div className="w-full max-w-md space-y-6 rounded-2xl border border-line bg-panel p-6 shadow-panel">
        {p.status === "failed" ? (
          <>
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-bad" />
              <div>
                <p className="font-medium">Proses gagal</p>
                <p className="mt-1 text-sm text-muted">{p.error}</p>
              </div>
            </div>
            {retriesInPlace(p.sourceType) ? (
              <RetryButton project={p} reload={reload} />
            ) : (
              data.origin && (
                <Link href={originHref(p.workspaceId, data.origin)} className="text-sm font-medium text-accent hover:underline">
                  Buka {ORIGIN_LABEL[data.origin.kind]}
                </Link>
              )
            )}
          </>
        ) : (
          <>
            <div>
              <p className="text-lg font-semibold tracking-tight">Menyiapkan video…</p>
              <p className="text-sm text-muted">Kamu boleh menutup halaman ini — proses tetap berjalan di server.</p>
            </div>
            <ol className="space-y-3">
              {steps.map((s) => {
                const pos = PROCESS_ORDER.indexOf(s.id);
                const state = at > pos || (at === pos && s.id === "ready") ? "done" : at === pos ? "active" : "todo";
                return (
                  <li key={s.id} className="space-y-1.5">
                    <div className="flex items-center gap-2.5 text-sm">
                      <span
                        className={
                          state === "done"
                            ? "flex size-5 items-center justify-center rounded-full bg-ok text-[10px] text-white"
                            : state === "active"
                              ? "flex size-5 items-center justify-center rounded-full border-2 border-accent"
                              : "flex size-5 items-center justify-center rounded-full border-2 border-line"
                        }
                      >
                        {state === "done" ? "✓" : state === "active" ? <span className="size-1.5 animate-pulse rounded-full bg-accent" /> : null}
                      </span>
                      <span className={state === "todo" ? "text-muted" : ""}>{s.label}</span>
                    </div>
                    {state === "active" && (
                      <div className="pl-7">
                        <Progress value={p.progress} tone={s.id === "transcribing" ? "ai" : "accent"} />
                        <p className="mt-1 text-[11px] text-muted">{p.stage}</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>
    </div>
  );
}
