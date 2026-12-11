"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ComponentType } from "react";
import { Film, Images, Link2, ListOrdered, RotateCw, Tv, UploadCloud } from "lucide-react";
import { importVideo, IMPORT_LANGUAGES, openClipProject, retryProject, type ImportLanguage, type Project, type ProjectSource } from "@/lib/api";
import { useVideos } from "@/lib/videos";
import { dur } from "@/lib/time";
import { Youtube } from "./icons";
import type { CardAction, CardData, Tone } from "./MediaCard";
import { Badge, Button, cn, Field, Input, Modal, Progress, Segmented, Spinner, toast } from "./ui";

export const VIDEO_STATUS: Record<Project["status"], { label: string; tone: Tone }> = {
  queued: { label: "Antre", tone: "neutral" },
  downloading: { label: "Mengunduh", tone: "warn" },
  processing: { label: "Memproses", tone: "warn" },
  transcribing: { label: "Transkripsi", tone: "ai" },
  ready: { label: "Siap", tone: "ok" },
  failed: { label: "Gagal", tone: "bad" },
};

const SOURCE_ICONS: Record<ProjectSource, ComponentType<{ className?: string }>> = { upload: UploadCloud, youtube: Youtube, series: Tv, compilation: ListOrdered };

/** What every card of a Gallery video shows, wherever it is listed. */
export function videoCardBase(v: Project): Omit<CardData, "open" | "meta" | "actions"> {
  const Icon = SOURCE_ICONS[v.sourceType];
  return {
    key: v.id,
    createdAt: v.createdAt,
    thumb: v.hasThumbnail ? `/api/projects/${v.id}/thumb` : null,
    icon: Film,
    tag: (
      <>
        <Icon className="size-3" />
        {v.language === "auto" ? "AUTO" : v.language.toUpperCase()}
      </>
    ),
    title: v.title,
    status: VIDEO_STATUS[v.status],
    progress: v.status === "ready" || v.status === "failed" ? null : { value: v.progress, stage: v.stage, tone: v.status === "transcribing" ? "ai" : "accent" },
    error: v.status === "failed" ? v.error : null,
  };
}

/** "Coba lagi" for a video whose import failed; none otherwise. */
export function retryActions(v: Project, reload: () => unknown): CardAction[] {
  if (v.status !== "failed") return [];
  return [{ label: "Coba lagi", icon: <RotateCw className="size-3.5" />, run: () => retryProject(v.id).catch(toast.error).then(reload) }];
}

/** Gallery videos that can still become a clip project. */
const pickable = (v: Project) => !v.clipProject && v.status !== "failed" && !v.sourceExpiredAt;

type Tab = "upload" | "youtube" | "gallery";

/**
 * Add a video by upload or YouTube link. "project": start a clip project ("Klip dari video"), also from a Gallery
 * video, and open it; "gallery": only add the video to the Gallery.
 */
export function ImportVideoModal({
  wid,
  mode,
  open,
  onClose,
  onImported,
}: {
  wid: string;
  mode: "project" | "gallery";
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const router = useRouter();
  const { videos } = useVideos(wid);
  const [tab, setTab] = useState<Tab>("upload");
  const [lang, setLang] = useState<ImportLanguage>("id");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isProject = mode === "project";
  const choices = (videos ?? []).filter(pickable);

  const done = (projectId: string) => {
    onImported();
    onClose();
    setUrl("");
    setFile(null);
    setProgress(null);
    if (isProject) router.push(`/w/${wid}/p/${projectId}`);
  };

  async function submit() {
    const source = tab === "youtube" ? { url } : file && { file };
    if (!source) return;
    try {
      setProgress(0);
      done(await importVideo(wid, source, lang, isProject, setProgress));
    } catch (e) {
      toast.error(e);
      setProgress(null);
    }
  }

  async function pick(v: Project) {
    try {
      setProgress(0);
      await openClipProject(v.id);
      done(v.id);
    } catch (e) {
      toast.error(e);
      setProgress(null);
    }
  }

  const tabLabel = (Icon: ComponentType<{ className?: string }>, text: string) => (
    <span className="flex items-center justify-center gap-1.5">
      <Icon className="size-3.5" /> {text}
    </span>
  );

  return (
    <Modal open={open} onClose={() => progress === null && onClose()} title={isProject ? "Klip dari video" : "Tambah video ke galeri"}>
      <div className="space-y-5">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "upload" as const, label: tabLabel(UploadCloud, "Upload video") },
            { value: "youtube" as const, label: tabLabel(Youtube, "Link YouTube") },
            ...(isProject ? [{ value: "gallery" as const, label: tabLabel(Images, "Dari galeri") }] : []),
          ]}
        />
        {tab === "gallery" ? (
          <div className="max-h-80 space-y-1 overflow-y-auto rounded-lg border border-line p-1">
            {!videos ? (
              <div className="flex justify-center py-6">
                <Spinner />
              </div>
            ) : !choices.length ? (
              <p className="p-3 text-xs text-muted">Semua video di galeri sudah punya proyek klip. Upload video atau tempel link YouTube.</p>
            ) : (
              choices.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  disabled={progress !== null}
                  onClick={() => pick(v)}
                  className="flex w-full items-center gap-3 rounded-md p-1.5 text-left hover:bg-panel-2 disabled:opacity-50"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {v.hasThumbnail && <img src={`/api/projects/${v.id}/thumb`} alt="" className="h-9 w-16 shrink-0 rounded object-cover" />}
                  <span className="min-w-0 flex-1 truncate text-sm">{v.title}</span>
                  {v.status !== "ready" ? <Badge tone="warn">Diproses</Badge> : v.durationSec !== null && <span className="text-xs text-muted">{dur(v.durationSec)}</span>}
                </button>
              ))
            )}
          </div>
        ) : (
          <>
            {tab === "upload" ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  const f = e.dataTransfer.files[0];
                  if (f) setFile(f);
                }}
                onClick={() => inputRef.current?.click()}
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition",
                  drag ? "border-accent bg-accent-soft" : "border-line hover:border-fg/30",
                )}
              >
                <UploadCloud className="size-7 text-muted" />
                {file ? (
                  <>
                    <p className="text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-muted">{(file.size / 1024 / 1024).toFixed(1)} MB</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium">Tarik & lepas video di sini</p>
                    <p className="text-xs text-muted">MP4, MOV, MKV, WEBM — hingga 4 GB</p>
                  </>
                )}
                <input ref={inputRef} type="file" accept="video/*" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </div>
            ) : (
              <Field label="URL YouTube">
                <div className="relative">
                  <Link2 className="absolute left-3 top-2.5 size-4 text-muted" />
                  <Input className="pl-9" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
                </div>
                <p className="pt-1 text-xs text-muted">Jika video punya caption YouTube, Klipin memakainya langsung; jika tidak, transkrip dibuat lokal.</p>
              </Field>
            )}
            <Field label="Bahasa audio">
              <Segmented value={lang} onChange={setLang} options={IMPORT_LANGUAGES} />
            </Field>
            <p className="text-[11px] text-muted">
              Biaya: 1 kredit/menit video{tab === "youtube" ? " jika caption YouTube tersedia, 2 kredit/menit jika perlu transkrip whisper" : " + 1 kredit/menit untuk transkrip whisper"}.
              Dipotong setelah durasi video diketahui, dan dikembalikan jika proses gagal.
            </p>
          </>
        )}
        {progress !== null && tab !== "gallery" && (
          <div className="space-y-1">
            <Progress value={progress} />
            <p className="tc text-right text-[11px] text-muted">{tab === "upload" ? `${progress.toFixed(0)}% terupload` : "Menambahkan video…"}</p>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={progress !== null}>
            Batal
          </Button>
          {tab !== "gallery" && (
            <Button variant="primary" onClick={submit} loading={progress !== null} disabled={tab === "upload" ? !file : !url.trim()}>
              {isProject ? "Buat proyek" : "Tambah ke galeri"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
