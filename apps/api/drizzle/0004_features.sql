ALTER TABLE "clips" ADD COLUMN "caption_segments" jsonb;--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN "caption_lang" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "render_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "stats" jsonb;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "stats_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_notifications" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referral_code" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referred_by" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referral_rewarded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "low_credit_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_referral_code_unique" UNIQUE("referral_code");