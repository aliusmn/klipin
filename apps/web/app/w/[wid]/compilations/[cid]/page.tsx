"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { ArrowDown, ArrowUp, Combine, Film, Play, Plus, RotateCw, Sparkles, Trash2, X } from "lucide-react";
import { api, fetcher, type Compilation, type CompilationItem, type Project, type ProjectDetail } from "@/lib/api";
import { credits } from "@/lib/credits";
import { tc } from "@/lib/time";
import type { TextLook } from "@/lib/design";
import { COMPILATION_STATUS, momentLabel, OverlayPreview } from "@/components/compilation";
import { Section, TextLookFields } from "@/components/DesignEditor";
import { Crumbs, Shell } from "@/components/Shell";
import { SourceCreditToggle } from "@/components/SourceCreditToggle";
import { RangePreview } from "@/components/RangePreview";
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Progress, Select, Spinner, toast } from "@/components/ui";

/** A source video, with its import progress while the compilation waits for it. */
type Source = Pick<Project, "id" | "title" | "status" | "stage" | "progress">;

type Detail = {
  compilation: Compilation;
  items: CompilationItem[];
  sources: Source[];
  /** The joined video's clip; null until the first assembly. */
  resultClip: { id: string; creditSource: boolean } | null;
  sourceCredit: string | null;
  credits: { render: number; assemble: number };
};

const playable = (i: CompilationItem) => i.status === "rendered" && !i.fileExpiredAt;

export default function CompilationPage() {
  const { wid, cid } = useParams<{ wid: string; cid: string }>();
  const router = useRouter();
  const key = `/api/compilations/${cid}`;
  const { data, mutate } = useSWR<Detail>(key, fetcher, {
    refreshInterval: (d) =>
      d && (["waiting", "analyzing", "assembling"].includes(d.compilation.status) || d.items.some((i) => i.status === "rendering")) ? 3000 : 0,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    try {
      await fn();
      await mutate();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <Shell wid={wid} title={<Crumbs wid={wid} items={[{ label: "Kompilasi" }]} />}>
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </Shell>
    );
  }

  const { compilation: c, items, sources } = data;
  const status = COMPILATION_STATUS[c.status];
  const editable = c.status === "draft";
  const toRender = items.filter((i) => !playable(i) && i.status !== "rendering").length;
  const canAssemble = editable && items.length > 0 && items.every(playable);
  const sourceTitle = (projectId: string) => sources.find((s) => s.id === projectId)?.title ?? "Video lain";

  return (
    <Shell
      wid={wid}
      title={<Crumbs wid={wid} items={[{ label: c.title }]} />}
      actions={
        <Button
          variant="danger"
          icon={<Trash2 className="size-4" />}
          loading={busy === "delete"}
          onClick={() =>
            confirm("Hapus kompilasi ini beserta momen dan video gabungannya? Video sumbernya tetap ada di Galeri.") &&
            act("delete", async () => {
              await api(key, { method: "DELETE" });
              router.push(`/w/${wid}`);
            })
          }
        >
          Hapus
        </Button>
      }
    >
      <div className="mx-auto grid max-w-6xl gap-6 p-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-muted">{c.theme}</p>
              <p className="text-xs text-muted">dari {sources.map((s) => s.title).join(", ")}</p>
            </div>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          {c.error && <p className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{c.error}</p>}

          {c.status === "waiting" ? (
            <div className="space-y-3 rounded-xl border border-line bg-panel p-4">
              <p className="text-sm text-muted">AI mulai mencari momen otomatis setelah semua video selesai diimport dan ditranskrip.</p>
              {sources.map((s) => (
                <div key={s.id} className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate text-sm">{s.title}</span>
                  {s.status === "ready" ? (
                    <Badge tone="ok">Siap</Badge>
                  ) : (
                    <div className="w-44 space-y-1">
                      <Progress value={s.progress} tone={s.status === "transcribing" ? "ai" : "accent"} />
                      <p className="truncate text-[11px] text-muted">{s.stage ?? "Menunggu antrean…"}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : c.status === "analyzing" ? (
            <div className="flex flex-col items-center gap-3 py-16 text-sm text-muted">
              <Spinner />
              AI sedang membaca transkrip dan memilih momen…
            </div>
          ) : c.status === "failed" ? (
            <Empty
              icon={<Sparkles className="size-5" />}
              title="Momen belum bisa dipilih"
              action={
                <Button variant="ai" icon={<RotateCw className="size-4" />} loading={busy === "analyze"} onClick={() => act("analyze", () => api(`${key}/analyze`, { method: "POST" }))}>
                  Analisis ulang
                </Button>
              }
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel px-4 py-3">
                <p className="text-sm">
                  {items.length} momen
                  <span className="text-muted"> · render semua momen, lalu gabung jadi satu video.</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {c.projectId && (
                    <Link href={`/w/${wid}/p/${c.projectId}`}>
                      <Button icon={<Film className="size-4" />}>Buka hasil</Button>
                    </Link>
                  )}
                  <Button
                    icon={<Play className="size-4" />}
                    disabled={!editable || toRender === 0}
                    loading={busy === "render"}
                    onClick={() =>
                      act("render", async () => {
                        const res = await api<{ note: string | null }>(`${key}/render`, { method: "POST" });
                        if (res.note) toast.info(res.note);
                      })
                    }
                  >
                    Render {toRender} momen · {credits(data.credits.render)}
                  </Button>
                  <Button
                    variant="primary"
                    icon={<Combine className="size-4" />}
                    disabled={!canAssemble}
                    loading={busy === "assemble" || c.status === "assembling"}
                    onClick={() => act("assemble", () => api(`${key}/assemble`, { method: "POST" }))}
                  >
                    {c.assembledAt ? "Gabung ulang" : "Gabung jadi video"} · {credits(data.credits.assemble)}
                  </Button>
                </div>
              </div>

              {data.resultClip && (
                <SourceCreditToggle clipId={data.resultClip.id} enabled={data.resultClip.creditSource} credit={data.sourceCredit} onChanged={() => mutate()} />
              )}

              <div className="space-y-2">
                {items.map((item, i) => (
                  <MomentRow
                    key={`${item.id}:${item.label}`}
                    studioHref={`/w/${wid}/p/${item.projectId}?compilation=${c.id}&clip=${item.clipId}`}
                    item={item}
                    index={i}
                    last={i === items.length - 1}
                    source={sourceTitle(item.projectId)}
                    editable={editable}
                    onChanged={() => mutate()}
                  />
                ))}
                {editable && (
                  <Button variant="outline" className="w-full" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
                    Tambah momen dari clip
                  </Button>
                )}
              </div>
            </>
          )}
        </div>

        <LookPanel key={`${c.title}:${JSON.stringify(c.look)}`} compilation={c} sampleLabel={items[0]?.label ?? "Momen pertama"} onSaved={() => mutate()} />
      </div>

      {adding && <AddMomentModal compilation={c} sources={sources} onClose={() => setAdding(false)} onAdded={() => mutate()} />}
    </Shell>
  );
}

function MomentRow({
  studioHref,
  item,
  index,
  last,
  source,
  editable,
  onChanged,
}: {
  /** The source video's studio, showing this compilation's moments. */
  studioHref: string;
  item: CompilationItem;
  index: number;
  last: boolean;
  source: string;
  editable: boolean;
  onChanged: () => void;
}) {
  const [label, setLabel] = useState(item.label);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      onChanged();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  }

  const saveLabel = () => label.trim() && label !== item.label && act(() => api(`/api/compilation-items/${item.id}`, { method: "PATCH", json: { label } }));

  return (
    <div className="rounded-xl border border-line bg-panel p-3">
      <div className="flex items-center gap-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-panel-3 text-xs font-semibold">{index + 1}</span>
        <div className="min-w-0 flex-1 space-y-1">
          <Input value={label} maxLength={60} disabled={!editable} className="h-8 text-sm" onChange={(e) => setLabel(e.target.value)} onBlur={saveLabel} />
          <p className="truncate text-xs text-muted">
            <Link href={studioHref} className="hover:text-fg hover:underline" title="Rapikan momen di studio">
              {source}
            </Link>{" "}
            · {tc(item.startSec, false)}–{tc(item.endSec, false)}
          </p>
        </div>
        <MomentStatus item={item} />
        <IconButton title={playable(item) ? "Putar" : "Pratinjau potongan (belum dirender)"} onClick={() => setPlaying((v) => !v)}>
          {playing ? <X className="size-3.5" /> : <Play className="size-3.5" />}
        </IconButton>
        {editable && (
          <div className="flex">
            <IconButton title="Naikkan" disabled={index === 0 || busy} onClick={() => act(() => api(`/api/compilation-items/${item.id}/move`, { method: "POST", json: { direction: "up" } }))}>
              <ArrowUp className="size-3.5" />
            </IconButton>
            <IconButton title="Turunkan" disabled={last || busy} onClick={() => act(() => api(`/api/compilation-items/${item.id}/move`, { method: "POST", json: { direction: "down" } }))}>
              <ArrowDown className="size-3.5" />
            </IconButton>
            <IconButton
              title="Keluarkan dari kompilasi"
              disabled={busy}
              onClick={() => confirm(`Keluarkan momen ${index + 1}? Clip momennya ikut terhapus.`) && act(() => api(`/api/compilation-items/${item.id}`, { method: "DELETE" }))}
            >
              <Trash2 className="size-3.5" />
            </IconButton>
          </div>
        )}
      </div>
      {item.status === "rendering" && <Progress value={item.progress} className="mt-2" />}
      {item.error && <p className="mt-2 text-xs text-bad">{item.error}</p>}
      {playing &&
        (playable(item) ? (
          <video src={`/api/clips/${item.clipId}/video`} controls autoPlay playsInline className="mt-3 max-h-96 w-full rounded-lg bg-black" />
        ) : (
          <RangePreview projectId={item.projectId} startSec={item.startSec} endSec={item.endSec} />
        ))}
    </div>
  );
}

function MomentStatus({ item }: { item: CompilationItem }) {
  if (playable(item)) return <Badge tone="ok">Siap</Badge>;
  if (item.status === "rendering") return <Badge tone="warn">Render {item.progress}%</Badge>;
  if (item.status === "failed") return <Badge tone="bad">Gagal</Badge>;
  return <Badge>Belum dirender</Badge>;
}

function LookPanel({ compilation: c, sampleLabel, onSaved }: { compilation: Compilation; sampleLabel: string; onSaved: () => void }) {
  const [title, setTitle] = useState(c.title);
  const [look, setLook] = useState<TextLook>(c.look);
  const [busy, setBusy] = useState(false);
  const dirty = title !== c.title || JSON.stringify(look) !== JSON.stringify(c.look);

  async function save() {
    setBusy(true);
    try {
      await api(`/api/compilations/${c.id}`, { method: "PATCH", json: { title, look } });
      onSaved();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-line bg-panel p-4 lg:sticky lg:top-4 lg:self-start">
      <div className="flex justify-center">
        <OverlayPreview aspect={c.aspect} look={look} title={title} label={momentLabel(0, sampleLabel)} width={c.aspect === "16:9" ? 288 : 200} />
      </div>
      <Field label="Judul di layar">
        <Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Section title="Gaya teks">
        <TextLookFields look={look} onChange={setLook} />
      </Section>
      {dirty && (
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTitle(c.title);
              setLook(c.look);
            }}
          >
            Batal
          </Button>
          <Button size="sm" variant="primary" loading={busy} disabled={!title.trim()} onClick={save}>
            Simpan
          </Button>
        </div>
      )}
      <p className="text-xs text-muted">Judul dan nomor momen digambar saat digabung; mengubahnya cukup gabung ulang, tanpa render ulang momen.</p>
    </div>
  );
}

function AddMomentModal({
  compilation: c,
  sources,
  onClose,
  onAdded,
}: {
  compilation: Compilation;
  sources: Source[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [projectId, setProjectId] = useState(sources[0]?.id ?? "");
  const { data } = useSWR<ProjectDetail>(projectId ? `/api/projects/${projectId}` : null, fetcher);
  const [busy, setBusy] = useState<string | null>(null);
  const clips = (data?.clips ?? []).filter((x) => x.status !== "rejected");

  async function add(clipId: string, label: string) {
    setBusy(clipId);
    try {
      await api(`/api/compilations/${c.id}/items`, { method: "POST", json: { clipId, label: label.slice(0, 60) } });
      onAdded();
      onClose();
    } catch (err) {
      toast.error(err);
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={onClose} title="Tambah momen dari clip">
      <div className="space-y-3">
        <Field label="Video">
          <Select value={projectId} onChange={setProjectId} options={sources.map((s) => ({ value: s.id, label: s.title }))} />
        </Field>
        <div className="max-h-80 space-y-1 overflow-y-auto">
          {!data ? (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          ) : clips.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">Video ini belum punya clip. Buat clip di studionya dulu.</p>
          ) : (
            clips.map((clip) => (
              <div key={clip.id} className="flex items-center gap-3 rounded-lg border border-line p-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{clip.title}</p>
                  <p className="text-xs text-muted">
                    {tc(clip.startSec, false)}–{tc(clip.endSec, false)}
                  </p>
                </div>
                <Button size="sm" loading={busy === clip.id} disabled={Boolean(busy)} onClick={() => add(clip.id, clip.title)}>
                  Tambah
                </Button>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
