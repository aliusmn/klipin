/**
 * Plans, credit rates and AI prices: the single source of truth for billing.
 *
 * Unit: 1 credit costs us at most US$0.004 (≈ Rp72 at Rp18,000/USD) in the worst case of every action below.
 * Before changing a rate or a model, re-check that bound (see docs/PRICING.md).
 * apps/web/lib/credits.ts mirrors the rate functions for estimates in the UI; keep both in sync.
 */

import type { ClipDesign } from "./design.js";
import { imageEngine, videoEngine, type VideoQuality } from "./genmedia/index.js";

export type PlanId = "free" | "creator" | "pro" | "agency";
export type BillingInterval = "month" | "year";
export type AiTier = "standard" | "premium";

export type Plan = {
  id: PlanId;
  name: string;
  /** Prices in IDR, VAT included. Yearly = 10 × monthly (2 months free). */
  priceMonthly: number;
  priceYearly: number;
  credits: number;
  /** Seats included (owner counts). */
  members: number;
  socialAccounts: number;
  /** YouTube channels watched for new videos (auto-clip). */
  channels: number;
  premiumAi: boolean;
  byok: boolean;
  watermark: boolean;
  maxVideoMin: number;
  keepSourceDays: number;
  keepClipDays: number;
  /** Unused monthly credits carry over for one month (at most one month's allowance). */
  rollover: boolean;
  priorityQueue: boolean;
};

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "Gratis",
    priceMonthly: 0,
    priceYearly: 0,
    credits: 60,
    members: 1,
    socialAccounts: 1,
    channels: 0,
    premiumAi: false,
    byok: false,
    watermark: true,
    maxVideoMin: 30,
    keepSourceDays: 7,
    keepClipDays: 14,
    rollover: false,
    priorityQueue: false,
  },
  creator: {
    id: "creator",
    name: "Kreator",
    priceMonthly: 99_000,
    priceYearly: 990_000,
    credits: 600,
    members: 2,
    socialAccounts: 3,
    channels: 2,
    premiumAi: true,
    byok: true,
    watermark: false,
    maxVideoMin: 120,
    keepSourceDays: 30,
    keepClipDays: 60,
    rollover: false,
    priorityQueue: false,
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceMonthly: 249_000,
    priceYearly: 2_490_000,
    credits: 1_800,
    members: 5,
    socialAccounts: 10,
    channels: 10,
    premiumAi: true,
    byok: true,
    watermark: false,
    maxVideoMin: 180,
    keepSourceDays: 60,
    keepClipDays: 90,
    rollover: true,
    priorityQueue: true,
  },
  agency: {
    id: "agency",
    name: "Agency",
    priceMonthly: 599_000,
    priceYearly: 5_990_000,
    credits: 4_500,
    members: 15,
    socialAccounts: 30,
    channels: 30,
    premiumAi: true,
    byok: true,
    watermark: false,
    maxVideoMin: 180,
    keepSourceDays: 90,
    keepClipDays: 180,
    rollover: true,
    priorityQueue: true,
  },
};

export const PLAN_ORDER: PlanId[] = ["free", "creator", "pro", "agency"];
export const planRank = (id: PlanId) => PLAN_ORDER.indexOf(id);
export const isPlanId = (s: string): s is PlanId => (PLAN_ORDER as string[]).includes(s);

/** Extra seat beyond the plan's members, per month (yearly = 10×). */
export const SEAT_PRICE_MONTHLY = 25_000;
export const MAX_EXTRA_SEATS = 50;

/** Top-up packs: valid 12 months, used after the monthly allowance. */
export const TOPUP_PACKS = [
  { id: "topup_300", credits: 300, price: 59_000 },
  { id: "topup_1000", credits: 1_000, price: 179_000 },
  { id: "topup_3000", credits: 3_000, price: 499_000 },
] as const;
/**
 * Referral bonus in top-up credits, paid when an invited user's workspace makes its first payment (≥ Rp59,000).
 * Worst case 300 credits × $0.004 = $1.20 per paying referral.
 */
export const REFERRAL_CREDITS = { inviter: 200, invitee: 100 } as const;

export const TOPUP_VALID_DAYS = 365;

export function planPrice(plan: Plan, interval: BillingInterval, extraSeats: number) {
  const months = interval === "year" ? 10 : 1;
  const base = interval === "year" ? plan.priceYearly : plan.priceMonthly;
  return { base, seats: extraSeats * SEAT_PRICE_MONTHLY * months, total: base + extraSeats * SEAT_PRICE_MONTHLY * months };
}

// ───────────────────────────── Credit rates ─────────────────────────────

const minutes = (sec: number) => Math.max(1, Math.ceil(sec / 60));

/** Download/normalise/store the source: 1 credit per started minute. */
export const importCredits = (durationSec: number) => minutes(durationSec);

/** Local whisper.cpp run (uploads, YouTube without captions, re-transcribe): +1 credit per minute. */
export const whisperCredits = (durationSec: number) => minutes(durationSec);

/** Transcripts are condensed to ≈ 60k tokens, so AI cost stops growing after ~120 minutes. */
const AI_MINUTES_CAP = 120;

export function suggestCredits(mode: AiTier | "byok", durationSec: number, count: number) {
  if (mode === "byok") return 0;
  const m = Math.min(minutes(durationSec), AI_MINUTES_CAP);
  if (mode === "standard") return 1 + Math.ceil(m / 60);
  return Math.ceil(8 + 0.5 * m + count);
}

/**
 * Render (and every re-render): 1 credit per started 30 seconds of the clip. Removing fillers transcribes the clip
 * again word by word, so it adds the whisper rate (render ≈ $0.00225 + whisper ≈ $0.002 per 30 s would not fit one credit).
 */
export function renderCredits(clip: { startSec: number; endSec: number; design: ClipDesign }) {
  const sec = clip.endSec - clip.startSec;
  return Math.max(1, Math.ceil(sec / 30)) + (clip.design.edit.removeFillers ? whisperCredits(sec) : 0);
}

/**
 * AI upload metadata (title, description, hashtags, YouTube tags) for one clip, always on the Standard model:
 * ≈ 2–4k input + ≤ 2.5k output tokens on Haiku 5.5 ≈ $0.0015 worst case, under one credit ($0.004). Free with BYOK.
 */
export const PUBLISH_META_CREDITS = 1;

/**
 * Caption translation of one clip on the Standard model: a clip's lines are ≈ 0.5–2k tokens in and about as
 * many out ≈ $0.0012 worst case on Haiku 5.5, under one credit. Free with BYOK.
 */
export const TRANSLATE_CREDITS = 1;

/** What one credit is worth to us at most, in USD. */
const CREDIT_USD = 0.004;

/** Credits covering a pass-through cost: generated media is charged at what the provider charges us. */
const creditsFor = (usd: number) => Math.ceil(usd / CREDIT_USD);

/**
 * The AI writing an episode's shots on the Standard model: ≈ 2k tokens in and up to 6k out ≈ $0.003, and a reply
 * that breaks the schema gets one repair round, so 2 credits. Free with BYOK.
 */
export const EPISODE_WRITE_CREDITS = 2;

/** The AI writing the narration of an episode's existing shots: ≈ 2k tokens in and a few hundred out. Free with BYOK. */
export const NARRATION_WRITE_CREDITS = 1;

/** Drawing one character sheet with the image engine. */
export const characterSheetCredits = () => creditsFor(imageEngine.usdPerImage);

/** Generating one shot: the video engine's price per second at that quality plus each reference image sent. */
export const shotVideoCredits = (durationSec: number, quality: VideoQuality, references: number) =>
  creditsFor(videoEngine.usdPerSecond[quality] * durationSec + videoEngine.usdPerReference * references);

/** A video from the user's own prompt: one final-quality generation without reference images. */
export const promptVideoCredits = (durationSec: number) => shotVideoCredits(durationSec, "final", 0);

/**
 * Joining an episode's shots into one video: an ffmpeg re-encode like a render, 1 credit per started 30 seconds. The
 * narration's text-to-speech is free.
 */
export const assembleCredits = (durationSec: number) => Math.max(1, Math.ceil(durationSec / 30));

// ───────────────────────────── AI prices (USD per 1M tokens) ─────────────────────────────
// Used only to log what each run cost us, so margins can be monitored. Update when providers change prices.

const AI_PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export type AiUsage = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };

export const sumUsage = (a: AiUsage, b: AiUsage): AiUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
});

export function aiCostUsd(model: string, u: AiUsage): number | null {
  const p = AI_PRICES[model];
  if (!p) return null;
  // Claude Haiku 5.5 is billed at 5× its rates when the prompt exceeds 100k tokens.
  const long = model === "claude-haiku-5-5" && u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens > 100_000 ? 5 : 1;
  return (
    (u.inputTokens * p.input + u.outputTokens * p.output + u.cacheReadTokens * p.cacheRead + u.cacheWriteTokens * p.cacheWrite) *
    long /
    1_000_000
  );
}
