-- Who changes groups, enforced next to workspace isolation: administrators
-- create, rename and delete them; who is in a group is decided by them and by
-- the group's managers. Everyone in the workspace reads both tables.

-- It runs as the tables' owner: the policy on group_members cannot look at
-- group_members itself.
CREATE FUNCTION can_manage_group(id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.members m
        WHERE m.workspace_id = public.current_workspace_id() AND m.user_id = public.current_user_id() AND m.role = 'admin'
      )
      OR EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.workspace_id = public.current_workspace_id() AND gm.group_id = can_manage_group.id
          AND gm.user_id = public.current_user_id() AND gm.role = 'manager'
      )
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION can_manage_group(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION can_manage_group(uuid) TO caretaker_app;
--> statement-breakpoint
DROP POLICY workspace_isolation ON group_members;
--> statement-breakpoint
CREATE POLICY group_members_read ON group_members FOR SELECT
  USING (workspace_id = current_workspace_id());
--> statement-breakpoint
CREATE POLICY group_members_insert ON group_members FOR INSERT
  WITH CHECK (workspace_id = current_workspace_id() AND can_manage_group(group_id));
--> statement-breakpoint
CREATE POLICY group_members_update ON group_members FOR UPDATE
  USING (workspace_id = current_workspace_id() AND can_manage_group(group_id));
--> statement-breakpoint
CREATE POLICY group_members_delete ON group_members FOR DELETE
  USING (workspace_id = current_workspace_id() AND can_manage_group(group_id));
--> statement-breakpoint
DROP POLICY workspace_isolation ON "groups";
--> statement-breakpoint
CREATE POLICY groups_read ON "groups" FOR SELECT
  USING (workspace_id = current_workspace_id());
--> statement-breakpoint
CREATE POLICY groups_admin ON "groups" FOR ALL
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (
      SELECT 1 FROM members m
      WHERE m.workspace_id = "groups".workspace_id AND m.user_id = current_user_id() AND m.role = 'admin'
    )
  );
