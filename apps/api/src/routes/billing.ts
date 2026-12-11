import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { applyPaidPayment, balanceOf, effectivePlan, grantFirstPeriod, memberUsage, seatLimit, workspaceLedger, workspacePayments } from "../lib/credits.js";
import {
  createSnapTransaction,
  fetchTransactionStatus,
  midtransConfigured,
  newOrderId,
  outcome,
  verifySignature,
  type MidtransStatus,
  type SnapItem,
} from "../lib/midtrans.js";
import { isPlanId, MAX_EXTRA_SEATS, PLAN_ORDER, PLANS, planPrice, planRank, SEAT_PRICE_MONTHLY, TOPUP_PACKS } from "../lib/plans.js";

const checkoutBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("plan"),
    plan: z.string().refine(isPlanId, "plan tidak dikenal"),
    interval: z.enum(["month", "year"]),
    extraSeats: z.coerce.number().int().min(0).max(MAX_EXTRA_SEATS).default(0),
  }),
  z.object({ kind: z.literal("topup"), packId: z.enum(TOPUP_PACKS.map((p) => p.id) as [string, ...string[]]) }),
]);

async function loadWorkspace(id: string) {
  const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, id));
  if (!ws) throw new HttpError(404, "Workspace tidak ditemukan");
  return ws;
}

/** Bring a payment row in line with Midtrans' authoritative status. */
async function syncPayment(orderId: string, status: MidtransStatus, log: { warn: (o: object, m: string) => void }) {
  const [pay] = await db.select().from(schema.payments).where(eq(schema.payments.orderId, orderId));
  if (!pay) return null;
  if (Math.round(Number(status.gross_amount)) !== pay.amount) {
    log.warn({ orderId, gross: status.gross_amount, expected: pay.amount }, "midtrans amount mismatch, ignored");
    return pay;
  }
  const result = outcome(status);
  await db
    .update(schema.payments)
    .set({ lastNotification: status as unknown as Record<string, unknown>, updatedAt: new Date() })
    .where(eq(schema.payments.id, pay.id));
  if (result === "paid") {
    await applyPaidPayment(orderId, { paymentType: status.payment_type, transactionId: status.transaction_id });
  } else if (result === "refunded") {
    // Credits/plan are not clawed back automatically; handle refunds manually (see README).
    await db.update(schema.payments).set({ status: "refunded" }).where(and(eq(schema.payments.id, pay.id), eq(schema.payments.status, "paid")));
    log.warn({ orderId }, "payment refunded at Midtrans: review the workspace manually");
  } else if (result !== "pending") {
    await db.update(schema.payments).set({ status: result }).where(and(eq(schema.payments.id, pay.id), eq(schema.payments.status, "pending")));
  }
  const [fresh] = await db.select().from(schema.payments).where(eq(schema.payments.id, pay.id));
  return fresh;
}

export async function billingRoutes(app: FastifyInstance) {
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/billing", async (req) => {
    const userId = await requireUser(req);
    const member = await requireMember(userId, req.params.wid);
    let ws = await loadWorkspace(req.params.wid);
    if (config.billingEnabled && !ws.creditsPeriodEnd) {
      await grantFirstPeriod(ws.id);
      ws = await loadWorkspace(ws.id);
    }
    const plan = effectivePlan(ws);
    const canManage = member.role !== "editor";
    const [[{ seats }], [{ social }]] = await Promise.all([
      db.select({ seats: sql<number>`count(*)::int` }).from(schema.workspaceMembers).where(eq(schema.workspaceMembers.workspaceId, ws.id)),
      db.select({ social: sql<number>`count(*)::int` }).from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, ws.id)),
    ]);
    const ledger = await workspaceLedger(ws.id, 60);
    const payments = canManage ? await workspacePayments(ws.id, 20) : [];
    let members: { userId: string; name: string; role: string; used: number; limit: number | null }[] = [];
    if (canManage) {
      const usage = await memberUsage(ws.id, ws.creditsPeriodStart);
      const rows = await db
        .select({
          userId: schema.workspaceMembers.userId,
          name: schema.users.name,
          role: schema.workspaceMembers.role,
          limit: schema.workspaceMembers.monthlyCreditLimit,
        })
        .from(schema.workspaceMembers)
        .innerJoin(schema.users, eq(schema.users.id, schema.workspaceMembers.userId))
        .where(eq(schema.workspaceMembers.workspaceId, ws.id));
      members = rows.map((r) => ({ ...r, used: usage.get(r.userId) ?? 0 }));
    }
    return {
      enabled: config.billingEnabled,
      paymentsEnabled: config.billingEnabled && midtransConfigured(),
      canManage,
      plan: {
        ...plan,
        interval: ws.planInterval,
        expiresAt: ws.planExpiresAt,
        extraSeats: ws.extraSeats,
        lapsed: ws.plan !== plan.id && config.billingEnabled,
      },
      balance: {
        ...balanceOf(ws),
        topupExpiresAt: ws.creditsTopupExpiresAt,
        periodStart: ws.creditsPeriodStart,
        periodEnd: ws.creditsPeriodEnd,
        freeCredits: ws.freeCredits,
      },
      usage: { seats, seatLimit: seatLimit(ws), socialAccounts: social },
      members,
      ledger,
      payments,
      catalog: {
        plans: PLAN_ORDER.map((id) => PLANS[id]),
        seatPriceMonthly: SEAT_PRICE_MONTHLY,
        maxExtraSeats: MAX_EXTRA_SEATS,
        topups: TOPUP_PACKS,
      },
    };
  });

  app.post<{ Params: { wid: string } }>(
    "/api/workspaces/:wid/billing/checkout",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const userId = await requireUser(req);
      await requireMember(userId, req.params.wid, "admin");
      if (!config.billingEnabled || !midtransConfigured()) throw new HttpError(400, "Pembayaran belum diaktifkan di server ini");
      const body = checkoutBody.parse(req.body);
      const ws = await loadWorkspace(req.params.wid);
      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
      const orderId = newOrderId();
      let items: SnapItem[];
      let row: Omit<typeof schema.payments.$inferInsert, "orderId" | "workspaceId" | "userId">;

      if (body.kind === "plan") {
        const plan = PLANS[body.plan as keyof typeof PLANS];
        if (plan.id === "free") throw new HttpError(400, "Plan gratis tidak perlu dibayar");
        const current = effectivePlan(ws);
        const active = ws.plan !== "free" && ws.planExpiresAt && ws.planExpiresAt > new Date();
        if (active && planRank(plan.id) < planRank(current.id)) {
          throw new HttpError(
            400,
            `Plan ${current.name} masih aktif sampai ${ws.planExpiresAt!.toLocaleDateString("id-ID")}. Turun ke plan lebih kecil bisa dilakukan setelah itu.`,
          );
        }
        const price = planPrice(plan, body.interval, body.extraSeats);
        const label = body.interval === "year" ? "1 tahun" : "1 bulan";
        items = [{ id: `plan-${plan.id}-${body.interval}`, name: `Klipin ${plan.name} (${label})`, price: price.base, quantity: 1 }];
        if (body.extraSeats) {
          items.push({ id: `seat-${body.interval}`, name: `Anggota tambahan (${label})`, price: price.seats / body.extraSeats, quantity: body.extraSeats });
        }
        row = { kind: "plan", plan: plan.id, interval: body.interval, extraSeats: body.extraSeats, amount: price.total };
      } else {
        const pack = TOPUP_PACKS.find((p) => p.id === body.packId)!;
        items = [{ id: pack.id, name: `Top-up ${pack.credits.toLocaleString("id-ID")} kredit Klipin`, price: pack.price, quantity: 1 }];
        row = { kind: "topup", packId: pack.id, credits: pack.credits, amount: pack.price };
      }

      await db.insert(schema.payments).values({ ...row, orderId, workspaceId: ws.id, userId });
      try {
        const snap = await createSnapTransaction({
          orderId,
          amount: row.amount,
          items,
          customer: { name: user.name, email: user.email },
          finishUrl: `${config.publicUrl}/w/${ws.id}/billing?order=${orderId}`,
        });
        await db.update(schema.payments).set({ redirectUrl: snap.redirectUrl }).where(eq(schema.payments.orderId, orderId));
        return { orderId, redirectUrl: snap.redirectUrl };
      } catch (err) {
        await db.update(schema.payments).set({ status: "failed" }).where(eq(schema.payments.orderId, orderId));
        req.log.error({ err }, "midtrans checkout failed");
        throw new HttpError(502, "Gagal membuat transaksi Midtrans. Coba lagi sebentar.");
      }
    },
  );

  /** Called by the billing page after Midtrans redirects back (and works locally, where webhooks can't reach us). */
  app.post<{ Params: { wid: string; orderId: string } }>("/api/workspaces/:wid/billing/payments/:orderId/sync", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const [pay] = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.orderId, req.params.orderId), eq(schema.payments.workspaceId, req.params.wid)));
    if (!pay) throw new HttpError(404, "Transaksi tidak ditemukan");
    if (pay.status === "pending" && midtransConfigured()) {
      const status = await fetchTransactionStatus(pay.orderId);
      if (status) return { payment: await syncPayment(pay.orderId, status, req.log) };
    }
    return { payment: pay };
  });

  /** Midtrans HTTP notification. Configure `${PUBLIC_URL}/api/billing/midtrans/notify` in the Midtrans dashboard. */
  app.post("/api/billing/midtrans/notify", async (req, reply) => {
    const n = req.body as MidtransStatus;
    if (!n?.order_id || !verifySignature(n)) return reply.code(403).send({ error: "invalid signature" });
    // Re-read the status from Midtrans instead of trusting the body (defence in depth against replayed/forged calls).
    const status = (await fetchTransactionStatus(n.order_id)) ?? n;
    await syncPayment(n.order_id, status, req.log);
    return { ok: true };
  });
}
