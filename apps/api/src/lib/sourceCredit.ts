import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { loadItems } from "./compilations.js";

/**
 * Crediting the original video in post captions. A clip of an imported YouTube video credits that video; a
 * compilation credits every YouTube video its moments come from. Uploads and AI series have no source to credit.
 */

type Source = { title: string; url: string };

function creditText(sources: Source[]) {
  if (!sources.length) return null;
  if (sources.length === 1) return `Sumber: ${sources[0].title}\n${sources[0].url}`;
  return `Sumber:\n${sources.map((s) => `• ${s.title}: ${s.url}`).join("\n")}`;
}

/** The YouTube videos a compilation's moments come from, in play order. */
export async function compilationSourceCredit(compilationId: string) {
  const projectIds = [...new Set((await loadItems(compilationId)).map((i) => i.projectId))];
  if (!projectIds.length) return null;
  const rows = await db
    .select({ id: schema.projects.id, title: schema.projects.title, sourceType: schema.projects.sourceType, url: schema.projects.sourceUrl })
    .from(schema.projects)
    .where(inArray(schema.projects.id, projectIds));
  return creditText(
    projectIds.flatMap((id) => {
      const p = rows.find((r) => r.id === id);
      return p?.sourceType === "youtube" && p.url ? [{ title: p.title, url: p.url }] : [];
    }),
  );
}

/** The credit line(s) for clips of a project; null when there is no source to credit. */
export async function projectSourceCredit(project: { id: string; title: string; sourceType: string; sourceUrl: string | null }) {
  if (project.sourceType === "youtube") return project.sourceUrl ? creditText([{ title: project.title, url: project.sourceUrl }]) : null;
  if (project.sourceType === "compilation") {
    const [c] = await db.select({ id: schema.compilations.id }).from(schema.compilations).where(eq(schema.compilations.projectId, project.id));
    return c ? compilationSourceCredit(c.id) : null;
  }
  return null;
}

/** The description a post goes out with: the one written for it, plus the source credit when the clip asks for it. */
export async function postDescription(clipId: string, description: string) {
  const [row] = await db
    .select({ creditSource: schema.clips.creditSource, project: schema.projects })
    .from(schema.clips)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.clips.projectId))
    .where(eq(schema.clips.id, clipId));
  const credit = row?.creditSource ? await projectSourceCredit(row.project) : null;
  return [description, credit].filter(Boolean).join("\n\n");
}
