ALTER TABLE "episode_shots" ADD COLUMN "narration" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "narrator" jsonb;