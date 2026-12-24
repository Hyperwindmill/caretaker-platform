-- Who connected an executor manages it, like the administrators; the others
-- only see that it is there, where it works on something they see.

-- The audit log knows who connected the executors that are here already. One
-- it does not know stays without an owner: the administrators manage it.
UPDATE executors e SET created_by_user_id = a.actor_user_id
  FROM audit_log a
  WHERE a.workspace_id = e.workspace_id AND a.action = 'executor.create'
    AND a.target_type = 'executor' AND a.target_id = e.id::text;
--> statement-breakpoint
-- It runs as the tables' owner: the policy on project_executors cannot look at
-- executors, whose own policy looks at project_executors.
CREATE FUNCTION can_manage_executor(id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT public.is_tracker()
      OR EXISTS (
        SELECT 1 FROM public.executors e
        WHERE e.workspace_id = public.current_workspace_id() AND e.id = can_manage_executor.id
          AND (
            e.created_by_user_id = public.current_user_id()
            OR EXISTS (
              SELECT 1 FROM public.members m
              WHERE m.workspace_id = e.workspace_id AND m.user_id = public.current_user_id() AND m.role = 'admin'
            )
          )
      )
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION can_manage_executor(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION can_manage_executor(uuid) TO caretaker_app;
--> statement-breakpoint
DROP POLICY workspace_isolation ON executors;
--> statement-breakpoint
-- An executor also shows where it works: on a project or a task the person
-- sees. Its owner is compared here too, for the row being inserted, which the
-- function does not find yet.
CREATE POLICY executors_read ON executors FOR SELECT
  USING (
    workspace_id = current_workspace_id()
    AND (
      created_by_user_id = current_user_id()
      OR can_manage_executor(id)
      OR EXISTS (SELECT 1 FROM project_executors pe WHERE pe.executor_id = executors.id)
      OR EXISTS (SELECT 1 FROM tasks t WHERE t.executor_id = executors.id)
    )
  );
--> statement-breakpoint
CREATE POLICY executors_insert ON executors FOR INSERT
  WITH CHECK (workspace_id = current_workspace_id() AND (is_tracker() OR created_by_user_id = current_user_id()));
--> statement-breakpoint
CREATE POLICY executors_update ON executors FOR UPDATE
  USING (workspace_id = current_workspace_id() AND can_manage_executor(id));
--> statement-breakpoint
CREATE POLICY executors_delete ON executors FOR DELETE
  USING (workspace_id = current_workspace_id() AND can_manage_executor(id));
--> statement-breakpoint
DROP POLICY project_visibility ON project_executors;
--> statement-breakpoint
CREATE POLICY project_executors_read ON project_executors FOR SELECT
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = project_executors.project_id)
  );
--> statement-breakpoint
CREATE POLICY project_executors_write ON project_executors FOR ALL
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = project_executors.project_id)
    AND can_manage_executor(executor_id)
  );
