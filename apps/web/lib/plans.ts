/**
 * Public plan catalog for the landing page. Mirrors apps/api/src/lib/plans.ts (the API is authoritative,
 * and the in-app billing page reads the live catalog from it); keep both in sync when prices change.
 */
export type PublicPlan = {
  id: "free" | "creator" | "pro" | "agency";
  name: string;
  tagline: string;
  priceMonthly: number;
  priceYearly: number;
  credits: number;
  members: number;
  socialAccounts: number;
  channels: number;
  premiumAi: boolean;
  byok: boolean;
  watermark: boolean;
  maxVideoMin: number;
  keepSourceDays: number;
  keepClipDays: number;
  rollover: boolean;
  priorityQueue: boolean;
};

export const PUBLIC_PLANS: PublicPlan[] = [
  { id: "free", name: "Gratis", tagline: "Coba dulu, rasakan hasilnya", priceMonthly: 0, priceYearly: 0, credits: 60, members: 1, socialAccounts: 1, channels: 0, premiumAi: false, byok: false, watermark: true, maxVideoMin: 30, keepSourceDays: 7, keepClipDays: 14, rollover: false, priorityQueue: false },
  { id: "creator", name: "Kreator", tagline: "Untuk kreator yang upload rutin", priceMonthly: 99_000, priceYearly: 990_000, credits: 600, members: 2, socialAccounts: 3, channels: 2, premiumAi: true, byok: true, watermark: false, maxVideoMin: 120, keepSourceDays: 30, keepClipDays: 60, rollover: false, priorityQueue: false },
  { id: "pro", name: "Pro", tagline: "Untuk podcast & tim konten", priceMonthly: 249_000, priceYearly: 2_490_000, credits: 1_800, members: 5, socialAccounts: 10, channels: 10, premiumAi: true, byok: true, watermark: false, maxVideoMin: 180, keepSourceDays: 60, keepClipDays: 90, rollover: true, priorityQueue: true },
  { id: "agency", name: "Agency", tagline: "Untuk agensi yang pegang banyak klien", priceMonthly: 599_000, priceYearly: 5_990_000, credits: 4_500, members: 15, socialAccounts: 30, channels: 30, premiumAi: true, byok: true, watermark: false, maxVideoMin: 180, keepSourceDays: 90, keepClipDays: 180, rollover: true, priorityQueue: true },
];

export const planName = (id: string | null) => PUBLIC_PLANS.find((p) => p.id === id)?.name ?? id ?? "–";

export const SEAT_PRICE_MONTHLY = 25_000;

export const TOPUP_PACKS = [
  { credits: 300, price: 59_000 },
  { credits: 1_000, price: 179_000 },
  { credits: 3_000, price: 499_000 },
];

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? process.env.PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, "");
