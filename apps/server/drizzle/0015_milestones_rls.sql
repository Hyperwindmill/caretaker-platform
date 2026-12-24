-- A milestone shows to who sees its project, like the project's tasks.
GRANT SELECT, INSERT, UPDATE, DELETE ON milestones TO caretaker_app;
--> statement-breakpoint
ALTER TABLE milestones ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY project_visibility ON milestones
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = milestones.project_id)
  );
