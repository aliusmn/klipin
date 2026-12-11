/**
 * Support tool for billing. Examples (from apps/api, or `docker compose exec api` in production):
 *   npx tsx src/scripts/billing-admin.ts show <workspaceId>
 *   npx tsx src/scripts/billing-admin.ts adjust <workspaceId> <+/-credits> "<note>"
 *   npx tsx src/scripts/billing-admin.ts comp <workspaceId> <creator|pro|agency> <months> "<note>"
 */
import { desc, eq } from "drizzle-orm";
import { db, schema, sql } from "../db/index.js";
import { adjustCredits, applyPaidPayment, balanceOf } from "../lib/credits.js";
import { isPlanId } from "../lib/plans.js";
import { newOrderId } from "../lib/midtrans.js";

const [cmd, wid, a, b, c] = process.argv.slice(2);

async function main() {
  if (!cmd || !wid) throw new Error("usage: show|adjust|comp <workspaceId> …");
  const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, wid));
  if (!ws) throw new Error("workspace not found");

  if (cmd === "adjust") {
    const delta = Number(a);
    if (!Number.isInteger(delta) || !b) throw new Error('adjust <workspaceId> <+/-credits> "<note>"');
    await adjustCredits(wid, delta, b);
  } else if (cmd === "comp") {
    const months = Number(b);
    if (!a || !isPlanId(a) || a === "free" || !Number.isInteger(months) || months < 1) {
      throw new Error('comp <workspaceId> <creator|pro|agency> <months> "<note>"');
    }
    // A zero-amount "payment" so the plan goes through the exact same activation path as a real purchase.
    for (let i = 0; i < months; i++) {
      const orderId = `COMP-${newOrderId()}`;
      await db.insert(schema.payments).values({
        orderId,
        workspaceId: wid,
        kind: "plan",
        plan: a,
        interval: "month",
        amount: 0,
        paymentType: "comp",
        lastNotification: { note: c ?? "" },
      });
      await applyPaidPayment(orderId, { paymentType: "comp" });
    }
  } else if (cmd !== "show") {
    throw new Error(`unknown command ${cmd}`);
  }

  const [fresh] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, wid));
  console.log({
    workspace: fresh.name,
    plan: fresh.plan,
    expires: fresh.planExpiresAt,
    balance: balanceOf(fresh),
    period: [fresh.creditsPeriodStart, fresh.creditsPeriodEnd],
  });
  const recent = await db
    .select()
    .from(schema.creditLedger)
    .where(eq(schema.creditLedger.workspaceId, wid))
    .orderBy(desc(schema.creditLedger.createdAt))
    .limit(10);
  for (const r of recent) console.log(r.createdAt.toISOString(), r.kind.padEnd(7), String(r.delta).padStart(6), r.reason, r.refId ?? "");
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
