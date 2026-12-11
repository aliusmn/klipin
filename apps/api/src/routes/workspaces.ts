import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, inArray, sql as dsql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { BYOK_PROVIDERS, byokCredentials, isAiProvider, platformAiConfigured, testAiKey } from "../lib/ai.js";
import { config } from "../config.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { effectivePlan, grantFirstPeriod, newWorkspaceBilling, seatLimit } from "../lib/credits.js";
import { GALLERY_SOURCES, getWorkspace, memberCount } from "../lib/jobs.js";
import { isProjectClip } from "../lib/clipScope.js";
import { PLAN_REMINDER_MAX_COUNT, PLAN_REMINDER_MAX_DAYS } from "../lib/notify.js";
import type { AiProvider } from "../db/schema.js";

type WorkspaceRow = typeof schema.workspaces.$inferSelect;

/** Never send the BYOK key back to the browser; a short hint is enough to recognise it. */
function publicWorkspace(ws: WorkspaceRow) {
  const { aiApiKey, ...rest } = ws;
  let aiKeyHint: string | null = null;
  if (aiApiKey) {
    try {
      const k = decrypt(aiApiKey);
      aiKeyHint = `${k.slice(0, 6)}…${k.slice(-4)}`;
    } catch {
      aiKeyHint = "••••";
    }
  }
  return { ...rest, aiKeySet: Boolean(aiApiKey), aiKeyHint };
}

async function createWorkspace(ownerId: string, name: string) {
  const ws = await db.transaction(async (tx) => {
    const billing = await newWorkspaceBilling(ownerId, tx);
    const [w] = await tx.insert(schema.workspaces).values({ name, ownerId, ...billing }).returning();
    await tx.insert(schema.workspaceMembers).values({ workspaceId: w.id, userId: ownerId, role: "owner" });
    return w;
  });
  await grantFirstPeriod(ws.id);
  return ws;
}

export async function listWorkspacesFor(userId: string) {
  return db
    .select({
      id: schema.workspaces.id,
      name: schema.workspaces.name,
      role: schema.workspaceMembers.role,
      projectCount: dsql<number>`(select count(*)::int from ${schema.projects} p where p.workspace_id = "workspaces"."id")`,
    })
    .from(schema.workspaceMembers)
    .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.workspaceMembers.workspaceId))
    .where(eq(schema.workspaceMembers.userId, userId))
    .orderBy(asc(schema.workspaces.createdAt));
}

const patchBody = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  aiMode: z.enum(["platform", "byok"]).optional(),
  aiTier: z.enum(["standard", "premium"]).optional(),
  aiProvider: z.string().refine(isAiProvider, "provider tidak dikenal").optional(),
  aiModel: z.string().trim().max(120).nullable().optional(),
  /** New BYOK key (validated with the provider before saving); null removes it. */
  aiApiKey: z.string().trim().min(10).max(400).nullable().optional(),
  defaultPrompt: z.string().trim().max(2000).nullable().optional(),
  /** Style preset new clips start from (one of this workspace's); null = the built-in default. */
  defaultPresetId: z.string().uuid().nullable().optional(),
  planReminderEnabled: z.boolean().optional(),
  /** Days before the plan expires; stored deduplicated, largest first. */
  planReminderDays: z
    .array(z.number().int().min(1).max(PLAN_REMINDER_MAX_DAYS))
    .min(1, "Pilih minimal satu waktu pengingat")
    .max(PLAN_REMINDER_MAX_COUNT)
    .transform((days) => [...new Set(days)].sort((a, b) => b - a))
    .optional(),
});

export async function workspaceRoutes(app: FastifyInstance) {
  app.get("/api/workspaces", async (req) => {
    const userId = await requireUser(req);
    return { workspaces: await listWorkspacesFor(userId) };
  });

  app.post("/api/workspaces", async (req) => {
    const userId = await requireUser(req);
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
    const ws = await createWorkspace(userId, name);
    return { workspace: publicWorkspace(ws) };
  });

  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid", async (req) => {
    const userId = await requireUser(req);
    const member = await requireMember(userId, req.params.wid);
    const [workspace] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, req.params.wid));
    const members = await db
      .select({
        userId: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        role: schema.workspaceMembers.role,
        monthlyCreditLimit: schema.workspaceMembers.monthlyCreditLimit,
      })
      .from(schema.workspaceMembers)
      .innerJoin(schema.users, eq(schema.users.id, schema.workspaceMembers.userId))
      .where(eq(schema.workspaceMembers.workspaceId, req.params.wid))
      .orderBy(asc(schema.workspaceMembers.createdAt));
    const plan = effectivePlan(workspace);
    return {
      workspace: publicWorkspace(workspace),
      role: member.role,
      members,
      seatLimit: seatLimit(workspace),
      ai: {
        billing: config.billingEnabled,
        planName: plan.name,
        premiumAllowed: plan.premiumAi,
        byokAllowed: plan.byok,
        tiers: {
          standard: { model: config.ai.standardModel, configured: platformAiConfigured("standard") },
          premium: { model: config.ai.premiumModel, configured: platformAiConfigured("premium") },
        },
        byokProviders: Object.entries(BYOK_PROVIDERS).map(([id, p]) => ({ id, label: p.label, defaultModel: p.defaultModel })),
      },
    };
  });

  app.patch<{ Params: { wid: string } }>("/api/workspaces/:wid", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid, "admin");
    const { aiApiKey, aiProvider, ...body } = patchBody.parse(req.body);
    const current = await getWorkspace(req.params.wid);
    const plan = effectivePlan(current);
    if (body.aiTier === "premium" && !plan.premiumAi) {
      throw new HttpError(402, `AI Premium tersedia mulai plan Kreator. Upgrade di menu Langganan.`, "PLAN_LIMIT");
    }
    if (body.aiMode === "byok" && !plan.byok) {
      throw new HttpError(402, `Memakai API key sendiri tersedia mulai plan Kreator. Upgrade di menu Langganan.`, "PLAN_LIMIT");
    }
    if (body.defaultPresetId) {
      const [preset] = await db
        .select({ id: schema.designPresets.id })
        .from(schema.designPresets)
        .where(and(eq(schema.designPresets.id, body.defaultPresetId), eq(schema.designPresets.workspaceId, req.params.wid)));
      if (!preset) throw new HttpError(404, "Preset tidak ditemukan");
    }
    const patch: Partial<typeof schema.workspaces.$inferInsert> = { ...body };
    if (aiProvider) patch.aiProvider = aiProvider as AiProvider;
    if (aiApiKey !== undefined) patch.aiApiKey = aiApiKey ? encrypt(aiApiKey) : null;
    const next = { ...current, ...patch };
    if (aiApiKey || (aiProvider && aiProvider !== current.aiProvider && next.aiApiKey)) {
      // A key is only stored after the provider accepted it.
      try {
        await testAiKey(byokCredentials(next));
      } catch (err) {
        throw new HttpError(400, `API key tidak valid: ${(err as Error).message}`);
      }
    }
    if (next.aiMode === "byok" && !next.aiApiKey) throw new HttpError(400, "Isi API key dulu sebelum memakai mode API key sendiri");
    const [workspace] = await db
      .update(schema.workspaces)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.workspaces.id, req.params.wid))
      .returning();
    return { workspace: publicWorkspace(workspace) };
  });

  app.delete<{ Params: { wid: string } }>("/api/workspaces/:wid", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid, "owner");
    const mine = await listWorkspacesFor(userId);
    if (mine.length <= 1) throw new HttpError(400, "Anda harus memiliki minimal satu workspace");
    await db.delete(schema.workspaces).where(eq(schema.workspaces.id, req.params.wid));
    return { ok: true };
  });

  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/members", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid, "admin");
    const body = z
      .object({ email: z.string().trim().toLowerCase().email(), role: z.enum(["admin", "editor"]).default("editor") })
      .parse(req.body);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, body.email));
    if (!user) throw new HttpError(404, "User dengan email tersebut belum terdaftar. Minta dia mendaftar terlebih dahulu.");
    const [existing] = await db
      .select()
      .from(schema.workspaceMembers)
      .where(and(eq(schema.workspaceMembers.workspaceId, req.params.wid), eq(schema.workspaceMembers.userId, user.id)));
    if (existing?.role === "owner") throw new HttpError(400, "Owner tidak bisa diubah perannya");
    if (!existing) {
      const ws = await getWorkspace(req.params.wid);
      const limit = seatLimit(ws);
      if ((await memberCount(ws.id)) >= limit) {
        throw new HttpError(
          402,
          `Plan ${effectivePlan(ws).name} maksimal ${limit} anggota. Upgrade plan atau tambah kursi di menu Langganan.`,
          "PLAN_LIMIT",
        );
      }
    }
    await db
      .insert(schema.workspaceMembers)
      .values({ workspaceId: req.params.wid, userId: user.id, role: body.role })
      .onConflictDoUpdate({
        target: [schema.workspaceMembers.workspaceId, schema.workspaceMembers.userId],
        set: { role: body.role },
      });
    return { ok: true };
  });

  /** Per-member monthly credit cap (null = no cap). */
  app.patch<{ Params: { wid: string; uid: string } }>("/api/workspaces/:wid/members/:uid", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid, "admin");
    await requireMember(req.params.uid, req.params.wid);
    const body = z.object({ monthlyCreditLimit: z.number().int().min(0).max(1_000_000).nullable() }).parse(req.body);
    await db
      .update(schema.workspaceMembers)
      .set({ monthlyCreditLimit: body.monthlyCreditLimit })
      .where(and(eq(schema.workspaceMembers.workspaceId, req.params.wid), eq(schema.workspaceMembers.userId, req.params.uid)));
    return { ok: true };
  });

  app.delete<{ Params: { wid: string; uid: string } }>("/api/workspaces/:wid/members/:uid", async (req) => {
    const userId = await requireUser(req);
    if (req.params.uid !== userId) await requireMember(userId, req.params.wid, "admin");
    const target = await requireMember(req.params.uid, req.params.wid);
    if (target.role === "owner") throw new HttpError(400, "Owner tidak dapat dihapus dari workspace");
    await db
      .delete(schema.workspaceMembers)
      .where(and(eq(schema.workspaceMembers.workspaceId, req.params.wid), eq(schema.workspaceMembers.userId, req.params.uid)));
    return { ok: true };
  });

  // ───── Gallery: every imported video; the ones with clipProject are also listed under Projects
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/videos", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const videos = await db
      .select({
        id: schema.projects.id,
        title: schema.projects.title,
        sourceType: schema.projects.sourceType,
        sourceUrl: schema.projects.sourceUrl,
        status: schema.projects.status,
        stage: schema.projects.stage,
        progress: schema.projects.progress,
        error: schema.projects.error,
        durationSec: schema.projects.durationSec,
        hasThumbnail: schema.projects.hasThumbnail,
        language: schema.projects.language,
        sourceExpiredAt: schema.projects.sourceExpiredAt,
        clipProject: schema.projects.clipProject,
        createdAt: schema.projects.createdAt,
        clipCount: dsql<number>`(select count(*)::int from ${schema.clips} where ${schema.clips.projectId} = ${schema.projects.id}
          and ${schema.clips.status} <> 'rejected' and ${isProjectClip()})`,
      })
      .from(schema.projects)
      .where(and(eq(schema.projects.workspaceId, req.params.wid), inArray(schema.projects.sourceType, GALLERY_SOURCES)))
      .orderBy(desc(schema.projects.createdAt));
    return { videos };
  });
}
