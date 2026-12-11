import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, count, eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { HttpError, requireMember, requireUser } from "../http/guard.js";
import { designSchema, mergeDesign, presetDesign } from "../lib/design.js";
import { MAX_PRESETS } from "../lib/presets.js";

const name = z.string().trim().min(1, "Beri nama preset").max(60);
/** Without a design, the preset starts from the built-in default. */
const createBody = z.object({ name, design: designSchema.optional() });
const patchBody = z.object({ name: name.optional(), design: designSchema.optional() });

/** A preset the user may change: members (editor and up) create and edit presets; deleting one needs an admin. */
async function loadPreset(userId: string, id: string, min: "editor" | "admin" = "editor") {
  const [preset] = await db.select().from(schema.designPresets).where(eq(schema.designPresets.id, id));
  if (!preset) throw new HttpError(404, "Preset tidak ditemukan");
  await requireMember(userId, preset.workspaceId, min);
  return preset;
}

export async function presetRoutes(app: FastifyInstance) {
  app.get<{ Params: { wid: string } }>("/api/workspaces/:wid/presets", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const presets = await db
      .select()
      .from(schema.designPresets)
      .where(eq(schema.designPresets.workspaceId, req.params.wid))
      .orderBy(asc(schema.designPresets.createdAt));
    return { presets };
  });

  app.post<{ Params: { wid: string } }>("/api/workspaces/:wid/presets", async (req) => {
    const userId = await requireUser(req);
    await requireMember(userId, req.params.wid);
    const body = createBody.parse(req.body);
    const [{ n }] = await db.select({ n: count() }).from(schema.designPresets).where(eq(schema.designPresets.workspaceId, req.params.wid));
    if (n >= MAX_PRESETS) throw new HttpError(400, `Maksimal ${MAX_PRESETS} preset per workspace. Hapus yang tidak dipakai.`);
    const [preset] = await db
      .insert(schema.designPresets)
      .values({ workspaceId: req.params.wid, name: body.name, design: presetDesign(body.design ?? mergeDesign()) })
      .returning();
    return { preset };
  });

  app.patch<{ Params: { id: string } }>("/api/presets/:id", async (req) => {
    const userId = await requireUser(req);
    const current = await loadPreset(userId, req.params.id);
    const body = patchBody.parse(req.body);
    const [preset] = await db
      .update(schema.designPresets)
      .set({ ...(body.name ? { name: body.name } : {}), ...(body.design ? { design: presetDesign(body.design) } : {}), updatedAt: new Date() })
      .where(and(eq(schema.designPresets.id, current.id), eq(schema.designPresets.workspaceId, current.workspaceId)))
      .returning();
    return { preset };
  });

  app.delete<{ Params: { id: string } }>("/api/presets/:id", async (req) => {
    const userId = await requireUser(req);
    const preset = await loadPreset(userId, req.params.id, "admin");
    // A workspace whose default this was falls back to the built-in default (on delete set null).
    await db.delete(schema.designPresets).where(and(eq(schema.designPresets.id, preset.id), eq(schema.designPresets.workspaceId, preset.workspaceId)));
    return { ok: true };
  });
}
