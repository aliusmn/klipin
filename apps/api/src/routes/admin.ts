import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, gt, gte, ilike, inArray, ne, not, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { endSession, HttpError, isUuid, requireAdmin, startSession } from "../http/guard.js";
import { verifyPassword } from "../lib/crypto.js";
import { adminEmail, adminName, adminPassword, createAdmin, publicAdmin, setAdminPassword } from "../lib/admins.js";
import { balanceOf, effectivePlan, memberUsage, monthlyAllowance, seatLimit, workspaceLedger, workspacePayments } from "../lib/credits.js";
import { PLAN_ORDER, planRank, type PlanId } from "../lib/plans.js";

/** Days are counted in Indonesian time, like the invoices. */
const TZ = "Asia/Jakarta";
const day = (col: unknown) => sql<string>`to_char((${col} at time zone ${sql.raw(`'${TZ}'`)})::date, 'YYYY-MM-DD')`;

const PAGE_SIZE = 50;
const listQuery = z.object({ q: z.string().trim().max(200).optional(), page: z.coerce.number().int().min(1).default(1) });
/** ILIKE pattern that matches the text literally (no user-supplied wildcards). */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Workspaces whose plan in effect is `plan` (same rule as effectivePlan: a lapsed paid plan counts as free). */
function planInEffect(plan: PlanId) {
  const w = schema.workspaces;
  const active = and(ne(w.plan, "free"), gt(w.planExpiresAt, new Date()));
  return plan === "free" ? not(active!) : and(eq(w.plan, plan), active);
}

/** Credits spent in the workspace's current credit period (usage minus refunds). */
const periodUsage = sql<number>`(select coalesce(-sum(l.delta), 0)::int from ${schema.creditLedger} l
  where l.workspace_id = ${schema.workspaces.id} and l.kind in ('usage', 'refund')
  and (${schema.workspaces.creditsPeriodStart} is null or l.created_at >= ${schema.workspaces.creditsPeriodStart}))`;

function workspaceRows() {
  const w = schema.workspaces;
  return db
    .select({
      ws: w,
      ownerName: schema.users.name,
      ownerEmail: schema.users.email,
      members: sql<number>`(select count(*)::int from ${schema.workspaceMembers} m where m.workspace_id = ${w.id})`,
      socialAccounts: sql<number>`(select count(*)::int from ${schema.socialAccounts} s where s.workspace_id = ${w.id})`,
      usedThisPeriod: periodUsage,
    })
    .from(w)
    .innerJoin(schema.users, eq(schema.users.id, w.ownerId))
    .$dynamic();
}

/** Billing state of a workspace as the admin pages show it. Never includes secrets such as the BYOK key. */
function workspaceSummary(r: Awaited<ReturnType<ReturnType<typeof workspaceRows>["execute"]>>[number]) {
  const { ws } = r;
  const plan = effectivePlan(ws);
  return {
    id: ws.id,
    name: ws.name,
    owner: { name: r.ownerName, email: r.ownerEmail },
    plan: plan.id,
    storedPlan: ws.plan,
    interval: ws.planInterval,
    planExpiresAt: ws.planExpiresAt,
    extraSeats: ws.extraSeats,
    balance: balanceOf(ws),
    monthlyAllowance: monthlyAllowance(ws, plan),
    topupExpiresAt: ws.creditsTopupExpiresAt,
    periodStart: ws.creditsPeriodStart,
    periodEnd: ws.creditsPeriodEnd,
    usedThisPeriod: Math.max(0, r.usedThisPeriod),
    members: r.members,
    seatLimit: seatLimit(ws),
    socialAccounts: r.socialAccounts,
    aiMode: ws.aiMode,
    createdAt: ws.createdAt,
  };
}

async function loadAdmin(id: string) {
  const [a] = await db.select().from(schema.admins).where(eq(schema.admins.id, id));
  if (!a) throw new HttpError(401, "Sesi admin tidak valid");
  return a;
}

export async function adminRoutes(app: FastifyInstance) {
  // ───────────── Admin session (separate from studio accounts) ─────────────

  app.post("/api/admin/auth/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) }).parse(req.body);
    const [admin] = await db.select().from(schema.admins).where(eq(schema.admins.email, body.email));
    const ok = await verifyPassword(body.password, admin?.passwordHash);
    if (!admin || !ok) throw new HttpError(401, "Email atau password salah");
    await db.update(schema.admins).set({ lastLoginAt: new Date() }).where(eq(schema.admins.id, admin.id));
    startSession(app, reply, admin, "admin");
    return { admin: publicAdmin(admin) };
  });

  app.post("/api/admin/auth/logout", async (_req, reply) => {
    endSession(reply, "admin");
    return { ok: true };
  });

  app.get("/api/admin/me", async (req) => ({ admin: publicAdmin(await loadAdmin(await requireAdmin(req))) }));

  /** Change your own password. Every other session of this admin is signed out; this one gets a fresh cookie. */
  app.post("/api/admin/me/password", async (req, reply) => {
    const admin = await loadAdmin(await requireAdmin(req));
    const body = z.object({ currentPassword: z.string().max(200), newPassword: adminPassword }).parse(req.body);
    if (!(await verifyPassword(body.currentPassword, admin.passwordHash))) throw new HttpError(400, "Password saat ini salah");
    startSession(app, reply, await setAdminPassword(admin.id, body.newPassword), "admin");
    return { ok: true };
  });

  // ───────────── Admin accounts: every admin has the same access ─────────────

  app.get("/api/admin/admins", async (req) => {
    await requireAdmin(req);
    const rows = await db.select().from(schema.admins).orderBy(asc(schema.admins.createdAt));
    return { admins: rows.map(publicAdmin) };
  });

  app.post("/api/admin/admins", async (req) => {
    const adminId = await requireAdmin(req);
    const body = z.object({ email: adminEmail, name: adminName, password: adminPassword }).parse(req.body);
    return { admin: publicAdmin(await createAdmin({ ...body, createdBy: adminId })) };
  });

  /** Removing yourself is refused, which also guarantees at least one admin always remains. */
  app.delete<{ Params: { id: string } }>("/api/admin/admins/:id", async (req) => {
    const adminId = await requireAdmin(req);
    if (!isUuid(req.params.id)) throw new HttpError(404, "Admin tidak ditemukan");
    if (req.params.id === adminId) throw new HttpError(400, "Tidak bisa menghapus akun admin sendiri");
    const deleted = await db.delete(schema.admins).where(eq(schema.admins.id, req.params.id)).returning({ id: schema.admins.id });
    if (!deleted.length) throw new HttpError(404, "Admin tidak ditemukan");
    return { ok: true };
  });

  // ───────────── Customers & workspaces (read-only monitoring) ─────────────

  app.get("/api/admin/customers", async (req) => {
    await requireAdmin(req);
    const { q, sort, page } = listQuery.extend({ sort: z.enum(["newest", "oldest", "name"]).default("newest") }).parse(req.query);
    const u = schema.users;
    const where = q ? or(ilike(u.name, likePattern(q)), ilike(u.email, likePattern(q))) : undefined;
    const order = { newest: desc(u.createdAt), oldest: asc(u.createdAt), name: asc(u.name) }[sort];
    const [rows, total] = await Promise.all([
      db
        .select({
          id: u.id,
          name: u.name,
          email: u.email,
          emailVerified: sql<boolean>`${u.emailVerifiedAt} is not null`,
          hasPassword: sql<boolean>`${u.passwordHash} is not null`,
          googleLinked: sql<boolean>`${u.googleId} is not null`,
          createdAt: u.createdAt,
          // Spelled out: drizzle leaves columns unqualified in single-table queries, which the subquery would capture.
          ownedWorkspaces: sql<number>`(select count(*)::int from ${schema.workspaces} w where w.owner_id = "users"."id")`,
        })
        .from(u)
        .where(where)
        .orderBy(order)
        .limit(PAGE_SIZE)
        .offset((page - 1) * PAGE_SIZE),
      db.$count(u, where),
    ]);
    // Highest plan currently in effect among the workspaces each user owns.
    const owned = rows.length
      ? await db
          .select({ ownerId: schema.workspaces.ownerId, plan: schema.workspaces.plan, planExpiresAt: schema.workspaces.planExpiresAt })
          .from(schema.workspaces)
          .where(inArray(schema.workspaces.ownerId, rows.map((r) => r.id)))
      : [];
    const best = new Map<string, PlanId>();
    for (const w of owned) {
      const id = effectivePlan(w).id;
      const cur = best.get(w.ownerId);
      if (!cur || planRank(id) > planRank(cur)) best.set(w.ownerId, id);
    }
    return { total, pageSize: PAGE_SIZE, customers: rows.map((r) => ({ ...r, topPlan: best.get(r.id) ?? "free" })) };
  });

  app.get("/api/admin/workspaces", async (req) => {
    await requireAdmin(req);
    const { q, page, plan, sort } = listQuery
      .extend({
        plan: z.enum(PLAN_ORDER as [PlanId, ...PlanId[]]).optional(),
        sort: z.enum(["newest", "expiring", "usage"]).default("newest"),
      })
      .parse(req.query);
    const w = schema.workspaces;
    const owner = schema.users;
    const where = and(
      q ? or(ilike(w.name, likePattern(q)), ilike(owner.email, likePattern(q)), ilike(owner.name, likePattern(q))) : undefined,
      plan ? planInEffect(plan) : undefined,
    );
    const order = { newest: desc(w.createdAt), expiring: sql`${w.planExpiresAt} asc nulls last`, usage: sql`${periodUsage} desc` }[sort];
    const [rows, [{ n: total }]] = await Promise.all([
      workspaceRows().where(where).orderBy(order).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
      db.select({ n: sql<number>`count(*)::int` }).from(w).innerJoin(owner, eq(owner.id, w.ownerId)).where(where),
    ]);
    return { total, pageSize: PAGE_SIZE, workspaces: rows.map(workspaceSummary) };
  });

  app.get<{ Params: { id: string } }>("/api/admin/workspaces/:id", async (req) => {
    await requireAdmin(req);
    if (!isUuid(req.params.id)) throw new HttpError(404, "Workspace tidak ditemukan");
    const [row] = await workspaceRows().where(eq(schema.workspaces.id, req.params.id));
    if (!row) throw new HttpError(404, "Workspace tidak ditemukan");
    const usage = await memberUsage(row.ws.id, row.ws.creditsPeriodStart);
    const [members, socialAccounts, ledger, payments] = await Promise.all([
      db
        .select({
          userId: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          role: schema.workspaceMembers.role,
          limit: schema.workspaceMembers.monthlyCreditLimit,
        })
        .from(schema.workspaceMembers)
        .innerJoin(schema.users, eq(schema.users.id, schema.workspaceMembers.userId))
        .where(eq(schema.workspaceMembers.workspaceId, row.ws.id))
        .orderBy(asc(schema.workspaceMembers.createdAt)),
      db
        .select({ id: schema.socialAccounts.id, platform: schema.socialAccounts.platform, displayName: schema.socialAccounts.displayName })
        .from(schema.socialAccounts)
        .where(eq(schema.socialAccounts.workspaceId, row.ws.id)),
      workspaceLedger(row.ws.id, 100),
      workspacePayments(row.ws.id, 50),
    ]);
    return {
      workspace: workspaceSummary(row),
      members: members.map((m) => ({ ...m, used: usage.get(m.userId) ?? 0 })),
      socialAccounts,
      ledger,
      payments,
    };
  });

  /**
   * Operator overview for margin monitoring: revenue, what the platform AI cost us, credits used per action,
   * growth, and the latest payments.
   */
  app.get("/api/admin/overview", async (req) => {
    await requireAdmin(req);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const since = new Date(Date.now() - days * 86_400_000);

    const [total, recent] = await Promise.all([db.$count(schema.users), db.$count(schema.users, gte(schema.users.createdAt, since))]);
    const users = { total, recent };
    const plans = await db
      .select({ plan: schema.workspaces.plan, n: sql<number>`count(*)::int` })
      .from(schema.workspaces)
      .groupBy(schema.workspaces.plan);

    const paid = and(eq(schema.payments.status, "paid"), gte(schema.payments.paidAt, since));
    const revenueByDay = await db
      .select({ day: day(schema.payments.paidAt), amount: sql<number>`sum(${schema.payments.amount})::int`, count: sql<number>`count(*)::int` })
      .from(schema.payments)
      .where(paid)
      .groupBy(sql`1`)
      .orderBy(sql`1`);

    // What the platform AI cost us: clip suggestions log it on the run, small tasks on their ledger row.
    const suggestCost = await db
      .select({ day: day(schema.suggestionRuns.createdAt), usd: sql<number>`coalesce(sum(${schema.suggestionRuns.costUsd}), 0)::float` })
      .from(schema.suggestionRuns)
      .where(gte(schema.suggestionRuns.createdAt, since))
      .groupBy(sql`1`);
    const taskCost = await db
      .select({
        day: day(schema.creditLedger.createdAt),
        usd: sql<number>`coalesce(sum((${schema.creditLedger.meta}->>'costUsd')::float), 0)::float`,
      })
      .from(schema.creditLedger)
      .where(and(eq(schema.creditLedger.kind, "usage"), gte(schema.creditLedger.createdAt, since)))
      .groupBy(sql`1`);
    const daily = new Map<string, { day: string; revenue: number; aiCostUsd: number }>();
    const on = (d: string) => daily.get(d) ?? daily.set(d, { day: d, revenue: 0, aiCostUsd: 0 }).get(d)!;
    for (const r of revenueByDay) on(r.day).revenue += r.amount;
    for (const r of [...suggestCost, ...taskCost]) on(r.day).aiCostUsd += r.usd;

    const creditsByReason = await db
      .select({ reason: schema.creditLedger.reason, used: sql<number>`(-sum(${schema.creditLedger.delta}))::int` })
      .from(schema.creditLedger)
      .where(and(inArray(schema.creditLedger.kind, ["usage", "refund"]), gte(schema.creditLedger.createdAt, since)))
      .groupBy(schema.creditLedger.reason)
      .orderBy(sql`2 desc`);

    const topWorkspaces = await db
      .select({
        id: schema.workspaces.id,
        name: schema.workspaces.name,
        plan: schema.workspaces.plan,
        used: sql<number>`(-sum(${schema.creditLedger.delta}))::int`,
      })
      .from(schema.creditLedger)
      .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.creditLedger.workspaceId))
      .where(and(inArray(schema.creditLedger.kind, ["usage", "refund"]), gte(schema.creditLedger.createdAt, since)))
      .groupBy(schema.workspaces.id)
      .orderBy(sql`4 desc`)
      .limit(10);

    const recentPayments = await db
      .select({
        orderId: schema.payments.orderId,
        kind: schema.payments.kind,
        plan: schema.payments.plan,
        packId: schema.payments.packId,
        amount: schema.payments.amount,
        status: schema.payments.status,
        createdAt: schema.payments.createdAt,
        paidAt: schema.payments.paidAt,
        workspace: schema.workspaces.name,
        email: schema.users.email,
      })
      .from(schema.payments)
      .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.payments.workspaceId))
      .leftJoin(schema.users, eq(schema.users.id, schema.payments.userId))
      .orderBy(desc(schema.payments.createdAt))
      .limit(20);

    const series = [...daily.values()].sort((a, b) => a.day.localeCompare(b.day));
    return {
      days,
      users,
      plans: Object.fromEntries(plans.map((p) => [p.plan, p.n])),
      revenue: series.reduce((n, d) => n + d.revenue, 0),
      payments: revenueByDay.reduce((n, r) => n + r.count, 0),
      aiCostUsd: series.reduce((n, d) => n + d.aiCostUsd, 0),
      daily: series,
      creditsByReason,
      topWorkspaces,
      recentPayments,
    };
  });
}
