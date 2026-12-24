ALTER TABLE "group_members" ADD COLUMN "role" "project_role" DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "invited_by" uuid;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;