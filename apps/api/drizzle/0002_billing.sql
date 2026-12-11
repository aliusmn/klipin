CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"delta" integer NOT NULL,
	"split" jsonb NOT NULL,
	"reason" text NOT NULL,
	"ref_type" text,
	"ref_id" text,
	"refunded_at" timestamp with time zone,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"plan" text,
	"interval" text,
	"extra_seats" integer DEFAULT 0 NOT NULL,
	"pack_id" text,
	"credits" integer DEFAULT 0 NOT NULL,
	"amount" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"redirect_url" text,
	"payment_type" text,
	"transaction_id" text,
	"last_notification" jsonb,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
ALTER TABLE "clips" ADD COLUMN "file_expired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "source_expired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "credits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "charge_id" uuid;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "input_tokens" integer;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "output_tokens" integer;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "cache_read_tokens" integer;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "cache_write_tokens" integer;--> statement-breakpoint
ALTER TABLE "suggestion_runs" ADD COLUMN "cost_usd" real;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "monthly_credit_limit" integer;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "ai_mode" text DEFAULT 'platform' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "ai_tier" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "ai_api_key" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "plan" text DEFAULT 'free' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "plan_interval" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "plan_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "extra_seats" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "free_credits" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "credits_monthly" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "credits_rollover" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "credits_topup" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "credits_topup_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "credits_period_start" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "credits_period_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_ledger_ws_idx" ON "credit_ledger" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "credit_ledger_user_idx" ON "credit_ledger" USING btree ("workspace_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "payments_ws_idx" ON "payments" USING btree ("workspace_id","created_at");--> statement-breakpoint
-- Existing data: only each owner's oldest workspace keeps the free monthly allowance.
UPDATE "workspaces" w SET "free_credits" = false
WHERE EXISTS (
  SELECT 1 FROM "workspaces" o
  WHERE o."owner_id" = w."owner_id" AND (o."created_at", o."id") < (w."created_at", w."id")
);--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_credits_nonnegative"
  CHECK ("credits_monthly" >= 0 AND "credits_rollover" >= 0 AND "credits_topup" >= 0);
