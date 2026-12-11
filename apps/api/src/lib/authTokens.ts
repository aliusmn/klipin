import { and, eq, gt, isNull } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { AuthTokenKind } from "../db/schema.js";
import { newLinkToken, sha256Hex } from "./crypto.js";

const TOKEN_TTL_MS: Record<AuthTokenKind, number> = {
  verify_email: 24 * 60 * 60_000,
  reset_password: 60 * 60_000,
};

/** Create a one-time token (replacing earlier unused ones of the same kind) and return the raw value for the link. */
export async function createAuthToken(userId: string, kind: AuthTokenKind, email: string): Promise<string> {
  const raw = newLinkToken();
  await db.transaction(async (tx) => {
    await tx
      .delete(schema.authTokens)
      .where(and(eq(schema.authTokens.userId, userId), eq(schema.authTokens.kind, kind), isNull(schema.authTokens.usedAt)));
    await tx.insert(schema.authTokens).values({
      userId,
      kind,
      email,
      tokenHash: sha256Hex(raw),
      expiresAt: new Date(Date.now() + TOKEN_TTL_MS[kind]),
    });
  });
  return raw;
}

/** Atomically mark a token as used. Returns null when it is unknown, expired, already used or of another kind. */
export async function consumeAuthToken(raw: string, kind: AuthTokenKind) {
  if (!raw || raw.length > 200) return null;
  const [row] = await db
    .update(schema.authTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(schema.authTokens.tokenHash, sha256Hex(raw)),
        eq(schema.authTokens.kind, kind),
        isNull(schema.authTokens.usedAt),
        gt(schema.authTokens.expiresAt, new Date()),
      ),
    )
    .returning();
  return row ?? null;
}
