CREATE TABLE "channel_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"watch_id" uuid NOT NULL,
	"video_id" text NOT NULL,
	"title" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"project_id" uuid,
	"status" text DEFAULT 'processing' NOT NULL,
	"note" text,
	"review_token_hash" text,
	"review_expires_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_videos_review_token_hash_unique" UNIQUE("review_token_hash")
);
--> statement-breakpoint
CREATE TABLE "channel_watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid,
	"channel_id" text NOT NULL,
	"channel_title" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"mode" text DEFAULT 'review' NOT NULL,
	"timing" text DEFAULT 'queue' NOT NULL,
	"target_account_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"preset_id" uuid,
	"prompt" text,
	"clip_count" integer DEFAULT 3 NOT NULL,
	"min_sec" integer DEFAULT 20 NOT NULL,
	"max_sec" integer DEFAULT 60 NOT NULL,
	"language" text DEFAULT 'auto' NOT NULL,
	"max_video_min" integer,
	"keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"daily_limit" integer DEFAULT 2 NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "channel_videos" ADD CONSTRAINT "channel_videos_watch_id_channel_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."channel_watches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_videos" ADD CONSTRAINT "channel_videos_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_watches" ADD CONSTRAINT "channel_watches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_watches" ADD CONSTRAINT "channel_watches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_watches" ADD CONSTRAINT "channel_watches_preset_id_design_presets_id_fk" FOREIGN KEY ("preset_id") REFERENCES "public"."design_presets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_videos_video_idx" ON "channel_videos" USING btree ("watch_id","video_id");--> statement-breakpoint
CREATE INDEX "channel_videos_project_idx" ON "channel_videos" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_watches_channel_idx" ON "channel_watches" USING btree ("workspace_id","channel_id");