"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCheck,
  Download,
  Film,
  Flame,
  Laugh,
  Lightbulb,
  Heart,
  Loader2,
  MessageSquareQuote,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import useSWR, { mutate as revalidate } from "swr";
import type { Clip, ProjectDetail, Segment, WorkspaceDetail } from "@/lib/api";
import { api, fetcher, mainTranscript } from "@/lib/api";
import { suggestCredits } from "@/lib/credits";
import { dur, tc } from "@/lib/time";
import { Badge, Button, cn, Empty, Field, Input, Modal, Progress, Segmented, Textarea, Toggle, toast } from "../ui";
import { useEditor } from "./store";

export function LeftPanel({ data, segments, reload }: { data: ProjectDetail; segments: Segment[]; reload: () => void }) {
  const { leftTab, setLeftTab } = useEditor();
  // Compilation moments are picked by the compilation, so there are no AI suggestions to run here.
  const moments = Boolean(data.momentsOf);
  const tab = moments && leftTab === "ai" ? "clips" : leftTab;
  const pending = data.clips.filter((c) => c.status === "suggested").length;
  const active = data.clips.filter((c) => c.status !== "rejected" && c.status !== "suggested").length;
  return (
    <div className="flex h-full w-[340px] shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        {(
          [
            ...(moments ? [] : [{ id: "ai", label: "Saran AI", icon: Sparkles, count: pending } as const]),
            { id: "transcript", label: "Transkrip", icon: MessageSquareQuote },
            { id: "clips", label: moments ? "Momen" : "Clip", icon: Film, count: active },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setLeftTab(t.id)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition",
              tab === t.id ? "bg-panel-3 text-fg" : "text-muted hover:text-fg",
            )}
          >
            <t.icon className={cn("size-3.5", tab === t.id && t.id === "ai" && "text-ai")} />
            {t.label}
            {"count" in t && t.count ? <span className="rounded bg-panel px-1 text-[10px] tc">{t.count}</span> : null}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tab === "transcript" && <TranscriptPanel data={data} segments={segments} reload={reload} />}
        {tab === "ai" && <AiPanel data={data} reload={reload} />}
        {tab === "clips" && <ClipsPanel data={data} reload={reload} />}
      </div>
    </div>
  );
}

// ───────────────────────────── Transcript

function TranscriptPanel({ data, segments, reload }: { data: ProjectDetail; segments: Segment[]; reload: () => void }) {
  const { currentTime, seek, setMarks, playing } = useEditor();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [retx, setRetx] = useState(false);
  const [lang, setLang] = useState<"id" | "en" | "auto">(data.project.language);
  const listRef = useRef<HTMLDivElement>(null);
  const t = mainTranscript(data);
  const activeIdx = segments.findIndex((s) => currentTime >= s.start && currentTime < s.end);

  useEffect(() => {
    if (!playing || activeIdx < 0 || q) return;
    const el = listRef.current?.querySelector(`[data-i="${activeIdx}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeIdx, playing, q]);

  const filtered = useMemo(
    () => segments.map((s, i) => ({ s, i })).filter(({ s }) => !q || s.text.toLowerCase().includes(q.toLowerCase())),
    [segments, q],
  );

  async function saveText(i: number, text: string) {
    setEditing(null);
    if (!t || text === segments[i].text) return;
    const next = segments.map((s, j) => (j === i ? { ...s, text } : s));
    try {
      await api(`/api/projects/${data.project.id}/transcript`, { method: "PUT", json: { language: t.language, segments: next } });
      reload();
    } catch (e) {
      toast.error(e);
    }
  }

  if (!t) {
    return <Empty icon={<MessageSquareQuote className="size-5" />} title="Transkrip belum tersedia" desc={data.project.stage ?? "Menunggu proses video selesai."} />;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted" />
          <Input className="h-8 pl-8 text-xs" placeholder="Cari kata di transkrip…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-muted">
          <Badge tone="ai">{t.language.toUpperCase()}</Badge>
          <span>{t.source === "youtube" ? "Caption YouTube" : t.source === "whisper" ? "whisper.cpp (lokal)" : "Diedit manual"}</span>
          <span>· {segments.length} baris</span>
          <div className="ml-auto flex gap-0.5">
            <a className="rounded px-1.5 py-0.5 hover:bg-panel-3 hover:text-fg" href={`/api/projects/${data.project.id}/transcript/download?lang=${t.language}`} title="Download SRT">
              SRT
            </a>
            <a className="rounded px-1.5 py-0.5 hover:bg-panel-3 hover:text-fg" href={`/api/projects/${data.project.id}/transcript/download?lang=${t.language}&format=txt`} title="Download TXT">
              TXT
            </a>
            <button className="rounded px-1 hover:bg-panel-3 hover:text-fg" onClick={() => setRetx(true)} title="Transkrip ulang">
              <RefreshCw className="size-3" />
            </button>
          </div>
        </div>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {filtered.map(({ s, i }) => (
          <div
            key={i}
            data-i={i}
            onClick={(e) => {
              if (e.shiftKey && anchor !== null) {
                const a = segments[Math.min(anchor, i)];
                const b = segments[Math.max(anchor, i)];
                setMarks(a.start, b.end);
                toast.info(`Rentang ${tc(a.start)} – ${tc(b.end)} dipilih. Klik "Buat clip manual" di timeline.`);
              } else {
                setAnchor(i);
                seek(s.start);
              }
            }}
            onDoubleClick={() => setEditing(i)}
            className={cn(
              "group flex cursor-pointer gap-2.5 rounded-lg px-2 py-1.5 transition",
              i === activeIdx ? "bg-accent-soft" : "hover:bg-panel-2",
              anchor === i && "ring-1 ring-line",
            )}
          >
            <span className={cn("tc mt-0.5 shrink-0 text-[10px]", i === activeIdx ? "text-accent" : "text-muted")}>{tc(s.start, false)}</span>
            {editing === i ? (
              <textarea
                autoFocus
                defaultValue={s.text}
                onBlur={(e) => saveText(i, e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) (e.target as HTMLTextAreaElement).blur();
                  if (e.key === "Escape") setEditing(null);
                }}
                className="w-full resize-none rounded bg-panel-3 p-1 text-[13px] outline-none"
                rows={3}
              />
            ) : (
              <p className={cn("text-[13px] leading-snug", i === activeIdx ? "text-fg" : "text-fg/80")}>{highlight(s.text, q)}</p>
            )}
          </div>
        ))}
      </div>
      <p className="border-t border-line px-3 py-2 text-[10px] text-muted">Klik = lompat · Shift+klik = pilih rentang · Klik ganda = edit teks</p>
      <Modal open={retx} onClose={() => setRetx(false)} title="Transkrip ulang">
        <div className="space-y-4">
          <p className="text-sm text-muted">Membuat ulang transkrip dengan whisper.cpp lokal (tanpa API berbayar). Edit manual akan tertimpa.</p>
          <Segmented value={lang} onChange={setLang} options={[{ value: "id", label: "Indonesia" }, { value: "en", label: "English" }, { value: "auto", label: "Otomatis" }]} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRetx(false)}>
              Batal
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                try {
                  await api(`/api/projects/${data.project.id}/transcribe`, { method: "POST", json: { language: lang } });
                  setRetx(false);
                  reload();
                } catch (e) {
                  toast.error(e);
                }
              }}
            >
              Mulai
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function highlight(text: string, q: string) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded bg-warn/40 text-fg">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

// ───────────────────────────── AI suggestions

const PRESETS = [
  { icon: Flame, label: "Paling menegangkan", prompt: "Cari bagian yang paling menegangkan, dramatis, atau bikin penasaran sampai akhir." },
  { icon: Laugh, label: "Paling lucu", prompt: "Cari momen paling lucu: punchline, reaksi spontan, atau situasi kocak." },
  { icon: Lightbulb, label: "Insight / edukasi", prompt: "Cari penjelasan atau tips paling berharga yang bisa berdiri sendiri dan langsung dipahami." },
  { icon: Heart, label: "Emosional", prompt: "Cari momen paling menyentuh, jujur, atau emosional." },
  { icon: Zap, label: "Kontroversial", prompt: "Cari opini paling berani atau kontroversial yang memancing komentar." },
];

function AiPanel({ data, reload }: { data: ProjectDetail; reload: () => void }) {
  const select = useEditor((s) => s.select);
  const draft = useEditor((s) => s.draft);
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState(5);
  const [minSec, setMinSec] = useState(20);
  const [maxSec, setMaxSec] = useState(60);
  const [autoRender, setAutoRender] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = data.runs.find((r) => r.status === "queued" || r.status === "running");
  const lastFailed = data.runs[0]?.status === "failed" ? data.runs[0] : null;
  const suggestions = data.clips.filter((c) => c.origin === "ai" && c.status === "suggested").sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const ready = data.project.status === "ready";
  const { data: ws } = useSWR<WorkspaceDetail>(`/api/workspaces/${data.project.workspaceId}`, fetcher);
  // Same rule as the API: the plan decides which AI the workspace setting can actually use.
  const mode = !ws
    ? null
    : ws.workspace.aiMode === "byok" && ws.ai.byokAllowed
      ? "byok"
      : ws.workspace.aiTier === "premium" && ws.ai.premiumAllowed
        ? "premium"
        : "standard";
  const cost = mode && ws?.ai.billing ? suggestCredits(mode, data.project.durationSec ?? 0, count) : 0;

  async function run() {
    setBusy(true);
    try {
      await api(`/api/projects/${data.project.id}/suggest`, { method: "POST", json: { prompt, count, minSec, maxSec, autoRender } });
      revalidate(`/api/workspaces/${data.project.workspaceId}/billing`);
      reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  async function act(c: Clip, action: "approve" | "render" | "reject") {
    try {
      if (action === "reject") await api(`/api/clips/${c.id}/reject`, { method: "POST" });
      else await api(`/api/clips/${c.id}/approve`, { method: "POST", json: { render: action === "render" } });
      if (draft?.id === c.id && action === "reject") select(null);
      reload();
    } catch (e) {
      toast.error(e);
    }
  }

  async function bulk(action: "approve" | "render" | "reject") {
    if (!suggestions.length) return;
    try {
      if (action === "render") await api(`/api/projects/${data.project.id}/clips/bulk`, { method: "POST", json: { ids: suggestions.map((s) => s.id), action: "approve" } });
      await api(`/api/projects/${data.project.id}/clips/bulk`, { method: "POST", json: { ids: suggestions.map((s) => s.id), action } });
      reload();
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 border-b border-line p-3">
        <Textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder='Apa yang kamu cari? mis. "Saya ingin clip bagian yang paling menegangkan"'
          className="text-[13px]"
        />
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              onClick={() => setPrompt(p.prompt)}
              className={cn(
                "flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] transition",
                prompt === p.prompt ? "border-ai bg-ai-soft text-ai" : "border-line text-muted hover:border-fg/30 hover:text-fg",
              )}
            >
              <p.icon className="size-3" />
              {p.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Jumlah">
            <Input className="h-8 text-xs" type="number" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </Field>
          <Field label="Min dtk">
            <Input className="h-8 text-xs" type="number" min={5} max={600} value={minSec} onChange={(e) => setMinSec(Number(e.target.value))} />
          </Field>
          <Field label="Maks dtk">
            <Input className="h-8 text-xs" type="number" min={5} max={600} value={maxSec} onChange={(e) => setMaxSec(Number(e.target.value))} />
          </Field>
        </div>
        <Toggle checked={autoRender} onChange={setAutoRender} label={<span className="text-xs">Auto-cut</span>} desc="Langsung potong & render semua saran" />
        <Button variant="ai" className="w-full" icon={<Sparkles className="size-4" />} loading={busy || Boolean(running)} disabled={!ready} onClick={run}>
          {running ? "AI sedang menganalisis…" : "Cari momen terbaik"}
        </Button>
        {mode && ready && !running && (
          <p className="text-center text-[11px] text-muted">
            {mode === "byok"
              ? "Memakai API key workspace (tanpa kredit)"
              : `AI ${mode === "premium" ? "Premium" : "Standar"} · ${cost ? `${cost} kredit` : "gratis"}`}
            {autoRender && ws?.ai.billing ? " + render 1 kredit/30 dtk per clip" : ""}
          </p>
        )}
        {!ready && <p className="text-center text-[11px] text-muted">Tersedia setelah transkrip selesai.</p>}
        {lastFailed && !running && <p className="rounded-lg bg-bad/10 px-2.5 py-2 text-[11px] text-bad">{lastFailed.error}</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {suggestions.length > 0 && (
          <div className="flex items-center gap-1 border-b border-line px-3 py-2">
            <span className="text-[11px] text-muted">{suggestions.length} saran</span>
            <div className="ml-auto flex gap-1">
              <Button size="xs" variant="ghost" onClick={() => bulk("reject")}>
                Tolak semua
              </Button>
              <Button size="xs" variant="outline" icon={<CheckCheck className="size-3" />} onClick={() => bulk("render")}>
                Setujui & render semua
              </Button>
            </div>
          </div>
        )}
        {suggestions.length === 0 && !running && (
          <Empty icon={<Sparkles className="size-5" />} title="Belum ada saran" desc="Tulis preferensimu, lalu AI akan memilih rentang menit terbaik beserta alasannya." />
        )}
        {running && (
          <div className="flex items-center gap-2 px-4 py-6 text-xs text-muted">
            <Loader2 className="size-4 animate-spin text-ai" /> Membaca transkrip & memilih momen…
          </div>
        )}
        <div className="space-y-2 p-2">
          {suggestions.map((c, i) => (
            <div
              key={c.id}
              onClick={() => select(c)}
              className={cn(
                "cursor-pointer rounded-xl border p-3 transition",
                draft?.id === c.id ? "border-ai bg-ai-soft" : "border-line bg-panel-2 hover:border-fg/20",
              )}
            >
              <div className="flex items-start gap-2">
                <span className="tc mt-0.5 flex size-5 shrink-0 items-center justify-center rounded bg-panel-3 text-[10px] text-muted">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium leading-snug">{c.title}</p>
                  <p className="tc mt-0.5 text-[11px] text-muted">
                    {tc(c.startSec)} → {tc(c.endSec)} · {dur(c.endSec - c.startSec)}
                  </p>
                </div>
                <ScoreRing score={c.score ?? 0} />
              </div>
              {c.reason && <p className="mt-2 text-xs leading-relaxed text-fg/75">{c.reason}</p>}
              {c.hook && (
                <p className="mt-2 rounded-md bg-panel px-2 py-1 text-[11px]">
                  <span className="text-muted">Hook pembuka: </span>“{c.hook}”
                </p>
              )}
              <div className="mt-2.5 flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                <Button size="xs" variant="primary" icon={<Scissors className="size-3" />} onClick={() => act(c, "render")}>
                  Setujui & potong
                </Button>
                <Button size="xs" variant="outline" icon={<Check className="size-3" />} onClick={() => act(c, "approve")}>
                  Setujui
                </Button>
                <Button size="xs" variant="ghost" className="ml-auto" icon={<X className="size-3" />} onClick={() => act(c, "reject")}>
                  Tolak
                </Button>
              </div>
            </div>
          ))}
        </div>
        {data.runs.length > 0 && (
          <div className="border-t border-line p-3">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">Riwayat prompt</p>
            {data.runs.slice(0, 6).map((r) => (
              <button key={r.id} onClick={() => setPrompt(r.prompt)} className="block w-full truncate rounded px-1.5 py-1 text-left text-[11px] text-muted hover:bg-panel-2 hover:text-fg">
                <span className={cn("mr-1.5 inline-block size-1.5 rounded-full", r.status === "done" ? "bg-ok" : r.status === "failed" ? "bg-bad" : "bg-warn")} />
                {r.prompt}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const r = 11;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-7 shrink-0" title={`Skor ${score}/100`}>
      <svg viewBox="0 0 28 28" className="size-7 -rotate-90">
        <circle cx="14" cy="14" r={r} fill="none" stroke="var(--panel-3)" strokeWidth="3" />
        <circle cx="14" cy="14" r={r} fill="none" stroke="var(--ai)" strokeWidth="3" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} strokeLinecap="round" />
      </svg>
      <span className="tc absolute inset-0 flex items-center justify-center text-[9px] font-semibold">{score}</span>
    </div>
  );
}

// ───────────────────────────── Clips

const CLIP_STATUS: Record<Clip["status"], { label: string; tone: "neutral" | "ok" | "warn" | "bad" | "ai" | "accent" }> = {
  suggested: { label: "Saran", tone: "ai" },
  approved: { label: "Disetujui", tone: "accent" },
  rendering: { label: "Render", tone: "warn" },
  rendered: { label: "Siap", tone: "ok" },
  failed: { label: "Gagal", tone: "bad" },
  rejected: { label: "Ditolak", tone: "neutral" },
};

function ClipsPanel({ data, reload }: { data: ProjectDetail; reload: () => void }) {
  const { select, draft } = useEditor();
  const clips = data.clips.filter((c) => c.status !== "rejected" && c.status !== "suggested");
  if (!clips.length) {
    return <Empty icon={<Film className="size-5" />} title="Belum ada clip" desc="Setujui saran AI atau buat clip manual dari timeline." />;
  }
  return (
    <div className="h-full space-y-1.5 overflow-y-auto p-2">
      {clips.map((c) => {
        const s = CLIP_STATUS[c.status];
        const pubs = data.publications.filter((p) => p.clipId === c.id);
        return (
          <div
            key={c.id}
            onClick={() => select(c)}
            className={cn("flex cursor-pointer gap-2.5 rounded-xl border p-2 transition", draft?.id === c.id ? "border-accent bg-accent-soft" : "border-line bg-panel-2 hover:border-fg/20")}
          >
            <div className="relative h-[72px] w-[41px] shrink-0 overflow-hidden rounded-md bg-panel-3">
              {c.status === "rendered" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/clips/${c.id}/thumb?v=${c.renderedAt}`} alt="" className="h-full w-full object-cover" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="truncate text-[13px] font-medium">{c.title}</p>
              <p className="tc text-[11px] text-muted">
                {tc(c.startSec)} → {tc(c.endSec)} · {dur(c.endSec - c.startSec)}
              </p>
              <div className="flex items-center gap-1.5">
                <Badge tone={s.tone}>{s.label}</Badge>
                {c.origin === "ai" && <Badge tone="ai">AI</Badge>}
                {pubs.some((p) => p.status === "published") && <Badge tone="ok">Terposting</Badge>}
                {pubs.some((p) => p.status === "scheduled") && <Badge tone="accent">Terjadwal</Badge>}
              </div>
              {c.status === "rendering" && <Progress value={c.progress} />}
            </div>
            <div className="flex flex-col gap-1" onClick={(e) => e.stopPropagation()}>
              {c.status === "rendered" && (
                <a href={`/api/clips/${c.id}/video?download=1`} className="flex size-7 items-center justify-center rounded-md text-muted hover:bg-panel-3 hover:text-fg" title="Download MP4">
                  <Download className="size-3.5" />
                </a>
              )}
              <button
                className="flex size-7 items-center justify-center rounded-md text-muted hover:bg-bad/10 hover:text-bad"
                title="Hapus clip"
                onClick={async () => {
                  if (!confirm("Hapus clip ini?")) return;
                  await api(`/api/clips/${c.id}`, { method: "DELETE" }).catch(toast.error);
                  if (draft?.id === c.id) select(null);
                  reload();
                }}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
