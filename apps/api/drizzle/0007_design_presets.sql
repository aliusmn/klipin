CREATE TABLE "design_presets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"design" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "default_preset_id" uuid;--> statement-breakpoint
ALTER TABLE "design_presets" ADD CONSTRAINT "design_presets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_presets_workspace_idx" ON "design_presets" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_default_preset_id_design_presets_id_fk" FOREIGN KEY ("default_preset_id") REFERENCES "public"."design_presets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Each workspace's former single "brand kit" design becomes its default style preset, without the per-clip hook text
-- (as presetDesign() in src/lib/design.ts stores presets). The name is user-facing product copy.
WITH moved AS (
	INSERT INTO "design_presets" ("workspace_id", "name", "design")
	SELECT "id", 'Gaya utama', "design_preset" #- '{opening,text}' #- '{opening,voice,text}'
	FROM "workspaces" WHERE "design_preset" IS NOT NULL
	RETURNING "id", "workspace_id"
)
UPDATE "workspaces" SET "default_preset_id" = moved."id" FROM moved WHERE "workspaces"."id" = moved."workspace_id";
