GRANT SELECT, INSERT, UPDATE, DELETE ON inbox_items TO caretaker_app;
--> statement-breakpoint
ALTER TABLE inbox_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON inbox_items
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
