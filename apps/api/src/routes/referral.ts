import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, isUniqueViolation, schema } from "../db/index.js";
import { HttpError, requireUser } from "../http/guard.js";
import { config } from "../config.js";
import { REFERRAL_CREDITS } from "../lib/plans.js";

/** No 0/O/1/I/L, so a code read aloud or copied by hand still works. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");

/**
 * This user's invite code, created on first use. A new code only sticks while the user still has none, so two
 * concurrent requests end up with the same code; a collision with another user's code just tries again.
 */
async function referralCodeOf(userId: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const [u] = await db.select({ code: schema.users.referralCode }).from(schema.users).where(eq(schema.users.id, userId));
    if (!u) throw new HttpError(401, "Sesi tidak valid");
    if (u.code) return u.code;
    try {
      await db
        .update(schema.users)
        .set({ referralCode: newCode() })
        .where(and(eq(schema.users.id, userId), isNull(schema.users.referralCode)));
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  throw new HttpError(500, "Gagal membuat kode undangan, coba lagi");
}

export async function referralRoutes(app: FastifyInstance) {
  app.get("/api/referral", async (req) => {
    const userId = await requireUser(req);
    // Without billing there are no credits to give, so there is no referral program either.
    if (!config.billingEnabled) return { enabled: false as const };
    const code = await referralCodeOf(userId);
    const [counts] = await db
      .select({
        invited: sql<number>`count(*)::int`,
        rewarded: sql<number>`count(${schema.users.referralRewardedAt})::int`,
      })
      .from(schema.users)
      .where(eq(schema.users.referredBy, userId));
    return {
      enabled: true as const,
      code,
      link: `${config.publicUrl}/register?ref=${code}`,
      invited: counts.invited,
      rewarded: counts.rewarded,
      creditsEarned: counts.rewarded * REFERRAL_CREDITS.inviter,
      bonus: REFERRAL_CREDITS,
    };
  });
}
