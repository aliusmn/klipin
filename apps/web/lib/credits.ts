/**
 * Credit rates for estimates in the UI. Mirrors apps/api/src/lib/plans.ts — the API is authoritative
 * and charges its own numbers; keep both in sync when rates change.
 */
import type { AiTier, PaymentRow } from "./api";

const minutes = (sec: number) => Math.max(1, Math.ceil(sec / 60));

export const importCredits = (sec: number) => minutes(sec);
export const whisperCredits = (sec: number) => minutes(sec);
/** Removing fillers transcribes the clip again, so it adds the whisper rate. */
export const renderCredits = (clipSec: number, removeFillers: boolean) =>
  Math.max(1, Math.ceil(clipSec / 30)) + (removeFillers ? whisperCredits(clipSec) : 0);

export function suggestCredits(mode: AiTier | "byok", sec: number, count: number) {
  if (mode === "byok") return 0;
  const m = Math.min(minutes(sec), 120);
  if (mode === "standard") return 1 + Math.ceil(m / 60);
  return Math.ceil(8 + 0.5 * m + count);
}

/** AI upload metadata (title, description, hashtags, YouTube tags) for one clip; free with BYOK. */
export const PUBLISH_META_CREDITS = 1;
/** Translating one clip's captions; free with BYOK. */
export const TRANSLATE_CREDITS = 1;
const REASON: Record<string, string> = {
  import: "Import video",
  whisper: "Transkrip whisper",
  suggest: "Saran AI",
  render: "Render clip",
  publish_meta: "Saran judul & deskripsi AI",
  translate: "Terjemah caption",
  episode_write: "Tulis episode AI",
  narration_write: "Tulis narasi AI",
  character_sheet: "Gambar tokoh AI",
  shot_video: "Video shot AI",
  prompt_video: "Video dari prompt",
  assemble: "Gabung video",
  // Ledger rows of the removed kids' stories feature keep their labels.
  story_write: "Tulis cerita anak AI",
  story_render: "Render cerita anak",
  referral: "Bonus undang teman",
  period_end: "Sisa kredit periode lalu hangus",
  topup_expired: "Top-up kedaluwarsa",
  downgrade_free: "Plan berakhir, kembali ke Gratis",
  adjust: "Penyesuaian oleh admin",
};

/** Human label of a credit ledger reason. */
export function reasonLabel(reason: string) {
  if (REASON[reason]) return REASON[reason];
  if (reason.startsWith("period_")) return "Jatah kredit bulanan";
  if (reason.startsWith("subscribe_")) return "Langganan dimulai";
  if (reason.startsWith("renew_")) return "Langganan diperpanjang";
  if (reason.startsWith("topup")) return "Top-up kredit";
  return reason;
}

export const STATUS_LABEL: Record<PaymentRow["status"], string> = {
  pending: "Menunggu",
  paid: "Lunas",
  failed: "Gagal",
  expired: "Kedaluwarsa",
  canceled: "Dibatalkan",
  refunded: "Dikembalikan",
};

export const rupiah = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
export const credits = (n: number) => `${n.toLocaleString("id-ID")} kredit`;
