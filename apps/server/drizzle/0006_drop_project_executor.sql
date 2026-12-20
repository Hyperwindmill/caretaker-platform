ALTER TABLE "projects" DROP CONSTRAINT "projects_executor_id_executors_id_fk";
--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "executor_id";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "executor_project_id";