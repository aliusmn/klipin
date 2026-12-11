"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { ExternalLink, Plus, Radar, RefreshCw, Settings2, Trash2 } from "lucide-react";
import {
  api,
  fetcher,
  PLATFORM_NAME,
  type ChannelVideo,
  type ChannelVideoStatus,
  type ChannelWatch,
  type Integrations,
  type WatchSettings,
} from "@/lib/api";
import { usePresets } from "@/lib/presets";
import { ago, fmtShortDateTime } from "@/lib/time";
import { Shell } from "@/components/Shell";
import { PlatformIcon } from "@/components/icons";
import { Badge, Button, cn, Empty, Field, Input, Modal, Segmented, Select, Spinner, Textarea, Toggle, toast } from "@/components/ui";

type ChannelsResponse = { limit: number; watches: ChannelWatch[] };

const DEFAULT_SETTINGS: WatchSettings = {
  enabled: true,
  mode: "review",
  timing: "queue",
  targetAccountIds: [],
  presetId: null,
  prompt: null,
  clipCount: 3,
  minSec: 20,
  maxSec: 60,
  language: "auto",
  maxVideoMin: null,
  keywords: [],
  dailyLimit: 2,
};

const STATUS: Record<ChannelVideoStatus, { label: string; tone: "neutral" | "ok" | "warn" | "bad" | "ai" | "accent" }> = {
  processing: { label: "Diproses", tone: "ai" },
  review: { label: "Menunggu review", tone: "warn" },
  published: { label: "Dikirim", tone: "ok" },
  rejected: { label: "Tidak dipublish", tone: "neutral" },
  expired: { label: "Review kedaluwarsa", tone: "neutral" },
  failed: { label: "Gagal", tone: "bad" },
  skipped: { label: "Dilewati", tone: "neutral" },
};

export default function ChannelsPage() {
  const { wid } = useParams<{ wid: string }>();
  const { data, mutate } = useSWR<ChannelsResponse>(`/api/workspaces/${wid}/channels`, fetcher, { refreshInterval: 15000 });
  const [form, setForm] = useState<ChannelWatch | "new" | null>(null);
  const full = data ? data.watches.length >= data.limit : true;

  return (
    <Shell
      wid={wid}
      title="Pantau Channel"
      actions={
        <Button variant="primary" icon={<Plus className="size-4" />} disabled={full} onClick={() => setForm("new")}>
          Tambah channel
        </Button>
      }
    >
      <div className="mx-auto max-w-4xl space-y-4 p-6">
        <p className="text-sm text-muted">
          Klipin mengecek channel YouTube setiap jam. Video baru otomatis dibuat clip, dirender, lalu dikirim ke akunmu, atau ditahan dulu sampai kamu
          review lewat link di email.
        </p>
        {!data ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : (
          <>
            {data.limit === 0 ? (
              <PlanNote wid={wid} text="Pantau channel tersedia mulai plan Kreator." />
            ) : (
              full && data.watches.length > 0 && <PlanNote wid={wid} text={`Batas plan: ${data.limit} channel.`} />
            )}
            {data.watches.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-panel">
                <Empty icon={<Radar className="size-5" />} title="Belum ada channel" desc="Tambahkan channel YouTube yang ingin dibuatkan clip secara otomatis." />
              </div>
            ) : (
              data.watches.map((w) => <WatchCard key={w.id} watch={w} wid={wid} onEdit={() => setForm(w)} onChanged={() => mutate()} />)
            )}
          </>
        )}
      </div>
      <Modal open={form !== null} onClose={() => setForm(null)} title={form === "new" ? "Tambah channel" : "Atur channel"} width="max-w-xl">
        {form !== null && (
          <WatchForm
            wid={wid}
            watch={form === "new" ? null : form}
            onDone={() => {
              setForm(null);
              mutate();
            }}
          />
        )}
      </Modal>
    </Shell>
  );
}

function PlanNote({ wid, text }: { wid: string; text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-warn/10 px-4 py-2.5 text-sm text-warn">
      <span className="flex-1">{text}</span>
      <Link href={`/w/${wid}/billing`} className="font-medium underline-offset-2 hover:underline">
        Lihat plan
      </Link>
    </div>
  );
}

function WatchCard({ watch: w, wid, onEdit, onChanged }: { watch: ChannelWatch; wid: string; onEdit: () => void; onChanged: () => void }) {
  const run = async (task: () => Promise<unknown>, done?: string) => {
    try {
      await task();
      if (done) toast.ok(done);
      onChanged();
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <a
            href={`https://www.youtube.com/channel/${w.channelId}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-sm font-semibold hover:underline"
          >
            {w.channelTitle}
            <ExternalLink className="size-3 text-muted" />
          </a>
          <p className="text-xs text-muted">
            {w.mode === "review" ? "Review dulu" : "Langsung publish"} · {w.timing === "queue" ? "lewat jadwal posting" : "tanpa jadwal"} ·{" "}
            {w.lastCheckedAt ? `dicek ${ago(w.lastCheckedAt)}` : "menunggu pengecekan"}
          </p>
        </div>
        <span className="text-xs text-muted">{w.enabled ? "Aktif" : "Dijeda"}</span>
        <Toggle
          checked={w.enabled}
          onChange={(enabled) => run(() => api(`/api/channels/${w.id}`, { method: "PATCH", json: { enabled } }), enabled ? "Channel aktif" : "Channel dijeda")}
        />
        <Button
          size="sm"
          variant="outline"
          icon={<RefreshCw className="size-3" />}
          disabled={!w.enabled}
          onClick={() => run(() => api(`/api/channels/${w.id}/check`, { method: "POST" }), "Dicek dalam 1 menit")}
        >
          Cek sekarang
        </Button>
        <Button size="sm" variant="outline" icon={<Settings2 className="size-3" />} onClick={onEdit}>
          Atur
        </Button>
        <Button
          size="sm"
          variant="danger"
          icon={<Trash2 className="size-3" />}
          onClick={() => confirm(`Berhenti memantau ${w.channelTitle}? Project dan clip yang sudah dibuat tetap ada.`) && run(() => api(`/api/channels/${w.id}`, { method: "DELETE" }))}
        >
          Hapus
        </Button>
      </div>
      {w.lastError && <p className="border-b border-line bg-bad/10 px-4 py-2 text-xs text-bad">{w.lastError}</p>}
      {w.videos.length === 0 ? (
        <p className="px-4 py-5 text-center text-xs text-muted">Belum ada video baru sejak channel ini ditambahkan.</p>
      ) : (
        <ul className="divide-y divide-line">
          {w.videos.map((v) => (
            <VideoRow key={v.id} v={v} wid={wid} onDecide={(publish) => run(() => api(`/api/channel-videos/${v.id}/decision`, { method: "POST", json: { publish } }), publish ? "Clip dikirim" : "Clip tidak dipublish")} />
          ))}
        </ul>
      )}
    </div>
  );
}

function VideoRow({ v, wid, onDecide }: { v: ChannelVideo; wid: string; onDecide: (publish: boolean) => void }) {
  const s = STATUS[v.status];
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <a href={`https://www.youtube.com/watch?v=${v.videoId}`} target="_blank" rel="noreferrer" className="block truncate text-sm hover:underline">
          {v.title}
        </a>
        <p className="text-[11px] text-muted">
          Tayang {fmtShortDateTime(v.publishedAt)}
          {v.note && ` · ${v.note}`}
          {v.status === "review" && v.reviewExpiresAt && ` · review sampai ${fmtShortDateTime(v.reviewExpiresAt)}`}
        </p>
      </div>
      <Badge tone={s.tone}>{s.label}</Badge>
      {v.projectId && (
        <Link href={`/w/${wid}/p/${v.projectId}`}>
          <Button size="sm" variant="ghost">
            Buka project
          </Button>
        </Link>
      )}
      {v.status === "review" && (
        <>
          <Button size="sm" variant="primary" onClick={() => onDecide(true)}>
            Publish
          </Button>
          <Button size="sm" variant="outline" onClick={() => onDecide(false)}>
            Tidak
          </Button>
        </>
      )}
    </li>
  );
}

const toNumber = (s: string) => (s.trim() === "" ? null : Math.round(Number(s)));

function WatchForm({ wid, watch, onDone }: { wid: string; watch: ChannelWatch | null; onDone: () => void }) {
  const { data: integ } = useSWR<Integrations>(`/api/workspaces/${wid}/integrations`, fetcher);
  const { presets } = usePresets(wid);
  const [url, setUrl] = useState("");
  const [v, setV] = useState<WatchSettings>(() => {
    if (!watch) return DEFAULT_SETTINGS;
    const { enabled, mode, timing, targetAccountIds, presetId, prompt, clipCount, minSec, maxSec, language, maxVideoMin, keywords, dailyLimit } = watch;
    return { enabled, mode, timing, targetAccountIds, presetId, prompt, clipCount, minSec, maxSec, language, maxVideoMin, keywords, dailyLimit };
  });
  const [keywords, setKeywords] = useState(v.keywords.join(", "));
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<WatchSettings>) => setV((cur) => ({ ...cur, ...patch }));
  const toggleAccount = (id: string) =>
    set({ targetAccountIds: v.targetAccountIds.includes(id) ? v.targetAccountIds.filter((a) => a !== id) : [...v.targetAccountIds, id] });

  const save = async () => {
    setSaving(true);
    const body = { ...v, keywords: keywords.split(",").map((k) => k.trim()).filter(Boolean) };
    try {
      if (watch) await api(`/api/channels/${watch.id}`, { method: "PATCH", json: body });
      else await api(`/api/workspaces/${wid}/channels`, { method: "POST", json: { ...body, url } });
      toast.ok(watch ? "Pengaturan disimpan" : "Channel ditambahkan. Video baru dicek setiap jam.");
      onDone();
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="max-h-[70vh] space-y-4 overflow-y-auto pr-1"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {!watch && (
        <Field label="Link channel YouTube" hint="link channel, @handle, atau salah satu videonya">
          <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/@namachannel" />
        </Field>
      )}
      <Field label="Setelah clip dirender">
        <Segmented
          value={v.mode}
          onChange={(mode) => set({ mode })}
          options={[
            { value: "review", label: "Review dulu (kirim email)" },
            { value: "auto", label: "Langsung publish" },
          ]}
        />
      </Field>
      <Field label="Waktu posting">
        <Segmented
          value={v.timing}
          onChange={(timing) => set({ timing })}
          options={[
            { value: "queue", label: "Slot jadwal posting" },
            { value: "now", label: "Saat itu juga" },
          ]}
        />
        <p className="mt-1 text-[11px] text-muted">
          {v.timing === "queue"
            ? "Clip masuk slot kosong berikutnya di Jadwal Posting tiap akun, jadi tidak terposting sekaligus. Akun tanpa jadwal diposting saat itu juga."
            : "Semua clip langsung diupload begitu dikirim."}
        </p>
      </Field>
      <Field label="Akun tujuan">
        {!integ ? (
          <Spinner />
        ) : integ.accounts.length === 0 ? (
          <p className="text-xs text-muted">
            Belum ada akun terhubung.{" "}
            <Link href={`/w/${wid}/settings`} className="text-accent hover:underline">
              Hubungkan akun
            </Link>
          </p>
        ) : (
          <div className="grid gap-1.5 sm:grid-cols-2">
            {integ.accounts.map((a) => (
              <label
                key={a.id}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs",
                  v.targetAccountIds.includes(a.id) ? "border-accent/60 bg-accent-soft" : "border-line hover:bg-panel-2",
                )}
              >
                <input type="checkbox" className="accent-[var(--accent)]" checked={v.targetAccountIds.includes(a.id)} onChange={() => toggleAccount(a.id)} />
                <PlatformIcon p={a.platform} className="size-4" />
                <span className="min-w-0 flex-1 truncate">{a.displayName}</span>
                <span className="text-muted">{PLATFORM_NAME[a.platform]}</span>
              </label>
            ))}
          </div>
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Preset gaya">
          <Select
            value={v.presetId ?? ""}
            onChange={(id) => set({ presetId: id || null })}
            options={[{ value: "", label: "Default workspace" }, ...(presets ?? []).map((p) => ({ value: p.id, label: p.name }))]}
          />
        </Field>
        <Field label="Bahasa video">
          <Select
            value={v.language}
            onChange={(language) => set({ language })}
            options={[
              { value: "auto", label: "Deteksi otomatis" },
              { value: "id", label: "Indonesia" },
              { value: "en", label: "Inggris" },
            ]}
          />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Jumlah clip">
          <Input type="number" min={1} max={10} value={v.clipCount} onChange={(e) => set({ clipCount: Number(e.target.value) })} />
        </Field>
        <Field label="Min (detik)">
          <Input type="number" min={5} max={600} value={v.minSec} onChange={(e) => set({ minSec: Number(e.target.value) })} />
        </Field>
        <Field label="Maks (detik)">
          <Input type="number" min={5} max={600} value={v.maxSec} onChange={(e) => set({ maxSec: Number(e.target.value) })} />
        </Field>
      </div>
      <Field label="Prompt AI" hint="kosong = prompt default workspace">
        <Textarea rows={2} className="text-xs" value={v.prompt ?? ""} onChange={(e) => set({ prompt: e.target.value || null })} placeholder="mis. Ambil momen lucu dan opini yang kontroversial" />
      </Field>
      <div className="space-y-3 rounded-xl border border-line p-3">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Filter & batas</p>
        <Field label="Kata kunci judul" hint="pisahkan dengan koma; kosong = semua video">
          <Input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="podcast, eps" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Maks video per hari">
            <Input type="number" min={1} max={20} value={v.dailyLimit} onChange={(e) => set({ dailyLimit: Number(e.target.value) })} />
          </Field>
          <Field label="Maks durasi video (menit)" hint="kosong = batas plan">
            <Input type="number" min={1} max={600} value={v.maxVideoMin ?? ""} onChange={(e) => set({ maxVideoMin: toNumber(e.target.value) })} />
          </Field>
        </div>
        <p className="text-[11px] text-muted">Shorts dan live yang belum selesai selalu dilewati. Video di atas batas harian diproses keesokan harinya.</p>
      </div>
      {watch && <Toggle checked={v.enabled} onChange={(enabled) => set({ enabled })} label={<span className="text-xs">Pantau channel ini</span>} />}
      <div className="flex justify-end gap-2 border-t border-line pt-4">
        <Button type="submit" variant="primary" loading={saving} disabled={!v.targetAccountIds.length || (!watch && !url.trim())}>
          {watch ? "Simpan" : "Tambah channel"}
        </Button>
      </div>
    </form>
  );
}
