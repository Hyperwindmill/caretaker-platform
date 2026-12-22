GRANT SELECT, INSERT, UPDATE, DELETE ON task_links TO caretaker_app;
--> statement-breakpoint
ALTER TABLE task_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON task_links
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
