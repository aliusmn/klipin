import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError } from "../http/guard.js";
import { byokCredentials, platformAiConfigured, platformCredentials, type AiCredentials } from "./ai.js";
import { chargeCredits, effectivePlan, refundCharge, type ChargeInput } from "./credits.js";
import { aiCostUsd, type AiTier, type AiUsage } from "./plans.js";

type Workspace = typeof schema.workspaces.$inferSelect;

/** The Klipin AI tier a video analysis runs on: Premium when the workspace picked it and its plan includes it. */
export const analysisTier = (ws: Workspace): AiTier => (ws.aiTier === "premium" && effectivePlan(ws).premiumAi ? "premium" : "standard");

/** The key an AI task runs on: the workspace's own (BYOK, free) or Klipin AI at `tier`. Throws when neither is set up. */
export function aiTaskCredentials(ws: Workspace, tier: AiTier = "standard"): { byok: boolean; creds: AiCredentials } {
  if (ws.aiMode === "byok" && effectivePlan(ws).byok) {
    try {
      return { byok: true, creds: byokCredentials(ws) };
    } catch {
      throw new HttpError(400, "API key AI workspace belum diatur. Isi di Pengaturan → AI asisten.");
    }
  }
  if (!platformAiConfigured(tier)) throw new HttpError(503, "Klipin AI belum dikonfigurasi di server (ANTHROPIC_API_KEY)");
  return { byok: false, creds: platformCredentials(tier) };
}

/**
 * Run an AI task (upload metadata, caption translation, series episodes, compilation moments) the way the studio
 * bills it: on the workspace's own key when it uses BYOK (free), otherwise on Klipin AI `tier` for `credits`, charged
 * up front, refunded when the task fails, and with the token usage and our cost written on the ledger row.
 */
export async function runAiTask<R extends { usage: AiUsage; model: string }>(
  o: {
    ws: Workspace;
    userId: string | null;
    /** Klipin AI tier; Standard when absent. */
    tier?: AiTier;
    credits: number;
    reason: ChargeInput["reason"];
    refType: NonNullable<ChargeInput["refType"]>;
    refId: string;
  },
  task: (creds: AiCredentials) => Promise<R>,
): Promise<{ result: R; credits: number }> {
  const { byok, creds } = aiTaskCredentials(o.ws, o.tier);

  const chargeId = byok
    ? null
    : await chargeCredits({
        workspaceId: o.ws.id,
        userId: o.userId,
        amount: o.credits,
        reason: o.reason,
        refType: o.refType,
        refId: o.refId,
        meta: { model: creds.model },
      });
  try {
    const result = await task(creds);
    if (chargeId) {
      await db
        .update(schema.creditLedger)
        .set({ meta: { model: result.model, ...result.usage, costUsd: aiCostUsd(result.model, result.usage) } })
        .where(eq(schema.creditLedger.id, chargeId));
    }
    return { result, credits: chargeId ? o.credits : 0 };
  } catch (err) {
    await refundCharge(chargeId, `${o.reason} failed`);
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `AI gagal: ${(err as Error).message}`);
  }
}
