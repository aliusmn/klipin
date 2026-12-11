"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, Minus, Sparkles } from "lucide-react";
import clsx from "clsx";
import { PUBLIC_PLANS, SEAT_PRICE_MONTHLY, TOPUP_PACKS, type PublicPlan } from "@/lib/plans";
import { importCredits, renderCredits, rupiah, suggestCredits, whisperCredits } from "@/lib/credits";

type Interval = "month" | "year";

export function Pricing() {
  const [interval, setInterval_] = useState<Interval>("year");
  return (
    <div>
      <div className="mx-auto flex w-fit items-center gap-1 rounded-full border border-line bg-panel p-1 text-sm">
        {(["month", "year"] as Interval[]).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setInterval_(v)}
            aria-pressed={interval === v}
            className={clsx(
              "rounded-full px-4 py-1.5 font-medium transition",
              interval === v ? "bg-fg text-bg" : "text-muted hover:text-fg",
            )}
          >
            {v === "month" ? "Bulanan" : "Tahunan"}
            {v === "year" && <span className={clsx("ml-1.5 rounded-full px-1.5 py-0.5 text-[10px]", interval === v ? "bg-accent text-white" : "bg-accent-soft text-accent")}>2 bulan gratis</span>}
          </button>
        ))}
      </div>

      <div className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {PUBLIC_PLANS.map((p) => (
          <PlanCard key={p.id} plan={p} interval={interval} />
        ))}
      </div>

      <div className="mt-6 grid gap-4 text-sm md:grid-cols-2">
        <div className="rounded-2xl border border-line bg-panel p-5">
          <p className="font-semibold">Kredit habis di tengah bulan?</p>
          <p className="mt-1 text-muted">Tambah kapan saja. Top-up berlaku 12 bulan dan dipakai setelah jatah bulanan habis.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {TOPUP_PACKS.map((t) => (
              <span key={t.credits} className="rounded-full border border-line bg-panel-2 px-3 py-1 text-xs">
                <b className="tabular-nums">{t.credits.toLocaleString("id-ID")}</b> kredit · {rupiah(t.price)}
              </span>
            ))}
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-panel p-5">
          <p className="font-semibold">Butuh anggota tim lebih banyak?</p>
          <p className="mt-1 text-muted">
            Tambah kursi {rupiah(SEAT_PRICE_MONTHLY)}/anggota/bulan di plan berbayar mana pun. Batasi pemakaian kredit tiap anggota supaya anggaran tetap terkendali.
          </p>
        </div>
      </div>

      <CreditEstimator />
    </div>
  );
}

function PlanCard({ plan: p, interval }: { plan: PublicPlan; interval: Interval }) {
  const featured = p.id === "pro";
  const monthlyEquivalent = interval === "year" ? Math.round(p.priceYearly / 12) : p.priceMonthly;
  const features: [string, boolean][] = [
    [`${p.credits.toLocaleString("id-ID")} kredit setiap bulan`, true],
    [`${p.members} anggota tim`, true],
    [`${p.socialAccounts} akun sosial media terhubung`, true],
    [p.channels ? `Pantau ${p.channels} channel YouTube, clip otomatis` : "Pantau channel YouTube, clip otomatis", p.channels > 0],
    [`Video sumber sampai ${p.maxVideoMin} menit`, true],
    ["Tanpa watermark", !p.watermark],
    ["AI Premium untuk momen lebih tajam", p.premiumAi],
    ["Pakai API key AI sendiri", p.byok],
    ["Sisa kredit terbawa ke bulan depan", p.rollover],
    ["Antrean render prioritas", p.priorityQueue],
  ];
  return (
    <div
      className={clsx(
        "relative flex flex-col rounded-3xl border p-6",
        featured ? "border-accent bg-panel shadow-[0_30px_80px_-30px_var(--accent)]" : "border-line bg-panel",
      )}
    >
      {featured && (
        <span className="absolute -top-3 left-6 inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white">
          <Sparkles className="size-3" /> Paling populer
        </span>
      )}
      <h3 className="text-lg font-semibold">{p.name}</h3>
      <p className="mt-1 text-sm text-muted">{p.tagline}</p>
      <div className="mt-5 flex items-baseline gap-1">
        <span className="text-4xl font-bold tracking-tight tabular-nums">{p.priceMonthly ? rupiah(monthlyEquivalent) : "Rp0"}</span>
        <span className="text-sm text-muted">/bulan</span>
      </div>
      <p className="mt-1 h-4 text-xs text-muted">
        {p.priceMonthly === 0
          ? "Gratis selamanya"
          : interval === "year"
            ? `Ditagih ${rupiah(p.priceYearly)}/tahun · hemat ${rupiah(p.priceMonthly * 12 - p.priceYearly)}`
            : "Ditagih bulanan, tanpa perpanjangan otomatis"}
      </p>
      <Link
        href="/register"
        className={clsx(
          "mt-6 inline-flex h-11 items-center justify-center rounded-xl text-sm font-semibold transition",
          featured ? "bg-accent text-white hover:brightness-110" : "border border-line bg-panel-2 hover:bg-panel-3",
        )}
      >
        {p.priceMonthly === 0 ? "Mulai gratis" : `Pilih ${p.name}`}
      </Link>
      <ul className="mt-6 space-y-2.5 text-sm">
        {features.map(([label, on]) => (
          <li key={label} className={clsx("flex items-start gap-2", !on && "text-muted/70")}>
            {on ? <Check className="mt-0.5 size-4 shrink-0 text-ok" /> : <Minus className="mt-0.5 size-4 shrink-0" />}
            <span className={clsx(!on && "line-through decoration-muted/40")}>{label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CreditEstimator() {
  const [minutes, setMinutes] = useState(60);
  const [clips, setClips] = useState(10);
  const [clipSec, setClipSec] = useState(45);
  const [captions, setCaptions] = useState(true);
  const [tier, setTier] = useState<"standard" | "premium">("standard");

  const sec = minutes * 60;
  const parts = [
    { label: "Import video", value: importCredits(sec) },
    { label: "Transkrip whisper", value: captions ? 0 : whisperCredits(sec) },
    { label: `Saran AI ${tier === "premium" ? "Premium" : "Standar"}`, value: suggestCredits(tier, sec, clips) },
    { label: `Render ${clips} clip`, value: clips * renderCredits(clipSec, false) },
  ];
  const total = parts.reduce((s, p) => s + p.value, 0);

  return (
    <div className="mt-6 rounded-3xl border border-line bg-panel p-6 md:p-8">
      <div className="grid gap-8 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Kalkulator kredit</p>
          <h3 className="mt-2 text-2xl font-bold tracking-tight">Hitung sendiri, tanpa biaya tersembunyi</h3>
          <p className="mt-2 text-sm text-muted">
            Kredit dipotong hanya untuk proses yang berjalan, dan dikembalikan otomatis kalau prosesnya gagal. Voice-over, publish, dan penjadwalan gratis.
          </p>
          <div className="mt-6 space-y-5 text-sm">
            <Range label="Durasi video" value={minutes} min={5} max={180} step={5} unit="menit" onChange={setMinutes} />
            <Range label="Jumlah clip" value={clips} min={1} max={30} step={1} unit="clip" onChange={setClips} />
            <div>
              <p className="mb-2 font-medium">Panjang tiap clip</p>
              <Choice value={clipSec} onChange={setClipSec} options={[[30, "30 dtk"], [45, "45 dtk"], [60, "60 dtk"], [90, "90 dtk"]]} />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <p className="mb-2 font-medium">Sumber transkrip</p>
                <Choice value={captions} onChange={setCaptions} options={[[true, "Caption YouTube"], [false, "Whisper"]]} />
              </div>
              <div>
                <p className="mb-2 font-medium">AI</p>
                <Choice value={tier} onChange={setTier} options={[["standard", "Standar"], ["premium", "Premium"]]} />
              </div>
            </div>
          </div>
        </div>
        <div className="rounded-2xl bg-panel-2 p-6">
          <p className="text-sm text-muted">Kebutuhan per video</p>
          <p className="mt-1 text-5xl font-bold tracking-tight tabular-nums">
            {total.toLocaleString("id-ID")} <span className="text-lg font-medium text-muted">kredit</span>
          </p>
          <ul className="mt-4 space-y-1.5 border-b border-line pb-4 text-sm">
            {parts.map((p) => (
              <li key={p.label} className="flex justify-between">
                <span className="text-muted">{p.label}</span>
                <span className="tabular-nums">{p.value ? p.value.toLocaleString("id-ID") : "–"}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm font-medium">Dengan jatah bulanan, kamu bisa memproses:</p>
          <ul className="mt-3 space-y-2">
            {PUBLIC_PLANS.map((p) => {
              const tooLong = minutes > p.maxVideoMin;
              const tierLocked = tier === "premium" && !p.premiumAi;
              const n = Math.floor(p.credits / total);
              return (
                <li key={p.id} className="flex items-center justify-between rounded-xl bg-panel px-3 py-2 text-sm">
                  <span className="font-medium">{p.name}</span>
                  <span className={clsx("tabular-nums", (tooLong || tierLocked || n === 0) && "text-muted")}>
                    {tooLong
                      ? `maks ${p.maxVideoMin} menit`
                      : tierLocked
                        ? "AI Premium mulai Kreator"
                        : n === 0
                          ? "perlu top-up"
                          : `≈ ${n.toLocaleString("id-ID")} video / bulan`}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Range({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-2 flex justify-between font-medium">
        {label}
        <span className="tabular-nums text-muted">
          {value} {unit}
        </span>
      </span>
      <input type="range" className="slider w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
    </label>
  );
}

function Choice<T extends string | number | boolean>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-panel-2 p-1">
      {options.map(([v, l]) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={clsx("flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition", value === v ? "bg-panel text-fg shadow-panel" : "text-muted hover:text-fg")}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
