CREATE TABLE "project_executors" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"executor_id" uuid NOT NULL,
	"executor_project_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_executors_project_id_executor_id_pk" PRIMARY KEY("project_id","executor_id")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "default_executor_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "executor_project_id" text;--> statement-breakpoint
ALTER TABLE "project_executors" ADD CONSTRAINT "project_executors_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_executors" ADD CONSTRAINT "project_executors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_executors" ADD CONSTRAINT "project_executors_executor_id_executors_id_fk" FOREIGN KEY ("executor_id") REFERENCES "public"."executors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_default_executor_id_executors_id_fk" FOREIGN KEY ("default_executor_id") REFERENCES "public"."executors"("id") ON DELETE set null ON UPDATE no action;