import fs from "node:fs";
import { config } from "../config.js";
import type { Platform } from "./platforms.js";
import type { PostStats } from "../db/schema.js";

/**
 * OAuth, upload and post statistics for YouTube Shorts, TikTok, Facebook Reels and Instagram Reels.
 * All calls use the platforms' official APIs; each workspace connects its own accounts.
 * Instagram goes through the same Meta app as Facebook (Instagram professional accounts linked to a Page).
 */

const redirectUri = (platform: Platform) => `${config.publicUrl}/api/integrations/${platform}/callback`;

export function platformConfigured(platform: Platform) {
  if (platform === "youtube") return Boolean(config.oauth.google.clientId && config.oauth.google.clientSecret);
  if (platform === "tiktok") return Boolean(config.oauth.tiktok.clientKey && config.oauth.tiktok.clientSecret);
  return Boolean(config.oauth.facebook.appId && config.oauth.facebook.appSecret); // facebook, instagram
}

type TokenSet = { accessToken: string; refreshToken?: string; expiresAt?: Date };
type ConnectedAccount = TokenSet & {
  externalId: string;
  displayName: string;
  avatarUrl?: string;
  meta?: Record<string, unknown>;
};

async function json<T>(res: Response, label: string): Promise<T> {
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  if (!res.ok) {
    const b = body as { error?: { message?: string } | string; error_description?: string; message?: string };
    const msg =
      (typeof b.error === "object" ? b.error?.message : undefined) ??
      b.error_description ??
      (typeof b.error === "string" ? b.error : undefined) ??
      b.message ??
      text.slice(0, 300);
    throw new Error(`${label} (${res.status}): ${msg}`);
  }
  return body as T;
}

const expiry = (sec?: number) => (sec ? new Date(Date.now() + (sec - 60) * 1000) : undefined);
const graph = (pathAndQuery: string) => `https://graph.facebook.com/${config.oauth.facebook.graphVersion}/${pathAndQuery}`;

/** Meta permissions per platform; both go through the Facebook login dialog of the same app. */
const META_SCOPES: Record<"facebook" | "instagram", string[]> = {
  // Reels publishing needs the three Page permissions; the Reel's thumbnail also needs pages_manage_engagement and
  // pages_read_user_content, and read_insights powers the play-count statistics.
  facebook: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_manage_engagement", "pages_read_user_content", "read_insights"],
  instagram: [
    "pages_show_list",
    "pages_read_engagement",
    "business_management",
    "instagram_basic",
    "instagram_content_publish",
    "instagram_manage_insights",
  ],
};

// ──────────────────────────── Authorize URLs ────────────────────────────

export function authorizeUrl(platform: Platform, state: string): string {
  if (platform === "youtube") {
    const p = new URLSearchParams({
      client_id: config.oauth.google.clientId,
      redirect_uri: redirectUri("youtube"),
      response_type: "code",
      access_type: "offline",
      // Always show the account chooser, so another Google account or Brand Account (channel) can be picked.
      prompt: "select_account consent",
      include_granted_scopes: "true",
      scope: [
        "https://www.googleapis.com/auth/youtube.upload",
        "https://www.googleapis.com/auth/youtube.readonly",
      ].join(" "),
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
  }
  if (platform === "tiktok") {
    const p = new URLSearchParams({
      client_key: config.oauth.tiktok.clientKey,
      redirect_uri: redirectUri("tiktok"),
      response_type: "code",
      scope: "user.info.basic,video.publish,video.upload,video.list",
      state,
    });
    return `https://www.tiktok.com/v2/auth/authorize/?${p}`;
  }
  const p = new URLSearchParams({
    client_id: config.oauth.facebook.appId,
    redirect_uri: redirectUri(platform),
    response_type: "code",
    scope: META_SCOPES[platform].join(","),
    state,
  });
  return `https://www.facebook.com/${config.oauth.facebook.graphVersion}/dialog/oauth?${p}`;
}

// ──────────────────────────── Code exchange ────────────────────────────

/** Exchanges an OAuth code and returns one or more accounts (Facebook returns every Page the user manages). */
export async function exchangeCode(platform: Platform, code: string): Promise<ConnectedAccount[]> {
  if (platform === "youtube") {
    const tok = await json<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: config.oauth.google.clientId,
          client_secret: config.oauth.google.clientSecret,
          redirect_uri: redirectUri("youtube"),
          grant_type: "authorization_code",
        }),
      }),
      "Google token",
    );
    const ch = await json<{ items?: Array<{ id: string; snippet: { title: string; thumbnails?: { default?: { url: string } } } }> }>(
      await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
        headers: { authorization: `Bearer ${tok.access_token}` },
      }),
      "YouTube channels",
    );
    const c = ch.items?.[0];
    if (!c) throw new Error("Akun Google ini tidak memiliki channel YouTube");
    return [
      {
        accessToken: tok.access_token,
        refreshToken: tok.refresh_token,
        expiresAt: expiry(tok.expires_in),
        externalId: c.id,
        displayName: c.snippet.title,
        avatarUrl: c.snippet.thumbnails?.default?.url,
      },
    ];
  }

  if (platform === "tiktok") {
    const tok = await json<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
      refresh_expires_in: number;
      open_id: string;
      error?: string;
      error_description?: string;
    }>(
      await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_key: config.oauth.tiktok.clientKey,
          client_secret: config.oauth.tiktok.clientSecret,
          code,
          grant_type: "authorization_code",
          redirect_uri: redirectUri("tiktok"),
        }),
      }),
      "TikTok token",
    );
    if (tok.error) throw new Error(`TikTok token: ${tok.error_description ?? tok.error}`);
    const info = await json<{ data?: { user?: { open_id: string; display_name?: string; avatar_url?: string } } }>(
      await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url", {
        headers: { authorization: `Bearer ${tok.access_token}` },
      }),
      "TikTok user info",
    );
    const u = info.data?.user;
    return [
      {
        accessToken: tok.access_token,
        refreshToken: tok.refresh_token,
        expiresAt: expiry(tok.expires_in),
        externalId: u?.open_id ?? tok.open_id,
        displayName: u?.display_name ?? "TikTok",
        avatarUrl: u?.avatar_url,
      },
    ];
  }

  // Facebook and Instagram: short-lived user token → long-lived user token → Page tokens (which don't expire).
  // An Instagram professional account is reached through the Page it is linked to, with that Page's token.
  const short = await json<{ access_token: string }>(
    await fetch(
      graph(
        `oauth/access_token?${new URLSearchParams({
          client_id: config.oauth.facebook.appId,
          client_secret: config.oauth.facebook.appSecret,
          redirect_uri: redirectUri(platform),
          code,
        })}`,
      ),
    ),
    "Facebook token",
  );
  const long = await json<{ access_token: string }>(
    await fetch(
      graph(
        `oauth/access_token?${new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: config.oauth.facebook.appId,
          client_secret: config.oauth.facebook.appSecret,
          fb_exchange_token: short.access_token,
        })}`,
      ),
    ),
    "Facebook long-lived token",
  );
  const pages = await json<{
    data: Array<{
      id: string;
      name: string;
      access_token: string;
      picture?: { data?: { url?: string } };
      instagram_business_account?: { id: string; username?: string; profile_picture_url?: string };
    }>;
  }>(
    await fetch(
      graph(
        `me/accounts?fields=id,name,access_token,picture,instagram_business_account{id,username,profile_picture_url}&limit=100&access_token=${encodeURIComponent(long.access_token)}`,
      ),
    ),
    "Facebook pages",
  );
  if (platform === "instagram") {
    const linked = (pages.data ?? []).filter((p) => p.instagram_business_account);
    if (!linked.length) {
      throw new Error("Tidak ada akun Instagram profesional (Bisnis/Kreator) yang terhubung ke Facebook Page Anda.");
    }
    return linked.map((p) => ({
      accessToken: p.access_token,
      externalId: p.instagram_business_account!.id,
      displayName: p.instagram_business_account!.username ? `@${p.instagram_business_account!.username}` : p.name,
      avatarUrl: p.instagram_business_account!.profile_picture_url,
      meta: { pageId: p.id },
    }));
  }
  if (!pages.data?.length) throw new Error("Tidak ada Facebook Page yang Anda kelola. Reels diposting ke Page.");
  return pages.data.map((p) => ({
    accessToken: p.access_token,
    externalId: p.id,
    displayName: p.name,
    avatarUrl: p.picture?.data?.url,
    meta: { type: "page" },
  }));
}

// ──────────────────────────── Refresh ────────────────────────────

export async function refreshTokens(platform: Platform, refreshToken: string): Promise<TokenSet> {
  if (platform === "youtube") {
    const tok = await json<{ access_token: string; expires_in?: number; refresh_token?: string }>(
      await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: config.oauth.google.clientId,
          client_secret: config.oauth.google.clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
      }),
      "Google refresh",
    );
    return { accessToken: tok.access_token, refreshToken: tok.refresh_token ?? refreshToken, expiresAt: expiry(tok.expires_in) };
  }
  if (platform === "tiktok") {
    const tok = await json<{ access_token: string; refresh_token: string; expires_in: number }>(
      await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_key: config.oauth.tiktok.clientKey,
          client_secret: config.oauth.tiktok.clientSecret,
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      }),
      "TikTok refresh",
    );
    return { accessToken: tok.access_token, refreshToken: tok.refresh_token, expiresAt: expiry(tok.expires_in) };
  }
  throw new Error(`Token ${platform} tidak bisa di-refresh: Page token Meta tidak kedaluwarsa`);
}

// ──────────────────────────── Publishing ────────────────────────────

type PublishInput = {
  file: string;
  title: string;
  description: string;
  privacy: "public" | "unlisted" | "private";
  /** YouTube only (snippet.tags). TikTok and Facebook read #hashtags from the description instead. */
  tags?: string[];
  /** ISO 639-1 language of the clip's speech, when known (YouTube defaultLanguage / defaultAudioLanguage). */
  language?: string | null;
  accessToken: string;
  externalId: string;
  /** The clip's cover: a full-size frame (for platforms that take an image) and its second (for those that pick a frame). */
  cover: { file: string; atSec: number };
  onStatus?: (status: "uploading" | "processing") => Promise<void> | void;
};
/** `warning`: a step after the post itself that failed, such as the thumbnail; the post still counts as published. */
type PublishResult = { externalId: string; url: string; warning?: string };

/** YouTube rejects titles/descriptions containing "<" or ">". */
const noAngles = (s: string) => s.replace(/[<>]/g, "");

/** Cut a string to at most `maxBytes` of UTF-8 without splitting a character (YouTube limits descriptions in bytes). */
function truncateBytes(s: string, maxBytes: number) {
  if (Buffer.byteLength(s, "utf8") <= maxBytes) return s;
  let out = "";
  let bytes = 0;
  for (const ch of s) {
    const b = Buffer.byteLength(ch, "utf8");
    if (bytes + b > maxBytes) break;
    out += ch;
    bytes += b;
  }
  return out;
}

/**
 * Fit tags into YouTube's 500-character snippet.tags budget. Commas between tags count, and a tag containing a
 * space counts as if wrapped in quotes (+2). Tags that would overflow are skipped, keeping the earlier (more relevant) ones.
 */
function fitYouTubeTags(tags: string[], budget = 500) {
  const out: string[] = [];
  let used = 0;
  for (const raw of tags) {
    const t = noAngles(raw).replace(/,/g, " ").replace(/\s+/g, " ").trim();
    if (!t || out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    const cost = t.length + (t.includes(" ") ? 2 : 0) + (out.length ? 1 : 0);
    if (used + cost > budget) continue;
    out.push(t);
    used += cost;
  }
  return out;
}

async function publishYouTube(i: PublishInput): Promise<PublishResult> {
  const size = fs.statSync(i.file).size;
  let title = i.title.trim();
  if (!/#shorts/i.test(title) && title.length < 90) title = `${title} #Shorts`;
  const init = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${i.accessToken}`,
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-length": String(size),
        "x-upload-content-type": "video/mp4",
      },
      body: JSON.stringify({
        snippet: {
          title: noAngles(title).slice(0, 100),
          description: truncateBytes(noAngles(i.description), 5000),
          tags: fitYouTubeTags(i.tags ?? []),
          categoryId: "22",
          ...(i.language ? { defaultLanguage: i.language, defaultAudioLanguage: i.language } : {}),
        },
        status: { privacyStatus: i.privacy, selfDeclaredMadeForKids: false },
      }),
    },
  );
  if (!init.ok) await json(init, "YouTube init upload");
  const location = init.headers.get("location");
  if (!location) throw new Error("YouTube tidak mengembalikan upload URL");
  await i.onStatus?.("uploading");
  const put = await fetch(location, {
    method: "PUT",
    headers: { "content-type": "video/mp4", "content-length": String(size) },
    body: fs.readFileSync(i.file),
  });
  const video = await json<{ id: string }>(put, "YouTube upload");
  await i.onStatus?.("processing");
  const warning = await coverWarning(() => setYouTubeThumbnail(i, video.id));
  return { externalId: video.id, url: `https://www.youtube.com/shorts/${video.id}`, warning };
}

/** Title + description as one text, for platforms where the title is missing or mostly hidden. */
const captionOf = (i: PublishInput, max?: number) => [i.title, i.description].filter(Boolean).join("\n\n").slice(0, max);

/** Meta's resumable upload host (Facebook and Instagram Reels): the whole file in one request. */
async function uploadToRupload(url: string, i: PublishInput, label: string) {
  const size = fs.statSync(i.file).size;
  await json(
    await fetch(url, {
      method: "POST",
      headers: { authorization: `OAuth ${i.accessToken}`, offset: "0", file_size: String(size) },
      body: fs.readFileSync(i.file),
    }),
    label,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Platforms apply an uploaded thumbnail only once the video is processed; wait for that up to ten minutes. */
const COVER_POLL_MS = 10_000;
const COVER_POLL_TRIES = 60;

/** Run a post's thumbnail step. Its failure must not fail (and so repost) the published video: it becomes a warning. */
async function coverWarning(step: () => Promise<void>): Promise<string | undefined> {
  try {
    await step();
    return undefined;
  } catch (err) {
    return `Thumbnail tidak terpasang: ${(err as Error).message}`.slice(0, 1000);
  }
}

/** Poll `status()` until it returns `ready`; fail on one of the `failed` states or after COVER_POLL_TRIES. */
async function untilProcessed(platform: string, status: () => Promise<string | undefined>, ready: string, failed: string[]) {
  for (let attempt = 0; ; attempt++) {
    const st = await status();
    if (st === ready) return;
    if (st && failed.includes(st)) throw new Error(`${platform} gagal memproses video (${st})`);
    if (attempt >= COVER_POLL_TRIES) throw new Error(`${platform} terlalu lama memproses video`);
    await sleep(COVER_POLL_MS);
  }
}

async function setYouTubeThumbnail(i: PublishInput, videoId: string) {
  const auth = { authorization: `Bearer ${i.accessToken}` };
  await untilProcessed(
    "YouTube",
    async () => {
      const v = await json<{ items?: Array<{ processingDetails?: { processingStatus?: string } }> }>(
        await fetch(`https://www.googleapis.com/youtube/v3/videos?part=processingDetails&id=${videoId}`, { headers: auth }),
        "YouTube status",
      );
      return v.items?.[0]?.processingDetails?.processingStatus;
    },
    "succeeded",
    ["failed", "terminated"],
  );
  const res = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${videoId}&uploadType=media`, {
    method: "POST",
    headers: { ...auth, "content-type": "image/jpeg" },
    body: fs.readFileSync(i.cover.file),
  });
  await json(res, "YouTube thumbnail").catch((err: Error) => {
    throw res.status === 403 ? new Error(`${err.message}. Thumbnail kustom butuh channel yang terverifikasi (youtube.com/verify)`) : err;
  });
}

async function setFacebookThumbnail(i: PublishInput, videoId: string) {
  await untilProcessed(
    "Facebook",
    async () => {
      const v = await json<{ status?: { video_status?: string } }>(
        await fetch(graph(`${videoId}?fields=status&access_token=${encodeURIComponent(i.accessToken)}`)),
        "Facebook status",
      );
      return v.status?.video_status;
    },
    "ready",
    ["error", "expired"],
  );
  const form = new FormData();
  form.append("source", new Blob([fs.readFileSync(i.cover.file)], { type: "image/jpeg" }), "cover.jpg");
  form.append("is_preferred", "true");
  form.append("access_token", i.accessToken);
  const res = await fetch(graph(`${videoId}/thumbnails`), { method: "POST", body: form });
  await json(res, "Facebook thumbnail").catch((err: Error) => {
    throw res.status === 403 ? new Error(`${err.message}. Hubungkan ulang akun Facebook agar izin thumbnail aktif`) : err;
  });
}

async function publishTikTok(i: PublishInput): Promise<PublishResult> {
  const auth = { authorization: `Bearer ${i.accessToken}`, "content-type": "application/json; charset=UTF-8" };
  const creator = await json<{ data?: { privacy_level_options?: string[] } }>(
    await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", { method: "POST", headers: auth }),
    "TikTok creator info",
  );
  const options = creator.data?.privacy_level_options ?? ["SELF_ONLY"];
  const wanted = i.privacy === "public" ? "PUBLIC_TO_EVERYONE" : i.privacy === "unlisted" ? "MUTUAL_FOLLOW_FRIENDS" : "SELF_ONLY";
  // Unaudited TikTok apps may only post SELF_ONLY — fall back gracefully.
  const privacy = options.includes(wanted) ? wanted : options.includes("SELF_ONLY") ? "SELF_ONLY" : options[0];

  const size = fs.statSync(i.file).size;
  // TikTok rules: chunks 5–64 MB, last chunk may be bigger (≤128 MB), count = floor(size / chunk).
  // Files ≤ 64 MB go up in a single chunk (allowed for any size, incl. < 5 MB).
  const CHUNK = 10 * 1024 * 1024;
  const chunkSize = size <= 64 * 1024 * 1024 ? size : CHUNK;
  const totalChunks = size <= 64 * 1024 * 1024 ? 1 : Math.floor(size / CHUNK);

  const caption = captionOf(i, 2200);
  const init = await json<{ data: { publish_id: string; upload_url: string }; error?: { code: string; message: string } }>(
    await fetch("https://open.tiktokapis.com/v2/post/publish/video/init/", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        post_info: {
          title: caption,
          privacy_level: privacy,
          disable_comment: false,
          disable_duet: false,
          disable_stitch: false,
          video_cover_timestamp_ms: Math.round(i.cover.atSec * 1000),
        },
        source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: chunkSize, total_chunk_count: totalChunks },
      }),
    }),
    "TikTok init",
  );
  if (init.error && init.error.code !== "ok") throw new Error(`TikTok init: ${init.error.message}`);
  await i.onStatus?.("uploading");

  const fd = fs.openSync(i.file, "r");
  try {
    for (let n = 0; n < totalChunks; n++) {
      const start = n * chunkSize;
      const end = n === totalChunks - 1 ? size - 1 : start + chunkSize - 1; // last chunk absorbs remainder
      const buf = Buffer.alloc(end - start + 1);
      fs.readSync(fd, buf, 0, buf.length, start);
      const res = await fetch(init.data.upload_url, {
        method: "PUT",
        headers: {
          "content-type": "video/mp4",
          "content-length": String(buf.length),
          "content-range": `bytes ${start}-${end}/${size}`,
        },
        body: buf,
      });
      if (!res.ok && res.status !== 206 && res.status !== 201) {
        throw new Error(`TikTok upload chunk ${n + 1}/${totalChunks} gagal (${res.status}): ${(await res.text()).slice(0, 200)}`);
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  await i.onStatus?.("processing");
  for (let attempt = 0; attempt < 60; attempt++) {
    await sleep(5000);
    const st = await json<{ data?: { status: string; fail_reason?: string; publicaly_available_post_id?: Array<string | number> } }>(
      await fetch("https://open.tiktokapis.com/v2/post/publish/status/fetch/", {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ publish_id: init.data.publish_id }),
      }),
      "TikTok status",
    );
    const s = st.data?.status;
    if (s === "FAILED") throw new Error(`TikTok menolak video: ${st.data?.fail_reason ?? "unknown"}`);
    if (s === "PUBLISH_COMPLETE" || s === "SEND_TO_USER_INBOX") {
      const postId = st.data?.publicaly_available_post_id?.[0];
      return {
        externalId: postId ? String(postId) : init.data.publish_id,
        url: postId ? `https://www.tiktok.com/@/video/${postId}` : "https://www.tiktok.com/",
      };
    }
  }
  return { externalId: init.data.publish_id, url: "https://www.tiktok.com/" };
}

async function publishFacebook(i: PublishInput): Promise<PublishResult> {
  const pageId = i.externalId;
  const start = await json<{ video_id: string; upload_url: string }>(
    await fetch(graph(`${pageId}/video_reels`), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ upload_phase: "start", access_token: i.accessToken }),
    }),
    "Facebook Reels start",
  );
  await i.onStatus?.("uploading");
  await uploadToRupload(
    start.upload_url || `https://rupload.facebook.com/video-upload/${config.oauth.facebook.graphVersion}/${start.video_id}`,
    i,
    "Facebook Reels upload",
  );
  await i.onStatus?.("processing");
  // Reels mostly hide the title, so it also leads the description; #hashtags in the description are indexed.
  const description = captionOf(i);
  await json(
    await fetch(graph(`${pageId}/video_reels`), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        upload_phase: "finish",
        video_id: start.video_id,
        video_state: i.privacy === "private" ? "DRAFT" : "PUBLISHED",
        title: i.title.slice(0, 255),
        description,
        access_token: i.accessToken,
      }),
    }),
    "Facebook Reels publish",
  );
  const warning = await coverWarning(() => setFacebookThumbnail(i, start.video_id));
  return { externalId: start.video_id, url: `https://www.facebook.com/reel/${start.video_id}`, warning };
}

/**
 * Instagram Reels through the Content Publishing API: create a resumable REELS container, upload the file,
 * wait until Instagram has processed it, then publish. Reels are always public (validated before queueing).
 */
async function publishInstagram(i: PublishInput): Promise<PublishResult> {
  const container = await json<{ id: string; uri?: string }>(
    await fetch(graph(`${i.externalId}/media`), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        media_type: "REELS",
        upload_type: "resumable",
        // Instagram has no title field and indexes at most 30 hashtags of the caption.
        caption: captionOf(i, 2200),
        share_to_feed: true,
        thumb_offset: Math.round(i.cover.atSec * 1000),
        access_token: i.accessToken,
      }),
    }),
    "Instagram container",
  );
  await i.onStatus?.("uploading");
  await uploadToRupload(
    container.uri ?? `https://rupload.facebook.com/ig-api-upload/${config.oauth.facebook.graphVersion}/${container.id}`,
    i,
    "Instagram upload",
  );
  await i.onStatus?.("processing");
  for (let attempt = 0; ; attempt++) {
    const st = await json<{ status_code?: string; status?: string }>(
      await fetch(graph(`${container.id}?fields=status_code,status&access_token=${encodeURIComponent(i.accessToken)}`)),
      "Instagram status",
    );
    if (st.status_code === "FINISHED") break;
    if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new Error(`Instagram menolak video: ${st.status ?? st.status_code}`);
    if (attempt >= 60) throw new Error("Instagram terlalu lama memproses video, coba ulang nanti");
    await sleep(5000);
  }
  const media = await json<{ id: string }>(
    await fetch(graph(`${i.externalId}/media_publish`), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ creation_id: container.id, access_token: i.accessToken }),
    }),
    "Instagram publish",
  );
  const info = await json<{ permalink?: string }>(
    await fetch(graph(`${media.id}?fields=permalink&access_token=${encodeURIComponent(i.accessToken)}`)),
    "Instagram permalink",
  );
  return { externalId: media.id, url: info.permalink ?? "https://www.instagram.com/" };
}

export const PUBLISHERS: Record<Platform, (i: PublishInput) => Promise<PublishResult>> = {
  youtube: publishYouTube,
  tiktok: publishTikTok,
  facebook: publishFacebook,
  instagram: publishInstagram,
};

// ──────────────────────────── Post statistics ────────────────────────────

const num = (v: unknown) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v));

/** Latest public counters of an account's posts, keyed by the post's external id. Posts the API cannot read are left out. */
export async function fetchPostStats(platform: Platform, accessToken: string, ids: string[]): Promise<Map<string, PostStats>> {
  const out = new Map<string, PostStats>();
  if (platform === "youtube") {
    for (let n = 0; n < ids.length; n += 50) {
      const res = await json<{ items?: Array<{ id: string; statistics?: Record<string, string> }> }>(
        await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(n, n + 50).join(",")}`, {
          headers: { authorization: `Bearer ${accessToken}` },
        }),
        "YouTube statistics",
      );
      for (const v of res.items ?? []) {
        out.set(v.id, { views: num(v.statistics?.viewCount), likes: num(v.statistics?.likeCount), comments: num(v.statistics?.commentCount) });
      }
    }
    return out;
  }
  if (platform === "tiktok") {
    // Posts still in the creator's inbox only have a publish id, which video/query does not know.
    const videoIds = ids.filter((id) => /^\d+$/.test(id));
    for (let n = 0; n < videoIds.length; n += 20) {
      const res = await json<{ data?: { videos?: Array<Record<string, unknown>> } }>(
        await fetch("https://open.tiktokapis.com/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count", {
          method: "POST",
          headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json; charset=UTF-8" },
          body: JSON.stringify({ filters: { video_ids: videoIds.slice(n, n + 20) } }),
        }),
        "TikTok video query",
      );
      for (const v of res.data?.videos ?? []) {
        out.set(String(v.id), { views: num(v.view_count), likes: num(v.like_count), comments: num(v.comment_count), shares: num(v.share_count) });
      }
    }
    return out;
  }
  const token = encodeURIComponent(accessToken);
  for (const id of ids) {
    if (platform === "facebook") {
      const post = await json<{ likes?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }>(
        await fetch(graph(`${id}?fields=likes.summary(true).limit(0),comments.summary(true).limit(0)&access_token=${token}`)),
        "Facebook Reel",
      );
      const insights = await json<{ data?: Array<{ name: string; values?: Array<{ value?: number }> }> }>(
        await fetch(graph(`${id}/video_insights?metric=blue_reels_play_count&access_token=${token}`)),
        "Facebook Reel insights",
      );
      out.set(id, {
        views: num(insights.data?.find((m) => m.name === "blue_reels_play_count")?.values?.[0]?.value),
        likes: num(post.likes?.summary?.total_count),
        comments: num(post.comments?.summary?.total_count),
      });
    } else {
      const media = await json<{ like_count?: number; comments_count?: number }>(
        await fetch(graph(`${id}?fields=like_count,comments_count&access_token=${token}`)),
        "Instagram media",
      );
      const insights = await json<{ data?: Array<{ name: string; values?: Array<{ value?: number }> }> }>(
        await fetch(graph(`${id}/insights?metric=views,shares&access_token=${token}`)),
        "Instagram insights",
      );
      const metric = (name: string) => num(insights.data?.find((m) => m.name === name)?.values?.[0]?.value);
      out.set(id, { views: metric("views"), likes: num(media.like_count), comments: num(media.comments_count), shares: metric("shares") });
    }
  }
  return out;
}
