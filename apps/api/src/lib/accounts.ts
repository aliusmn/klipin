import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { decrypt, encrypt } from "./crypto.js";
import { refreshTokens } from "./social.js";

type SocialAccount = typeof schema.socialAccounts.$inferSelect;

/**
 * A usable access token for a connected account. Tokens that expire within two minutes are refreshed first
 * and the new ones stored. Meta Page tokens (Facebook, Instagram) have no refresh token and never expire.
 */
export async function accessTokenFor(acc: SocialAccount): Promise<string> {
  if (!acc.refreshToken || (acc.expiresAt && acc.expiresAt.getTime() > Date.now() + 120_000)) return decrypt(acc.accessToken);
  const fresh = await refreshTokens(acc.platform, decrypt(acc.refreshToken));
  await db
    .update(schema.socialAccounts)
    .set({
      accessToken: encrypt(fresh.accessToken),
      refreshToken: fresh.refreshToken ? encrypt(fresh.refreshToken) : acc.refreshToken,
      expiresAt: fresh.expiresAt ?? null,
      updatedAt: new Date(),
    })
    .where(eq(schema.socialAccounts.id, acc.id));
  return fresh.accessToken;
}
