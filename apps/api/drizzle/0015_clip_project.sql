ALTER TABLE "projects" ADD COLUMN "clip_project" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Existing imported videos keep their place under Projects, except those imported only as compilation sources
-- (no suggestion runs and no clips besides compilation moments), which move to the Gallery.
UPDATE "projects" p SET "clip_project" = true
WHERE p."source_type" IN ('upload', 'youtube')
  AND (
    NOT EXISTS (SELECT 1 FROM "compilations" c WHERE c."source_project_ids" @> jsonb_build_array(p."id"::text))
    OR EXISTS (SELECT 1 FROM "suggestion_runs" r WHERE r."project_id" = p."id")
    OR EXISTS (
      SELECT 1 FROM "clips" k
      WHERE k."project_id" = p."id" AND NOT EXISTS (SELECT 1 FROM "compilation_items" i WHERE i."clip_id" = k."id")
    )
  );
