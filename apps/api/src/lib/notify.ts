import { and, eq, exists, gt, gte, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { balanceOf, effectivePlan } from "./credits.js";
import { PLANS } from "./plans.js";
import { sendClipsReadyEmail, sendLowCreditsEmail, sendPlanExpiringEmail, sendPublishFailedEmail } from "./mail.js";
import { PLATFORM_NAMES } from "./platforms.js";
import { isProjectClip } from "./clipScope.js";

/**
 * Product emails: clips ready, publish failed, credits running low. Each goes only to users who keep
 * notifications on (Akun → Notifikasi email), and a failure to send never fails the job that triggered it.
 * The plan-expiry reminder is a billing notice with its own per-workspace switch, so it skips that opt-out.
 */

export async function recipient(userId: string | null, respectOptOut = true) {
  if (!userId) return null;
  const [u] = await db
    .select({ email: schema.users.email, name: schema.users.name, on: schema.users.emailNotifications })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return u && (u.on || !respectOptOut) ? u : null;
}

export const projectLink = (workspaceId: string, projectId: string) => `${config.publicUrl}/w/${workspaceId}/p/${projectId}`;

/** Single renders are watched live in the editor; an email is worth it for a batch (bulk render, auto-cut). */
const MIN_BATCH = 2;

/**
 * Called after each clip render. Once nothing of the project is rendering any more, the clips rendered since the
 * last email go out in one message. Claiming the batch is a compare-and-set on render_notified_at, so two renders
 * finishing at the same moment cannot both send it.
 */
export async function notifyClipsReady(projectId: string) {
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
  if (!project) return;
  const [{ busy }] = await db
    .select({ busy: sql<number>`count(*)::int` })
    .from(schema.clips)
    .where(and(eq(schema.clips.projectId, projectId), eq(schema.clips.status, "rendering"), isProjectClip()));
  if (busy) return;
  const since = project.renderNotifiedAt;
  const ready = await db
    .select({ title: schema.clips.title })
    .from(schema.clips)
    .where(
      and(
        eq(schema.clips.projectId, projectId),
        isProjectClip(),
        eq(schema.clips.status, "rendered"),
        isNotNull(schema.clips.renderedAt),
        since ? gt(schema.clips.renderedAt, since) : undefined,
      ),
    );
  if (!ready.length) return;
  const claimed = await db
    .update(schema.projects)
    .set({ renderNotifiedAt: new Date() })
    .where(and(eq(schema.projects.id, projectId), since ? eq(schema.projects.renderNotifiedAt, since) : isNull(schema.projects.renderNotifiedAt)))
    .returning({ id: schema.projects.id });
  if (!claimed.length || ready.length < MIN_BATCH) return;
  const to = await recipient(project.createdBy);
  if (to) await sendClipsReadyEmail(to.email, to.name, project.title, ready.map((c) => c.title), projectLink(project.workspaceId, project.id));
}

/** A post failed for good (no retries left). */
export async function notifyPublishFailed(publicationId: string) {
  const [row] = await db
    .select({
      createdBy: schema.publications.createdBy,
      platform: schema.publications.platform,
      error: schema.publications.error,
      account: schema.socialAccounts.displayName,
      clipTitle: schema.clips.title,
      projectId: schema.projects.id,
      workspaceId: schema.projects.workspaceId,
    })
    .from(schema.publications)
    .innerJoin(schema.clips, eq(schema.clips.id, schema.publications.clipId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.clips.projectId))
    .leftJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.publications.socialAccountId))
    .where(eq(schema.publications.id, publicationId));
  if (!row) return;
  const to = await recipient(row.createdBy);
  if (!to) return;
  const target = row.account ? `${PLATFORM_NAMES[row.platform]} (${row.account})` : PLATFORM_NAMES[row.platform];
  await sendPublishFailedEmail(to.email, to.name, row.clipTitle, target, row.error ?? "Kesalahan tidak diketahui", projectLink(row.workspaceId, row.projectId));
}

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const notNotifiedThisWeek = () =>
  or(isNull(schema.workspaces.lowCreditNotifiedAt), lt(schema.workspaces.lowCreditNotifiedAt, new Date(Date.now() - WEEK)));
/** "Low" = under 10% of the plan's monthly allowance, and never less than 10 credits. */
const lowThreshold = (monthly: number) => Math.max(10, Math.ceil(monthly * 0.1));

/**
 * Warn workspace owners whose balance is running low while the workspace is actually being used (it spent
 * credits in the last week), at most once a week. Runs from the worker's billing tick.
 */
export async function notifyLowCredits() {
  if (!config.billingEnabled) return;
  const candidates = await db
    .select()
    .from(schema.workspaces)
    .where(
      and(
        notNotifiedThisWeek(),
        exists(
          db
            .select({ one: sql`1` })
            .from(schema.creditLedger)
            .where(
              and(
                eq(schema.creditLedger.workspaceId, schema.workspaces.id),
                eq(schema.creditLedger.kind, "usage"),
                gte(schema.creditLedger.createdAt, new Date(Date.now() - WEEK)),
              ),
            ),
        ),
      ),
    )
    .limit(200);
  for (const ws of candidates) {
    const { total } = balanceOf(ws);
    if (total >= lowThreshold(effectivePlan(ws).credits)) continue;
    // Claim with the same condition as the query above, so a second worker cannot send it again.
    const claimed = await db
      .update(schema.workspaces)
      .set({ lowCreditNotifiedAt: new Date() })
      .where(and(eq(schema.workspaces.id, ws.id), notNotifiedThisWeek()))
      .returning({ id: schema.workspaces.id });
    if (!claimed.length) continue;
    const to = await recipient(ws.ownerId);
    if (to) await sendLowCreditsEmail(to.email, to.name, ws.name, total, `${config.publicUrl}/w/${ws.id}/billing`);
  }
}

/** Bounds for the per-workspace reminder days, enforced by the workspace PATCH route. */
export const PLAN_REMINDER_MAX_DAYS = 60;
export const PLAN_REMINDER_MAX_COUNT = 5;

/**
 * Remind owners before a paid plan expires, once per configured day threshold. The last threshold sent is stored
 * together with the expiry it was about, so renewing (a new expiry) starts the reminders over. When several
 * thresholds are due at once (reminders just enabled, or the worker was down) only one email goes out.
 */
export async function notifyPlanExpiring() {
  if (!config.billingEnabled) return;
  const now = Date.now();
  const candidates = await db
    .select({
      id: schema.workspaces.id,
      name: schema.workspaces.name,
      ownerId: schema.workspaces.ownerId,
      plan: schema.workspaces.plan,
      planExpiresAt: schema.workspaces.planExpiresAt,
      planReminderDays: schema.workspaces.planReminderDays,
      planRemindedExpiry: schema.workspaces.planRemindedExpiry,
      planRemindedDays: schema.workspaces.planRemindedDays,
    })
    .from(schema.workspaces)
    .where(
      and(
        eq(schema.workspaces.planReminderEnabled, true),
        ne(schema.workspaces.plan, "free"),
        gt(schema.workspaces.planExpiresAt, new Date(now)),
        lte(schema.workspaces.planExpiresAt, new Date(now + PLAN_REMINDER_MAX_DAYS * DAY)),
      ),
    );
  for (const ws of candidates) {
    const expiresAt = ws.planExpiresAt!;
    const due = ws.planReminderDays.filter((d) => expiresAt.getTime() - now <= d * DAY);
    if (!due.length) continue;
    const threshold = Math.min(...due);
    const sameExpiry = ws.planRemindedExpiry?.getTime() === expiresAt.getTime();
    if (sameExpiry && ws.planRemindedDays !== null && ws.planRemindedDays <= threshold) continue;
    // Compare-and-set on the previous marker, so a second worker cannot send the same reminder.
    const claimed = await db
      .update(schema.workspaces)
      .set({ planRemindedExpiry: expiresAt, planRemindedDays: threshold })
      .where(
        and(
          eq(schema.workspaces.id, ws.id),
          ws.planRemindedExpiry ? eq(schema.workspaces.planRemindedExpiry, ws.planRemindedExpiry) : isNull(schema.workspaces.planRemindedExpiry),
          ws.planRemindedDays === null ? isNull(schema.workspaces.planRemindedDays) : eq(schema.workspaces.planRemindedDays, ws.planRemindedDays),
        ),
      )
      .returning({ id: schema.workspaces.id });
    if (!claimed.length) continue;
    const to = await recipient(ws.ownerId, false);
    if (to) await sendPlanExpiringEmail(to.email, to.name, ws.name, PLANS[ws.plan].name, expiresAt, `${config.publicUrl}/w/${ws.id}/billing`);
  }
}

/** Run a notification without letting a mail or database hiccup fail the caller. */
export function notifySafely(task: Promise<unknown>, what: string) {
  return task.catch((err) => console.error(new Date().toISOString(), `notify ${what} failed:`, err));
}
