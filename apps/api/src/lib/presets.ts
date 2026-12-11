import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { ClipDesign } from "./design.js";

/** At most this many style presets per workspace. */
export const MAX_PRESETS = 50;

/** The design of one of the workspace's style presets; null when no id is given or the preset is gone. */
export async function loadPresetDesign(workspaceId: string, presetId: string | null): Promise<ClipDesign | null> {
  if (!presetId) return null;
  const [p] = await db
    .select({ design: schema.designPresets.design })
    .from(schema.designPresets)
    .where(and(eq(schema.designPresets.id, presetId), eq(schema.designPresets.workspaceId, workspaceId)));
  return p?.design ?? null;
}
