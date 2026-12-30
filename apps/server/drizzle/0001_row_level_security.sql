-- Workspace isolation enforced by Postgres (row-level security).
--
-- Request handlers run inside a transaction that switches to the role
-- caretaker_app (SET LOCAL ROLE) and sets app.workspace_id. That role is not
-- the tables' owner, so every policy below applies to it: a query that forgets
-- a workspace filter still sees only the current workspace, and a write into
-- another workspace fails. With app.workspace_id unset, it sees nothing.
--
-- Work that is not inside one workspace (sign-in, executors polling with
-- their token, migrations) runs as the connecting user, which owns the tables
-- and is not subject to these policies.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'caretaker_app') THEN
    CREATE ROLE caretaker_app NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
-- By name: `TO CURRENT_USER` crashes Supabase's Postgres (its supautils extension).
DO $$
BEGIN
  EXECUTE format('GRANT caretaker_app TO %I', current_user);
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO caretaker_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON
  workspaces, members, api_tokens, executors, agents, projects, tasks,
  task_messages, custom_fields, task_custom_values, envelopes, audit_log
TO caretaker_app;
--> statement-breakpoint
-- People are global (one person can belong to several workspaces): the app
-- role reads only those who are members of the current workspace, and never
-- writes them. Sessions are never visible to it.
GRANT SELECT ON users TO caretaker_app;
--> statement-breakpoint
CREATE FUNCTION current_workspace_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION current_workspace_id() TO caretaker_app;
--> statement-breakpoint
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON workspaces
  USING (id = current_workspace_id()) WITH CHECK (id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_members ON users FOR SELECT
  USING (EXISTS (SELECT 1 FROM members m WHERE m.user_id = users.id));
--> statement-breakpoint
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON members
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE api_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON api_tokens
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE executors ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON executors
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON agents
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON projects
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON tasks
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE task_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON task_messages
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE custom_fields ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON custom_fields
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE task_custom_values ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON task_custom_values
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE envelopes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON envelopes
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON audit_log
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
