import { and, eq, gte, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { accessTokenFor } from "./accounts.js";
import { fetchPostStats } from "./social.js";

const HOUR = 3_600_000;
/** Posts are followed for 30 days; most short-form views come in the first days. */
const FOLLOW_DAYS = 30;
/** How often one post is re-read. */
const REFRESH_EVERY = 6 * HOUR;

/**
 * Pull the latest views, likes, comments and shares of recently published posts from each platform.
 * Runs from the worker; a post is marked as checked even when its platform refuses, so a broken
 * connection is retried at the normal pace instead of on every tick.
 */
export async function refreshPostStats(limit = 200) {
  const due = await db
    .select({ id: schema.publications.id, externalId: schema.publications.externalId, accountId: schema.publications.socialAccountId })
    .from(schema.publications)
    .where(
      and(
        eq(schema.publications.status, "published"),
        eq(schema.publications.method, "api"),
        isNotNull(schema.publications.externalId),
        isNotNull(schema.publications.socialAccountId),
        gte(schema.publications.createdAt, new Date(Date.now() - FOLLOW_DAYS * 24 * HOUR)),
        or(isNull(schema.publications.statsAt), lt(schema.publications.statsAt, new Date(Date.now() - REFRESH_EVERY))),
      ),
    )
    .limit(limit);
  const byAccount = new Map<string, typeof due>();
  for (const p of due) byAccount.set(p.accountId!, [...(byAccount.get(p.accountId!) ?? []), p]);
  let updated = 0;
  for (const [accountId, posts] of byAccount) {
    const [acc] = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, accountId));
    try {
      if (!acc) continue;
      const stats = await fetchPostStats(acc.platform, await accessTokenFor(acc), posts.map((p) => p.externalId!));
      for (const p of posts) {
        const s = stats.get(p.externalId!);
        if (!s) continue;
        await db.update(schema.publications).set({ stats: s }).where(eq(schema.publications.id, p.id));
        updated++;
      }
    } catch (err) {
      console.warn(new Date().toISOString(), `stats ${acc?.platform ?? "?"} account ${accountId}: ${(err as Error).message}`);
    } finally {
      await db
        .update(schema.publications)
        .set({ statsAt: new Date() })
        .where(inArray(schema.publications.id, posts.map((p) => p.id)));
    }
  }
  return updated;
}
