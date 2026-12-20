-- A project can have several executors: the single link moves to
-- project_executors and becomes the project's default. Tasks already sent keep
-- the executor's project id they were created in.
GRANT SELECT, INSERT, UPDATE, DELETE ON project_executors TO caretaker_app;
--> statement-breakpoint
ALTER TABLE project_executors ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON project_executors
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
INSERT INTO project_executors (workspace_id, project_id, executor_id, executor_project_id)
  SELECT workspace_id, id, executor_id, executor_project_id FROM projects
  WHERE executor_id IS NOT NULL AND executor_project_id IS NOT NULL;
--> statement-breakpoint
UPDATE projects SET default_executor_id = executor_id
  WHERE executor_id IS NOT NULL AND executor_project_id IS NOT NULL;
--> statement-breakpoint
UPDATE tasks SET executor_project_id = p.executor_project_id
  FROM projects p
  WHERE tasks.project_id = p.id AND tasks.executor_id = p.executor_id;
