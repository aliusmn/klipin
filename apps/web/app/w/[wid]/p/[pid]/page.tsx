"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { AlertTriangle, ArrowLeft, RotateCw } from "lucide-react";
import { api, fetcher, isAssembled, mainTranscript, originHref, retryProject, type Clip, type ProjectDetail, type ProjectSource } from "@/lib/api";
import { tc } from "@/lib/time";
import { Badge, Button, Logo, Progress, Spinner, ThemeToggle, toast } from "@/components/ui";
import { Stage } from "@/components/editor/Stage";
import { Timeline } from "@/components/editor/Timeline";
import { LeftPanel } from "@/components/editor/LeftPanel";
import { Inspector } from "@/components/editor/Inspector";
import { registerSaver, useEditor } from "@/components/editor/store";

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
        !["ready", "failed"].includes(d.project.status) ||
        d.clips.some((c) => c.status === "rendering") ||
        d.runs.some((r) => r.status === "queued" || r.status === "running") ||
        d.publications.some((p) => ["queued", "uploading", "processing"].includes(p.status));
      return busy ? 2000 : 15000;
    },
  });
  const reload = useCallback(() => void mutate(), [mutate]);

  // Select the clip the link points at once it is loaded, a single time per link.
  const focused = useRef<string | null>(null);
  useEffect(() => {
    const clip = focusClip && focused.current !== focusClip ? data?.clips.find((c) => c.id === focusClip) : undefined;
    if (!clip) return;
    focused.current = focusClip;
    useEditor.getState().setLeftTab("clips");
    useEditor.getState().select(clip);
  }, [focusClip, data]);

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
            hook: c.hook,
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

  // Keyboard shortcuts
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

  const segments = useMemo(() => (data ? (mainTranscript(data)?.segments ?? []) : []), [data]);
  // The preview shows the selected clip's translated captions, like the render will.
  const selectedId = useEditor((s) => s.selectedId);
  const captionSegments = data?.clips.find((c) => c.id === selectedId)?.captionSegments ?? segments;

  async function createFromMarks(start: number, end: number) {
    try {
      const res = await api<{ clip: Clip }>(`/api/projects/${pid}/clips`, {
        method: "POST",
        json: { startSec: start, endSec: end, title: `Clip ${tc(start, false)}` },
      });
      await mutate();
      useEditor.getState().setMarks(null, null);
      useEditor.getState().select(res.clip);
      useEditor.getState().setLeftTab("clips");
    } catch (e) {
      toast.error(e);
    }
  }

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
    ? { href: originHref(wid, { kind: "compilation", compilationId: data.momentsOf.id }), label: ORIGIN_LABEL.compilation }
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
            {!isAssembled(p.sourceType) && <RetryButton id={p.id} reload={reload} size="xs" />}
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
      ) : (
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
          <Inspector data={data} reload={reload} />
        </div>
      )}
    </div>
  );
}

function RetryButton({ id, reload, size }: { id: string; reload: () => void; size?: "xs" }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="primary"
      size={size}
      loading={busy}
      icon={<RotateCw className={size ? "size-3" : "size-4"} />}
      title="Import ulang video ini dari awal"
      onClick={async () => {
        setBusy(true);
        await retryProject(id).catch(toast.error);
        setBusy(false);
        reload();
      }}
    >
      Coba lagi
    </Button>
  );
}

const ORIGIN_LABEL = { series: "episode", compilation: "kompilasi" } as const;

const FIRST_STEP: Record<ProjectSource, string> = { youtube: "Unduh dari YouTube", upload: "Upload diterima", series: "Shot episode digabung", compilation: "Momen digabung" };

function Processing({ data, reload }: { data: ProjectDetail; reload: () => void }) {
  const p = data.project;
  const steps = [
    { id: "downloading", label: FIRST_STEP[p.sourceType] },
    { id: "processing", label: "Siapkan video & waveform" },
    { id: "transcribing", label: "Transkrip bertimestamp" },
    { id: "ready", label: "Siap diedit" },
  ];
  const order = ["queued", "downloading", "processing", "transcribing", "ready"];
  const idx = order.indexOf(p.status);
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
            {data.origin ? (
              <Link href={originHref(p.workspaceId, data.origin)} className="text-sm font-medium text-accent hover:underline">
                Buka {ORIGIN_LABEL[data.origin.kind]}
              </Link>
            ) : isAssembled(p.sourceType) ? null : (
              <RetryButton id={p.id} reload={reload} />
            )}
          </>
        ) : (
          <>
            <div>
              <p className="text-lg font-semibold tracking-tight">Menyiapkan video…</p>
              <p className="text-sm text-muted">Kamu boleh menutup halaman ini — proses tetap berjalan di server.</p>
            </div>
            <ol className="space-y-3">
              {steps.map((s, i) => {
                const state = idx > i + 1 || (idx === i + 1 && s.id === "ready") ? "done" : idx === i + 1 ? "active" : "todo";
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
