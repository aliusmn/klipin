import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { authorizeUrl, exchangeCode, platformConfigured } from "../lib/social.js";
import { encrypt } from "../lib/crypto.js";
import { config } from "../config.js";
import { isPlatform, PLATFORMS } from "../lib/platforms.js";
import { effectivePlan } from "../lib/credits.js";
import { getWorkspace } from "../lib/jobs.js";


export async function integrationRoutes(app: FastifyInstance) {
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/integrations", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const accounts = await db
      .select({
        id: schema.socialAccounts.id,
        platform: schema.socialAccounts.platform,
        displayName: schema.socialAccounts.displayName,
        avatarUrl: schema.socialAccounts.avatarUrl,
        expiresAt: schema.socialAccounts.expiresAt,
        createdAt: schema.socialAccounts.createdAt,
      })
      .from(schema.socialAccounts)
      .where(eq(schema.socialAccounts.workspaceId, req.params.wid));
    return {
      platforms: PLATFORMS.map((p) => ({ id: p, configured: platformConfigured(p) })),
      accounts,
    };
  });

  app.get<{ Params: { platform: string }; Querystring: { workspaceId?: string } }>(
    "/api/integrations/:platform/connect",
    async (req, reply) => {
      const userId = await requireUser(req);
      const { platform } = req.params;
      if (!isPlatform(platform)) throw new HttpError(404, "Platform tidak dikenal");
      if (!platformConfigured(platform)) {
        throw new HttpError(400, `Integrasi ${platform} belum dikonfigurasi oleh admin server (lihat .env)`);
      }
      const workspaceId = req.query.workspaceId ?? "";
      await requireMember(userId, workspaceId, "admin");
      // Signed, short-lived state protects against CSRF and carries the workspace.
      const state = app.jwt.sign({ sub: userId, wid: workspaceId, p: platform } as never, { expiresIn: "10m" });
      return reply.redirect(authorizeUrl(platform, state));
    },
  );

  app.get<{ Params: { platform: string }; Querystring: { code?: string; state?: string; error?: string; error_description?: string } }>(
    "/api/integrations/:platform/callback",
    async (req, reply) => {
      const { platform } = req.params;
      let workspaceId = "";
      const back = (qs: string) => reply.redirect(`${config.publicUrl}/w/${workspaceId}/settings?${qs}`);
      try {
        if (!isPlatform(platform)) throw new Error("Platform tidak dikenal");
        const userId = await requireUser(req);
        const state = app.jwt.verify<{ sub: string; wid: string; p: string }>(req.query.state ?? "");
        workspaceId = state.wid;
        if (state.sub !== userId || state.p !== platform) throw new Error("State OAuth tidak valid");
        if (req.query.error) throw new Error(req.query.error_description ?? req.query.error);
        if (!req.query.code) throw new Error("Kode otorisasi tidak ada");
        await requireMember(userId, workspaceId, "admin");

        const accounts = await exchangeCode(platform, req.query.code);
        const ws = await getWorkspace(workspaceId);
        const limit = effectivePlan(ws).socialAccounts;
        const existing = await db
          .select({ platform: schema.socialAccounts.platform, externalId: schema.socialAccounts.externalId })
          .from(schema.socialAccounts)
          .where(eq(schema.socialAccounts.workspaceId, workspaceId));
        const known = new Set(existing.map((e) => `${e.platform}:${e.externalId}`));
        let count = existing.length;
        let skipped = 0;
        for (const a of accounts) {
          // Reconnecting an account already in the workspace never counts against the plan limit.
          if (!known.has(`${platform}:${a.externalId}`)) {
            if (count >= limit) {
              skipped++;
              continue;
            }
            count++;
          }
          await db
            .insert(schema.socialAccounts)
            .values({
              workspaceId,
              platform,
              externalId: a.externalId,
              displayName: a.displayName,
              avatarUrl: a.avatarUrl,
              accessToken: encrypt(a.accessToken),
              refreshToken: a.refreshToken ? encrypt(a.refreshToken) : null,
              expiresAt: a.expiresAt ?? null,
              meta: a.meta ?? {},
              connectedBy: userId,
            })
            .onConflictDoUpdate({
              target: [schema.socialAccounts.workspaceId, schema.socialAccounts.platform, schema.socialAccounts.externalId],
              set: {
                displayName: a.displayName,
                avatarUrl: a.avatarUrl,
                accessToken: encrypt(a.accessToken),
                refreshToken: a.refreshToken ? encrypt(a.refreshToken) : null,
                expiresAt: a.expiresAt ?? null,
                updatedAt: new Date(),
              },
            });
        }
        if (skipped && skipped === accounts.length) {
          throw new Error(`Plan ${effectivePlan(ws).name} maksimal ${limit} akun sosial media. Upgrade di menu Langganan.`);
        }
        const note = skipped ? `&error=${encodeURIComponent(`${skipped} akun tidak ditambahkan: batas plan ${limit} akun`)}` : "";
        return back(`connected=${platform}&count=${accounts.length - skipped}${note}`);
      } catch (err) {
        req.log.warn({ err }, "OAuth callback failed");
        const msg = err instanceof Error ? err.message : "Gagal menghubungkan akun";
        if (!workspaceId) return reply.redirect(`${config.publicUrl}/?oauth_error=${encodeURIComponent(msg)}`);
        return back(`error=${encodeURIComponent(msg)}`);
      }
    },
  );

  app.delete<{ Params: { id: string } }>("/api/integrations/accounts/:id", async (req) => {
    const userId = await requireUser(req);
    const [acc] = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, req.params.id));
    if (!acc) throw new HttpError(404, "Akun tidak ditemukan");
    await requireMember(userId, acc.workspaceId, "admin");
    await db
      .delete(schema.socialAccounts)
      .where(and(eq(schema.socialAccounts.id, acc.id), eq(schema.socialAccounts.workspaceId, acc.workspaceId)));
    return { ok: true };
  });
}
