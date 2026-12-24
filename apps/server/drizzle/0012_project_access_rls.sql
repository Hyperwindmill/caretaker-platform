-- Private projects, enforced like workspace isolation: by row-level security.
--
-- Next to app.workspace_id, a transaction sets app.user_id: the person it
-- works for, or 'tracker' for the tracker's own work (an executor's poll),
-- which sees the whole workspace. Unset, only the projects open to the whole
-- workspace are visible. What a project holds follows it: tasks look at
-- projects, and messages, links and inboxes look at tasks, each through the
-- policy of the table they look at.

GRANT SELECT, INSERT, UPDATE, DELETE ON "groups", group_members, project_access TO caretaker_app;
--> statement-breakpoint
CREATE FUNCTION is_tracker() RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT coalesce(current_setting('app.user_id', true), '') = 'tracker' $$;
--> statement-breakpoint
CREATE FUNCTION current_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(nullif(current_setting('app.user_id', true), ''), 'tracker')::uuid $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION is_tracker(), current_user_id() TO caretaker_app;
--> statement-breakpoint
ALTER TABLE "groups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON "groups"
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE group_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON group_members
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
-- Read by the policy on projects, so it cannot look at projects itself: the
-- services ask for the project first.
ALTER TABLE project_access ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON project_access
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
DROP POLICY workspace_isolation ON projects;
--> statement-breakpoint
CREATE POLICY project_visibility ON projects
  USING (
    workspace_id = current_workspace_id()
    AND (
      visibility = 'workspace'
      OR is_tracker()
      OR EXISTS (
        SELECT 1 FROM members m
        WHERE m.workspace_id = projects.workspace_id AND m.user_id = current_user_id() AND m.role = 'admin'
      )
      OR EXISTS (
        SELECT 1 FROM project_access a
        WHERE a.project_id = projects.id
          AND (
            a.user_id = current_user_id()
            OR a.group_id IN (SELECT gm.group_id FROM group_members gm WHERE gm.user_id = current_user_id())
          )
      )
    )
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON project_executors;
--> statement-breakpoint
CREATE POLICY project_visibility ON project_executors
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = project_executors.project_id)
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON tasks;
--> statement-breakpoint
CREATE POLICY project_visibility ON tasks
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = tasks.project_id)
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON task_messages;
--> statement-breakpoint
CREATE POLICY project_visibility ON task_messages
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_messages.task_id)
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON task_links;
--> statement-breakpoint
-- A link shows only to who sees both tasks.
CREATE POLICY project_visibility ON task_links
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_links.task_id)
    AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_links.linked_task_id)
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON inbox_items;
--> statement-breakpoint
CREATE POLICY project_visibility ON inbox_items
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = inbox_items.task_id)
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON custom_fields;
--> statement-breakpoint
CREATE POLICY project_visibility ON custom_fields
  USING (
    workspace_id = current_workspace_id()
    AND (project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = custom_fields.project_id))
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON task_custom_values;
--> statement-breakpoint
CREATE POLICY project_visibility ON task_custom_values
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_custom_values.task_id)
  );
--> statement-breakpoint
DROP POLICY workspace_isolation ON envelopes;
--> statement-breakpoint
-- Envelopes without a task carry what an executor answered about whole
-- projects: only the tracker reads those.
CREATE POLICY project_visibility ON envelopes
  USING (
    workspace_id = current_workspace_id()
    AND (is_tracker() OR EXISTS (SELECT 1 FROM tasks t WHERE t.id = envelopes.task_id))
  );
--> statement-breakpoint
-- Whether a task depends on another, directly or through others. It runs as
-- the tables' owner because the way between two tasks may go through a
-- project the person does not see, and a loop must be refused all the same.
CREATE FUNCTION task_depends_on(from_task uuid, to_task uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    WITH RECURSIVE reached(id) AS (
      SELECT from_task
      UNION
      SELECT l.linked_task_id
      FROM public.task_links l JOIN reached r ON l.task_id = r.id
      WHERE l.type = 'depends_on' AND l.workspace_id = public.current_workspace_id()
    )
    SELECT EXISTS (SELECT 1 FROM reached WHERE id = to_task)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION task_depends_on(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION task_depends_on(uuid, uuid) TO caretaker_app;
