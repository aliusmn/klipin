import { and, eq, gte, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { enqueue } from "./queue.js";
import type { Platform, Privacy } from "./platforms.js";

/** Offset (ms) of `tz` from UTC at a given instant, using only Intl (no tz library). */
function tzOffsetMs(tz: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - at.getTime();
}

/** Convert a wall-clock time in `tz` to a UTC Date. */
function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string) {
  const guess = new Date(Date.UTC(y, m, d, hh, mm));
  const first = new Date(guess.getTime() - tzOffsetMs(tz, guess));
  return new Date(guess.getTime() - tzOffsetMs(tz, first));
}

function localDate(tz: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { y: Number(get("year")), m: Number(get("month")) - 1, d: Number(get("day")), dow };
}

/** Upcoming slot instants for a schedule, ascending. */
export function upcomingSlots(s: { times: string[]; days: number[]; timezone: string }, from = new Date(), horizonDays = 60): Date[] {
  const out: Date[] = [];
  const times = [...s.times].sort();
  for (let i = 0; i < horizonDays; i++) {
    const ld = localDate(s.timezone, new Date(from.getTime() + i * 86400_000));
    if (!s.days.includes(ld.dow)) continue;
    for (const t of times) {
      const [hh, mm] = t.split(":").map(Number);
      const at = zonedToUtc(ld.y, ld.m, ld.d, hh, mm, s.timezone);
      if (at.getTime() > from.getTime() + 60_000) out.push(at);
    }
  }
  return out;
}

/** First slot of the schedule that no other scheduled/queued publication on that account occupies. */
async function nextFreeSlot(scheduleId: string): Promise<Date | null> {
  const [s] = await db.select().from(schema.postingSchedules).where(eq(schema.postingSchedules.id, scheduleId));
  if (!s || !s.enabled || !s.times.length || !s.days.length) return null;
  const taken = await db
    .select({ at: schema.publications.scheduledAt })
    .from(schema.publications)
    .where(
      and(
        eq(schema.publications.socialAccountId, s.socialAccountId),
        inArray(schema.publications.status, ["scheduled", "queued", "uploading", "processing", "published"]),
        gte(schema.publications.scheduledAt, new Date()),
      ),
    );
  const busy = new Set(taken.map((t) => t.at && Math.round(t.at.getTime() / 60_000)));
  return upcomingSlots(s).find((d) => !busy.has(Math.round(d.getTime() / 60_000))) ?? null;
}

/** Post text chosen in the publish form; when absent the clip's own title, caption and hashtags are used. */
type QueueMeta = { title?: string; description?: string; tags?: string[] };

/** The post description a clip gets by default: its caption, then its hashtags. */
export const defaultDescription = (clip: { caption: string | null; hashtags: string[] }) =>
  [clip.caption ?? "", clip.hashtags.map((h) => `#${h}`).join(" ")].filter(Boolean).join("\n\n");

/**
 * Record a post of a clip to an account. Due now (no time, or less than 30 s ahead) it goes straight to the upload
 * queue; later ones wait as "scheduled" for the worker's scheduler.
 */
export async function addPublication(p: {
  clipId: string;
  account: { id: string; platform: Platform };
  title: string;
  description: string;
  tags: string[];
  privacy: Privacy;
  at: Date | null;
  userId: string | null;
}) {
  const later = Boolean(p.at && p.at.getTime() > Date.now() + 30_000);
  const [pub] = await db
    .insert(schema.publications)
    .values({
      clipId: p.clipId,
      socialAccountId: p.account.id,
      platform: p.account.platform,
      title: p.title,
      description: p.description,
      tags: p.account.platform === "youtube" ? p.tags : [],
      privacy: p.privacy,
      status: later ? "scheduled" : "queued",
      scheduledAt: p.at ?? new Date(),
      createdBy: p.userId,
    })
    .returning();
  if (!later) await enqueue({ kind: "publish", publicationId: pub.id });
  return pub;
}

/** Queue a rendered clip into the next free slot of each given schedule. */
export async function queueClipIntoSchedules(clipId: string, scheduleIds: string[], userId: string | null, meta: QueueMeta = {}) {
  const [clip] = await db.select().from(schema.clips).where(eq(schema.clips.id, clipId));
  if (!clip) return [];
  const created = [];
  for (const id of scheduleIds) {
    const [s] = await db.select().from(schema.postingSchedules).where(eq(schema.postingSchedules.id, id));
    if (!s) continue;
    const [acc] = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, s.socialAccountId));
    const at = await nextFreeSlot(id);
    if (!acc || !at) continue;
    created.push(
      await addPublication({
        clipId,
        account: acc,
        title: meta.title || clip.title,
        description: meta.description ?? defaultDescription(clip),
        tags: meta.tags ?? [],
        privacy: s.privacy,
        at,
        userId,
      }),
    );
  }
  return created;
}
