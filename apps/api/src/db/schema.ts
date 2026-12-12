import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  real,
  boolean,
  jsonb,
  primaryKey,
  index,
  uniqueIndex,
  customType,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import type { Aspect, VideoQuality } from "../lib/genmedia/engine.js";
import { mergeDesign, type ClipDesign, type TextLook } from "../lib/design.js";
import type { AiTier, BillingInterval, PlanId } from "../lib/plans.js";
import type { Platform, Privacy } from "../lib/platforms.js";
import type { Narrator } from "../lib/tts/index.js";

export type Segment = { start: number; end: number; text: string };
/** Latest public counters of a published post, pulled from the platform API (missing = not available there). */
export type PostStats = { views?: number; likes?: number; comments?: number; shares?: number };
/** "anthropic"/"openai" = platform or BYOK; the others are BYOK presets for OpenAI-compatible APIs. */
export type AiProvider = "anthropic" | "openai" | "openrouter" | "groq" | "gemini" | "deepseek";
type AiMode = "platform" | "byok";

/**
 * A clip's design (jsonb). Every read is completed with today's defaults, so fields added to the design later are
 * present on clips saved before them — for the editor, the renderer and validation of the edited design alike.
 */
const clipDesign = customType<{ data: ClipDesign; driverData: string }>({
  dataType: () => "jsonb",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => mergeDesign(typeof value === "string" ? JSON.parse(value) : value),
});

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  /** Null for accounts created through Google sign-in that never set a password. */
  passwordHash: text("password_hash"),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Google account "sub" for "Sign in with Google". */
  googleId: text("google_id").unique(),
  /** Embedded in every session JWT; bumping it revokes all sessions of this user. */
  tokenVersion: integer("token_version").notNull().default(0),
  /** Product emails (render finished, publish failed, credits running low). Account emails are always sent. */
  emailNotifications: boolean("email_notifications").notNull().default(true),
  /** Code in this user's invite link (created on first use). */
  referralCode: text("referral_code").unique(),
  /** Who invited this user; both get bonus credits once this user's workspace makes its first payment. */
  referredBy: uuid("referred_by"),
  referralRewardedAt: timestamp("referral_rewarded_at", { withTimezone: true }),
  ...timestamps,
});

/**
 * Operator accounts for /admin. Separate from studio users: their own login and session cookie, no workspaces.
 * Every admin has the same access. The first one is created with src/scripts/create-admin.ts.
 */
export const admins = pgTable("admins", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  /** Embedded in every admin session JWT; bumping it revokes all sessions of this admin. */
  tokenVersion: integer("token_version").notNull().default(0),
  /** Admin who added this one; null for admins created from the command line. */
  createdBy: uuid("created_by").references((): AnyPgColumn => admins.id, { onDelete: "set null" }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  ...timestamps,
});

export type AuthTokenKind = "verify_email" | "reset_password";

/** One-time tokens sent by email. Only the SHA-256 hash is stored. */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<AuthTokenKind>().notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** For verify_email: the address being verified (so an email change invalidates old links). */
    email: text("email").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId, t.kind)],
);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** "platform" = Klipin AI (paid in credits), "byok" = the workspace's own API key. */
  aiMode: text("ai_mode").$type<AiMode>().notNull().default("platform"),
  aiTier: text("ai_tier").$type<AiTier>().notNull().default("standard"),
  /** BYOK only: provider, model and AES-256-GCM encrypted API key. */
  aiProvider: text("ai_provider").$type<AiProvider>().notNull().default("anthropic"),
  aiModel: text("ai_model"),
  aiApiKey: text("ai_api_key"),
  /** Default preference prompt applied when the user leaves the prompt empty. */
  defaultPrompt: text("default_prompt"),
  /** Style preset that new clips start from; null = the built-in default design. */
  defaultPresetId: uuid("default_preset_id").references((): AnyPgColumn => designPresets.id, { onDelete: "set null" }),

  // ── Billing (prepaid via Midtrans). Credits are consumed rollover → monthly → topup.
  plan: text("plan").$type<PlanId>().notNull().default("free"),
  planInterval: text("plan_interval").$type<BillingInterval>(),
  /** Null on the free plan. When it passes, the workspace falls back to free at the next credit period. */
  planExpiresAt: timestamp("plan_expires_at", { withTimezone: true }),
  extraSeats: integer("extra_seats").notNull().default(0),
  /** Only the first workspace a user owns gets the free monthly credits. */
  freeCredits: boolean("free_credits").notNull().default(true),
  creditsMonthly: integer("credits_monthly").notNull().default(0),
  creditsRollover: integer("credits_rollover").notNull().default(0),
  creditsTopup: integer("credits_topup").notNull().default(0),
  creditsTopupExpiresAt: timestamp("credits_topup_expires_at", { withTimezone: true }),
  creditsPeriodStart: timestamp("credits_period_start", { withTimezone: true }),
  /** Null = never granted; the worker grants the first period on its next tick. */
  creditsPeriodEnd: timestamp("credits_period_end", { withTimezone: true }),
  /** Last "credits running low" email, so the owner gets it at most once a week. */
  lowCreditNotifiedAt: timestamp("low_credit_notified_at", { withTimezone: true }),
  /** Email the owner before a paid plan expires (plans are prepaid, nothing renews automatically). */
  planReminderEnabled: boolean("plan_reminder_enabled").notNull().default(true),
  /** Days before planExpiresAt at which a reminder goes out. */
  planReminderDays: integer("plan_reminder_days").array().notNull().default([7, 1]),
  /** The expiry the last reminder was about, and its day threshold; a renewal changes the expiry and starts over. */
  planRemindedExpiry: timestamp("plan_reminded_expiry", { withTimezone: true }),
  planRemindedDays: integer("plan_reminded_days"),
  ...timestamps,
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"owner" | "admin" | "editor">().notNull().default("editor"),
    /** Optional cap on credits this member may spend per credit period. */
    monthlyCreditLimit: integer("monthly_credit_limit"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export type ProjectStatus =
  | "queued"
  | "downloading"
  | "processing"
  | "transcribing"
  | "ready"
  | "failed";
/** A project in one of these is not being worked on: it can be worked on again (retried, transcribed) or deleted. */
export const FINISHED_STATUSES: ProjectStatus[] = ["ready", "failed"];

/**
 * "series": assembled from an AI series episode (see `episodes`); "compilation": joined from moments of other
 * projects (see `compilations`); "prompt": one video generated from the user's prompt (see `promptVideos`). None of
 * them is imported.
 */
export type ProjectSource = "upload" | "youtube" | "series" | "compilation" | "prompt";

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    sourceType: text("source_type").$type<ProjectSource>().notNull(),
    sourceUrl: text("source_url"),
    language: text("language").$type<"id" | "en" | "auto">().notNull().default("auto"),
    status: text("status").$type<ProjectStatus>().notNull().default("queued"),
    stage: text("stage"),
    progress: integer("progress").notNull().default(0),
    error: text("error"),
    durationSec: real("duration_sec"),
    width: integer("width"),
    height: integer("height"),
    fps: real("fps"),
    hasThumbnail: boolean("has_thumbnail").notNull().default(false),
    /**
     * Imported (upload/youtube) rows are the workspace's Gallery videos. A video becomes a clip project, listed under
     * Projects, when clip work starts on it ("Klip dari video", AI suggestions or a hand-made clip); videos imported
     * only as compilation sources stay in the Gallery.
     */
    clipProject: boolean("clip_project").notNull().default(false),
    /** Normalised (0..1) peak amplitude per bucket, used to draw the timeline waveform. */
    waveform: jsonb("waveform").$type<{ bucketSec: number; peaks: number[] }>(),
    /** Set when the source video was deleted after the plan's retention period. */
    sourceExpiredAt: timestamp("source_expired_at", { withTimezone: true }),
    /** Last "clips ready" email: clips rendered after this are in the next one. */
    renderNotifiedAt: timestamp("render_notified_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("projects_workspace_idx").on(t.workspaceId)],
);

export const transcripts = pgTable(
  "transcripts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    source: text("source").$type<"youtube" | "whisper" | "manual">().notNull(),
    segments: jsonb("segments").$type<Segment[]>().notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("transcripts_project_lang_idx").on(t.projectId, t.language)],
);

export const suggestionRuns = pgTable("suggestion_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  prompt: text("prompt").notNull(),
  provider: text("provider").$type<AiProvider>().notNull(),
  model: text("model").notNull(),
  /** presetId: style preset for the new clips (set by channel watches); absent = the workspace default preset. */
  options: jsonb("options")
    .$type<{ count: number; minSec: number; maxSec: number; autoRender?: boolean; presetId?: string | null }>()
    .notNull(),
  status: text("status").$type<"queued" | "running" | "done" | "failed">().notNull().default("queued"),
  error: text("error"),
  mode: text("mode").$type<AiTier | "byok">(),
  credits: integer("credits").notNull().default(0),
  chargeId: uuid("charge_id"),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  cacheReadTokens: integer("cache_read_tokens"),
  cacheWriteTokens: integer("cache_write_tokens"),
  /** What this run cost us (platform models only), for margin monitoring. */
  costUsd: real("cost_usd"),
  ...timestamps,
});

export type ClipStatus = "suggested" | "approved" | "rejected" | "rendering" | "rendered" | "failed";
export type ClipAspect = "9:16" | "1:1" | "16:9" | "original";

export const clips = pgTable(
  "clips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => suggestionRuns.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    origin: text("origin").$type<"ai" | "manual">().notNull(),
    status: text("status").$type<ClipStatus>().notNull().default("suggested"),
    title: text("title").notNull(),
    reason: text("reason"),
    score: integer("score"),
    startSec: real("start_sec").notNull(),
    endSec: real("end_sec").notNull(),
    caption: text("caption"),
    hashtags: jsonb("hashtags").$type<string[]>().notNull().default([]),
    /** Add where the video comes from (the YouTube link, or a compilation's source videos) to the post caption. */
    creditSource: boolean("credit_source").notNull().default(true),
    /** Opening hook line suggested by AI (used by the opening template). */
    hook: text("hook"),
    aspect: text("aspect").$type<ClipAspect>().notNull().default("9:16"),
    /** Full visual design: background, video layout, watermark, captions, headline, opening. */
    design: clipDesign("design").notNull(),
    /** Translated captions (source-time segments of this clip only); null = captions from the transcript. */
    captionSegments: jsonb("caption_segments").$type<Segment[]>(),
    captionLang: text("caption_lang"),
    progress: integer("progress").notNull().default(0),
    error: text("error"),
    renderedAt: timestamp("rendered_at", { withTimezone: true }),
    outputBytes: integer("output_bytes"),
    /** Second of the rendered file used as its cover (Klipin thumbnail and the posts' thumbnail); null before rendering. */
    coverSec: real("cover_sec"),
    /** Set when the rendered file was deleted after the plan's retention period. */
    fileExpiredAt: timestamp("file_expired_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("clips_project_idx").on(t.projectId)],
);

/** Named, reusable clip styles of a workspace (layout, captions, watermark, opening), without per-clip content. */
export const designPresets = pgTable(
  "design_presets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    design: clipDesign("design").notNull(),
    ...timestamps,
  },
  (t) => [index("design_presets_workspace_idx").on(t.workspaceId)],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"image" | "audio" | "video">().notNull(),
    name: text("name").notNull(),
    ext: text("ext").notNull(),
    bytes: integer("bytes").notNull(),
    durationSec: real("duration_sec"),
    width: integer("width"),
    height: integer("height"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assets_workspace_idx").on(t.workspaceId)],
);

export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    platform: text("platform").$type<Platform>().notNull(),
    externalId: text("external_id").notNull(),
    displayName: text("display_name").notNull(),
    avatarUrl: text("avatar_url"),
    /** AES-256-GCM encrypted tokens. */
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [uniqueIndex("social_unique_idx").on(t.workspaceId, t.platform, t.externalId)],
);

export const postingSchedules = pgTable(
  "posting_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    socialAccountId: uuid("social_account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    /** Local posting times "HH:MM". */
    times: jsonb("times").$type<string[]>().notNull().default([]),
    /** Days of week 0=Sunday..6=Saturday. */
    days: jsonb("days").$type<number[]>().notNull().default([0, 1, 2, 3, 4, 5, 6]),
    timezone: text("timezone").notNull().default("Asia/Jakarta"),
    privacy: text("privacy").$type<Privacy>().notNull().default("public"),
    /** Automatically queue every newly rendered clip of this workspace into the next free slot. */
    autoQueue: boolean("auto_queue").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("schedule_account_idx").on(t.socialAccountId)],
);

export const publications = pgTable(
  "publications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clipId: uuid("clip_id")
      .notNull()
      .references(() => clips.id, { onDelete: "cascade" }),
    /** Null for manual posts (user downloaded the clip and uploaded it themselves). */
    socialAccountId: uuid("social_account_id").references(() => socialAccounts.id, { onDelete: "set null" }),
    method: text("method").$type<"api" | "manual">().notNull().default("api"),
    platform: text("platform").$type<Platform>().notNull(),
    title: text("title").notNull(),
    description: text("description"),
    /** YouTube keyword tags (snippet.tags). Hashtags live inside the description for every platform. */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    privacy: text("privacy").$type<Privacy>().notNull().default("public"),
    status: text("status")
      .$type<"scheduled" | "queued" | "uploading" | "processing" | "published" | "failed">()
      .notNull()
      .default("queued"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    externalId: text("external_id"),
    url: text("url"),
    error: text("error"),
    /** Something that went wrong after the post itself succeeded (e.g. the thumbnail was not applied). */
    warning: text("warning"),
    stats: jsonb("stats").$type<PostStats>(),
    statsAt: timestamp("stats_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("publications_clip_idx").on(t.clipId), index("publications_due_idx").on(t.status, t.scheduledAt)],
);

/** review = render, then email a preview link and wait for a decision; auto = post as soon as the clips are rendered. */
type WatchMode = "review" | "auto";
/** queue = next free slot of the account's posting schedule (now when it has none); now = post right away. */
type WatchTiming = "queue" | "now";
export type ChannelVideoStatus = "processing" | "review" | "published" | "rejected" | "expired" | "failed" | "skipped";

/** A YouTube channel the workspace follows: each new video is imported, clipped, rendered and (after review) posted. */
export const channelWatches = pgTable(
  "channel_watches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Pays for and owns the work (projects, credits, emails); the workspace owner when this user is gone. */
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    channelId: text("channel_id").notNull(),
    channelTitle: text("channel_title").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    mode: text("mode").$type<WatchMode>().notNull().default("review"),
    timing: text("timing").$type<WatchTiming>().notNull().default("queue"),
    /** Social accounts of the workspace the clips are posted to. */
    targetAccountIds: jsonb("target_account_ids").$type<string[]>().notNull().default([]),
    /** Null = the workspace default style preset. */
    presetId: uuid("preset_id").references(() => designPresets.id, { onDelete: "set null" }),
    /** Null = the workspace default prompt. */
    prompt: text("prompt"),
    clipCount: integer("clip_count").notNull().default(3),
    minSec: integer("min_sec").notNull().default(20),
    maxSec: integer("max_sec").notNull().default(60),
    language: text("language").$type<"id" | "en" | "auto">().notNull().default("auto"),
    /** Skip videos longer than this (minutes); null = up to the plan's limit. */
    maxVideoMin: integer("max_video_min"),
    /** Only videos whose title contains one of these (case-insensitive); empty = every video. */
    keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
    /** At most this many videos per 24 hours; later ones wait for the next check. */
    dailyLimit: integer("daily_limit").notNull().default(2),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastError: text("last_error"),
    ...timestamps,
  },
  (t) => [uniqueIndex("channel_watches_channel_idx").on(t.workspaceId, t.channelId)],
);

/** Every new video a watch saw, so each is handled once. */
export const channelVideos = pgTable(
  "channel_videos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    watchId: uuid("watch_id")
      .notNull()
      .references(() => channelWatches.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    title: text("title").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    status: text("status").$type<ChannelVideoStatus>().notNull().default("processing"),
    /** Why it was skipped or failed. */
    note: text("note"),
    /** SHA-256 of the review link token; cleared once decided or expired, which kills the link. */
    reviewTokenHash: text("review_token_hash").unique(),
    reviewExpiresAt: timestamp("review_expires_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("channel_videos_video_idx").on(t.watchId, t.videoId), index("channel_videos_project_idx").on(t.projectId)],
);

type LedgerKind = "grant" | "topup" | "usage" | "refund" | "expire" | "adjust";
export type CreditSplit = { rollover: number; monthly: number; topup: number };

/** Every credit movement. Usage rows are negative; a refund points back at its usage row. */
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind").$type<LedgerKind>().notNull(),
    delta: integer("delta").notNull(),
    /** Which buckets the delta came from / went to. */
    split: jsonb("split").$type<CreditSplit>().notNull(),
    reason: text("reason").notNull(),
    refType: text("ref_type"),
    refId: text("ref_id"),
    /** Usage rows: set once refunded, so a refund can only happen once. */
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("credit_ledger_ws_idx").on(t.workspaceId, t.createdAt),
    index("credit_ledger_user_idx").on(t.workspaceId, t.userId, t.createdAt),
  ],
);

type PaymentStatus = "pending" | "paid" | "failed" | "expired" | "canceled" | "refunded";

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Midtrans order_id. */
    orderId: text("order_id").notNull().unique(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind").$type<"plan" | "topup">().notNull(),
    plan: text("plan").$type<PlanId>(),
    interval: text("interval").$type<BillingInterval>(),
    extraSeats: integer("extra_seats").notNull().default(0),
    packId: text("pack_id"),
    credits: integer("credits").notNull().default(0),
    /** IDR, VAT included. */
    amount: integer("amount").notNull(),
    status: text("status").$type<PaymentStatus>().notNull().default("pending"),
    redirectUrl: text("redirect_url"),
    paymentType: text("payment_type"),
    transactionId: text("transaction_id"),
    lastNotification: jsonb("last_notification").$type<Record<string, unknown>>(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("payments_ws_idx").on(t.workspaceId, t.createdAt)],
);

// ───────────────────────────── AI series ─────────────────────────────

type SeriesLanguage = "id" | "en";

/**
 * An AI video series: a world, a visual style and a fixed cast of iconic characters. Every episode tells a new
 * story with the same characters, kept consistent by their reference images.
 */
export const series = pgTable(
  "series",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    /** The world and tone every episode shares, e.g. "a baby kung fu master protects a busy Jakarta market". */
    premise: text("premise").notNull(),
    /** Visual style of every image and shot, e.g. "Pixar-like 3D animation, warm cinematic light". */
    style: text("style").notNull(),
    aspect: text("aspect").$type<Aspect>().notNull(),
    /** Language of the dialogue spoken in the shots. */
    language: text("language").$type<SeriesLanguage>().notNull(),
    ...timestamps,
  },
  (t) => [index("series_workspace_idx").on(t.workspaceId, t.createdAt)],
);

export type CharacterSheetStatus = "none" | "generating" | "ready" | "failed";

/** A recurring character of a series. Its sheet (one reference image) keeps it looking the same in every shot. */
export const seriesCharacters = pgTable(
  "series_characters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Look, outfit and personality, used to draw the sheet and to describe the character to the AI writer. */
    description: text("description").notNull(),
    sheetStatus: text("sheet_status").$type<CharacterSheetStatus>().notNull().default("none"),
    sheetError: text("sheet_error"),
    /** Bumped on every new sheet: busts caches and marks the shots generated with an older sheet as outdated. */
    sheetVersion: integer("sheet_version").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("series_characters_series_idx").on(t.seriesId, t.createdAt)],
);

export type EpisodeStatus = "writing" | "draft" | "assembling" | "failed";

/**
 * One episode of a series: the AI writes its shots from the idea, every shot is generated as a video, then the
 * shots are joined into a project (sourceType "series") with one clip, so it is edited and posted like any clip.
 */
export const episodes = pgTable(
  "episodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    idea: text("idea").notNull(),
    /** Length the writer aims for. */
    targetSec: integer("target_sec").notNull(),
    /** Null until the AI has written it. */
    title: text("title"),
    /** The voice reading the shots' narration over the joined video, like a storyteller; null = no narration. */
    narrator: jsonb("narrator").$type<Narrator>(),
    /** "failed" = the AI write failed (retryable); assembly errors keep the episode a "draft" with the error. */
    status: text("status").$type<EpisodeStatus>().notNull().default("writing"),
    error: text("error"),
    /** The project and clip holding the latest assembly; assembling again replaces their files. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    clipId: uuid("clip_id").references(() => clips.id, { onDelete: "set null" }),
    assembledAt: timestamp("assembled_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("episodes_series_idx").on(t.seriesId, t.createdAt)],
);

export type ShotStatus = "idle" | "generating" | "ready" | "failed";

/** One shot of an episode, generated as its own video clip with sound. */
export const episodeShots = pgTable(
  "episode_shots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** What happens, the camera and the sound or spoken line, in the video model's language (English). */
    prompt: text("prompt").notNull(),
    /** Series characters shown with their reference image (the video engine's limit applies). */
    characterIds: jsonb("character_ids").$type<string[]>().notNull().default([]),
    durationSec: integer("duration_sec").notNull(),
    /**
     * What the narrator says over this shot, in the series' language ("" = nothing). Voiced when the episode is
     * joined, so changing it never needs a new shot video.
     */
    narration: text("narration").notNull().default(""),
    /** "idle" = no video yet; a failed generation keeps the previous video, if any. */
    status: text("status").$type<ShotStatus>().notNull().default("idle"),
    error: text("error"),
    /** Quality of the current video; null while there is none. */
    quality: text("quality").$type<VideoQuality>(),
    /** Bumped on every new video (cache busting). */
    videoVersion: integer("video_version").notNull().default(0),
    /** Fingerprint of what the current video was generated from; differs from the shot's own once it is edited. */
    videoSpec: text("video_spec"),
    ...timestamps,
  },
  (t) => [index("episode_shots_episode_idx").on(t.episodeId, t.position)],
);

// ───────────────────────────── Compilations ─────────────────────────────

/** "waiting": some source videos are still being imported; the AI analysis starts once they all are. */
export type CompilationStatus = "waiting" | "analyzing" | "draft" | "assembling" | "failed";
type CompilationAspect = Exclude<ClipAspect, "original">;

/**
 * A "top N moments" short: the AI picks moments on a theme across several ready projects, each moment becomes a clip
 * in its own project, and the rendered clips are joined into one video with a title and numbered labels on top.
 */
export const compilations = pgTable(
  "compilations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** Shown on top of the whole video, e.g. "5 Momen Lucu". */
    title: text("title").notNull(),
    /** What kind of moments to look for. */
    theme: text("theme").notNull(),
    count: integer("count").notNull(),
    minSec: integer("min_sec").notNull(),
    maxSec: integer("max_sec").notNull(),
    aspect: text("aspect").$type<CompilationAspect>().notNull(),
    /** Style preset of the moment clips; null = the workspace default preset. */
    presetId: uuid("preset_id").references(() => designPresets.id, { onDelete: "set null" }),
    /** Look of the title and the moment labels. */
    look: jsonb("look").$type<TextLook>().notNull(),
    /** Projects the moments are picked from, in the order the user chose them. */
    sourceProjectIds: jsonb("source_project_ids").$type<string[]>().notNull(),
    /** "failed" = the AI could not pick the moments (retryable); an assembly failure returns to "draft" with `error`. */
    status: text("status").$type<CompilationStatus>().notNull().default("analyzing"),
    error: text("error"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    clipId: uuid("clip_id").references(() => clips.id, { onDelete: "set null" }),
    assembledAt: timestamp("assembled_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("compilations_workspace_idx").on(t.workspaceId, t.createdAt)],
);

/** One moment of a compilation: a clip in its source project, with the label shown while it plays. */
export const compilationItems = pgTable(
  "compilation_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    compilationId: uuid("compilation_id")
      .notNull()
      .references(() => compilations.id, { onDelete: "cascade" }),
    /** Deleting the clip from its project removes the moment too. */
    clipId: uuid("clip_id")
      .notNull()
      .references(() => clips.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    label: text("label").notNull(),
    ...timestamps,
  },
  (t) => [index("compilation_items_compilation_idx").on(t.compilationId, t.position), uniqueIndex("compilation_items_clip_idx").on(t.compilationId, t.clipId)],
);

// ───────────────────────────── Videos from a prompt ─────────────────────────────

/**
 * One video the video engine generates from the user's own prompt. Its project (sourceType "prompt") is created with
 * it and carries the progress ("downloading" while generating, then "ready" or "failed"); once generated, the project
 * holds one clip that is posted as it is, or with a watermark added in the editor.
 */
export const promptVideos = pgTable(
  "prompt_videos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** Sent to the video engine word for word. */
    prompt: text("prompt").notNull(),
    aspect: text("aspect").$type<Aspect>().notNull(),
    durationSec: integer("duration_sec").notNull(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Set once the video is generated. */
    clipId: uuid("clip_id").references(() => clips.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("prompt_videos_workspace_idx").on(t.workspaceId, t.createdAt)],
);
