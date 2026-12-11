"use client";

import { useEffect, useState } from "react";
import useSWR, { mutate as revalidate } from "swr";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Clipboard,
  Crosshair,
  Download,
  ExternalLink,
  Loader2,
  Minus,
  Plus,
  RotateCw,
  Scissors,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { PlatformIcon } from "../icons";
import {
  api,
  CAPTION_LANGUAGE_LABEL,
  fetcher,
  mainTranscript,
  PLATFORM_LABEL,
  PLATFORM_NAME,
  PLATFORMS,
  privacyOptions,
  type Aspect,
  type CaptionLanguage,
  type Clip,
  type Integrations,
  type Platform,
  type Privacy,
  type DesignPreset,
  type ProjectDetail,
  type Schedule,
  type WorkspaceDetail,
} from "@/lib/api";
import { PUBLISH_META_CREDITS, TRANSLATE_CREDITS } from "@/lib/credits";
import { StatsLine } from "../StatsLine";
import { applyPreset, CANVAS } from "@/lib/design";
import { usePresets } from "@/lib/presets";
import { bytes, dur, fmtDateTime, parseTc, tc } from "@/lib/time";
import { DesignEditor } from "../DesignEditor";
import { Badge, Button, cn, Empty, Field, Input, Progress, Segmented, Select, Textarea, toast } from "../ui";
import { SourceCreditToggle } from "../SourceCreditToggle";
import { flushSave, useEditor } from "./store";

type Tab = "clip" | "layout" | "text" | "brand" | "opening" | "publish";

export function Inspector({ data, reload }: { data: ProjectDetail; reload: () => void }) {
  const draft = useEditor((s) => s.draft);
  const saving = useEditor((s) => s.saving);
  const [tab, setTab] = useState<Tab>("clip");
  const server = data.clips.find((c) => c.id === draft?.id);
  const wid = data.project.workspaceId;

  if (!draft || !server) {
    return (
      <div className="flex h-full w-[360px] shrink-0 flex-col border-l border-line bg-panel">
        <div className="flex h-10 items-center border-b border-line px-4 text-xs font-semibold">Inspector</div>
        <Empty
          icon={<Scissors className="size-5" />}
          title="Pilih atau buat clip"
          desc="Klik saran AI, klik blok di timeline, atau tarik di waveform untuk memilih rentang manual."
        />
        <div className="mt-auto space-y-1 border-t border-line p-4 text-[11px] text-muted">
          <p className="font-semibold uppercase tracking-wider">Pintasan</p>
          <p><kbd className="tc">Spasi</kbd> play/pause · <kbd className="tc">J/L</kbd> −/+5 dtk · <kbd className="tc">←/→</kbd> 1 frame</p>
          <p><kbd className="tc">I</kbd>/<kbd className="tc">O</kbd> set in/out · <kbd className="tc">Esc</kbd> batal pilih</p>
        </div>
      </div>
    );
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "clip", label: "Clip" },
    { id: "layout", label: "Layout" },
    { id: "text", label: "Teks" },
    { id: "brand", label: "Watermark" },
    { id: "opening", label: "Opening" },
    { id: "publish", label: "Publish" },
  ];

  return (
    <div className="flex h-full w-[360px] shrink-0 flex-col border-l border-line bg-panel">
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
      <PresetBar wid={wid} />
      {/* Keyed by clip: form state (e.g. the post title and caption) starts over from the clip that is now selected. */}
      <div key={server.id} className="min-h-0 flex-1 overflow-y-auto">
        {tab === "clip" && <ClipTab data={data} server={server} reload={reload} />}
        {tab === "text" && <CaptionLanguageField data={data} server={server} reload={reload} />}
        {(tab === "layout" || tab === "text" || tab === "brand" || tab === "opening") && (
          <DesignTab data={data} only={tab} />
        )}
        {tab === "publish" && <PublishTab data={data} server={server} reload={reload} wid={wid} />}
      </div>
      <RenderBar server={server} reload={reload} />
    </div>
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

/** Whether AI actions cost credits in this workspace: billing is on and the workspace is not on its own key. */
function useAiCharged(wid: string) {
  const { data } = useSWR<WorkspaceDetail>(`/api/workspaces/${wid}`, fetcher);
  return !!data && data.ai.billing && !(data.workspace.aiMode === "byok" && data.ai.byokAllowed);
}

function CaptionLanguageField({ data, server, reload }: { data: ProjectDetail; server: Clip; reload: () => void }) {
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

function DesignTab({ data, only }: { data: ProjectDetail; only: "layout" | "text" | "brand" | "opening" }) {
  const { draft, updateDraft } = useEditor();
  if (!draft) return null;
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

function ClipTab({ data, server, reload }: { data: ProjectDetail; server: Clip; reload: () => void }) {
  const { draft, updateDraft, select } = useEditor();
  if (!draft) return null;
  const length = draft.endSec - draft.startSec;
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <Badge tone={draft.origin === "ai" ? "ai" : "neutral"}>{draft.origin === "ai" ? "Saran AI" : "Manual"}</Badge>
        {server.score ? <Badge tone="ai">Skor {server.score}</Badge> : null}
        <span className="tc ml-auto text-xs text-muted">{dur(length)}</span>
      </div>
      {length > 60 && <p className="rounded-lg bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">Lebih dari 60 detik: YouTube Shorts maks 3 menit, TikTok OK, Reels maks 90 detik.</p>}
      <Field label="Judul">
        <Input className="h-8 text-sm" value={draft.title} onChange={(e) => updateDraft({ title: e.target.value })} />
      </Field>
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
      <Field label="Hook pembuka">
        <Input className="h-8 text-xs" value={draft.hook ?? ""} onChange={(e) => updateDraft({ hook: e.target.value })} placeholder="Kalimat pembuka yang bikin berhenti scroll" />
      </Field>
      <Field label="Caption posting">
        <Textarea rows={3} className="text-xs" value={draft.caption ?? ""} onChange={(e) => updateDraft({ caption: e.target.value })} />
      </Field>
      <Field label="Hashtag" hint="pisahkan dengan spasi">
        <Input
          className="h-8 text-xs"
          defaultValue={draft.hashtags.map((h) => `#${h}`).join(" ")}
          key={draft.id}
          onBlur={(e) => updateDraft({ hashtags: e.target.value.split(/[\s,]+/).map((h) => h.replace(/^#/, "")).filter(Boolean) })}
        />
      </Field>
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

// ───────────────────────────── Publish

/** Same counting as the API's fitYouTubeTags: commas count, tags with spaces count as quoted (+2). */
function youtubeTagChars(tags: string[]) {
  return tags.reduce((n, t, i) => n + t.length + (t.includes(" ") ? 2 : 0) + (i ? 1 : 0), 0);
}

function FieldCount({ label, n, max, hint }: { label: string; n: number; max: number; hint?: string }) {
  return (
    <span className="flex w-full items-center justify-between gap-2">
      <span>{label}</span>
      <span className={cn("tc text-[10px] font-normal", n > max ? "text-bad" : "text-muted")}>
        {hint ? `${hint} · ` : ""}
        {n}/{max}
      </span>
    </span>
  );
}

function PublishTab({ data, server, reload, wid }: { data: ProjectDetail; server: Clip; reload: () => void; wid: string }) {
  const { data: integ } = useSWR<Integrations>(`/api/workspaces/${wid}/integrations`, fetcher);
  const { data: sched } = useSWR<{ schedules: Schedule[] }>(`/api/workspaces/${wid}/schedules`, fetcher);
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState(server.title);
  const [desc, setDesc] = useState([server.caption ?? "", server.hashtags.map((h) => `#${h}`).join(" ")].filter(Boolean).join("\n\n"));
  const [tags, setTags] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const charged = useAiCharged(wid);
  const [privacy, setPrivacy] = useState<Privacy>("public");
  const [mode, setMode] = useState<"now" | "at" | "queue">("now");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [manualPlatform, setManualPlatform] = useState<Platform>("tiktok");
  const [manualUrl, setManualUrl] = useState("");
  const pubs = data.publications.filter((p) => p.clipId === server.id);
  /** Accounts this clip already went to or is waiting to go to (the API refuses those without allowRepost). */
  const postedTo = new Map(pubs.filter((p) => p.socialAccountId && p.status !== "failed").map((p) => [p.socialAccountId!, p.status]));
  const [repostOk, setRepostOk] = useState(false);
  const accounts = integ?.accounts ?? [];
  const rendered = server.status === "rendered" && !server.fileExpiredAt;
  const schedulesFor = (sched?.schedules ?? []).filter((s) => selected.includes(s.socialAccountId) && s.enabled && s.times.length);
  const selectedPlatforms = [...new Set(accounts.filter((a) => selected.includes(a.id)).map((a) => a.platform))];
  const toYouTube = selectedPlatforms.includes("youtube");
  /** TikTok and Instagram have no title field: title + description go out as one caption. */
  const captionPlatforms = selectedPlatforms.filter((p) => p === "tiktok" || p === "instagram");
  const privacyChoices = privacyOptions(selectedPlatforms);
  const effectivePrivacy = privacyChoices.some((o) => o.value === privacy) ? privacy : "public";
  const tagList = tags.split(",").map((t) => t.trim()).filter(Boolean);
  const youtubeTitle = /#shorts/i.test(title) || title.trim().length >= 90 ? title.trim() : `${title.trim()} #Shorts`;
  /** Added to the description when the post goes out (see postDescription in the API). */
  const credit = server.creditSource ? data.sourceCredit : null;
  const fullDesc = [desc, credit].filter(Boolean).join("\n\n");
  const caption = [title, fullDesc].filter(Boolean).join("\n\n");

  const reposts = accounts.filter((a) => selected.includes(a.id) && postedTo.has(a.id));

  async function suggestMeta() {
    setAiBusy(true);
    try {
      const res = await api<{ meta: { title: string; description: string; hashtags: string[]; tags: string[] }; credits: number }>(
        `/api/clips/${server.id}/publish-suggest`,
        { method: "POST", json: { platforms: selectedPlatforms } },
      );
      setTitle(res.meta.title);
      setDesc([res.meta.description, res.meta.hashtags.map((h) => `#${h}`).join(" ")].filter(Boolean).join("\n\n"));
      setTags(res.meta.tags.join(", "));
      if (res.credits) revalidate(`/api/workspaces/${wid}/billing`);
      toast.ok(res.credits ? `Saran AI terisi · ${res.credits} kredit` : "Saran AI terisi");
    } catch (e) {
      toast.error(e);
    } finally {
      setAiBusy(false);
    }
  }

  async function publish() {
    setBusy(true);
    try {
      if (mode === "queue") {
        if (!schedulesFor.length) throw new Error("Akun terpilih belum punya jadwal posting. Atur di menu Jadwal Posting.");
        await api(`/api/clips/${server.id}/queue`, {
          method: "POST",
          json: { scheduleIds: schedulesFor.map((s) => s.id), title, description: desc, tags: tagList, allowRepost: repostOk },
        });
        toast.ok("Clip masuk antrean jadwal");
      } else {
        await api(`/api/clips/${server.id}/publish`, {
          method: "POST",
          json: {
            targets: selected.map((accountId) => ({ accountId, title, description: desc, tags: tagList, privacy: effectivePrivacy })),
            scheduledAt: mode === "at" && at ? new Date(at).toISOString() : undefined,
            allowRepost: repostOk,
          },
        });
        toast.ok(mode === "at" ? "Posting dijadwalkan" : "Upload dimulai");
      }
      setSelected([]);
      setRepostOk(false);
      reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      {!rendered && <p className="rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">Render clip terlebih dahulu untuk bisa mempublikasikan.</p>}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Detail postingan</p>
          <Button
            size="xs"
            variant="ai"
            icon={<Sparkles className="size-3" />}
            loading={aiBusy}
            onClick={suggestMeta}
            title="AI menulis judul, deskripsi, hashtag, dan tag YouTube dari isi clip ini"
          >
            Saran AI{charged ? ` · ${PUBLISH_META_CREDITS} kredit` : ""}
          </Button>
        </div>
        <Field label={<FieldCount label="Judul" n={toYouTube ? youtubeTitle.length : title.length} max={100} hint={toYouTube ? "termasuk #Shorts" : undefined} />}>
          <Input className="h-8 text-xs" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field
          label={
            <FieldCount
              label="Deskripsi / caption"
              n={captionPlatforms.length ? caption.length : fullDesc.length}
              max={captionPlatforms.length ? 2200 : 4900}
              hint={captionPlatforms.length ? `caption ${captionPlatforms.map((p) => PLATFORM_NAME[p]).join(" & ")} = judul + deskripsi` : undefined}
            />
          }
          hint="Hashtag (#) ditulis di sini: dibaca oleh semua platform (Instagram memakai maksimal 30)."
        >
          <Textarea rows={5} className="text-xs" value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <SourceCreditToggle clipId={server.id} enabled={server.creditSource} credit={data.sourceCredit} onChanged={reload} />
        {(toYouTube || tags) && (
          <Field
            label={<FieldCount label="Tag YouTube" n={youtubeTagChars(tagList)} max={500} />}
            hint="Kata kunci pencarian, pisahkan dengan koma. Hanya dikirim ke YouTube."
          >
            <Input className="h-8 text-xs" value={tags} placeholder="tips bisnis, podcast indonesia, …" onChange={(e) => setTags(e.target.value)} />
          </Field>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Auto-upload ke akun</p>
        {accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line p-3 text-xs text-muted">
            Belum ada akun terhubung.{" "}
            <Link className="text-accent underline-offset-2 hover:underline" href={`/w/${wid}/settings`}>
              Hubungkan {PLATFORMS.map((p) => PLATFORM_NAME[p]).join(" / ")}
            </Link>
          </div>
        ) : (
          accounts.map((a) => (
            <label key={a.id} className={cn("flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5", selected.includes(a.id) ? "border-accent bg-accent-soft" : "border-line hover:border-fg/20")}>
              <input
                type="checkbox"
                className="accent-[var(--accent)]"
                checked={selected.includes(a.id)}
                onChange={(e) => {
                  setSelected(e.target.checked ? [...selected, a.id] : selected.filter((x) => x !== a.id));
                  setRepostOk(false);
                }}
              />
              <PlatformIcon p={a.platform} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{a.displayName}</span>
                <span className="block text-[10px] text-muted">{PLATFORM_LABEL[a.platform]}</span>
              </span>
              {postedTo.has(a.id) && (
                <Badge tone={postedTo.get(a.id) === "published" ? "ok" : "accent"}>{postedTo.get(a.id) === "published" ? "Sudah diposting" : "Sudah dijadwalkan"}</Badge>
              )}
            </label>
          ))
        )}
      </div>

      {selected.length > 0 && (
        <>
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "now", label: "Sekarang" },
              { value: "at", label: "Pilih waktu" },
              { value: "queue", label: "Slot jadwal" },
            ]}
          />
          {mode === "at" && (
            <Field label="Waktu posting">
              <Input type="datetime-local" className="h-8 text-xs" value={at} onChange={(e) => setAt(e.target.value)} />
            </Field>
          )}
          {mode === "queue" ? (
            <div className="rounded-xl bg-panel-2 p-3 text-xs">
              {schedulesFor.length ? (
                schedulesFor.map((s) => (
                  <p key={s.id}>
                    {accounts.find((a) => a.id === s.socialAccountId)?.displayName}: slot kosong berikutnya dari jam {s.times.join(", ")}
                  </p>
                ))
              ) : (
                <p className="text-muted">
                  Akun terpilih belum punya jadwal.{" "}
                  <Link className="text-accent" href={`/w/${wid}/schedule`}>
                    Atur jadwal posting
                  </Link>
                </p>
              )}
              <p className="mt-1 text-muted">Judul, deskripsi & tag dari form di atas; privasi mengikuti pengaturan jadwal.</p>
            </div>
          ) : (
            <Field label="Privasi" hint={selectedPlatforms.includes("instagram") ? "Instagram Reels selalu publik." : undefined}>
              <Select value={effectivePrivacy} onChange={setPrivacy} options={privacyChoices} />
            </Field>
          )}
          {reposts.length > 0 && (
            <div className="space-y-2 rounded-xl border border-warn/40 bg-warn/10 p-3 text-xs text-warn">
              <p className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Clip ini sudah pernah diposting atau dijadwalkan ke <b>{reposts.map((a) => a.displayName).join(", ")}</b>. Mengunggah ulang video yang sama bisa
                  dianggap duplikat oleh platform dan menurunkan jangkauan.
                </span>
              </p>
              <label className="flex cursor-pointer items-center gap-2 text-fg">
                <input type="checkbox" className="accent-[var(--accent)]" checked={repostOk} onChange={(e) => setRepostOk(e.target.checked)} />
                Tetap upload ulang ke akun ini
              </label>
            </div>
          )}
          <Button
            variant="primary"
            className="w-full"
            icon={mode === "now" ? <Send className="size-3.5" /> : <CalendarClock className="size-3.5" />}
            loading={busy}
            disabled={!rendered || (mode === "at" && !at) || (reposts.length > 0 && !repostOk)}
            onClick={publish}
          >
            {mode === "now" ? `Upload ke ${selected.length} akun` : mode === "at" ? "Jadwalkan" : "Masukkan ke antrean"}
          </Button>
        </>
      )}

      <div className="space-y-2 border-t border-line pt-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Upload manual</p>
        <div className="flex gap-2">
          <a href={rendered ? `/api/clips/${server.id}/video?download=1` : undefined} className="flex-1">
            <Button size="sm" variant="outline" className="w-full" disabled={!rendered} icon={<Download className="size-3.5" />}>
              Download MP4
            </Button>
          </a>
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            icon={<Clipboard className="size-3.5" />}
            onClick={() => navigator.clipboard.writeText(caption).then(() => toast.ok("Caption disalin"))}
          >
            Salin caption
          </Button>
        </div>
        <div className="flex gap-1.5">
          <Select
            className="w-28 shrink-0"
            value={manualPlatform}
            onChange={setManualPlatform}
            options={PLATFORMS.map((p) => ({ value: p, label: PLATFORM_NAME[p] }))}
          />
          <Input className="h-8 text-xs" placeholder="Link postingan (opsional)" value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} />
        </div>
        <Button
          size="sm"
          variant="secondary"
          className="w-full"
          icon={<Upload className="size-3.5" />}
          onClick={async () => {
            try {
              await api(`/api/clips/${server.id}/manual-post`, { method: "POST", json: { platform: manualPlatform, url: manualUrl } });
              setManualUrl("");
              reload();
              toast.ok("Ditandai sudah diposting");
            } catch (e) {
              toast.error(e);
            }
          }}
        >
          Tandai sudah diposting manual
        </Button>
      </div>

      {pubs.length > 0 && (
        <div className="space-y-1.5 border-t border-line pt-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Riwayat</p>
          {pubs.map((p) => (
            <PubRow key={p.id} p={p} reload={reload} />
          ))}
        </div>
      )}
    </div>
  );
}

function PubRow({ p, reload }: { p: ProjectDetail["publications"][number]; reload: () => void }) {
  const tone = p.status === "published" ? "ok" : p.status === "failed" ? "bad" : p.status === "scheduled" ? "accent" : "warn";
  const label: Record<string, string> = { scheduled: "Terjadwal", queued: "Antre", uploading: "Upload", processing: "Proses", published: "Terposting", failed: "Gagal" };
  return (
    <div className="rounded-lg border border-line bg-panel-2 px-2.5 py-2 text-xs">
      <div className="flex items-center gap-2">
        <PlatformIcon p={p.platform} />
        <span className="min-w-0 flex-1 truncate">{p.accountName ?? `${PLATFORM_LABEL[p.platform]} (manual)`}</span>
        <Badge tone={tone}>{label[p.status]}</Badge>
        {p.url && (
          <a href={p.url} target="_blank" rel="noreferrer" className="text-muted hover:text-fg">
            <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      {p.scheduledAt && p.status === "scheduled" && <p className="tc mt-1 text-[10px] text-muted">{fmtDateTime(p.scheduledAt)}</p>}
      {p.stats && <StatsLine stats={p.stats} className="mt-1" />}
      {p.error && p.status === "failed" && <p className="mt-1 line-clamp-2 text-[10px] text-bad">{p.error}</p>}
      {(p.status === "failed" || p.status === "scheduled") && (
        <div className="mt-1.5 flex gap-1">
          {p.status === "failed" && (
            <Button size="xs" variant="outline" onClick={async () => { await api(`/api/publications/${p.id}/retry`, { method: "POST" }).catch(toast.error); reload(); }}>
              Coba lagi
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={async () => { await api(`/api/publications/${p.id}`, { method: "DELETE" }).catch(toast.error); reload(); }}>
            Batalkan
          </Button>
        </div>
      )}
    </div>
  );
}
