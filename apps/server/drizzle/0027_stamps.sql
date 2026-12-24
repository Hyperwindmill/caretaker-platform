ALTER TABLE "agents" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "board_access" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "board_access" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "board_access" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "board_access" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "board_access" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "connectors" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "connectors" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "connectors" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "connectors" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "custom_fields" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "custom_fields" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "custom_fields" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "custom_fields" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "executors" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "executors" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "executors" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "executors" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_access" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "project_access" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_access" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "project_access" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "project_access" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_executors" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "project_executors" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_executors" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "project_executors" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "project_executors" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "saved_search_access" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "saved_search_access" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "saved_search_access" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "saved_search_access" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "saved_search_access" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "saved_searches" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "saved_searches" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "saved_searches" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "task_custom_values" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "task_custom_values" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "task_custom_values" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "task_custom_values" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "task_custom_values" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "task_links" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "task_links" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "task_links" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "task_links" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "task_links" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "created_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "updated_by_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_access" ADD CONSTRAINT "board_access_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_access" ADD CONSTRAINT "board_access_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executors" ADD CONSTRAINT "executors_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_access" ADD CONSTRAINT "project_access_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_access" ADD CONSTRAINT "project_access_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_executors" ADD CONSTRAINT "project_executors_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_executors" ADD CONSTRAINT "project_executors_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_search_access" ADD CONSTRAINT "saved_search_access_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_search_access" ADD CONSTRAINT "saved_search_access_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_custom_values" ADD CONSTRAINT "task_custom_values_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_custom_values" ADD CONSTRAINT "task_custom_values_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_messages" ADD CONSTRAINT "task_messages_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;