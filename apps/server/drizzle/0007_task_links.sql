CREATE TYPE "public"."task_link_type" AS ENUM('depends_on', 'relates_to');--> statement-breakpoint
CREATE TABLE "task_links" (
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"linked_task_id" uuid NOT NULL,
	"type" "task_link_type" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_links_task_id_linked_task_id_pk" PRIMARY KEY("task_id","linked_task_id"),
	CONSTRAINT "task_links_not_self" CHECK ("task_links"."task_id" <> "task_links"."linked_task_id")
);
--> statement-breakpoint
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_linked_task_id_tasks_id_fk" FOREIGN KEY ("linked_task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_links_pair_idx" ON "task_links" USING btree (least("task_id", "linked_task_id"),greatest("task_id", "linked_task_id"));--> statement-breakpoint
CREATE INDEX "task_links_linked_idx" ON "task_links" USING btree ("linked_task_id");