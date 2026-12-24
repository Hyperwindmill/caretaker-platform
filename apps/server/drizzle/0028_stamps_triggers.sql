-- Who created each row and who changed it last, and when: written by the
-- database, so that no way to write (web, MCP, polls, connectors) can forget.
--
-- `inWorkspace` says who a transaction works for: app.user_id is the person,
-- or without one app.origin is 'executor' or 'external' (another tracker).
-- Anything else, such as a sign-in, is the tracker itself: 'system'.

-- First the rows that exist, from what the audit log and the timelines tell.
-- What they don't tell stays null: unknown. Where nothing recorded the last
-- change, it is the creation, never the day of this migration.
UPDATE workspaces SET created_by_kind = 'system', updated_by_kind = 'system', updated_at = created_at;
--> statement-breakpoint
UPDATE users SET created_by_kind = 'system', updated_by_kind = 'system', updated_at = created_at;
--> statement-breakpoint
UPDATE members m SET
  created_by_kind = 'system',
  updated_at = coalesce(a.created_at, m.deactivated_at, m.created_at),
  updated_by_kind = CASE WHEN a.id IS NOT NULL THEN a.actor_kind WHEN m.deactivated_at IS NULL THEN 'system' END,
  updated_by_user_id = a.actor_user_id
FROM members x
LEFT JOIN LATERAL (
  SELECT * FROM audit_log l
  WHERE l.workspace_id = x.workspace_id AND l.action = 'member.update' AND l.target_id = x.user_id::text
  ORDER BY l.created_at DESC LIMIT 1
) a ON true
WHERE x.workspace_id = m.workspace_id AND x.user_id = m.user_id;
--> statement-breakpoint
UPDATE group_members SET updated_at = created_at, created_by_user_id = invited_by, created_by_kind = CASE WHEN invited_by IS NOT NULL THEN 'user'::actor_kind END;
--> statement-breakpoint
UPDATE project_access SET updated_at = created_at;
--> statement-breakpoint
UPDATE project_executors SET updated_at = created_at;
--> statement-breakpoint
UPDATE task_links SET updated_at = created_at;
--> statement-breakpoint
UPDATE board_access SET updated_at = created_at;
--> statement-breakpoint
UPDATE saved_search_access SET updated_at = created_at;
--> statement-breakpoint
UPDATE task_messages SET updated_at = created_at, updated_by_user_id = author_user_id, updated_by_kind = CASE WHEN author_user_id IS NOT NULL THEN 'user'::actor_kind END;
--> statement-breakpoint
UPDATE api_tokens SET created_by_kind = 'user', created_by_user_id = user_id, updated_at = coalesce(revoked_at, created_at), updated_by_kind = 'user', updated_by_user_id = user_id;
--> statement-breakpoint
UPDATE executors SET updated_at = coalesce(revoked_at, created_at);
--> statement-breakpoint
UPDATE boards SET created_by_kind = 'user' WHERE created_by_user_id IS NOT NULL;
--> statement-breakpoint
UPDATE saved_searches SET created_by_kind = 'user' WHERE created_by_user_id IS NOT NULL;
--> statement-breakpoint
UPDATE tasks t SET created_by_kind = 'user', created_by_user_id = t.reporter_user_id WHERE t.reporter_user_id IS NOT NULL;
--> statement-breakpoint
UPDATE tasks t SET created_by_kind = 'external' FROM task_sources s WHERE s.task_id = t.id;
--> statement-breakpoint
-- A task's last change left a message on its timeline at the same moment.
UPDATE tasks t SET
  updated_by_kind = CASE WHEN m.author_kind = 'user' AND m.author_user_id IS NULL OR m.author_kind = 'agent' THEN 'executor' ELSE m.author_kind END,
  updated_by_user_id = m.author_user_id
FROM task_messages m
WHERE m.task_id = t.id AND m.n = t.next_message_n - 1
  AND m.external_message_id IS NULL
  AND abs(extract(epoch FROM t.updated_at - m.created_at)) < 5;
--> statement-breakpoint
-- The audit log names who created these, and who made the change `updated_at` is about.
DO $$
DECLARE
  target record;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('executors', 'executor', 'id::text'), ('agents', 'agent', 'id::text'), ('projects', 'project', 'slug'),
    ('groups', 'group', 'id::text'), ('milestones', 'milestone', 'id::text'), ('connectors', 'connector', 'id::text'),
    ('boards', 'board', 'id::text'), ('saved_searches', 'saved_search', 'id::text')
  ) AS v(tab, kind, ref)
  LOOP
    EXECUTE format(
      'UPDATE %1$I t SET created_by_kind = a.actor_kind, created_by_user_id = a.actor_user_id
       FROM audit_log a
       WHERE a.workspace_id = t.workspace_id AND a.target_type = %2$L AND a.action = %3$L AND a.target_id = t.%4$s',
      target.tab, target.kind, target.kind || '.create', target.ref);
    EXECUTE format(
      'UPDATE %1$I t SET updated_by_kind = a.actor_kind, updated_by_user_id = a.actor_user_id
       FROM (
         SELECT DISTINCT ON (x.id) x.id, l.actor_kind, l.actor_user_id
         FROM %1$I x JOIN audit_log l
           ON l.workspace_id = x.workspace_id AND l.target_type = %2$L AND l.target_id = x.%3$s
           AND abs(extract(epoch FROM x.updated_at - l.created_at)) < 5
         ORDER BY x.id, abs(extract(epoch FROM x.updated_at - l.created_at))
       ) a WHERE a.id = t.id',
      target.tab, target.kind, target.ref);
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE FUNCTION current_actor_kind() RETURNS actor_kind
  LANGUAGE sql STABLE
  AS $$
    SELECT CASE
      WHEN current_user_id() IS NOT NULL THEN 'user'
      ELSE coalesce(nullif(current_setting('app.origin', true), ''), 'system')
    END::actor_kind
  $$;
--> statement-breakpoint
CREATE FUNCTION stamp_created() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    NEW.created_by_kind := current_actor_kind();
    NEW.created_by_user_id := current_user_id();
    RETURN NEW;
  END
  $$;
--> statement-breakpoint
-- The arguments are the columns the tracker keeps for itself: writing only
-- those is not a change. Neither is writing the values already there. A
-- service that sets updated_at says that something changed elsewhere.
-- `search` is among them because a generated column is not computed yet here.
CREATE FUNCTION stamp_updated() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  DECLARE
    stamps CONSTANT text[] := ARRAY['created_at', 'created_by_kind', 'created_by_user_id', 'updated_by_kind', 'updated_by_user_id'];
  BEGIN
    IF TG_OP = 'INSERT' THEN
      NEW.updated_at := NEW.created_at;
    ELSIF to_jsonb(NEW) - stamps - TG_ARGV IS NOT DISTINCT FROM to_jsonb(OLD) - stamps - TG_ARGV THEN
      RETURN NEW;
    ELSIF NEW.updated_at = OLD.updated_at THEN
      NEW.updated_at := clock_timestamp();
    END IF;
    NEW.updated_by_kind := current_actor_kind();
    NEW.updated_by_user_id := current_user_id();
    RETURN NEW;
  END
  $$;
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "workspaces" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "users" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "members" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "groups" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "group_members" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "api_tokens" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "executors" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "agents" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "projects" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "project_access" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "project_executors" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "milestones" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "tasks" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "task_links" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "boards" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "board_access" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "saved_searches" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "saved_search_access" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "connectors" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "custom_fields" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_created BEFORE INSERT ON "task_custom_values" FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "workspaces" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION stamp_updated('last_login_at');
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "members" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "groups" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "group_members" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "api_tokens" FOR EACH ROW EXECUTE FUNCTION stamp_updated('last_used_at');
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "executors" FOR EACH ROW EXECUTE FUNCTION stamp_updated('instance_id', 'instance_name', 'version', 'kind', 'registered_at', 'remote_projects', 'synced_at', 'last_seen_at');
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "agents" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "projects" FOR EACH ROW EXECUTE FUNCTION stamp_updated('next_task_seq');
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "project_access" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "project_executors" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "milestones" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "tasks" FOR EACH ROW EXECUTE FUNCTION stamp_updated('executor_cursor', 'executor_task_id', 'search');
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "task_links" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "boards" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "board_access" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "saved_searches" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "saved_search_access" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "connectors" FOR EACH ROW EXECUTE FUNCTION stamp_updated('synced_at', 'next_sync_at', 'leased_until', 'failures', 'last_error');
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "custom_fields" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "task_custom_values" FOR EACH ROW EXECUTE FUNCTION stamp_updated();
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "task_messages" FOR EACH ROW EXECUTE FUNCTION stamp_updated('executor_message_id', 'search');
