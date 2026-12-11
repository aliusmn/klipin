DROP TABLE "stories" CASCADE;--> statement-breakpoint
-- Videos rendered by the removed kids' stories now count as generated (series) videos.
UPDATE "projects" SET "source_type" = 'series' WHERE "source_type" = 'story';
