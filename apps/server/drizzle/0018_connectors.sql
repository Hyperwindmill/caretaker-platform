CREATE TYPE "public"."connector_type" AS ENUM('youtrack');--> statement-breakpoint
ALTER TYPE "public"."actor_kind" ADD VALUE 'external';--> statement-breakpoint
ALTER TYPE "public"."inbox_kind" ADD VALUE 'reopened';--> statement-breakpoint
CREATE TABLE "connector_secrets" (
	"connector_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"secret" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connectors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"type" "connector_type" NOT NULL,
	"name" text NOT NULL,
	"config" jsonb NOT NULL,
	"synced_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	"leased_until" timestamp with time zone,
	"failures" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_sources" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connector_id" uuid,
	"type" "connector_type" NOT NULL,
	"connector_name" text NOT NULL,
	"external_id" text NOT NULL,
	"external_key" text NOT NULL,
	"url" text NOT NULL,
	"state" text NOT NULL,
	"reporter" text,
	"closed_at" timestamp with time zone,
	"missing_at" timestamp with time zone,
	"external_updated_at" timestamp with time zone,
	"comments_count" integer,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"close_on_create" boolean DEFAULT false NOT NULL,
	"sent" jsonb
);
--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "external_message_id" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "agent_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_secrets" ADD CONSTRAINT "connector_secrets_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_secrets" ADD CONSTRAINT "connector_secrets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sources" ADD CONSTRAINT "task_sources_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sources" ADD CONSTRAINT "task_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sources" ADD CONSTRAINT "task_sources_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connectors_workspace_idx" ON "connectors" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "connectors_next_sync_idx" ON "connectors" USING btree ("next_sync_at");--> statement-breakpoint
CREATE UNIQUE INDEX "task_sources_external_idx" ON "task_sources" USING btree ("connector_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_messages_task_ext_idx" ON "task_messages" USING btree ("task_id","external_message_id");