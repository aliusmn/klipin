"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import useSWR from "swr";
import { Bell, Bot, Check, Link2, Plus, Trash2, Users, X } from "lucide-react";
import Link from "next/link";
import { api, fetcher, PLATFORM_LABEL, PLATFORMS, type AiProvider, type AiTier, type Integrations, type Platform, type WorkspaceDetail } from "@/lib/api";
import { Shell, useMe } from "@/components/Shell";
import { PlatformIcon } from "@/components/icons";
import { Badge, Button, Field, Input, Segmented, Select, Spinner, Textarea, Toggle, toast } from "@/components/ui";

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Card({ title, icon, desc, children }: { title: string; icon: React.ReactNode; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-panel">
      <div className="flex items-start gap-3 border-b border-line px-5 py-4">
        <span className="mt-0.5 text-muted">{icon}</span>
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {desc && <p className="text-xs text-muted">{desc}</p>}
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

/** Mirrors PLAN_REMINDER_MAX_DAYS / PLAN_REMINDER_MAX_COUNT in apps/api/src/lib/notify.ts. */
const REMINDER_MAX_DAYS = 60;
const REMINDER_MAX_COUNT = 5;

/** Email reminders before the prepaid plan expires: on/off and how many days before. */
function PlanReminderCard({ wid, detail, onSaved }: { wid: string; detail: WorkspaceDetail; onSaved: () => void }) {
  const ws = detail.workspace;
  const canAdmin = detail.role !== "editor";
  const [enabled, setEnabled] = useState(ws.planReminderEnabled);
  const [days, setDays] = useState(ws.planReminderDays);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEnabled(ws.planReminderEnabled);
    setDays(ws.planReminderDays);
  }, [ws.planReminderEnabled, ws.planReminderDays]);

  const draftDay = Number(draft);
  const draftValid = Number.isInteger(draftDay) && draftDay >= 1 && draftDay <= REMINDER_MAX_DAYS && !days.includes(draftDay);
  const addDay = () => {
    if (!draftValid || days.length >= REMINDER_MAX_COUNT) return;
    setDays([...days, draftDay].sort((a, b) => b - a));
    setDraft("");
  };
  const expiry = ws.plan !== "free" && ws.planExpiresAt ? new Date(ws.planExpiresAt).toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" }) : null;

  return (
    <Card title="Pengingat langganan" icon={<Bell className="size-4" />} desc="Plan dibayar di muka dan tidak diperpanjang otomatis. Owner workspace diingatkan lewat email sebelum plan berakhir.">
      <div className="space-y-4">
        <p className="text-xs text-muted">
          {expiry ? `Plan ${detail.ai.planName} aktif sampai ${expiry}.` : "Plan Gratis tidak punya masa aktif; pengingat berlaku setelah upgrade."}
        </p>
        {canAdmin ? (
          <>
            <Toggle checked={enabled} onChange={setEnabled} label="Kirim email pengingat" desc="Dikirim ke owner workspace, terlepas dari pengaturan notifikasi di menu Akun." />
            {enabled && (
              <Field label="Kirim pada" hint={`hari sebelum plan berakhir, maks. ${REMINDER_MAX_COUNT} waktu`}>
                <div className="flex flex-wrap items-center gap-2">
                  {days.map((d) => (
                    <span key={d} className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel-2 py-1 pl-2.5 pr-1 text-xs">
                      H-{d}
                      <button
                        type="button"
                        aria-label={`Hapus H-${d}`}
                        disabled={days.length === 1}
                        onClick={() => setDays(days.filter((x) => x !== d))}
                        className="rounded p-0.5 text-muted hover:text-fg disabled:opacity-30"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                  {days.length < REMINDER_MAX_COUNT && (
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addDay();
                      }}
                    >
                      <Input type="number" min={1} max={REMINDER_MAX_DAYS} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="hari" className="h-8 w-20" />
                      <Button type="submit" size="sm" variant="ghost" disabled={!draftValid} icon={<Plus className="size-3" />}>
                        Tambah
                      </Button>
                    </form>
                  )}
                </div>
              </Field>
            )}
            <Button
              variant="primary"
              loading={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await api(`/api/workspaces/${wid}`, { method: "PATCH", json: { planReminderEnabled: enabled, planReminderDays: days } });
                  onSaved();
                  toast.ok("Pengingat disimpan");
                } catch (e) {
                  toast.error(e);
                } finally {
                  setSaving(false);
                }
              }}
            >
              Simpan
            </Button>
          </>
        ) : (
          <p className="text-sm">{ws.planReminderEnabled ? `Aktif: ${ws.planReminderDays.map((d) => `H-${d}`).join(", ")}` : "Nonaktif"}</p>
        )}
      </div>
    </Card>
  );
}

function Settings() {
  const { wid } = useParams<{ wid: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { mutate: mutateMe } = useMe();
  const { data, mutate } = useSWR<WorkspaceDetail>(`/api/workspaces/${wid}`, fetcher);
  const { data: integ, mutate: mutateInteg } = useSWR<Integrations>(`/api/workspaces/${wid}/integrations`, fetcher);
  const [form, setForm] = useState({
    name: "",
    aiMode: "platform" as "platform" | "byok",
    aiTier: "standard" as AiTier,
    aiProvider: "anthropic" as AiProvider,
    aiModel: "",
    aiApiKey: "",
    defaultPrompt: "",
  });
  const [saving, setSaving] = useState(false);
  const [invite, setInvite] = useState({ email: "", role: "editor" as "editor" | "admin" });

  useEffect(() => {
    if (data)
      setForm({
        name: data.workspace.name,
        aiMode: data.workspace.aiMode,
        aiTier: data.workspace.aiTier,
        aiProvider: data.workspace.aiProvider,
        aiModel: data.workspace.aiModel ?? "",
        aiApiKey: "",
        defaultPrompt: data.workspace.defaultPrompt ?? "",
      });
  }, [data]);

  useEffect(() => {
    const connected = params.get("connected");
    const err = params.get("error");
    if (connected) toast.ok(`${PLATFORM_LABEL[connected as Platform] ?? connected} terhubung (${params.get("count") ?? 1} akun)`);
    if (err) toast.error(err);
    if (connected || err) router.replace(`/w/${wid}/settings`);
  }, [params, router, wid]);

  if (!data) {
    return (
      <Shell wid={wid} title="Pengaturan">
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </Shell>
    );
  }
  const canAdmin = data.role !== "editor";

  return (
    <Shell wid={wid} title="Pengaturan workspace">
      <div className="mx-auto max-w-3xl space-y-5 p-6">
        <Card title="Akun sosial media" icon={<Link2 className="size-4" />} desc="Hubungkan akun untuk upload & jadwal posting otomatis lewat API resmi.">
          <div className="grid gap-3 sm:grid-cols-2">
            {PLATFORMS.map((p) => {
              const cfg = integ?.platforms.find((x) => x.id === p);
              const connectedCount = integ?.accounts.filter((a) => a.platform === p).length ?? 0;
              return (
                <div key={p} className="rounded-xl border border-line bg-panel-2 p-3">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <PlatformIcon p={p} className="size-4" />
                    {PLATFORM_LABEL[p]}
                    {connectedCount > 0 && (
                      <Badge tone="ok" className="ml-auto">
                        <Check className="size-3" />
                        {connectedCount > 1 ? `${connectedCount} akun` : "Terhubung"}
                      </Badge>
                    )}
                  </div>
                  {p === "instagram" && (
                    <p className="mt-1 text-[11px] text-muted">Akun Bisnis/Kreator yang terhubung ke Facebook Page. Reels selalu publik.</p>
                  )}
                  <div className="mt-3">
                    {cfg?.configured ? (
                      <a href={canAdmin ? `/api/integrations/${p}/connect?workspaceId=${wid}` : undefined}>
                        <Button
                          size="sm"
                          variant={connectedCount > 0 ? "ghost" : "outline"}
                          className="w-full"
                          disabled={!canAdmin}
                          icon={<Plus className="size-3" />}
                        >
                          {connectedCount > 0 ? "Tambah akun lain" : "Hubungkan"}
                        </Button>
                      </a>
                    ) : (
                      <p className="text-[11px] text-muted">Belum dikonfigurasi di server (.env). Lihat README.</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {integ?.accounts.length ? (
            <div className="mt-4 divide-y divide-line rounded-xl border border-line">
              {integ.accounts.map((a) => (
                <div key={a.id} className="flex items-center gap-3 px-3 py-2.5">
                  {a.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.avatarUrl} alt="" className="size-7 rounded-full" />
                  ) : (
                    <span className="flex size-7 items-center justify-center rounded-full bg-panel-3">
                      <PlatformIcon p={a.platform} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{a.displayName}</p>
                    <p className="text-[11px] text-muted">{PLATFORM_LABEL[a.platform]}</p>
                  </div>
                  {canAdmin && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={async () => {
                        if (!confirm(`Putuskan ${a.displayName}? Jadwal posting akun ini ikut terhapus.`)) return;
                        await api(`/api/integrations/accounts/${a.id}`, { method: "DELETE" }).catch(toast.error);
                        mutateInteg();
                      }}
                    >
                      Putuskan
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ) : null}
        </Card>

        <Card title="AI asisten" icon={<Bot className="size-4" />} desc="AI yang dipakai untuk menyarankan clip di workspace ini.">
          <div className="space-y-4">
            <Field label="Nama workspace">
              <Input value={form.name} disabled={!canAdmin} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Sumber AI">
              <Segmented
                value={form.aiMode}
                onChange={(aiMode) => setForm({ ...form, aiMode })}
                options={[
                  { value: "platform", label: "Klipin AI (pakai kredit)" },
                  {
                    value: "byok",
                    label: (
                      <span className="flex items-center justify-center gap-1.5">
                        API key sendiri {!data.ai.byokAllowed && <Badge tone="accent">Kreator+</Badge>}
                      </span>
                    ),
                  },
                ]}
              />
            </Field>
            {form.aiMode === "platform" ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {(["standard", "premium"] as AiTier[]).map((t) => {
                  const locked = t === "premium" && !data.ai.premiumAllowed;
                  const tier = data.ai.tiers[t];
                  return (
                    <button
                      key={t}
                      type="button"
                      disabled={!canAdmin}
                      onClick={() => setForm({ ...form, aiTier: t })}
                      className={`rounded-xl border p-3 text-left transition ${form.aiTier === t ? "border-ai bg-ai-soft" : "border-line bg-panel-2 hover:border-fg/30"}`}
                    >
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {t === "standard" ? "Standar" : "Premium"}
                        {locked && <Badge tone="accent">Kreator+</Badge>}
                        {!tier.configured && <Badge tone="warn">belum diatur</Badge>}
                      </span>
                      <span className="mt-1 block text-[11px] text-muted">
                        {t === "standard"
                          ? "Cepat & hemat. 1 kredit + 1 per 60 menit video."
                          : "Pilihan momen lebih tajam. 8 + 0,5/menit video + 1/clip."}
                      </span>
                      <span className="mt-1 block font-mono text-[10px] text-muted">{tier.model}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-line p-3">
                <p className="text-[11px] text-muted">Saran AI tidak memotong kredit; biaya AI ditagih langsung oleh provider ke akunmu. Import dan render tetap memakai kredit.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Provider">
                    <Select
                      className="h-9"
                      value={form.aiProvider}
                      onChange={(aiProvider) => setForm({ ...form, aiProvider })}
                      options={data.ai.byokProviders.map((p) => ({ value: p.id, label: p.label }))}
                    />
                  </Field>
                  <Field label="Model" hint={`default: ${data.ai.byokProviders.find((p) => p.id === form.aiProvider)?.defaultModel}`}>
                    <Input value={form.aiModel} placeholder="kosongkan untuk default" disabled={!canAdmin} onChange={(e) => setForm({ ...form, aiModel: e.target.value })} />
                  </Field>
                </div>
                <Field
                  label="API key"
                  hint={data.workspace.aiKeySet ? `tersimpan: ${data.workspace.aiKeyHint}` : "dicek ke provider sebelum disimpan, disimpan terenkripsi"}
                >
                  <div className="flex gap-2">
                    <Input
                      type="password"
                      autoComplete="off"
                      value={form.aiApiKey}
                      disabled={!canAdmin}
                      placeholder={data.workspace.aiKeySet ? "isi untuk mengganti key" : "sk-…"}
                      onChange={(e) => setForm({ ...form, aiApiKey: e.target.value })}
                    />
                    {data.workspace.aiKeySet && canAdmin && (
                      <Button
                        variant="ghost"
                        onClick={async () => {
                          if (!confirm("Hapus API key? Workspace kembali memakai Klipin AI.")) return;
                          try {
                            await api(`/api/workspaces/${wid}`, { method: "PATCH", json: { aiApiKey: null, aiMode: "platform" } });
                            mutate();
                            toast.ok("API key dihapus");
                          } catch (e) {
                            toast.error(e);
                          }
                        }}
                      >
                        Hapus
                      </Button>
                    )}
                  </div>
                </Field>
              </div>
            )}
            {((form.aiMode === "byok" && !data.ai.byokAllowed) || (form.aiMode === "platform" && form.aiTier === "premium" && !data.ai.premiumAllowed)) && (
              <p className="rounded-lg bg-accent-soft px-3 py-2 text-xs">
                Fitur ini tersedia mulai plan Kreator (plan sekarang: {data.ai.planName}).{" "}
                <Link href={`/w/${wid}/billing`} className="font-medium underline underline-offset-2">
                  Lihat plan
                </Link>
              </p>
            )}
            <Field label="Preferensi default" hint="dipakai jika prompt kosong">
              <Textarea rows={3} value={form.defaultPrompt} disabled={!canAdmin} onChange={(e) => setForm({ ...form, defaultPrompt: e.target.value })} placeholder="mis. Channel ini tentang podcast bisnis; pilih insight yang paling actionable." />
            </Field>
            {canAdmin && (
              <Button
                variant="primary"
                loading={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await api(`/api/workspaces/${wid}`, {
                      method: "PATCH",
                      json: {
                        name: form.name,
                        aiMode: form.aiMode,
                        aiTier: form.aiTier,
                        aiProvider: form.aiProvider,
                        aiModel: form.aiModel || null,
                        ...(form.aiApiKey ? { aiApiKey: form.aiApiKey } : {}),
                        defaultPrompt: form.defaultPrompt || null,
                      },
                    });
                    setForm((f) => ({ ...f, aiApiKey: "" }));
                    mutate();
                    mutateMe();
                    toast.ok("Tersimpan");
                  } catch (e) {
                    toast.error(e);
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                Simpan
              </Button>
            )}
          </div>
        </Card>

        {data.ai.billing && <PlanReminderCard wid={wid} detail={data} onSaved={() => mutate()} />}

        <Card
          title={`Anggota (${data.members.length} / ${data.seatLimit})`}
          icon={<Users className="size-4" />}
          desc="Undang user yang sudah terdaftar. Batas anggota mengikuti plan; tambah kursi di menu Langganan."
        >
          {canAdmin && (
            <div className="mb-4 flex gap-2">
              <Input placeholder="email@teman.com" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
              <Select className="h-9 w-28" value={invite.role} onChange={(role) => setInvite({ ...invite, role })} options={[{ value: "editor", label: "Editor" }, { value: "admin", label: "Admin" }]} />
              <Button
                variant="primary"
                onClick={async () => {
                  try {
                    await api(`/api/workspaces/${wid}/members`, { method: "POST", json: invite });
                    setInvite({ email: "", role: "editor" });
                    mutate();
                  } catch (e) {
                    toast.error(e);
                  }
                }}
              >
                Tambah
              </Button>
            </div>
          )}
          <div className="divide-y divide-line rounded-xl border border-line">
            {data.members.map((m) => (
              <div key={m.userId} className="flex items-center gap-3 px-3 py-2.5">
                <span className="flex size-7 items-center justify-center rounded-full bg-panel-3 text-xs font-semibold">{m.name.slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{m.name}</p>
                  <p className="truncate text-[11px] text-muted">{m.email}</p>
                </div>
                <Badge tone={m.role === "owner" ? "accent" : "neutral"}>{m.role}</Badge>
                {canAdmin && m.role !== "owner" && (
                  <button
                    className="text-muted hover:text-bad"
                    onClick={async () => {
                      await api(`/api/workspaces/${wid}/members/${m.userId}`, { method: "DELETE" }).catch(toast.error);
                      mutate();
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </Card>

        {data.role === "owner" && (
          <section className="rounded-2xl border border-bad/30 p-5">
            <h2 className="text-sm font-semibold text-bad">Hapus workspace</h2>
            <p className="mt-1 text-xs text-muted">Semua proyek, clip, dan koneksi akun di workspace ini akan dihapus permanen.</p>
            <Button
              className="mt-3"
              variant="danger"
              onClick={async () => {
                if (prompt(`Ketik "${data.workspace.name}" untuk konfirmasi`) !== data.workspace.name) return;
                try {
                  await api(`/api/workspaces/${wid}`, { method: "DELETE" });
                  router.replace("/dashboard");
                } catch (e) {
                  toast.error(e);
                }
              }}
            >
              Hapus workspace
            </Button>
          </section>
        )}
      </div>
    </Shell>
  );
}
