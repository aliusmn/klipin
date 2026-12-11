ALTER TABLE "workspaces" ADD COLUMN "plan_reminder_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "plan_reminder_days" integer[] DEFAULT '{7,1}' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "plan_reminded_expiry" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "plan_reminded_days" integer;