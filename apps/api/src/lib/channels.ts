/**
 * Channel watches ("Pantau Channel"): every hour the worker reads the RSS feed of each watched YouTube channel. A new
 * video is imported like a pasted link, the AI picks clips with the watch's settings and every clip is rendered. Then,
 * depending on the watch's mode, the clips are posted to its target accounts, or the user gets an email with a
 * review link (no login needed) where they choose to publish them or not.
 *
 * Flow: tickChannels → importYoutube → (ingest job) → startChannelClips → (suggest + render jobs) → settleChannelVideo
 * → postClips | review email → decideReview → postClips.
 */
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { ChannelVideoStatus } from "../db/schema.js";
import { config } from "../config.js";
import { newLinkToken, sha256Hex } from "./crypto.js";
import { effectivePlan } from "./credits.js";
import { assertHasCredits, getWorkspace, importYoutube, startSuggestRun } from "./jobs.js";
import { ytMetadata } from "./media.js";
import { addPublication, defaultDescription, queueClipIntoSchedules } from "./schedule.js";
import { PLATFORM_NAMES } from "./platforms.js";
import { isProjectClip } from "./clipScope.js";
import { projectLink, recipient } from "./notify.js";
import { sendChannelPostedEmail, sendChannelReviewEmail } from "./mail.js";

type Watch = typeof schema.channelWatches.$inferSelect;
type Workspace = typeof schema.workspaces.$inferSelect;

const CHECK_EVERY_MS = 60 * 60_000;
const REVIEW_TTL_MS = 7 * 86_400_000;
const DAY_MS = 86_400_000;

/** The user the watch works for: its creator, or the workspace owner once that user is gone. */
const ownerOf = (w: Watch, ws: Workspace) => w.createdBy ?? ws.ownerId;

// ───────────────────────────── Feed ─────────────────────────────

type FeedEntry = { videoId: string; title: string; publishedAt: Date; url: string; isShort: boolean };

const XML_ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const unescapeXml = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+);/g, (_, e: string) => (e.startsWith("#") ? String.fromCodePoint(Number(e.slice(1))) : XML_ENTITIES[e]));
const tag = (src: string, re: RegExp) => re.exec(src)?.[1];

/** The channel's public RSS feed (latest ~15 uploads): free, and no YouTube API quota. */
export async function fetchFeed(channelId: string): Promise<{ title: string; entries: FeedEntry[] }> {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(res.status === 404 ? "Channel tidak ditemukan di YouTube" : `Feed YouTube gagal dibaca (HTTP ${res.status})`);
  const xml = await res.text();
  const title = unescapeXml(tag(xml.split("<entry>")[0], /<title>([^<]*)<\/title>/) ?? channelId);
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, e]) => {
    const videoId = tag(e, /<yt:videoId>([^<]+)<\/yt:videoId>/);
    const published = tag(e, /<published>([^<]+)<\/published>/);
    if (!videoId || !published) return [];
    const link = tag(e, /<link rel="alternate" href="([^"]+)"/) ?? "";
    return [
      {
        videoId,
        title: unescapeXml(tag(e, /<title>([^<]*)<\/title>/) ?? videoId),
        publishedAt: new Date(published),
        url: `https://www.youtube.com/watch?v=${videoId}`,
        isShort: link.includes("/shorts/"),
      },
    ];
  });
  return { title, entries };
}

// ───────────────────────────── Checking ─────────────────────────────

/** After a downgrade only the oldest watches the plan allows keep running. */
async function withinPlan(w: Watch, ws: Workspace) {
  const allowed = await db
    .select({ id: schema.channelWatches.id })
    .from(schema.channelWatches)
    .where(and(eq(schema.channelWatches.workspaceId, ws.id), eq(schema.channelWatches.enabled, true)))
    .orderBy(asc(schema.channelWatches.createdAt))
    .limit(effectivePlan(ws).channels);
  return allowed.some((a) => a.id === w.id);
}

/** Videos the watch took on (not skipped) in the last 24 hours. */
async function videosToday(watchId: string) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(schema.channelVideos)
    .where(
      and(
        eq(schema.channelVideos.watchId, watchId),
        ne(schema.channelVideos.status, "skipped"),
        gte(schema.channelVideos.createdAt, new Date(Date.now() - DAY_MS)),
      ),
    );
  return n;
}

/** Remember a video of the watch; null when it is already known (e.g. another worker got there first). */
async function recordVideo(w: Watch, e: FeedEntry, status: ChannelVideoStatus, note: string | null) {
  const [row] = await db
    .insert(schema.channelVideos)
    .values({ watchId: w.id, videoId: e.videoId, title: e.title.slice(0, 300), publishedAt: e.publishedAt, status, note })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

/** Ongoing or upcoming streams are not videos yet: they are left for a later check. */
const FINISHED = new Set(["not_live", "was_live"]);

async function checkWatch(w: Watch) {
  const ws = await getWorkspace(w.workspaceId);
  const plan = effectivePlan(ws);
  if (!(await withinPlan(w, ws))) {
    throw new Error(`Plan ${plan.name} bisa memantau ${plan.channels} channel. Upgrade plan atau matikan channel lain.`);
  }
  const { entries } = await fetchFeed(w.channelId);
  // Only videos published after the channel was added; the oldest first.
  const fresh = entries.filter((e) => e.publishedAt >= w.createdAt).sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  if (!fresh.length) return;
  const known = await db
    .select({ videoId: schema.channelVideos.videoId })
    .from(schema.channelVideos)
    .where(and(eq(schema.channelVideos.watchId, w.id), inArray(schema.channelVideos.videoId, fresh.map((e) => e.videoId))));
  const seen = new Set(known.map((k) => k.videoId));
  let taken = await videosToday(w.id);
  const keywords = w.keywords.map((k) => k.toLowerCase());

  for (const e of fresh) {
    if (seen.has(e.videoId)) continue;
    if (e.isShort) {
      await recordVideo(w, e, "skipped", "Video Shorts");
      continue;
    }
    if (keywords.length && !keywords.some((k) => e.title.toLowerCase().includes(k))) {
      await recordVideo(w, e, "skipped", "Judul tidak memuat kata kunci");
      continue;
    }
    // The daily limit and the credits hold the rest back until a later check, instead of skipping them.
    if (taken >= w.dailyLimit) return;
    assertHasCredits(ws);
    const meta = await ytMetadata(e.url);
    if (meta.liveStatus && !FINISHED.has(meta.liveStatus)) continue;
    const maxMin = Math.min(w.maxVideoMin ?? Infinity, plan.maxVideoMin);
    if (meta.duration > maxMin * 60) {
      await recordVideo(w, e, "skipped", `Durasi ${Math.ceil(meta.duration / 60)} menit, batasnya ${maxMin} menit`);
      continue;
    }
    const video = await recordVideo(w, e, "processing", null);
    if (!video) continue;
    taken++;
    try {
      const project = await importYoutube(ws, ownerOf(w, ws), { url: e.url, language: w.language, title: e.title, clipProject: true });
      await db.update(schema.channelVideos).set({ projectId: project.id, updatedAt: new Date() }).where(eq(schema.channelVideos.id, video.id));
    } catch (err) {
      await setVideo(video.id, { status: "failed", note: (err as Error).message.slice(0, 500) });
      throw err;
    }
  }
}

/** Close review links that ran out without a decision. */
async function expireReviews() {
  await db
    .update(schema.channelVideos)
    .set({ status: "expired", reviewTokenHash: null, updatedAt: new Date() })
    .where(and(eq(schema.channelVideos.status, "review"), lte(schema.channelVideos.reviewExpiresAt, new Date())));
}

/**
 * Check every enabled watch that is due (hourly, or right away after "Cek sekarang"). Claiming a watch moves its
 * lastCheckedAt in one UPDATE, so two workers never check the same watch.
 */
export async function tickChannels() {
  await expireReviews();
  const due = await db
    .update(schema.channelWatches)
    .set({ lastCheckedAt: new Date() })
    .where(
      and(
        eq(schema.channelWatches.enabled, true),
        or(isNull(schema.channelWatches.lastCheckedAt), lt(schema.channelWatches.lastCheckedAt, new Date(Date.now() - CHECK_EVERY_MS))),
      ),
    )
    .returning();
  for (const w of due) {
    let error: string | null = null;
    try {
      await checkWatch(w);
    } catch (err) {
      error = (err as Error).message.slice(0, 500);
    }
    await db.update(schema.channelWatches).set({ lastError: error }).where(eq(schema.channelWatches.id, w.id));
  }
  return due.length;
}

// ───────────────────────────── Pipeline ─────────────────────────────

function setVideo(id: string, patch: Partial<typeof schema.channelVideos.$inferInsert>) {
  return db
    .update(schema.channelVideos)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(schema.channelVideos.id, id));
}

/** The channel video a project was imported for, with its watch; null for every other project. */
async function videoOfProject(projectId: string) {
  const [row] = await db
    .select({ video: schema.channelVideos, watch: schema.channelWatches })
    .from(schema.channelVideos)
    .innerJoin(schema.channelWatches, eq(schema.channelWatches.id, schema.channelVideos.watchId))
    .where(eq(schema.channelVideos.projectId, projectId));
  return row ?? null;
}

/** Projects of a watch are posted by the watch, not by the workspace's auto-queue schedules. */
export async function isChannelProject(projectId: string) {
  return Boolean(await videoOfProject(projectId));
}

/** After a channel video was imported: the AI picks clips with the watch's settings and renders all of them. */
export async function startChannelClips(projectId: string) {
  const row = await videoOfProject(projectId);
  if (!row || row.video.status !== "processing") return;
  const [{ n }] = await db.select({ n: count() }).from(schema.suggestionRuns).where(eq(schema.suggestionRuns.projectId, projectId));
  if (n) return;
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
  const ws = await getWorkspace(project.workspaceId);
  const w = row.watch;
  await startSuggestRun(project, ws, ownerOf(w, ws), {
    prompt: w.prompt ?? "",
    count: w.clipCount,
    minSec: w.minSec,
    maxSec: w.maxSec,
    autoRender: true,
    presetId: w.presetId,
  });
}

/** Import, transcription or the AI run of a channel video failed. */
export async function failChannelVideo(projectId: string, note: string) {
  await db
    .update(schema.channelVideos)
    .set({ status: "failed", note: note.slice(0, 500), updatedAt: new Date() })
    .where(and(eq(schema.channelVideos.projectId, projectId), eq(schema.channelVideos.status, "processing")));
}

async function renderedClips(projectId: string) {
  return db
    .select()
    .from(schema.clips)
    .where(and(eq(schema.clips.projectId, projectId), isProjectClip(), eq(schema.clips.status, "rendered"), isNull(schema.clips.fileExpiredAt)))
    .orderBy(asc(schema.clips.startSec));
}

/**
 * Called after the AI run and after every render. Once the run is over and nothing renders any more, the rendered
 * clips are handed on: posted right away (auto) or offered by email for review. The status change from "processing"
 * is a compare-and-set, so this happens once even when two renders finish together.
 */
export async function settleChannelVideo(projectId: string) {
  const row = await videoOfProject(projectId);
  if (!row || row.video.status !== "processing") return;
  const [run] = await db
    .select({ status: schema.suggestionRuns.status, error: schema.suggestionRuns.error })
    .from(schema.suggestionRuns)
    .where(eq(schema.suggestionRuns.projectId, projectId))
    .orderBy(desc(schema.suggestionRuns.createdAt))
    .limit(1);
  if (!run || run.status === "queued" || run.status === "running") return;
  const [{ busy }] = await db
    .select({ busy: count() })
    .from(schema.clips)
    .where(and(eq(schema.clips.projectId, projectId), eq(schema.clips.status, "rendering"), isProjectClip()));
  if (busy) return;

  const { watch: w, video } = row;
  const clips = await renderedClips(projectId);
  const review = w.mode === "review";
  const token = review && clips.length ? newLinkToken() : null;
  const expiresAt = token ? new Date(Date.now() + REVIEW_TTL_MS) : null;
  const [claimed] = await db
    .update(schema.channelVideos)
    .set(
      !clips.length
        ? { status: "failed", note: (run.error ?? "Tidak ada clip yang berhasil dirender").slice(0, 500), updatedAt: new Date() }
        : review
          ? { status: "review", reviewTokenHash: sha256Hex(token!), reviewExpiresAt: expiresAt, updatedAt: new Date() }
          : { status: "published", decidedAt: new Date(), updatedAt: new Date() },
    )
    .where(and(eq(schema.channelVideos.id, video.id), eq(schema.channelVideos.status, "processing")))
    .returning({ id: schema.channelVideos.id });
  if (!claimed || !clips.length) return;

  const ws = await getWorkspace(w.workspaceId);
  const userId = ownerOf(w, ws);
  const clipTitles = clips.map((c) => c.title);
  if (token) {
    // The review email is the only way to the decision outside the app, so it ignores the notification opt-out.
    const to = await recipient(userId, false);
    if (to) {
      await sendChannelReviewEmail(to.email, to.name, {
        channel: w.channelTitle,
        videoTitle: video.title,
        clipTitles,
        link: `${config.publicUrl}/review/${token}`,
        expiresAt: expiresAt!,
      });
    }
    return;
  }
  const targets = await postClips(w, clips, userId);
  const to = await recipient(userId);
  if (to && targets) {
    await sendChannelPostedEmail(to.email, to.name, {
      channel: w.channelTitle,
      videoTitle: video.title,
      clipTitles,
      targets,
      link: projectLink(w.workspaceId, projectId),
    });
  }
}

/**
 * Post clips to the watch's target accounts: into the next free slot of an account's posting schedule when the watch
 * queues and the account has an enabled schedule with room, otherwise right away. Returns the targets, for the email.
 */
async function postClips(w: Watch, clips: Array<typeof schema.clips.$inferSelect>, userId: string | null) {
  if (!w.targetAccountIds.length) return "";
  const accounts = await db
    .select()
    .from(schema.socialAccounts)
    .where(and(eq(schema.socialAccounts.workspaceId, w.workspaceId), inArray(schema.socialAccounts.id, w.targetAccountIds)));
  if (!accounts.length) return "";
  const schedules =
    w.timing === "queue"
      ? await db
          .select({ id: schema.postingSchedules.id })
          .from(schema.postingSchedules)
          .where(and(inArray(schema.postingSchedules.socialAccountId, accounts.map((a) => a.id)), eq(schema.postingSchedules.enabled, true)))
      : [];
  for (const clip of clips) {
    const queued = schedules.length ? await queueClipIntoSchedules(clip.id, schedules.map((s) => s.id), userId) : [];
    for (const account of accounts) {
      if (queued.some((p) => p.socialAccountId === account.id)) continue;
      await addPublication({
        clipId: clip.id,
        account,
        title: clip.title,
        description: defaultDescription(clip),
        tags: [],
        privacy: "public",
        at: null,
        userId,
      });
    }
  }
  return accounts.map((a) => `${PLATFORM_NAMES[a.platform]} (${a.displayName})`).join(", ");
}

// ───────────────────────────── Review ─────────────────────────────

/** The video waiting for review behind a review link; null when the link is unknown, decided or expired. */
export async function videoForReviewToken(token: string) {
  if (!token || token.length > 100) return null;
  const [row] = await db
    .select({ video: schema.channelVideos, watch: schema.channelWatches })
    .from(schema.channelVideos)
    .innerJoin(schema.channelWatches, eq(schema.channelWatches.id, schema.channelVideos.watchId))
    .where(
      and(
        eq(schema.channelVideos.reviewTokenHash, sha256Hex(token)),
        eq(schema.channelVideos.status, "review"),
        gte(schema.channelVideos.reviewExpiresAt, new Date()),
      ),
    );
  return row ?? null;
}

/** What the review page shows: the clips with their post text, and where they would go. */
export async function reviewDetails(video: typeof schema.channelVideos.$inferSelect, w: Watch) {
  const clips = video.projectId ? await renderedClips(video.projectId) : [];
  const accounts = w.targetAccountIds.length
    ? await db
        .select({ platform: schema.socialAccounts.platform, displayName: schema.socialAccounts.displayName })
        .from(schema.socialAccounts)
        .where(and(eq(schema.socialAccounts.workspaceId, w.workspaceId), inArray(schema.socialAccounts.id, w.targetAccountIds)))
    : [];
  return {
    channel: w.channelTitle,
    video: { title: video.title, url: `https://www.youtube.com/watch?v=${video.videoId}`, publishedAt: video.publishedAt },
    expiresAt: video.reviewExpiresAt,
    timing: w.timing,
    targets: accounts,
    clips: clips.map((c) => ({
      id: c.id,
      title: c.title,
      hook: c.hook,
      caption: c.caption,
      hashtags: c.hashtags,
      description: defaultDescription(c),
      durationSec: c.endSec - c.startSec,
    })),
  };
}

/**
 * Publish or drop the clips of a video waiting for review. The decision closes the review link (its hash is cleared)
 * in the same compare-and-set, so a second click or a second tab cannot post twice. False = nothing to decide.
 */
export async function decideReview(videoId: string, publish: boolean) {
  const [video] = await db
    .update(schema.channelVideos)
    .set({ status: publish ? "published" : "rejected", reviewTokenHash: null, decidedAt: new Date(), updatedAt: new Date() })
    .where(
      and(eq(schema.channelVideos.id, videoId), eq(schema.channelVideos.status, "review"), gte(schema.channelVideos.reviewExpiresAt, new Date())),
    )
    .returning();
  if (!video) return false;
  if (publish && video.projectId) {
    const [w] = await db.select().from(schema.channelWatches).where(eq(schema.channelWatches.id, video.watchId));
    const ws = await getWorkspace(w.workspaceId);
    await postClips(w, await renderedClips(video.projectId), ownerOf(w, ws));
  }
  return true;
}
