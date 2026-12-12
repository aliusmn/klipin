import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db/index.js";
import type { CreditSplit } from "../db/schema.js";
import { config } from "../config.js";
import { HttpError } from "../http/guard.js";
import { PLANS, REFERRAL_CREDITS, TOPUP_VALID_DAYS, type Plan } from "./plans.js";

type Workspace = typeof schema.workspaces.$inferSelect;

/** Used when BILLING_ENABLED=false (self-hosted): nothing is limited. */
const UNLIMITED: Plan = {
  ...PLANS.agency,
  name: "Self-hosted",
  credits: 0,
  members: 1_000_000,
  socialAccounts: 1_000_000,
  channels: 1_000_000,
  maxVideoMin: 100_000,
  keepSourceDays: 100_000,
  keepClipDays: 100_000,
};

/** The plan whose limits apply right now (a lapsed paid plan counts as free until the worker downgrades it). */
export function effectivePlan(ws: Pick<Workspace, "plan" | "planExpiresAt">): Plan {
  if (!config.billingEnabled) return UNLIMITED;
  if (ws.plan !== "free" && (!ws.planExpiresAt || ws.planExpiresAt.getTime() <= Date.now())) return PLANS.free;
  return PLANS[ws.plan] ?? PLANS.free;
}

/** Credits granted per period on `plan`: only the owner's first workspace gets the free allowance. */
export const monthlyAllowance = (ws: Pick<Workspace, "freeCredits">, plan: Plan) => (plan.id === "free" && !ws.freeCredits ? 0 : plan.credits);

export const seatLimit = (ws: Workspace) => effectivePlan(ws).members + (config.billingEnabled ? ws.extraSeats : 0);

const topupUsable = (ws: Workspace) => !ws.creditsTopupExpiresAt || ws.creditsTopupExpiresAt.getTime() > Date.now();

export function balanceOf(ws: Workspace) {
  const topup = topupUsable(ws) ? ws.creditsTopup : 0;
  return { rollover: ws.creditsRollover, monthly: ws.creditsMonthly, topup, total: ws.creditsRollover + ws.creditsMonthly + topup };
}

function addMonths(d: Date, n: number) {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

async function lockWorkspace(tx: Tx, id: string) {
  const [ws] = await tx.select().from(schema.workspaces).where(eq(schema.workspaces.id, id)).for("update");
  if (!ws) throw new HttpError(404, "Workspace tidak ditemukan");
  return ws;
}

/** Credits a member has spent in the current period (usage minus refunds). */
export async function memberUsage(workspaceId: string, since: Date | null, tx: Tx | typeof db = db) {
  const rows = await tx
    .select({ userId: schema.creditLedger.userId, used: sql<number>`(-sum(${schema.creditLedger.delta}))::int` })
    .from(schema.creditLedger)
    .where(
      and(
        eq(schema.creditLedger.workspaceId, workspaceId),
        inArray(schema.creditLedger.kind, ["usage", "refund"]),
        since ? gte(schema.creditLedger.createdAt, since) : undefined,
      ),
    )
    .groupBy(schema.creditLedger.userId);
  return new Map(rows.map((r) => [r.userId, Math.max(0, r.used)]));
}

/** Latest credit movements of a workspace, newest first (studio billing page and admin workspace detail). */
export function workspaceLedger(workspaceId: string, limit: number) {
  return db
    .select({
      id: schema.creditLedger.id,
      kind: schema.creditLedger.kind,
      delta: schema.creditLedger.delta,
      reason: schema.creditLedger.reason,
      refType: schema.creditLedger.refType,
      refId: schema.creditLedger.refId,
      refundedAt: schema.creditLedger.refundedAt,
      createdAt: schema.creditLedger.createdAt,
      userName: schema.users.name,
    })
    .from(schema.creditLedger)
    .leftJoin(schema.users, eq(schema.users.id, schema.creditLedger.userId))
    .where(eq(schema.creditLedger.workspaceId, workspaceId))
    .orderBy(desc(schema.creditLedger.createdAt))
    .limit(limit);
}

/** Latest payments of a workspace, newest first (studio billing page and admin workspace detail). */
export function workspacePayments(workspaceId: string, limit: number) {
  return db
    .select({
      orderId: schema.payments.orderId,
      kind: schema.payments.kind,
      plan: schema.payments.plan,
      interval: schema.payments.interval,
      extraSeats: schema.payments.extraSeats,
      credits: schema.payments.credits,
      amount: schema.payments.amount,
      status: schema.payments.status,
      paymentType: schema.payments.paymentType,
      redirectUrl: schema.payments.redirectUrl,
      paidAt: schema.payments.paidAt,
      createdAt: schema.payments.createdAt,
    })
    .from(schema.payments)
    .where(eq(schema.payments.workspaceId, workspaceId))
    .orderBy(desc(schema.payments.createdAt))
    .limit(limit);
}

export type ChargeInput = {
  workspaceId: string;
  userId: string | null;
  amount: number;
  reason: "import" | "whisper" | "suggest" | "render" | "publish_meta" | "translate" | "episode_write" | "narration_write" | "character_sheet" | "shot_video" | "prompt_video" | "assemble";
  refType?: "project" | "clip" | "run" | "series_character" | "episode" | "episode_shot" | "compilation" | "prompt_video";
  refId?: string;
  meta?: Record<string, unknown>;
};

/**
 * Take credits up front (rollover → monthly → topup). Returns the ledger id to refund if the job fails,
 * or null when nothing was charged. Throws 402 INSUFFICIENT_CREDITS / MEMBER_CREDIT_LIMIT.
 */
export async function chargeCredits(c: ChargeInput): Promise<string | null> {
  if (!config.billingEnabled || c.amount <= 0) return null;
  return db.transaction(async (tx) => {
    const ws = await lockWorkspace(tx, c.workspaceId);
    const bal = balanceOf(ws);
    if (bal.total < c.amount) {
      throw new HttpError(
        402,
        `Kredit tidak cukup: butuh ${c.amount}, sisa ${bal.total}. Top-up atau upgrade plan di menu Langganan.`,
        "INSUFFICIENT_CREDITS",
      );
    }
    if (c.userId) {
      const [m] = await tx
        .select({ limit: schema.workspaceMembers.monthlyCreditLimit })
        .from(schema.workspaceMembers)
        .where(and(eq(schema.workspaceMembers.workspaceId, c.workspaceId), eq(schema.workspaceMembers.userId, c.userId)));
      if (m?.limit != null) {
        const used = (await memberUsage(c.workspaceId, ws.creditsPeriodStart, tx)).get(c.userId) ?? 0;
        if (used + c.amount > m.limit) {
          throw new HttpError(
            402,
            `Batas kredit bulananmu di workspace ini (${m.limit}) tercapai: terpakai ${used}, butuh ${c.amount}. Minta admin menaikkan batas.`,
            "MEMBER_CREDIT_LIMIT",
          );
        }
      }
    }
    let left = c.amount;
    const take = (have: number) => {
      const t = Math.min(have, left);
      left -= t;
      return t;
    };
    const split: CreditSplit = { rollover: take(bal.rollover), monthly: take(bal.monthly), topup: take(bal.topup) };
    await tx
      .update(schema.workspaces)
      .set({
        creditsRollover: ws.creditsRollover - split.rollover,
        creditsMonthly: ws.creditsMonthly - split.monthly,
        creditsTopup: ws.creditsTopup - split.topup,
      })
      .where(eq(schema.workspaces.id, ws.id));
    const [row] = await tx
      .insert(schema.creditLedger)
      .values({
        workspaceId: ws.id,
        userId: c.userId,
        kind: "usage",
        delta: -c.amount,
        split,
        reason: c.reason,
        refType: c.refType,
        refId: c.refId,
        meta: c.meta ?? {},
      })
      .returning({ id: schema.creditLedger.id });
    return row.id;
  });
}

/** Give back a charge (job failed). Idempotent: a charge is refunded at most once. */
export async function refundCharge(chargeId: string | null | undefined, note?: string) {
  if (!chargeId) return;
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.creditLedger)
      .set({ refundedAt: new Date() })
      .where(and(eq(schema.creditLedger.id, chargeId), eq(schema.creditLedger.kind, "usage"), isNull(schema.creditLedger.refundedAt)))
      .returning();
    if (!row) return;
    const ws = await lockWorkspace(tx, row.workspaceId);
    // Monthly credits from an earlier period were already reset, so they come back as rollover for this period.
    const samePeriod = !ws.creditsPeriodStart || row.createdAt >= ws.creditsPeriodStart;
    const back: CreditSplit = samePeriod
      ? row.split
      : { rollover: row.split.rollover + row.split.monthly, monthly: 0, topup: row.split.topup };
    await tx
      .update(schema.workspaces)
      .set({
        creditsRollover: ws.creditsRollover + back.rollover,
        creditsMonthly: ws.creditsMonthly + back.monthly,
        creditsTopup: ws.creditsTopup + back.topup,
      })
      .where(eq(schema.workspaces.id, ws.id));
    await tx.insert(schema.creditLedger).values({
      workspaceId: ws.id,
      userId: row.userId,
      kind: "refund",
      delta: -row.delta,
      split: back,
      reason: row.reason,
      refType: row.refType,
      refId: row.refId,
      meta: { chargeId: row.id, ...(note ? { note } : {}) },
    });
  });
}

/** Admin/support adjustment (positive or negative), lands in the topup bucket. */
export async function adjustCredits(workspaceId: string, delta: number, note: string) {
  await db.transaction(async (tx) => {
    const ws = await lockWorkspace(tx, workspaceId);
    const topup = Math.max(0, ws.creditsTopup + delta);
    await tx
      .update(schema.workspaces)
      .set({
        creditsTopup: topup,
        creditsTopupExpiresAt: delta > 0 ? new Date(Date.now() + TOPUP_VALID_DAYS * 86_400_000) : ws.creditsTopupExpiresAt,
      })
      .where(eq(schema.workspaces.id, ws.id));
    await tx.insert(schema.creditLedger).values({
      workspaceId,
      kind: "adjust",
      delta: topup - ws.creditsTopup,
      split: { rollover: 0, monthly: 0, topup: topup - ws.creditsTopup },
      reason: "adjust",
      meta: { note },
    });
  });
}

// ───────────────────────────── Periods ─────────────────────────────

/**
 * Start the next credit period for every workspace whose period is over (or was never started):
 * downgrade lapsed paid plans, expire last period's leftovers, grant the new allowance.
 * Runs from the worker; safe to run concurrently (row locks + re-check).
 */
export async function renewDuePeriods(now = new Date(), onlyIds?: string[]) {
  if (!config.billingEnabled) return 0;
  const due = await db
    .select({ id: schema.workspaces.id })
    .from(schema.workspaces)
    .where(
      and(
        or(isNull(schema.workspaces.creditsPeriodEnd), lte(schema.workspaces.creditsPeriodEnd, now)),
        onlyIds ? inArray(schema.workspaces.id, onlyIds) : undefined,
      ),
    )
    .limit(500);
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const ws = await lockWorkspace(tx, id);
      if (ws.creditsPeriodEnd && ws.creditsPeriodEnd > now) return;
      const lapsed = ws.plan !== "free" && (!ws.planExpiresAt || ws.planExpiresAt <= now);
      const planId = lapsed ? "free" : ws.plan;
      const p = PLANS[planId];
      const rollover = p.rollover && !lapsed ? Math.min(ws.creditsMonthly, p.credits) : 0;
      const monthly = monthlyAllowance(ws, p);
      const expired = ws.creditsRollover + ws.creditsMonthly - rollover;

      // Keep the period anchored to the original day of month, unless the worker was down for a long time.
      let start = ws.creditsPeriodEnd && now.getTime() - ws.creditsPeriodEnd.getTime() < 3 * 86_400_000 ? ws.creditsPeriodEnd : now;
      let end = addMonths(start, 1);
      while (end <= now) {
        start = end;
        end = addMonths(start, 1);
      }
      // A paid period never outlives the plan, so the downgrade happens exactly at expiry.
      if (planId !== "free" && ws.planExpiresAt && ws.planExpiresAt < end) end = ws.planExpiresAt;

      await tx
        .update(schema.workspaces)
        .set({
          plan: planId,
          planInterval: lapsed ? null : ws.planInterval,
          planExpiresAt: lapsed ? null : ws.planExpiresAt,
          extraSeats: lapsed ? 0 : ws.extraSeats,
          creditsRollover: rollover,
          creditsMonthly: monthly,
          creditsPeriodStart: start,
          creditsPeriodEnd: end,
        })
        .where(eq(schema.workspaces.id, ws.id));
      if (expired > 0) {
        await tx.insert(schema.creditLedger).values({
          workspaceId: ws.id,
          kind: "expire",
          delta: -expired,
          split: { rollover: ws.creditsRollover, monthly: ws.creditsMonthly - rollover, topup: 0 },
          reason: "period_end",
        });
      }
      await tx.insert(schema.creditLedger).values({
        workspaceId: ws.id,
        kind: "grant",
        delta: monthly,
        split: { rollover: 0, monthly, topup: 0 },
        reason: lapsed ? "downgrade_free" : `period_${planId}`,
        meta: rollover ? { rollover } : {},
      });
    });
  }
  return due.length;
}

/** Expire top-up credits whose 12-month validity has passed. */
export async function expireTopups(now = new Date()) {
  if (!config.billingEnabled) return;
  const rows = await db
    .select({ id: schema.workspaces.id })
    .from(schema.workspaces)
    .where(and(lte(schema.workspaces.creditsTopupExpiresAt, now), sql`${schema.workspaces.creditsTopup} > 0`));
  for (const { id } of rows) {
    await db.transaction(async (tx) => {
      const ws = await lockWorkspace(tx, id);
      if (!ws.creditsTopupExpiresAt || ws.creditsTopupExpiresAt > now || ws.creditsTopup <= 0) return;
      await tx.update(schema.workspaces).set({ creditsTopup: 0 }).where(eq(schema.workspaces.id, id));
      await tx.insert(schema.creditLedger).values({
        workspaceId: id,
        kind: "expire",
        delta: -ws.creditsTopup,
        split: { rollover: 0, monthly: 0, topup: ws.creditsTopup },
        reason: "topup_expired",
      });
    });
  }
}

// ───────────────────────────── Payments ─────────────────────────────

/** Add credits to the top-up bucket (valid 12 months from now; earlier top-up credits get the new expiry too). */
async function addTopupCredits(
  tx: Tx,
  ws: Workspace,
  credits: number,
  ledger: { userId: string | null; reason: string; refType: string; refId: string },
) {
  await tx
    .update(schema.workspaces)
    .set({ creditsTopup: balanceOf(ws).topup + credits, creditsTopupExpiresAt: new Date(Date.now() + TOPUP_VALID_DAYS * 86_400_000) })
    .where(eq(schema.workspaces.id, ws.id));
  await tx.insert(schema.creditLedger).values({
    workspaceId: ws.id,
    userId: ledger.userId,
    kind: "topup",
    delta: credits,
    split: { rollover: 0, monthly: 0, topup: credits },
    reason: ledger.reason,
    refType: ledger.refType,
    refId: ledger.refId,
  });
}

/**
 * Referral bonus, once per invited user, on the first payment they make: top-up credits for the workspace they
 * paid for and for the inviter's own first workspace. Rewarding on payment (not sign-up) keeps fake accounts worthless.
 */
async function rewardReferral(tx: Tx, pay: typeof schema.payments.$inferSelect) {
  if (!pay.userId) return;
  const [invitee] = await tx
    .update(schema.users)
    .set({ referralRewardedAt: new Date() })
    .where(and(eq(schema.users.id, pay.userId), isNotNull(schema.users.referredBy), isNull(schema.users.referralRewardedAt)))
    .returning({ id: schema.users.id, referredBy: schema.users.referredBy });
  if (!invitee?.referredBy) return;
  const [home] = await tx
    .select({ id: schema.workspaces.id })
    .from(schema.workspaces)
    .where(eq(schema.workspaces.ownerId, invitee.referredBy))
    .orderBy(asc(schema.workspaces.createdAt))
    .limit(1);
  const ref = { reason: "referral", refType: "user", refId: invitee.id };
  await addTopupCredits(tx, await lockWorkspace(tx, pay.workspaceId), REFERRAL_CREDITS.invitee, { ...ref, userId: invitee.id });
  if (home) await addTopupCredits(tx, await lockWorkspace(tx, home.id), REFERRAL_CREDITS.inviter, { ...ref, userId: invitee.referredBy });
}

/**
 * Apply a settled payment exactly once: flips the payment to "paid" and activates the plan or adds top-up
 * credits in the same transaction. Returns false when it was already applied.
 */
export async function applyPaidPayment(orderId: string, info: { paymentType?: string; transactionId?: string }) {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [pay] = await tx
      .update(schema.payments)
      .set({ status: "paid", paidAt: now, paymentType: info.paymentType, transactionId: info.transactionId, updatedAt: now })
      .where(and(eq(schema.payments.orderId, orderId), inArray(schema.payments.status, ["pending", "expired", "failed", "canceled"])))
      .returning();
    if (!pay) return false;
    // Before reading the workspace: the bonus may land in this same workspace's top-up bucket.
    await rewardReferral(tx, pay);
    const ws = await lockWorkspace(tx, pay.workspaceId);

    if (pay.kind === "topup") {
      await addTopupCredits(tx, ws, pay.credits, { userId: pay.userId, reason: pay.packId ?? "topup", refType: "payment", refId: pay.orderId });
      return true;
    }

    const planId = pay.plan!;
    const months = pay.interval === "year" ? 12 : 1;
    const active = ws.plan !== "free" && ws.planExpiresAt && ws.planExpiresAt > now;
    if (active && ws.plan === planId) {
      // Renewal: extend the expiry; this period's credits stay as they are.
      const expires = addMonths(ws.planExpiresAt!, months);
      await tx
        .update(schema.workspaces)
        .set({
          planExpiresAt: expires,
          planInterval: pay.interval,
          extraSeats: pay.extraSeats,
          // The current period may have been cut at the old expiry; let it run its normal month.
          creditsPeriodEnd: ws.creditsPeriodStart ? new Date(Math.min(addMonths(ws.creditsPeriodStart, 1).getTime(), expires.getTime())) : ws.creditsPeriodEnd,
        })
        .where(eq(schema.workspaces.id, ws.id));
      await tx.insert(schema.creditLedger).values({
        workspaceId: ws.id,
        userId: pay.userId,
        kind: "grant",
        delta: 0,
        split: { rollover: 0, monthly: 0, topup: 0 },
        reason: `renew_${planId}`,
        refType: "payment",
        refId: pay.orderId,
        meta: { expires: expires.toISOString() },
      });
      return true;
    }

    // New subscription or upgrade: starts now with a fresh allowance. Unused credits of the old period stay
    // usable for this period as rollover; the remaining time of the old plan is not refunded.
    const p = PLANS[planId];
    const expires = addMonths(now, months);
    const carried = ws.creditsMonthly + ws.creditsRollover;
    await tx
      .update(schema.workspaces)
      .set({
        plan: planId,
        planInterval: pay.interval,
        planExpiresAt: expires,
        extraSeats: pay.extraSeats,
        creditsMonthly: p.credits,
        creditsRollover: carried,
        creditsPeriodStart: now,
        creditsPeriodEnd: new Date(Math.min(addMonths(now, 1).getTime(), expires.getTime())),
      })
      .where(eq(schema.workspaces.id, ws.id));
    await tx.insert(schema.creditLedger).values({
      workspaceId: ws.id,
      userId: pay.userId,
      kind: "grant",
      delta: p.credits,
      split: { rollover: 0, monthly: p.credits, topup: 0 },
      reason: `subscribe_${planId}`,
      refType: "payment",
      refId: pay.orderId,
      meta: { expires: expires.toISOString(), carried },
    });
    return true;
  });
}

/** Columns for a brand-new workspace: the owner's first workspace gets the free allowance. */
export async function newWorkspaceBilling(ownerId: string, tx: Tx | typeof db = db) {
  const [{ owned }] = await tx
    .select({ owned: sql<number>`count(*)::int` })
    .from(schema.workspaces)
    .where(eq(schema.workspaces.ownerId, ownerId));
  // creditsPeriodEnd stays null: the API grants the first period right after insert (see grantFirstPeriod).
  return { freeCredits: owned === 0 };
}

/** Grant the first credit period immediately so a new workspace can be used without waiting for the worker. */
export async function grantFirstPeriod(workspaceId: string) {
  await renewDuePeriods(new Date(), [workspaceId]);
}
