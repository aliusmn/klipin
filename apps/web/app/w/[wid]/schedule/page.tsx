"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { CalendarClock, ExternalLink, Plus, X } from "lucide-react";
import { api, fetcher, PLATFORM_LABEL, privacyOptions, type Integrations, type Publication, type Schedule, type SocialAccount } from "@/lib/api";
import { fmtDateTime } from "@/lib/time";
import { Shell } from "@/components/Shell";
import { PlatformIcon } from "@/components/icons";
import { Badge, Button, cn, Empty, Field, Input, Select, Spinner, Toggle, toast } from "@/components/ui";

const DAYS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const TIMEZONES = ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "Asia/Singapore", "Asia/Kuala_Lumpur", "UTC"];

export default function SchedulePage() {
  const { wid } = useParams<{ wid: string }>();
  const { data: integ } = useSWR<Integrations>(`/api/workspaces/${wid}/integrations`, fetcher);
  const { data: sched, mutate } = useSWR<{ schedules: Schedule[] }>(`/api/workspaces/${wid}/schedules`, fetcher);
  const { data: pubs, mutate: mutatePubs } = useSWR<{ publications: Publication[] }>(`/api/workspaces/${wid}/publications`, fetcher, { refreshInterval: 15000 });

  const grouped = useMemo(() => {
    const m = new Map<string, Publication[]>();
    for (const p of pubs?.publications ?? []) {
      const key = p.scheduledAt ? new Date(p.scheduledAt).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long" }) : "Tanpa tanggal";
      m.set(key, [...(m.get(key) ?? []), p]);
    }
    return [...m.entries()];
  }, [pubs]);

  return (
    <Shell wid={wid} title="Jadwal Posting">
      <div className="grid gap-6 p-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold">Jam posting otomatis</h2>
            <p className="text-xs text-muted">
              Atur jam upload per akun. Clip yang dimasukkan ke antrean (atau semua clip baru jika &quot;Auto-antre&quot; aktif) akan diupload otomatis di slot kosong berikutnya.
            </p>
          </div>
          {!integ ? (
            <Spinner />
          ) : integ.accounts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-panel">
              <Empty
                icon={<CalendarClock className="size-5" />}
                title="Belum ada akun terhubung"
                desc="Hubungkan YouTube, TikTok atau Facebook Page untuk mengatur jadwal upload otomatis."
                action={
                  <Link href={`/w/${wid}/settings`}>
                    <Button variant="primary">Hubungkan akun</Button>
                  </Link>
                }
              />
            </div>
          ) : (
            integ.accounts.map((a) => (
              <ScheduleCard key={a.id} wid={wid} account={a} schedule={sched?.schedules.find((s) => s.socialAccountId === a.id)} onSaved={() => mutate()} />
            ))
          )}
        </div>

        <div className="rounded-2xl border border-line bg-panel">
          <div className="border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">Kalender konten</p>
            <p className="text-xs text-muted">Antrean & riwayat 14 hari terakhir</p>
          </div>
          <div className="max-h-[calc(100vh-180px)] overflow-y-auto p-3">
            {grouped.length === 0 && <p className="p-6 text-center text-xs text-muted">Belum ada posting terjadwal.</p>}
            {grouped.map(([day, list]) => (
              <div key={day} className="mb-4">
                <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{day}</p>
                <div className="space-y-1.5">
                  {list.map((p) => (
                    <div key={p.id} className="flex items-center gap-2.5 rounded-xl border border-line bg-panel-2 px-3 py-2">
                      <span className="tc w-11 shrink-0 text-xs">{p.scheduledAt ? new Date(p.scheduledAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "—"}</span>
                      <PlatformIcon p={p.platform} />
                      <Link href={`/w/${wid}/p/${p.projectId}`} className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium hover:underline">{p.clipTitle}</span>
                        <span className="block truncate text-[10px] text-muted">{p.accountName ?? "Manual"}</span>
                        {p.warning && <span className="block truncate text-[10px] text-warn" title={p.warning}>{p.warning}</span>}
                      </Link>
                      <Badge tone={p.status === "published" ? "ok" : p.status === "failed" ? "bad" : p.status === "scheduled" ? "accent" : "warn"}>{p.status}</Badge>
                      {p.url && (
                        <a href={p.url} target="_blank" rel="noreferrer" className="text-muted hover:text-fg">
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                      {p.status === "scheduled" && (
                        <button
                          title="Batalkan"
                          className="text-muted hover:text-bad"
                          onClick={async () => {
                            await api(`/api/publications/${p.id}`, { method: "DELETE" }).catch(toast.error);
                            mutatePubs();
                          }}
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Shell>
  );
}

function ScheduleCard({ wid, account, schedule, onSaved }: { wid: string; account: SocialAccount; schedule?: Schedule; onSaved: () => void }) {
  const [s, setS] = useState({
    times: ["09:00", "12:00", "19:00"],
    days: [0, 1, 2, 3, 4, 5, 6],
    timezone: "Asia/Jakarta",
    privacy: "public" as Schedule["privacy"],
    autoQueue: false,
    enabled: true,
  });
  const [newTime, setNewTime] = useState("21:00");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (schedule) setS({ times: schedule.times, days: schedule.days, timezone: schedule.timezone, privacy: schedule.privacy, autoQueue: schedule.autoQueue, enabled: schedule.enabled });
  }, [schedule]);

  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <div className="flex items-center gap-2.5">
        <PlatformIcon p={account.platform} className="size-4" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{account.displayName}</p>
          <p className="text-[11px] text-muted">{PLATFORM_LABEL[account.platform]}</p>
        </div>
        <div className="w-24">
          <Toggle checked={s.enabled} onChange={(enabled) => setS({ ...s, enabled })} label={<span className="text-xs">Aktif</span>} />
        </div>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Field label="Jam upload">
          <div className="flex flex-wrap gap-1.5">
            {s.times.map((t) => (
              <span key={t} className="tc flex items-center gap-1 rounded-lg bg-accent-soft px-2 py-1 text-xs text-accent">
                {t}
                <button onClick={() => setS({ ...s, times: s.times.filter((x) => x !== t) })}>
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <span className="flex items-center gap-1">
              <Input type="time" className="h-7 w-24 text-xs" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
              <button className="flex size-7 items-center justify-center rounded-lg bg-panel-3" onClick={() => newTime && !s.times.includes(newTime) && setS({ ...s, times: [...s.times, newTime].sort() })}>
                <Plus className="size-3.5" />
              </button>
            </span>
          </div>
        </Field>
        <Field label="Hari">
          <div className="flex gap-1">
            {DAYS.map((d, i) => (
              <button
                key={d}
                onClick={() => setS({ ...s, days: s.days.includes(i) ? s.days.filter((x) => x !== i) : [...s.days, i].sort() })}
                className={cn("h-7 flex-1 rounded-md text-[11px] font-medium", s.days.includes(i) ? "bg-fg text-bg" : "bg-panel-3 text-muted")}
              >
                {d}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Zona waktu">
          <Select value={s.timezone} onChange={(timezone) => setS({ ...s, timezone })} options={TIMEZONES.map((t) => ({ value: t, label: t }))} />
        </Field>
        <Field label="Privasi">
          <Select value={s.privacy} onChange={(privacy) => setS({ ...s, privacy })} options={privacyOptions([account.platform])} />
        </Field>
      </div>
      <div className="mt-4 rounded-xl bg-panel-2 p-3">
        <Toggle checked={s.autoQueue} onChange={(autoQueue) => setS({ ...s, autoQueue })} label={<span className="text-xs">Auto-antre</span>} desc="Setiap clip yang selesai dirender otomatis masuk slot berikutnya di akun ini." />
      </div>
      <div className="mt-4 flex items-center gap-3">
        {schedule?.nextSlots.length ? (
          <p className="min-w-0 flex-1 truncate text-[11px] text-muted">Slot berikut: {schedule.nextSlots.slice(0, 3).map((d) => fmtDateTime(d)).join(" · ")}</p>
        ) : (
          <span className="flex-1" />
        )}
        <Button
          variant="primary"
          size="sm"
          loading={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await api(`/api/workspaces/${wid}/schedules`, { method: "PUT", json: { ...s, socialAccountId: account.id } });
              onSaved();
              toast.ok("Jadwal disimpan");
            } catch (e) {
              toast.error(e);
            } finally {
              setSaving(false);
            }
          }}
        >
          Simpan jadwal
        </Button>
      </div>
    </div>
  );
}
