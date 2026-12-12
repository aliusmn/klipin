"use client";

import { useRef, useState } from "react";
import { Check, UploadCloud, X } from "lucide-react";
import { api, importVideo, IMPORT_LANGUAGES, projectThumb, type Compilation, type CompilationStatus, type ImportLanguage } from "@/lib/api";
import { useVideos } from "@/lib/videos";
import { Youtube } from "./icons";
import { CANVAS, labelCenterY, LABEL_SCALE, textLookStyle, type TextLook } from "@/lib/design";
import { usePresets } from "@/lib/presets";
import { dur } from "@/lib/time";
import { Badge, Button, cn, Field, Input, Modal, Segmented, Select, Slider, Spinner, Textarea, toast } from "./ui";

/** Most source videos one compilation may have (MAX_SOURCES in apps/api/src/routes/compilations.ts). */
const MAX_SOURCES = 10;

/** A source video of a new compilation: a Gallery video, or a new one imported into the Gallery when the form is sent. */
type Source = { kind: "project"; id: string } | { kind: "youtube"; url: string } | { kind: "file"; file: File };

export const COMPILATION_STATUS: Record<CompilationStatus, { label: string; tone: "neutral" | "ok" | "warn" | "bad" | "ai" }> = {
  waiting: { label: "Menunggu video", tone: "neutral" },
  analyzing: { label: "AI mencari momen", tone: "ai" },
  draft: { label: "Draft", tone: "neutral" },
  assembling: { label: "Menggabung", tone: "warn" },
  failed: { label: "Gagal", tone: "bad" },
};

/** The text shown while moment `index` plays (mirrors momentLabel in apps/api/src/lib/compilations.ts). */
export const momentLabel = (index: number, label: string) => `${index + 1}. ${label}`;

/** How the title and a moment label sit on the video, drawn at `width` px wide. */
export function OverlayPreview({ aspect, look, title, label, width }: { aspect: Compilation["aspect"]; look: TextLook; title: string; label: string; width: number }) {
  const [cw, ch] = CANVAS[aspect];
  const k = width / cw;
  const H = ch * k;
  const line = "absolute left-1/2 w-max max-w-[90%] -translate-x-1/2 -translate-y-1/2 text-center";
  return (
    <div className="relative overflow-hidden rounded-lg bg-gradient-to-b from-zinc-600 to-zinc-800" style={{ width, height: H }}>
      <div className={line} style={{ top: look.y * H }}>
        <span style={textLookStyle(look, k)}>{title || "Judul kompilasi"}</span>
      </div>
      <div className={line} style={{ top: labelCenterY(look, H, k) }}>
        <span style={textLookStyle(look, k, LABEL_SCALE)}>{label}</span>
      </div>
    </div>
  );
}

/** Create a compilation: pick source videos and a theme; the AI then looks for the moments. */
export function CompilationFormModal({ wid, onClose, onCreated }: { wid: string; onClose: () => void; onCreated: (c: Compilation) => void }) {
  const { videos: gallery } = useVideos(wid);
  const { presets } = usePresets(wid);
  const [title, setTitle] = useState("");
  const [theme, setTheme] = useState("Momen paling lucu yang bikin ngakak");
  const [sources, setSources] = useState<Source[]>([]);
  const [url, setUrl] = useState("");
  const [lang, setLang] = useState<ImportLanguage>("id");
  const fileRef = useRef<HTMLInputElement>(null);
  const [count, setCount] = useState(5);
  // Long enough for a moment's setup, peak and reaction; a short limit leaves only the peak.
  const [maxSec, setMaxSec] = useState(30);
  const [aspect, setAspect] = useState<Compilation["aspect"]>("9:16");
  const [presetId, setPresetId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // Gallery videos, including those still being imported: the compilation waits for them.
  const videos = (gallery ?? []).filter((p) => p.status !== "failed" && !p.sourceExpiredAt);
  const fresh = sources.filter((s) => s.kind !== "project");
  const full = sources.length >= MAX_SOURCES;
  const minSec = Math.min(10, maxSec);

  const add = (list: Source[]) => setSources((cur) => [...cur, ...list].slice(0, MAX_SOURCES));
  const toggle = (id: string) =>
    setSources((cur) => (cur.some((s) => s.kind === "project" && s.id === id) ? cur.filter((s) => !(s.kind === "project" && s.id === id)) : [...cur, { kind: "project" as const, id }].slice(0, MAX_SOURCES)));

  async function create() {
    setBusy("Membuat kompilasi…");
    try {
      const projectIds: string[] = [];
      for (const [i, s] of sources.entries()) {
        if (s.kind === "project") {
          projectIds.push(s.id);
          continue;
        }
        const step = `Video ${i + 1}/${sources.length}`;
        setBusy(`${step}: menambahkan…`);
        const id = await importVideo(wid, s.kind === "youtube" ? { url: s.url } : { file: s.file }, lang, false, (pct) => setBusy(`${step}: upload ${pct.toFixed(0)}%`));
        projectIds.push(id);
        // Keep the new Gallery video, so sending again after a later error does not import it twice.
        setSources((cur) => cur.map((x) => (x === s ? { kind: "project", id } : x)));
      }
      setBusy("Membuat kompilasi…");
      const res = await api<{ compilation: Compilation }>(`/api/workspaces/${wid}/compilations`, {
        method: "POST",
        json: { title, theme, projectIds, count, minSec, maxSec, aspect, presetId: presetId || null },
      });
      onCreated(res.compilation);
    } catch (err) {
      toast.error(err);
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title="Kompilasi baru" width="max-w-2xl">
      <div className="space-y-4">
        <Field label="Judul di layar">
          <Input value={title} maxLength={80} placeholder="5 Momen Lucu Lapor Pak" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Momen apa yang dicari">
          <Textarea rows={2} value={theme} maxLength={500} onChange={(e) => setTheme(e.target.value)} />
        </Field>
        <Field label="Video sumber" hint={`${sources.length} dipilih · maks ${MAX_SOURCES} · urutan = nomor`}>
          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Youtube className="absolute left-2.5 top-2 size-4 text-muted" />
                <Input
                  className="h-8 pl-8 text-xs"
                  value={url}
                  placeholder="Tempel link YouTube…"
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && url.trim() && !full && (add([{ kind: "youtube", url: url.trim() }]), setUrl(""))}
                />
              </div>
              <Button
                size="sm"
                disabled={!url.trim() || full}
                onClick={() => {
                  add([{ kind: "youtube", url: url.trim() }]);
                  setUrl("");
                }}
              >
                Tambah
              </Button>
              <Button size="sm" icon={<UploadCloud className="size-3.5" />} disabled={full} onClick={() => fileRef.current?.click()}>
                Upload
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="video/*"
                multiple
                hidden
                onChange={(e) => {
                  add([...(e.target.files ?? [])].map((file) => ({ kind: "file" as const, file })));
                  e.target.value = "";
                }}
              />
            </div>
            {fresh.length > 0 && (
              <div className="space-y-1 rounded-lg border border-line p-1">
                {fresh.map((s) => (
                  <div key={s.kind === "youtube" ? s.url : s.file.name + s.file.size} className="flex items-center gap-3 rounded-md p-1.5">
                    <Order n={sources.indexOf(s)} />
                    {s.kind === "youtube" ? <Youtube className="size-4 shrink-0 text-muted" /> : <UploadCloud className="size-4 shrink-0 text-muted" />}
                    <span className="min-w-0 flex-1 truncate text-sm">{s.kind === "youtube" ? s.url : s.file.name}</span>
                    <span className="text-xs text-muted">{s.kind === "file" ? `${(s.file.size / 1024 / 1024).toFixed(0)} MB` : "baru"}</span>
                    <button type="button" className="text-muted hover:text-fg" onClick={() => setSources((cur) => cur.filter((x) => x !== s))}>
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2 px-1.5 pb-1 pt-2">
                  <span className="text-xs text-muted">Bahasa audio video baru</span>
                  <Segmented value={lang} onChange={setLang} options={IMPORT_LANGUAGES} />
                </div>
              </div>
            )}
            <p className="text-xs text-muted">Atau pilih dari galeri:</p>
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-line p-1">
              {!gallery ? (
                <div className="flex justify-center py-6">
                  <Spinner />
                </div>
              ) : videos.length === 0 ? (
                <p className="p-3 text-xs text-muted">Galeri masih kosong. Tambahkan link YouTube atau upload di atas.</p>
              ) : (
                videos.map((p) => {
                  const order = sources.findIndex((s) => s.kind === "project" && s.id === p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggle(p.id)}
                      className={cn("flex w-full items-center gap-3 rounded-md p-1.5 text-left hover:bg-panel-2", order >= 0 && "bg-accent/10")}
                    >
                      <Order n={order} />
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {p.hasThumbnail && <img src={projectThumb(p.id)} alt="" className="h-9 w-16 shrink-0 rounded object-cover" />}
                      <span className="min-w-0 flex-1 truncate text-sm">{p.title}</span>
                      {p.status !== "ready" ? <Badge tone="warn">Diproses</Badge> : p.durationSec !== null && <span className="text-xs text-muted">{dur(p.durationSec)}</span>}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Slider label="Jumlah momen" value={count} min={2} max={10} step={1} onChange={setCount} format={(v) => `${v} momen`} />
          <Slider label="Panjang tiap momen" value={maxSec} min={10} max={60} step={1} onChange={setMaxSec} format={(v) => `≤ ${v} detik`} />
          <Field label="Format">
            <Segmented<Compilation["aspect"]>
              value={aspect}
              onChange={setAspect}
              options={[
                { value: "9:16", label: "9:16" },
                { value: "1:1", label: "1:1" },
                { value: "16:9", label: "16:9" },
              ]}
            />
          </Field>
          <Field label="Gaya clip momen">
            <Select value={presetId} onChange={setPresetId} options={[{ value: "", label: "Default workspace" }, ...(presets ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
          </Field>
        </div>
        <p className="text-xs text-muted">
          Video baru diimport seperti proyek biasa (kredit import berlaku) dan AI mulai mencari momen setelah semua videonya siap. Analisis AI memakai
          kredit seperti Saran AI (gratis dengan API key sendiri). Render tiap momen dan penggabungan ditagih terpisah.
        </p>
        <div className="flex items-center justify-end gap-2">
          {busy && <span className="mr-auto text-xs text-muted">{busy}</span>}
          <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>
            Batal
          </Button>
          <Button variant="ai" loading={Boolean(busy)} disabled={!title.trim() || theme.trim().length < 3 || !sources.length} onClick={create}>
            Cari momen
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** The play-order number of a chosen source (n = its index), or an empty box when it is not chosen (n < 0). */
function Order({ n }: { n: number }) {
  return (
    <span className={cn("flex size-5 shrink-0 items-center justify-center rounded border text-[10px]", n >= 0 ? "border-accent bg-accent text-white" : "border-line")}>
      {n >= 0 ? n + 1 : <Check className="size-3 opacity-0" />}
    </span>
  );
}
