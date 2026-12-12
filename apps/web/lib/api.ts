import type { ClipDesign, TextLook } from "./design";
import type { VoiceRequest } from "./openingAudio";

class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** Pages an unverified (but signed-in) user may stay on. */
const VERIFY_PAGES = ["/verify-pending", "/verify-email"];

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: "include",
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const msg = (body as { error?: string })?.error ?? `Request gagal (${res.status})`;
    const code = (body as { code?: string })?.code;
    if (res.status === 401 && typeof window !== "undefined") {
      // Operator pages have their own login (admins are not studio users).
      const login = location.pathname.startsWith("/admin") ? "/admin/login" : "/login";
      if (!location.pathname.startsWith(login) && !location.pathname.startsWith("/register")) {
        location.href = `${login}?next=${encodeURIComponent(location.pathname)}`;
      }
    }
    if (code === "EMAIL_NOT_VERIFIED" && typeof window !== "undefined" && !VERIFY_PAGES.some((p) => location.pathname.startsWith(p))) {
      location.href = `/verify-pending?next=${encodeURIComponent(location.pathname)}`;
    }
    throw new ApiError(res.status, msg, code);
  }
  return body as T;
}

export const fetcher = <T,>(url: string) => api<T>(url);

/** Upload with progress (fetch has no upload progress). */
export function uploadWithProgress<T>(url: string, form: FormData, onProgress: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress((e.loaded / e.total) * 100);
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as T);
      else reject(new ApiError(xhr.status, (body as { error?: string })?.error ?? `Upload gagal (${xhr.status})`));
    };
    xhr.onerror = () => reject(new ApiError(0, "Koneksi terputus saat upload"));
    xhr.send(form);
  });
}

/**
 * Uploads must reach Fastify directly: the Next.js dev proxy caps request bodies at 10 MB.
 * Behind Caddy (production and docker-compose.dev.yml) /api already goes to Fastify, so same-origin ("") is used;
 * only `npm run dev` without Docker falls back to the API port.
 */
/** Spoken language of a video being imported ("auto": detected). */
export type ImportLanguage = "id" | "en" | "auto";

export const IMPORT_LANGUAGES: { value: ImportLanguage; label: string }[] = [
  { value: "id", label: "🇮🇩 Indonesia" },
  { value: "en", label: "🇬🇧 English" },
  { value: "auto", label: "Deteksi otomatis" },
];

/**
 * Start importing a video into the Gallery, from a YouTube link or an uploaded file; resolves with its id.
 * `clipProject`: also list it under Projects as a clip project.
 */
export async function importVideo(
  wid: string,
  source: { url: string } | { file: File },
  language: ImportLanguage,
  clipProject: boolean,
  onProgress: (pct: number) => void = () => {},
) {
  type Created = { project: { id: string } };
  if ("url" in source) {
    return (await api<Created>(`/api/workspaces/${wid}/projects/youtube`, { method: "POST", json: { url: source.url, language, clipProject } })).project.id;
  }
  const form = new FormData();
  form.append("language", language); // fields must precede the file
  form.append("title", source.file.name);
  form.append("clipProject", String(clipProject));
  form.append("file", source.file);
  return (await uploadWithProgress<Created>(`${uploadOrigin}/api/workspaces/${wid}/projects/upload`, form, onProgress)).project.id;
}

export const uploadOrigin =
  process.env.NEXT_PUBLIC_UPLOAD_ORIGIN ?? (process.env.NODE_ENV === "development" ? "http://localhost:4000" : "");

// ───────────── Types (mirroring the API) ─────────────

type Role = "owner" | "admin" | "editor";
/** Operator account for /admin (separate from studio users). */
export type Admin = { id: string; email: string; name: string; createdAt: string; lastLoginAt: string | null };
export type User = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  /** Product emails: clips ready, publish failed, credits running low. */
  emailNotifications: boolean;
};
export type AuthProviders = { google: boolean; email: boolean };
type WorkspaceSummary = { id: string; name: string; role: Role; projectCount: number };
export type Me = {
  user: User;
  /** True while the studio is locked until the email is verified. */
  mustVerifyEmail: boolean;
  workspaces: WorkspaceSummary[];
};

/** Where to send a freshly signed-in user. */
export function landingFor(me: Me, next?: string | null) {
  if (me.mustVerifyEmail) return `/verify-pending${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return next ?? `/w/${me.workspaces[0].id}`;
}

export type AiProvider = "anthropic" | "openai" | "openrouter" | "groq" | "gemini" | "deepseek";
export type AiTier = "standard" | "premium";
type PlanId = "free" | "creator" | "pro" | "agency";

export type Workspace = {
  id: string;
  name: string;
  aiMode: "platform" | "byok";
  aiTier: AiTier;
  aiProvider: AiProvider;
  aiModel: string | null;
  aiKeySet: boolean;
  aiKeyHint: string | null;
  defaultPrompt: string | null;
  /** Style preset new clips start from; null = the built-in default design. */
  defaultPresetId: string | null;
  plan: PlanId;
  planExpiresAt: string | null;
  planReminderEnabled: boolean;
  /** Days before planExpiresAt, largest first. */
  planReminderDays: number[];
};
/** A named clip style of the workspace (no per-clip hook text). */
export type DesignPreset = { id: string; workspaceId: string; name: string; design: ClipDesign; createdAt: string; updatedAt: string };

export type WorkspaceDetail = {
  workspace: Workspace;
  role: Role;
  members: { userId: string; name: string; email: string; role: Role; monthlyCreditLimit: number | null }[];
  seatLimit: number;
  ai: {
    billing: boolean;
    planName: string;
    premiumAllowed: boolean;
    byokAllowed: boolean;
    tiers: Record<AiTier, { model: string; configured: boolean }>;
    byokProviders: { id: AiProvider; label: string; defaultModel: string }[];
  };
};

export type Plan = {
  id: PlanId;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  credits: number;
  members: number;
  socialAccounts: number;
  /** YouTube channels watched for new videos. */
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
export type LedgerEntry = {
  id: string;
  kind: "grant" | "topup" | "usage" | "refund" | "expire" | "adjust";
  delta: number;
  reason: string;
  refType: string | null;
  refId: string | null;
  refundedAt: string | null;
  createdAt: string;
  userName: string | null;
};
export type PaymentRow = {
  orderId: string;
  kind: "plan" | "topup";
  plan: PlanId | null;
  interval: "month" | "year" | null;
  extraSeats: number;
  credits: number;
  amount: number;
  status: "pending" | "paid" | "failed" | "expired" | "canceled" | "refunded";
  paymentType: string | null;
  redirectUrl: string | null;
  paidAt: string | null;
  createdAt: string;
};
export type Billing = {
  enabled: boolean;
  paymentsEnabled: boolean;
  canManage: boolean;
  plan: Plan & { interval: "month" | "year" | null; expiresAt: string | null; extraSeats: number; lapsed: boolean };
  balance: {
    rollover: number;
    monthly: number;
    topup: number;
    total: number;
    topupExpiresAt: string | null;
    periodStart: string | null;
    periodEnd: string | null;
    freeCredits: boolean;
  };
  usage: { seats: number; seatLimit: number; socialAccounts: number };
  members: { userId: string; name: string; role: Role; used: number; limit: number | null }[];
  ledger: LedgerEntry[];
  payments: PaymentRow[];
  catalog: { plans: Plan[]; seatPriceMonthly: number; maxExtraSeats: number; topups: { id: string; credits: number; price: number }[] };
};

type ProjectStatus = "queued" | "downloading" | "processing" | "transcribing" | "ready" | "failed";
/** Still being worked on (downloaded, generated, processed or transcribed): not ready and not failed. */
export const isWorking = (status: ProjectStatus) => status !== "ready" && status !== "failed";
export type Segment = { start: number; end: number; text: string };

/**
 * "series": an assembled AI series episode (Serial AI); "compilation": joined moments (Kompilasi); "prompt": a video
 * generated from the user's prompt (Video dari prompt). None of them is imported.
 */
export type ProjectSource = "upload" | "youtube" | "series" | "compilation" | "prompt";

/**
 * Projects whose video was made inside Klipin. They are re-made from their series episode, compilation or prompt video
 * (never re-imported), and are reached through it rather than listed in Projects as videos.
 */
export const isAssembled = (source: ProjectSource) => source !== "upload" && source !== "youtube";

/** Whether a failed project is retried from its own page: imports re-import, a prompt video is generated again. */
export const retriesInPlace = (source: ProjectSource) => source !== "series" && source !== "compilation";

/** What a video made in Klipin was made from, shown beside it on its page. */
export type ProjectOrigin =
  | { kind: "series"; seriesId: string; episodeId: string; seriesTitle: string; episodeTitle: string | null }
  | { kind: "compilation"; compilationId: string; title: string; theme: string }
  | { kind: "prompt"; promptVideoId: string; prompt: string; aspect: PromptVideo["aspect"]; durationSec: number };

/** Import a failed project again: download or upload processing from the start. */
export const retryProject = (id: string) => api(`/api/projects/${id}/retry`, { method: "POST" });

/** Turn a Gallery video into a clip project, listed under Projects. */
export const openClipProject = (id: string) => api(`/api/projects/${id}/clip-project`, { method: "POST" });

export const compilationHref = (wid: string, compilationId: string) => `/w/${wid}/compilations/${compilationId}`;
export const projectThumb = (projectId: string) => `/api/projects/${projectId}/thumb`;

/** Where a made-in-Klipin video is managed: its episode, its compilation, or (a prompt video) the Projects list. */
export function originHref(wid: string, o: ProjectOrigin) {
  switch (o.kind) {
    case "series":
      return `/w/${wid}/series/${o.seriesId}/e/${o.episodeId}`;
    case "compilation":
      return compilationHref(wid, o.compilationId);
    case "prompt":
      return `/w/${wid}`;
  }
}

export type Project = {
  id: string;
  workspaceId: string;
  title: string;
  sourceType: ProjectSource;
  sourceUrl: string | null;
  language: "id" | "en" | "auto";
  status: ProjectStatus;
  stage: string | null;
  progress: number;
  error: string | null;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  hasThumbnail: boolean;
  waveform: { bucketSec: number; peaks: number[] } | null;
  sourceExpiredAt: string | null;
  /** A Gallery video with clip work on it, listed under Projects. */
  clipProject: boolean;
  createdAt: string;
  clipCount?: number;
};

type ClipStatus = "suggested" | "approved" | "rejected" | "rendering" | "rendered" | "failed";
export type Aspect = "9:16" | "1:1" | "16:9" | "original";

export type Clip = {
  id: string;
  projectId: string;
  runId: string | null;
  origin: "ai" | "manual";
  status: ClipStatus;
  title: string;
  reason: string | null;
  score: number | null;
  startSec: number;
  endSec: number;
  caption: string | null;
  hashtags: string[];
  /** Add the source video credit (see ProjectDetail.sourceCredit) to the post caption. */
  creditSource: boolean;
  hook: string | null;
  aspect: Aspect;
  design: ClipDesign;
  /** Translated captions (source time); null = captions from the transcript. */
  captionSegments: Segment[] | null;
  captionLang: CaptionLanguage | null;
  progress: number;
  error: string | null;
  renderedAt: string | null;
  outputBytes: number | null;
  fileExpiredAt: string | null;
  updatedAt: string;
};

type Run = {
  id: string;
  prompt: string;
  provider: string;
  model: string;
  mode: AiTier | "byok" | null;
  credits: number;
  status: "queued" | "running" | "done" | "failed";
  error: string | null;
  options: { count: number; minSec: number; maxSec: number; autoRender?: boolean };
  createdAt: string;
};

/** Mirrors apps/api/src/lib/platforms.ts. */
export const PLATFORMS = ["youtube", "tiktok", "facebook", "instagram"] as const;
export type Platform = (typeof PLATFORMS)[number];
const PRIVACY_LABEL = { public: "Publik", unlisted: "Unlisted / teman", private: "Privat / draft" } as const;
export type Privacy = keyof typeof PRIVACY_LABEL;
/** Instagram Reels are always public (the API refuses anything else). */
const privaciesFor = (p: Platform): Privacy[] => (p === "instagram" ? ["public"] : ["public", "unlisted", "private"]);
/** Privacy choices that every one of `platforms` supports. */
export const privacyOptions = (platforms: Platform[]) =>
  (Object.keys(PRIVACY_LABEL) as Privacy[])
    .filter((v) => platforms.every((p) => privaciesFor(p).includes(v)))
    .map((value) => ({ value, label: PRIVACY_LABEL[value] }));
export type PostStats = { views?: number; likes?: number; comments?: number; shares?: number };
/** Mirrors CAPTION_LANGUAGES in apps/api/src/lib/ai.ts. */
export const CAPTION_LANGUAGE_LABEL = { id: "Indonesia", en: "English" } as const;
export type CaptionLanguage = keyof typeof CAPTION_LANGUAGE_LABEL;
type PubStatus = "scheduled" | "queued" | "uploading" | "processing" | "published" | "failed";
export type Publication = {
  id: string;
  clipId: string;
  platform: Platform;
  method: "api" | "manual";
  status: PubStatus;
  url: string | null;
  error: string | null;
  /** A step after a successful post that failed, such as the thumbnail. */
  warning: string | null;
  scheduledAt: string | null;
  createdAt?: string;
  /** Null for manual posts. */
  socialAccountId: string | null;
  accountName: string | null;
  /** Latest views/likes/comments/shares pulled from the platform (project detail only). */
  stats?: PostStats | null;
  clipTitle?: string;
  projectId?: string;
};

/** The transcript in the project language, otherwise the first one (mirrors the API's mainTranscript). */
export const mainTranscript = (d: ProjectDetail) => d.transcripts.find((x) => x.language === d.project.language) ?? d.transcripts[0];

export type ProjectDetail = {
  project: Project;
  role: Role;
  transcripts: { id: string; language: string; source: "youtube" | "whisper" | "manual"; segments: Segment[] }[];
  clips: Clip[];
  runs: Run[];
  publications: Publication[];
  /** Credit line(s) for the source video(s) added to post captions; null when there is nothing to credit. */
  sourceCredit: string | null;
  /** Set for a joined video: where it is made. */
  origin: ProjectOrigin | null;
  /** Set when the video is opened to fine-tune a compilation's moments: `clips` are those moments only. */
  momentsOf: { id: string; title: string } | null;
};

export type SocialAccount = { id: string; platform: Platform; displayName: string; avatarUrl: string | null; expiresAt: string | null };
export type Integrations = { platforms: { id: Platform; configured: boolean }[]; accounts: SocialAccount[] };

/** review = render, then wait for a decision (email link or app); auto = post as soon as the clips are rendered. */
type WatchMode = "review" | "auto";
/** queue = next free slot of the account's posting schedule (now when it has none); now = post right away. */
type WatchTiming = "queue" | "now";
export type ChannelVideoStatus = "processing" | "review" | "published" | "rejected" | "expired" | "failed" | "skipped";

export type ChannelVideo = {
  id: string;
  watchId: string;
  videoId: string;
  title: string;
  publishedAt: string;
  projectId: string | null;
  status: ChannelVideoStatus;
  note: string | null;
  reviewExpiresAt: string | null;
  createdAt: string;
};

/** Editable settings of a watched YouTube channel. */
export type WatchSettings = {
  enabled: boolean;
  mode: WatchMode;
  timing: WatchTiming;
  targetAccountIds: string[];
  /** Null = the workspace default style preset. */
  presetId: string | null;
  /** Null = the workspace default prompt. */
  prompt: string | null;
  clipCount: number;
  minSec: number;
  maxSec: number;
  language: "id" | "en" | "auto";
  /** Null = up to the plan's limit. */
  maxVideoMin: number | null;
  keywords: string[];
  dailyLimit: number;
};

export type ChannelWatch = WatchSettings & {
  id: string;
  channelId: string;
  channelTitle: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
  /** Latest videos first. */
  videos: ChannelVideo[];
};

/** What the public review page shows (GET /api/review/:token). */
export type ChannelReview = {
  channel: string;
  video: { title: string; url: string; publishedAt: string };
  expiresAt: string;
  timing: WatchTiming;
  targets: { platform: Platform; displayName: string }[];
  clips: { id: string; title: string; hook: string | null; caption: string | null; hashtags: string[]; description: string; durationSec: number }[];
};

export type SeriesAspect = "9:16" | "16:9";
export type SeriesLanguage = "id" | "en";
export type VideoQuality = "draft" | "final";

/** An AI series: a style and a cast of characters reused by every episode. */
export type Series = {
  id: string;
  workspaceId: string;
  title: string;
  premise: string;
  style: string;
  aspect: SeriesAspect;
  language: SeriesLanguage;
  createdAt: string;
};

/** A series as listed in Projects. */
export type SeriesSummary = Series & { characters: number; episodes: number; coverProjectId: string | null };

export type SeriesCharacter = {
  id: string;
  seriesId: string;
  name: string;
  description: string;
  sheetStatus: "none" | "generating" | "ready" | "failed";
  sheetError: string | null;
  /** Bumped whenever the sheet image changes; 0 = no image yet. */
  sheetVersion: number;
};

type EpisodeStatus = "writing" | "draft" | "assembling" | "failed";

/** The text-to-speech voice reading an episode's narration, in the series' language. */
export type Narrator = { provider: VoiceRequest["provider"]; gender: VoiceRequest["gender"] };

export type Episode = {
  id: string;
  seriesId: string;
  idea: string;
  targetSec: number;
  title: string | null;
  /** null = no narration. */
  narrator: Narrator | null;
  status: EpisodeStatus;
  error: string | null;
  projectId: string | null;
  clipId: string | null;
  assembledAt: string | null;
  createdAt: string;
};

export type EpisodeShot = {
  id: string;
  position: number;
  prompt: string;
  characterIds: string[];
  durationSec: number;
  /** Read by the narrator over the shot when the episode is joined ("" = silent). */
  narration: string;
  /** Words that fit the shot's saved duration. */
  narrationMaxWords: number;
  status: "idle" | "generating" | "ready" | "failed";
  error: string | null;
  /** Quality of the current video; null = no video yet. */
  quality: VideoQuality | null;
  videoVersion: number;
  /** The prompt, cast, duration or style changed since the video was made. */
  outdated: boolean;
  credits: Record<VideoQuality, number>;
  /** Changes with every saved edit, status or video: the studio resets its unsaved form to the row. */
  updatedAt: string;
};

/** Limits and prices of the series studio (from the API, which owns them). */
export type SeriesRules = {
  shot: { minSec: number; maxSec: number; maxCharacters: number };
  maxCharacters: number;
  credits: { sheet: number; write: number; narration: number };
};

/** "waiting": some source videos are still being imported; the AI analysis starts once they all are. */
export type CompilationStatus = "waiting" | "analyzing" | "draft" | "assembling" | "failed";

/** A "top N moments" short joined from moments of other projects. */
export type Compilation = {
  id: string;
  workspaceId: string;
  title: string;
  theme: string;
  count: number;
  minSec: number;
  maxSec: number;
  aspect: Exclude<Aspect, "original">;
  presetId: string | null;
  look: TextLook;
  sourceProjectIds: string[];
  status: CompilationStatus;
  error: string | null;
  projectId: string | null;
  clipId: string | null;
  assembledAt: string | null;
  createdAt: string;
};

/** A compilation as listed in Projects. */
export type CompilationSummary = Compilation & { moments: number };

/** A video generated from the user's own prompt. Its project carries the progress and, once ready, its one clip. */
export type PromptVideo = {
  id: string;
  prompt: string;
  aspect: "9:16" | "16:9";
  durationSec: number;
  projectId: string;
  clipId: string | null;
  /** The project's. */
  status: ProjectStatus;
  error: string | null;
  createdAt: string;
};

/** Length limits of a prompt video, the credits of every allowed length (keyed by seconds) and of the AI post text. */
export type PromptVideoRules = { minSec: number; maxSec: number; credits: Record<number, number>; postCredits: number };

/** One moment: a clip in its source project, with the label shown while it plays. */
export type CompilationItem = {
  id: string;
  position: number;
  label: string;
  clipId: string;
  projectId: string;
  startSec: number;
  endSec: number;
  status: ClipStatus;
  progress: number;
  error: string | null;
  fileExpiredAt: string | null;
};

export type Asset = { id: string; kind: "image" | "audio" | "video"; name: string; ext: string; bytes: number; durationSec: number | null };

export type Schedule = {
  id: string;
  socialAccountId: string;
  times: string[];
  days: number[];
  timezone: string;
  privacy: "public" | "unlisted" | "private";
  autoQueue: boolean;
  enabled: boolean;
  nextSlots: string[];
};

export const PLATFORM_NAME: Record<Platform, string> = { youtube: "YouTube", tiktok: "TikTok", facebook: "Facebook", instagram: "Instagram" };
export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: "YouTube Shorts",
  tiktok: "TikTok",
  facebook: "Facebook Reels",
  instagram: "Instagram Reels",
};

type AnalyticsTotals = { posts: number; views: number; likes: number; comments: number; shares: number };
export type Analytics = {
  days: number;
  total: AnalyticsTotals;
  byPlatform: Record<Platform, AnalyticsTotals>;
  posts: {
    id: string;
    clipId: string;
    projectId: string;
    clipTitle: string;
    platform: Platform;
    accountName: string | null;
    url: string | null;
    postedAt: string | null;
    stats: PostStats | null;
    statsAt: string | null;
  }[];
};

export type Referral =
  | { enabled: false }
  | {
      enabled: true;
      code: string;
      link: string;
      invited: number;
      rewarded: number;
      creditsEarned: number;
      bonus: { inviter: number; invitee: number };
    };

export type AdminPage<K extends string, T> = { total: number; pageSize: number } & Record<K, T[]>;
export type AdminCustomer = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  createdAt: string;
  ownedWorkspaces: number;
  /** Highest plan in effect among the workspaces this user owns. */
  topPlan: PlanId;
};
export type AdminWorkspace = {
  id: string;
  name: string;
  owner: { name: string; email: string };
  /** Plan in effect (a lapsed paid plan counts as free); storedPlan is the column as saved. */
  plan: PlanId;
  storedPlan: PlanId;
  interval: "month" | "year" | null;
  planExpiresAt: string | null;
  extraSeats: number;
  balance: { rollover: number; monthly: number; topup: number; total: number };
  monthlyAllowance: number;
  topupExpiresAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  usedThisPeriod: number;
  members: number;
  seatLimit: number;
  socialAccounts: number;
  aiMode: "platform" | "byok";
  createdAt: string;
};
export type AdminWorkspaceDetail = {
  workspace: AdminWorkspace;
  members: { userId: string; name: string; email: string; role: Role; limit: number | null; used: number }[];
  socialAccounts: { id: string; platform: Platform; displayName: string }[];
  ledger: LedgerEntry[];
  payments: PaymentRow[];
};

export type AdminOverview = {
  days: number;
  users: { total: number; recent: number };
  plans: Partial<Record<PlanId, number>>;
  revenue: number;
  payments: number;
  aiCostUsd: number;
  daily: { day: string; revenue: number; aiCostUsd: number }[];
  creditsByReason: { reason: string; used: number }[];
  topWorkspaces: { id: string; name: string; plan: PlanId; used: number }[];
  recentPayments: {
    orderId: string;
    kind: "plan" | "topup";
    plan: PlanId | null;
    packId: string | null;
    amount: number;
    status: PaymentRow["status"];
    createdAt: string;
    paidAt: string | null;
    workspace: string;
    email: string | null;
  }[];
};
