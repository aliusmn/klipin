import { and, eq, exists, notExists } from "drizzle-orm";
import { db, schema } from "../db/index.js";

const moment = (compilationId?: string) =>
  db
    .select({ id: schema.compilationItems.id })
    .from(schema.compilationItems)
    .where(and(eq(schema.compilationItems.clipId, schema.clips.id), compilationId ? eq(schema.compilationItems.compilationId, compilationId) : undefined));

/**
 * Condition on `clips`: the clip belongs to its video's clip project. Compilation moments are clips on their source
 * video too, but they belong to their compilation and are edited from it, so project views, counts, emails and
 * channel hand-offs leave them out.
 */
export const isProjectClip = () => notExists(moment());

/** Condition on `clips`: the clip is a moment of compilation `compilationId`. */
export const isMomentOf = (compilationId: string) => exists(moment(compilationId));

/** Moment clips are posted as part of their compilation, never queued into posting schedules on their own. */
export async function isCompilationMoment(clipId: string) {
  const [row] = await db.select({ id: schema.clips.id }).from(schema.clips).where(and(eq(schema.clips.id, clipId), exists(moment()))).limit(1);
  return Boolean(row);
}
