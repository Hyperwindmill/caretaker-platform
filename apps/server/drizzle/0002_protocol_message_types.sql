-- Message types of @hyperwindmill/caretaker-protocol 1.0.0 that the first
-- schema did not list. ADD VALUE keeps existing rows and does not rewrite the table.
ALTER TYPE "public"."task_message_type" ADD VALUE IF NOT EXISTS 'heartbeat';--> statement-breakpoint
ALTER TYPE "public"."task_message_type" ADD VALUE IF NOT EXISTS 'heartbeat_live';--> statement-breakpoint
ALTER TYPE "public"."task_message_type" ADD VALUE IF NOT EXISTS 'tool_call';--> statement-breakpoint
ALTER TYPE "public"."task_message_type" ADD VALUE IF NOT EXISTS 'yield';
