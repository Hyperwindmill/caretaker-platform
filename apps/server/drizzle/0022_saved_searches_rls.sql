-- Saved searches, visible like boards (0017): open to the workspace, or private
-- to the people and groups they are shared with, and to the administrators. A
-- search is only its text: the tasks it finds are read under their own policy.
GRANT SELECT, INSERT, UPDATE, DELETE ON saved_searches, saved_search_access TO caretaker_app;
--> statement-breakpoint
-- Read by the policy on saved_searches, so it cannot look there itself: the
-- services ask for the search first.
ALTER TABLE saved_search_access ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON saved_search_access
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE saved_searches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY saved_search_visibility ON saved_searches
  USING (
    workspace_id = current_workspace_id()
    AND (
      visibility = 'workspace'
      OR is_tracker()
      OR EXISTS (
        SELECT 1 FROM members m
        WHERE m.workspace_id = saved_searches.workspace_id AND m.user_id = current_user_id() AND m.role = 'admin'
      )
      OR EXISTS (
        SELECT 1 FROM saved_search_access a
        WHERE a.search_id = saved_searches.id
          AND (
            a.user_id = current_user_id()
            OR a.group_id IN (SELECT gm.group_id FROM group_members gm WHERE gm.user_id = current_user_id())
          )
      )
      -- The backlog of a board one sees: everyone finds the same tasks in it.
      OR EXISTS (SELECT 1 FROM boards b WHERE b.backlog_search_id = saved_searches.id)
    )
  );
