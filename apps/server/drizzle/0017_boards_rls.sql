-- Boards, visible like projects (0012): open to the workspace, or private to
-- the people and groups they are shared with, and to the administrators.
-- Nothing here opens a project: the tasks on a board come from `tasks`, under
-- its own policy.
GRANT SELECT, INSERT, UPDATE, DELETE ON boards, board_projects, board_access TO caretaker_app;
--> statement-breakpoint
-- Read by the policy on boards, so it cannot look at boards itself: the
-- services ask for the board first.
ALTER TABLE board_access ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspace_isolation ON board_access
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
--> statement-breakpoint
ALTER TABLE boards ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY board_visibility ON boards
  USING (
    workspace_id = current_workspace_id()
    AND (
      visibility = 'workspace'
      OR is_tracker()
      OR EXISTS (
        SELECT 1 FROM members m
        WHERE m.workspace_id = boards.workspace_id AND m.user_id = current_user_id() AND m.role = 'admin'
      )
      OR EXISTS (
        SELECT 1 FROM board_access a
        WHERE a.board_id = boards.id
          AND (
            a.user_id = current_user_id()
            OR a.group_id IN (SELECT gm.group_id FROM group_members gm WHERE gm.user_id = current_user_id())
          )
      )
    )
  );
--> statement-breakpoint
ALTER TABLE board_projects ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A board names a project only to who sees both.
CREATE POLICY board_visibility ON board_projects
  USING (
    workspace_id = current_workspace_id()
    AND EXISTS (SELECT 1 FROM boards b WHERE b.id = board_projects.board_id)
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = board_projects.project_id)
  );
