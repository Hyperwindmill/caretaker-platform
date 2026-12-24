ALTER TABLE "executors" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "executors" ADD CONSTRAINT "executors_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_executor_idx" ON "tasks" USING btree ("executor_id");