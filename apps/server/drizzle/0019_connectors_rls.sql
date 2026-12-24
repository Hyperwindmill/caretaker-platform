-- Connectors and the external tasks they bring in, visible with their project.

GRANT SELECT, INSERT, UPDATE, DELETE ON connectors, task_sources TO caretaker_app;
--> statement-breakpoint
-- The encrypted token can be written on behalf of a person, never read: only
-- the sync reads it, as the tables' owner.
GRANT INSERT, UPDATE, DELETE, SELECT (connector_id, workspace_id) ON connector_secrets TO caretaker_app;
--> statement-breakpoint
ALTER TABLE connectors ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY project_visibility ON connectors
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = connectors.project_id)
  );
--> statement-breakpoint
ALTER TABLE connector_secrets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY project_visibility ON connector_secrets
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM connectors c WHERE c.id = connector_secrets.connector_id)
  );
--> statement-breakpoint
ALTER TABLE task_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY project_visibility ON task_sources
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_sources.task_id)
  );
