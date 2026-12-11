import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gte } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireMember, requireUser } from "../http/guard.js";
import { PLATFORMS, type Platform } from "../lib/platforms.js";
import type { PostStats } from "../db/schema.js";

const METRICS = ["views", "likes", "comments", "shares"] as const satisfies ReadonlyArray<keyof PostStats>;
const emptyTotals = () => ({ posts: 0, views: 0, likes: 0, comments: 0, shares: 0 });

export async function analyticsRoutes(app: FastifyInstance) {
  /** Performance of the workspace's auto-posted clips (counters pulled from each platform every few hours). */
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/analytics", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const posts = await db
      .select({
        id: schema.publications.id,
        clipId: schema.publications.clipId,
        projectId: schema.clips.projectId,
        clipTitle: schema.clips.title,
        platform: schema.publications.platform,
        accountName: schema.socialAccounts.displayName,
        url: schema.publications.url,
        postedAt: schema.publications.scheduledAt,
        stats: schema.publications.stats,
        statsAt: schema.publications.statsAt,
      })
      .from(schema.publications)
      .innerJoin(schema.clips, eq(schema.clips.id, schema.publications.clipId))
      .innerJoin(schema.projects, eq(schema.projects.id, schema.clips.projectId))
      .leftJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.publications.socialAccountId))
      .where(
        and(
          eq(schema.projects.workspaceId, req.params.wid),
          eq(schema.publications.status, "published"),
          eq(schema.publications.method, "api"),
          gte(schema.publications.scheduledAt, new Date(Date.now() - days * 86_400_000)),
        ),
      )
      .orderBy(desc(schema.publications.scheduledAt))
      .limit(1000);

    const total = emptyTotals();
    const byPlatform = Object.fromEntries(PLATFORMS.map((p) => [p, emptyTotals()])) as Record<Platform, ReturnType<typeof emptyTotals>>;
    for (const p of posts) {
      for (const bucket of [total, byPlatform[p.platform]]) {
        bucket.posts++;
        for (const m of METRICS) bucket[m] += p.stats?.[m] ?? 0;
      }
    }
    const views = (p: (typeof posts)[number]) => p.stats?.views ?? -1;
    return { days, total, byPlatform, posts: [...posts].sort((a, b) => views(b) - views(a)).slice(0, 100) };
  });
}
