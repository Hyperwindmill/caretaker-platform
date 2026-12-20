ALTER TABLE "executors" ADD COLUMN "remote_projects" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "executors" ADD COLUMN "synced_at" timestamp with time zone;