"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { Check, Clipboard, Coins, CreditCard, Gift, History, Receipt, Users, Zap } from "lucide-react";
import { api, fetcher, type Billing, type PaymentRow, type Referral } from "@/lib/api";
import { credits, PUBLISH_META_CREDITS, rupiah, STATUS_LABEL, TRANSLATE_CREDITS } from "@/lib/credits";
import { CreditLedger } from "@/components/CreditLedger";
import { PaymentList } from "@/components/PaymentList";
import { Shell } from "@/components/Shell";
import { Badge, Button, cn, Input, Segmented, Spinner, toast } from "@/components/ui";

export default function BillingPage() {
  return (
    <Suspense>
      <BillingView />
    </Suspense>
  );
}

const date = (s: string | null) => (s ? new Date(s).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "–");

function Card({ title, icon, desc, children, id }: { title: string; icon: React.ReactNode; desc?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-2xl border border-line bg-panel">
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

function BillingView() {
  const { wid } = useParams<{ wid: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { data, mutate } = useSWR<Billing>(`/api/workspaces/${wid}/billing`, fetcher);
  const [interval, setBillingInterval] = useState<"month" | "year">("month");
  const [seats, setSeats] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const synced = useRef(false);
  const [checking, setChecking] = useState<string | null>(null);

  /** Ask Midtrans for an order's status, apply it, and tell the user the outcome. */
  const syncPayment = useCallback(
    (order: string) =>
      api<{ payment: PaymentRow }>(`/api/workspaces/${wid}/billing/payments/${order}/sync`, { method: "POST" })
        .then(({ payment }) => {
          if (payment.status === "paid") toast.ok(payment.kind === "topup" ? `${credits(payment.credits)} masuk ke workspace` : "Pembayaran berhasil, plan aktif");
          else if (payment.status === "pending") toast.info("Pembayaran belum selesai di Midtrans. Cek lagi setelah kamu membayar.");
          else toast.error(`Pembayaran ${STATUS_LABEL[payment.status].toLowerCase()}`);
          mutate();
        })
        .catch(toast.error),
    [wid, mutate],
  );

  // Back from the Midtrans payment page: confirm the status (also works locally, where webhooks can't reach us).
  useEffect(() => {
    const order = params.get("order");
    if (!order || synced.current) return;
    synced.current = true;
    syncPayment(order).finally(() => router.replace(`/w/${wid}/billing`));
  }, [params, wid, router, syncPayment]);

  useEffect(() => {
    if (data) setSeats(data.plan.extraSeats);
  }, [data]);

  if (!data) {
    return (
      <Shell wid={wid} title="Langganan & kredit">
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </Shell>
    );
  }

  async function checkout(json: Record<string, unknown>, key: string) {
    setBusy(key);
    try {
      const res = await api<{ redirectUrl: string }>(`/api/workspaces/${wid}/billing/checkout`, { method: "POST", json });
      window.location.href = res.redirectUrl;
    } catch (e) {
      toast.error(e);
      setBusy(null);
    }
  }

  const { plan, balance, usage } = data;
  const active = plan.id !== "free" && plan.expiresAt && new Date(plan.expiresAt) > new Date();
  const rank = (id: string) => data.catalog.plans.findIndex((p) => p.id === id);
  const grant = plan.id === "free" && !balance.freeCredits ? 0 : plan.credits;
  const barMax = Math.max(grant + balance.rollover + balance.topup, balance.total, 1);

  return (
    <Shell wid={wid} title="Langganan & kredit">
      <div className="mx-auto max-w-5xl space-y-5 p-6">
        {!data.enabled && (
          <p className="rounded-xl border border-line bg-panel-2 px-4 py-3 text-sm text-muted">
            Billing dimatikan di server ini (<code>BILLING_ENABLED=false</code>): semua fitur bebas dipakai tanpa kredit.
          </p>
        )}

        {/* ── Current plan + balance */}
        <section className="grid gap-5 rounded-2xl border border-line bg-panel p-5 md:grid-cols-[1.1fr_1fr]">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Plan {plan.name}</h2>
              {plan.lapsed ? <Badge tone="warn">kedaluwarsa</Badge> : active ? <Badge tone="ok">aktif</Badge> : <Badge>gratis</Badge>}
            </div>
            <p className="mt-1 text-sm text-muted">
              {active
                ? `Aktif sampai ${date(plan.expiresAt)} (${plan.interval === "year" ? "tahunan" : "bulanan"}). Perpanjang sebelum tanggal itu agar tidak turun ke Gratis.`
                : plan.id === "free" && !balance.freeCredits
                  ? "Jatah gratis hanya untuk workspace pertama milikmu. Pilih plan atau beli top-up untuk memakai workspace ini."
                  : "Upgrade untuk kredit lebih banyak, tanpa watermark, AI Premium, dan API key sendiri."}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
              <Stat label="Anggota" value={`${usage.seats} / ${usage.seatLimit}`} />
              <Stat label="Akun sosial" value={`${usage.socialAccounts} / ${plan.socialAccounts}`} />
              <Stat label="Maks video" value={`${plan.maxVideoMin} menit`} />
            </div>
          </div>
          <div className="rounded-xl border border-line bg-panel-2 p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted">Sisa kredit</span>
              <span className="text-[11px] text-muted">reset {date(balance.periodEnd)}</span>
            </div>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{balance.total.toLocaleString("id-ID")}</p>
            <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-panel-3">
              <div className="bg-ai" style={{ width: `${(balance.rollover / barMax) * 100}%` }} />
              <div className="bg-accent" style={{ width: `${(balance.monthly / barMax) * 100}%` }} />
              <div className="bg-ok" style={{ width: `${(balance.topup / barMax) * 100}%` }} />
            </div>
            <ul className="mt-3 space-y-1 text-xs text-muted">
              {balance.rollover > 0 && (
                <Legend color="bg-ai" label="Sisa periode lalu" value={balance.rollover} note={`hangus ${date(balance.periodEnd)}`} />
              )}
              <Legend color="bg-accent" label="Jatah bulanan" value={balance.monthly} note={`dari ${grant.toLocaleString("id-ID")}`} />
              <Legend color="bg-ok" label="Top-up" value={balance.topup} note={balance.topupExpiresAt ? `berlaku s.d. ${date(balance.topupExpiresAt)}` : undefined} />
            </ul>
          </div>
        </section>

        <RateCard />

        {/* ── Plans */}
        {data.canManage && (
          <Card id="plans" title="Pilih plan" icon={<Zap className="size-4" />} desc="Harga sudah termasuk PPN. Bayar lewat Midtrans: QRIS, e-wallet, virtual account, atau kartu.">
            {!data.paymentsEnabled && (
              <p className="mb-4 rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">Pembayaran belum aktif: isi MIDTRANS_SERVER_KEY di server.</p>
            )}
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <Segmented
                className="w-64"
                value={interval}
                onChange={setBillingInterval}
                options={[
                  { value: "month", label: "Bulanan" },
                  { value: "year", label: "Tahunan (2 bulan gratis)" },
                ]}
              />
              <label className="flex items-center gap-2 text-xs text-muted">
                Anggota tambahan
                <Input
                  type="number"
                  min={0}
                  max={data.catalog.maxExtraSeats}
                  value={seats}
                  onChange={(e) => setSeats(Math.max(0, Math.min(data.catalog.maxExtraSeats, Number(e.target.value) || 0)))}
                  className="h-8 w-16 text-xs"
                />
                <span>× {rupiah(data.catalog.seatPriceMonthly * (interval === "year" ? 10 : 1))}</span>
              </label>
            </div>
            <div className="grid gap-3 md:grid-cols-4">
              {data.catalog.plans.map((p) => {
                const isCurrent = p.id === plan.id && !plan.lapsed;
                const downgrade = Boolean(active) && rank(p.id) < rank(plan.id);
                const price = interval === "year" ? p.priceYearly : p.priceMonthly;
                const total = price + (p.id === "free" ? 0 : seats * data.catalog.seatPriceMonthly * (interval === "year" ? 10 : 1));
                return (
                  <div
                    key={p.id}
                    className={cn("flex flex-col rounded-xl border p-4", isCurrent ? "border-accent bg-accent-soft/40" : "border-line bg-panel-2")}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold">{p.name}</h3>
                      {p.id === "pro" && <Badge tone="accent">populer</Badge>}
                    </div>
                    <p className="mt-2 text-xl font-semibold tabular-nums">
                      {p.priceMonthly ? rupiah(price) : "Rp0"}
                      {p.priceMonthly > 0 && <span className="text-xs font-normal text-muted">/{interval === "year" ? "tahun" : "bulan"}</span>}
                    </p>
                    <ul className="mt-3 flex-1 space-y-1.5 text-xs">
                      <Feature>{p.credits.toLocaleString("id-ID")} kredit / bulan</Feature>
                      <Feature>{p.members} anggota</Feature>
                      <Feature>{p.socialAccounts} akun sosial media</Feature>
                      <Feature off={!p.channels}>{p.channels ? `Pantau ${p.channels} channel YouTube` : "Pantau channel YouTube"}</Feature>
                      <Feature>Video sampai {p.maxVideoMin} menit</Feature>
                      <Feature>Simpan video {p.keepSourceDays} hari, clip {p.keepClipDays} hari</Feature>
                      <Feature off={!p.premiumAi}>AI Premium</Feature>
                      <Feature off={!p.byok}>API key AI sendiri</Feature>
                      <Feature off={p.watermark}>Tanpa watermark</Feature>
                      <Feature off={!p.rollover}>Sisa kredit terbawa 1 bulan</Feature>
                      <Feature off={!p.priorityQueue}>Antrean render prioritas</Feature>
                    </ul>
                    {p.id !== "free" && (
                      <Button
                        className="mt-4 w-full"
                        variant={isCurrent ? "outline" : "primary"}
                        disabled={!data.paymentsEnabled || downgrade}
                        loading={busy === p.id}
                        title={downgrade ? "Bisa turun plan setelah masa aktif plan sekarang berakhir" : undefined}
                        onClick={() => checkout({ kind: "plan", plan: p.id, interval, extraSeats: seats }, p.id)}
                      >
                        {isCurrent ? `Perpanjang · ${rupiah(total)}` : downgrade ? "Setelah plan berakhir" : `Pilih · ${rupiah(total)}`}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[11px] text-muted">
              Ganti ke plan lebih tinggi langsung aktif hari ini dengan jatah kredit baru. Sisa kredit periode sekarang tetap bisa dipakai sampai periode
              berikutnya, tapi sisa masa aktif plan lama tidak dikembalikan.
            </p>
          </Card>
        )}

        {/* ── Top-ups */}
        {data.canManage && (
          <Card title="Top-up kredit" icon={<Coins className="size-4" />} desc="Dipakai setelah jatah bulanan habis. Berlaku 12 bulan.">
            <div className="grid gap-3 sm:grid-cols-3">
              {data.catalog.topups.map((t) => (
                <div key={t.id} className="rounded-xl border border-line bg-panel-2 p-4">
                  <p className="text-lg font-semibold">{credits(t.credits)}</p>
                  <p className="text-xs text-muted">
                    {rupiah(t.price)} · {rupiah(Math.round(t.price / t.credits))}/kredit
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3 w-full"
                    disabled={!data.paymentsEnabled}
                    loading={busy === t.id}
                    onClick={() => checkout({ kind: "topup", packId: t.id }, t.id)}
                  >
                    Beli
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        )}

        <ReferralCard />

        {data.canManage && data.members.length > 0 && <MemberUsage wid={wid} data={data} reload={mutate} />}

        <Card title="Riwayat kredit" icon={<History className="size-4" />}>
          <CreditLedger rows={data.ledger} />
        </Card>

        {data.canManage && data.payments.length > 0 && (
          <Card title="Riwayat pembayaran" icon={<Receipt className="size-4" />}>
            <PaymentList
              rows={data.payments}
              action={(p) =>
                p.status === "pending" && (
                  <div className="flex gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      loading={checking === p.orderId}
                      onClick={() => {
                        setChecking(p.orderId);
                        syncPayment(p.orderId).finally(() => setChecking(null));
                      }}
                    >
                      Cek status
                    </Button>
                    {p.redirectUrl && (
                      <a href={p.redirectUrl}>
                        <Button size="xs" variant="outline">
                          Lanjut bayar
                        </Button>
                      </a>
                    )}
                  </div>
                )
              }
            />
          </Card>
        )}
      </div>
    </Shell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-panel-2 px-3 py-2">
      <p className="text-[11px] text-muted">{label}</p>
      <p className="font-medium tabular-nums">{value}</p>
    </div>
  );
}

function Legend({ color, label, value, note }: { color: string; label: string; value: number; note?: string }) {
  return (
    <li className="flex items-center gap-2">
      <span className={cn("size-2 rounded-full", color)} />
      <span className="flex-1">{label}</span>
      <span className="tabular-nums text-fg">{value.toLocaleString("id-ID")}</span>
      {note && <span className="w-36 text-right">{note}</span>}
    </li>
  );
}

function Feature({ children, off }: { children: React.ReactNode; off?: boolean }) {
  return (
    <li className={cn("flex items-start gap-1.5", off && "text-muted line-through decoration-muted/50")}>
      <Check className={cn("mt-0.5 size-3 shrink-0", off ? "opacity-0" : "text-ok")} />
      {children}
    </li>
  );
}

function ReferralCard() {
  const { data } = useSWR<Referral>("/api/referral", fetcher);
  if (!data?.enabled) return null;
  return (
    <Card
      title="Undang teman"
      icon={<Gift className="size-4" />}
      desc={`Teman dapat ${credits(data.bonus.invitee)} saat pembayaran pertamanya, kamu dapat ${credits(data.bonus.inviter)} di workspace pertamamu.`}
    >
      <div className="flex gap-2">
        <Input readOnly value={data.link} className="h-9 text-xs" onFocus={(e) => e.target.select()} />
        <Button
          size="sm"
          variant="outline"
          icon={<Clipboard className="size-3.5" />}
          onClick={() => navigator.clipboard.writeText(data.link).then(() => toast.ok("Link undangan disalin"))}
        >
          Salin
        </Button>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        <Stat label="Mendaftar" value={data.invited.toLocaleString("id-ID")} />
        <Stat label="Sudah bayar" value={data.rewarded.toLocaleString("id-ID")} />
        <Stat label="Kredit didapat" value={credits(data.creditsEarned)} />
      </div>
    </Card>
  );
}

function RateCard() {
  const rows: [string, string][] = [
    ["Import video (caption YouTube tersedia)", "1 kredit / menit video"],
    ["Import + transkrip whisper (upload, YouTube tanpa caption, transkrip ulang)", "+1 kredit / menit video"],
    ["Saran AI Standar", "1 + 1 per 60 menit video"],
    ["Saran AI Premium", "8 + 0,5 per menit video + 1 per clip"],
    ["Saran judul, deskripsi, hashtag & tag (AI)", credits(PUBLISH_META_CREDITS)],
    ["Terjemah caption clip (AI)", credits(TRANSLATE_CREDITS)],
    ["Fitur AI dengan API key sendiri", "gratis"],
    ["Render / render ulang clip", "1 kredit / 30 detik"],
    ["Render dengan hapus kata pengisi", "+1 kredit / menit clip"],
    ["Serial AI: tulis episode, gambar tokoh, video shot", "tertera di tiap tombol"],
    ["Kompilasi: AI memilih momen", "seperti Saran AI, dari total durasi video"],
    ["Kompilasi: render tiap momen", "seperti render clip"],
    ["Gabung video (episode Serial AI, kompilasi)", "1 kredit / 30 detik"],
    ["Voice-over, auto-reframe, hapus jeda diam, publish, jadwal posting", "gratis"],
  ];
  return (
    <Card title="Tarif kredit" icon={<CreditCard className="size-4" />} desc="Kredit dipotong saat proses dimulai dan dikembalikan otomatis jika prosesnya gagal.">
      <div className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
        {rows.map(([a, b]) => (
          <div key={a} className="flex justify-between gap-3 border-b border-line/60 py-1">
            <span className="text-muted">{a}</span>
            <span className="shrink-0 font-medium">{b}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function MemberUsage({ wid, data, reload }: { wid: string; data: Billing; reload: () => void }) {
  const [edit, setEdit] = useState<Record<string, string>>({});
  return (
    <Card title="Pemakaian per anggota" icon={<Users className="size-4" />} desc="Periode ini. Batas kosong = tanpa batas.">
      <div className="divide-y divide-line rounded-xl border border-line text-sm">
        {data.members.map((m) => {
          const value = edit[m.userId] ?? (m.limit == null ? "" : String(m.limit));
          const dirty = edit[m.userId] !== undefined;
          return (
            <div key={m.userId} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">
                {m.name} <span className="text-[11px] capitalize text-muted">· {m.role}</span>
              </span>
              <span className="tabular-nums text-muted">{m.used.toLocaleString("id-ID")} terpakai</span>
              <Input
                className="h-7 w-24 text-xs"
                type="number"
                min={0}
                placeholder="tanpa batas"
                value={value}
                onChange={(e) => setEdit({ ...edit, [m.userId]: e.target.value })}
              />
              <Button
                size="xs"
                variant="outline"
                disabled={!dirty}
                onClick={async () => {
                  try {
                    await api(`/api/workspaces/${wid}/members/${m.userId}`, {
                      method: "PATCH",
                      json: { monthlyCreditLimit: value === "" ? null : Math.max(0, Math.floor(Number(value))) },
                    });
                    const { [m.userId]: _, ...rest } = edit;
                    setEdit(rest);
                    reload();
                    toast.ok("Batas disimpan");
                  } catch (e) {
                    toast.error(e);
                  }
                }}
              >
                Simpan
              </Button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

