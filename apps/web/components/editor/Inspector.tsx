"use client";

import { useEffect, useState, type ReactNode } from "react";
import { mutate as revalidate } from "swr";
import { AlertTriangle, Check, Crosshair, Download, Loader2, Minus, Plus, RotateCw, Scissors, Trash2 } from "lucide-react";
import { api, CAPTION_LANGUAGE_LABEL, mainTranscript, type Aspect, type CaptionLanguage, type Clip, type DesignPreset, type ProjectDetail } from "@/lib/api";
import { useAiCharged } from "@/lib/aiMode";
import { TRANSLATE_CREDITS } from "@/lib/credits";
import { applyPreset, CANVAS } from "@/lib/design";
import { usePresets } from "@/lib/presets";
import { bytes, dur, parseTc, tc } from "@/lib/time";
import { DesignEditor } from "../DesignEditor";
import { Badge, Button, cn, Field, Input, Progress, Segmented, Select, toast } from "../ui";
import { PublishTab } from "./PublishTab";
import { flushSave, useEditor } from "./store";

export type InspectorTab = "clip" | "layout" | "text" | "brand" | "opening" | "publish";
/** The tabs a page shows, in order, with their labels. */
export type InspectorTabs = { id: InspectorTab; label: string }[];
type DesignSection = Exclude<InspectorTab, "clip" | "publish">;
/** `server` is the clip as saved, `draft` the selected clip with the edits not saved yet. */
export type PanelProps = { data: ProjectDetail; server: Clip; draft: Clip; reload: () => void };

/** What each tab shows for the selected clip. */
const PANELS: Record<InspectorTab, (p: PanelProps) => ReactNode> = {
  clip: (p) => <ClipTab {...p} />,
  layout: (p) => <DesignTab {...p} only="layout" />,
  text: (p) => (
    <>
      <CaptionLanguageField {...p} />
      <DesignTab {...p} only="text" />
    </>
  ),
  brand: (p) => <DesignTab {...p} only="brand" />,
  opening: (p) => <DesignTab {...p} only="opening" />,
  publish: (p) => <PublishTab {...p} />,
};

/**
 * The selected clip's settings in `tabs` (each page picks its own), with the style presets and the render bar.
 * `empty` fills the panel while no clip is selected.
 */
export function Inspector({ data, reload, tabs, empty }: { data: ProjectDetail; reload: () => void; tabs: InspectorTabs; empty: ReactNode }) {
  const draft = useEditor((s) => s.draft);
  const server = data.clips.find((c) => c.id === draft?.id);

  return (
    <div className="flex h-full w-[360px] shrink-0 flex-col border-l border-line bg-panel">
      {draft && server ? <ClipPanels data={data} server={server} draft={draft} reload={reload} tabs={tabs} /> : empty}
    </div>
  );
}

function ClipPanels({ tabs, ...p }: PanelProps & { tabs: InspectorTabs }) {
  const saving = useEditor((s) => s.saving);
  const [tab, setTab] = useState<InspectorTab>(tabs[0].id);
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line px-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn("h-7 shrink-0 rounded-md px-2 text-xs font-medium transition", tab === t.id ? "bg-panel-3 text-fg" : "text-muted hover:text-fg")}
          >
            {t.label}
          </button>
        ))}
        <span className="ml-auto pr-1.5">{saving ? <Loader2 className="size-3 animate-spin text-muted" /> : <Check className="size-3 text-ok" />}</span>
      </div>
      <PresetBar wid={p.data.project.workspaceId} />
      {/* Keyed by clip: form state (e.g. the YouTube tags) starts over from the clip that is now selected. */}
      <div key={p.server.id} className="min-h-0 flex-1 overflow-y-auto">
        {PANELS[tab](p)}
      </div>
      <RenderBar server={p.server} reload={p.reload} />
    </>
  );
}

/**
 * Style presets, above every tab: restyle this clip with a preset (its own hook text stays), or save the clip's style
 * as a new preset or over an existing one.
 */
function PresetBar({ wid }: { wid: string }) {
  const { draft, updateDraft } = useEditor();
  const { presets, mutate } = usePresets(wid);
  const [pickedId, setPickedId] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const picked = presets?.find((p) => p.id === pickedId) ?? presets?.[0];
  if (!draft || !presets) return null;

  const save = async (over: DesignPreset | null) => {
    try {
      const res = over
        ? await api<{ preset: DesignPreset }>(`/api/presets/${over.id}`, { method: "PATCH", json: { design: draft.design } })
        : await api<{ preset: DesignPreset }>(`/api/workspaces/${wid}/presets`, { method: "POST", json: { name, design: draft.design } });
      await mutate();
      setPickedId(res.preset.id);
      setName(null);
      toast.ok(`Gaya clip disimpan ke preset "${res.preset.name}"`);
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="shrink-0 space-y-2 border-b border-line bg-panel-2/50 px-3 py-2">
      <div className="flex items-center gap-1.5">
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted">Preset</span>
        {presets.length ? (
          <Select className="h-7 min-w-0 flex-1" value={picked?.id ?? ""} onChange={setPickedId} options={presets.map((p) => ({ value: p.id, label: p.name }))} />
        ) : (
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted">Belum ada preset</span>
        )}
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          disabled={!picked}
          title="Ganti gaya clip ini (layout, caption, watermark, opening) dengan preset; teks hook clip tetap"
          onClick={() => {
            if (!picked) return;
            updateDraft({ design: applyPreset(picked.design, draft.design) });
            toast.ok(`Preset "${picked.name}" diterapkan`);
          }}
        >
          Terapkan
        </Button>
        <Button size="sm" variant={name === null ? "outline" : "ghost"} className="h-7" onClick={() => setName(name === null ? "" : null)}>
          {name === null ? "Simpan…" : "Batal"}
        </Button>
      </div>
      {name !== null && (
        <form
          className="space-y-1.5"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            await save(null);
            setSaving(false);
          }}
        >
          <div className="flex gap-1.5">
            <Input autoFocus className="h-7 min-w-0 flex-1 text-xs" value={name} maxLength={60} placeholder="Nama preset baru, mis. Podcast merah" onChange={(e) => setName(e.target.value)} />
            <Button size="sm" variant="primary" className="h-7" type="submit" disabled={!name.trim()} loading={saving}>
              Simpan baru
            </Button>
          </div>
          {picked && (
            <button type="button" className="text-[11px] text-muted underline-offset-2 hover:text-fg hover:underline" onClick={() => save(picked)}>
              atau timpa preset &quot;{picked.name}&quot; dengan gaya clip ini
            </button>
          )}
        </form>
      )}
    </div>
  );
}

function CaptionLanguageField({ data, server, reload }: PanelProps) {
  const wid = data.project.workspaceId;
  const charged = useAiCharged(wid);
  const [busy, setBusy] = useState(false);
  const source = mainTranscript(data)?.language;
  const current = server.captionLang ?? source;

  async function choose(to: CaptionLanguage) {
    if (to === current) return;
    setBusy(true);
    try {
      const res = await api<{ credits: number }>(`/api/clips/${server.id}/translate-captions`, {
        method: "POST",
        json: { to: to === source ? null : to },
      });
      reload();
      if (res.credits) revalidate(`/api/workspaces/${wid}/billing`);
      toast.ok(to === source ? "Caption kembali ke bahasa asli" : `Caption diterjemahkan${res.credits ? ` · ${res.credits} kredit` : ""}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 border-b border-line p-4">
      <Field label="Bahasa caption" hint={busy ? <Loader2 className="size-3 animate-spin" /> : charged ? `terjemah · ${TRANSLATE_CREDITS} kredit` : "terjemah AI"}>
        <Segmented
          value={current as CaptionLanguage}
          onChange={(to) => !busy && choose(to)}
          options={(Object.keys(CAPTION_LANGUAGE_LABEL) as CaptionLanguage[]).map((value) => ({
            value,
            label: `${CAPTION_LANGUAGE_LABEL[value]}${value === source ? " (asli)" : ""}`,
          }))}
        />
      </Field>
      <p className="text-[11px] text-muted">Timing caption tetap sama. Terjemahan direset jika rentang clip diubah.</p>
    </div>
  );
}

function DesignTab({ data, draft, only }: PanelProps & { only: DesignSection }) {
  const updateDraft = useEditor((s) => s.updateDraft);
  const [cw, ch] = CANVAS[draft.aspect] ?? [data.project.width ?? 16, data.project.height ?? 9];
  return (
    <DesignEditor
      wid={data.project.workspaceId}
      design={draft.design}
      onChange={(design) => updateDraft({ design })}
      srcAspect={(data.project.width ?? 16) / (data.project.height ?? 9)}
      canvasAspect={cw / ch}
      hookPlaceholder={draft.hook ?? undefined}
      titlePlaceholder={draft.title}
      only={[only]}
    />
  );
}

function TimeField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(tc(value));
  const currentTime = useEditor((s) => s.currentTime);
  useEffect(() => setText(tc(value)), [value]);
  const commit = () => {
    const v = parseTc(text);
    if (v === null) setText(tc(value));
    else onChange(Math.round(v * 10) / 10);
  };
  return (
    <Field label={label}>
      <div className="flex items-center gap-1">
        <button className="flex size-8 items-center justify-center rounded-lg bg-panel-3 text-muted hover:text-fg" onClick={() => onChange(Math.max(0, Math.round((value - 0.5) * 10) / 10))}>
          <Minus className="size-3" />
        </button>
        <Input className="tc h-8 text-center text-xs" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
        <button className="flex size-8 items-center justify-center rounded-lg bg-panel-3 text-muted hover:text-fg" onClick={() => onChange(Math.round((value + 0.5) * 10) / 10)}>
          <Plus className="size-3" />
        </button>
        <button className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-panel-3 text-muted hover:text-fg" title="Pakai posisi playhead" onClick={() => onChange(Math.round(currentTime * 10) / 10)}>
          <Crosshair className="size-3.5" />
        </button>
      </div>
    </Field>
  );
}

/** Where the clip sits in its source video and in what format; its post text is in the Publish tab, its hook in Opening. */
function ClipTab({ data, server, draft, reload }: PanelProps) {
  const { updateDraft, select } = useEditor();
  const length = draft.endSec - draft.startSec;
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <Badge tone={draft.origin === "ai" ? "ai" : "neutral"}>{draft.origin === "ai" ? "Saran AI" : "Manual"}</Badge>
        {server.score ? <Badge tone="ai">Skor {server.score}</Badge> : null}
        <span className="tc ml-auto text-xs text-muted">{dur(length)}</span>
      </div>
      {length > 60 && <p className="rounded-lg bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">Lebih dari 60 detik: YouTube Shorts maks 3 menit, TikTok OK, Reels maks 90 detik.</p>}
      <div className="grid gap-3">
        <TimeField label="Mulai" value={draft.startSec} onChange={(startSec) => startSec < draft.endSec - 1 && updateDraft({ startSec })} />
        <TimeField label="Selesai" value={draft.endSec} onChange={(endSec) => endSec > draft.startSec + 1 && updateDraft({ endSec: Math.min(endSec, data.project.durationSec ?? endSec) })} />
      </div>
      <Field label="Format">
        <Segmented
          value={draft.aspect}
          onChange={(aspect: Aspect) => updateDraft({ aspect })}
          options={[
            { value: "9:16", label: "9:16 Shorts" },
            { value: "1:1", label: "1:1" },
            { value: "16:9", label: "16:9" },
          ]}
        />
      </Field>
      {server.reason && (
        <div className="rounded-xl bg-ai-soft p-3 text-xs leading-relaxed">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ai">Alasan AI</p>
          {server.reason}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 border-t border-line pt-4">
        <Button
          size="sm"
          variant="danger"
          className="ml-auto"
          icon={<Trash2 className="size-3" />}
          onClick={async () => {
            if (!confirm("Hapus clip ini?")) return;
            await api(`/api/clips/${draft.id}`, { method: "DELETE" }).catch(toast.error);
            select(null);
            reload();
          }}
        >
          Hapus
        </Button>
      </div>
      {server.status === "rendered" && (
        <div className="space-y-2 border-t border-line pt-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Hasil render</p>
          {server.fileExpiredAt ? (
            <p className="rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">
              File hasil render sudah dihapus karena melewati masa simpan plan. Render ulang untuk membuatnya lagi.
            </p>
          ) : (
            <video key={server.renderedAt} src={`/api/clips/${server.id}/video?v=${server.renderedAt}`} controls className="mx-auto max-h-80 rounded-lg bg-black" />
          )}
          <p className="tc text-center text-[11px] text-muted">{bytes(server.outputBytes)} · H.264 / AAC · 30fps</p>
        </div>
      )}
    </div>
  );
}

function RenderBar({ server, reload }: { server: Clip; reload: () => void }) {
  const draft = useEditor((s) => s.draft);
  const stale = server.status === "approved" && server.renderedAt;
  async function render() {
    try {
      await flushSave();
      if (server.status === "suggested") await api(`/api/clips/${server.id}/approve`, { method: "POST", json: { render: true } });
      else await api(`/api/clips/${server.id}/render`, { method: "POST" });
      reload();
    } catch (e) {
      toast.error(e);
    }
  }
  return (
    <div className="shrink-0 space-y-2 border-t border-line p-3">
      {server.status === "rendering" && (
        <div className="space-y-1">
          <Progress value={server.progress} />
          <p className="tc text-[11px] text-muted">Merender… {server.progress}%</p>
        </div>
      )}
      {server.status === "failed" && (
        <p className="flex gap-1.5 rounded-lg bg-bad/10 p-2 text-[11px] text-bad">
          <AlertTriangle className="mt-px size-3 shrink-0" />
          <span className="line-clamp-3">{server.error}</span>
        </p>
      )}
      {stale && <p className="text-[11px] text-warn">Clip diubah setelah render — render ulang untuk menerapkan perubahan.</p>}
      <div className="flex gap-2">
        <Button variant="primary" className="flex-1" icon={server.status === "rendered" ? <RotateCw className="size-3.5" /> : <Scissors className="size-3.5" />} loading={server.status === "rendering"} onClick={render} disabled={!draft}>
          {server.status === "rendered" ? "Render ulang" : server.status === "suggested" ? "Setujui & potong" : "Potong & render"}
        </Button>
        {server.status === "rendered" && (
          <a href={`/api/clips/${server.id}/video?download=1`}>
            <Button variant="outline" icon={<Download className="size-3.5" />}>
              MP4
            </Button>
          </a>
        )}
      </div>
    </div>
  );
}
