-- Which projects of an executor were given one here is the tracker's own
-- bookkeeping: writing it is not a change to the executor.
DROP TRIGGER stamp_updated ON "executors";
--> statement-breakpoint
CREATE TRIGGER stamp_updated BEFORE INSERT OR UPDATE ON "executors" FOR EACH ROW EXECUTE FUNCTION stamp_updated('instance_id', 'instance_name', 'version', 'kind', 'registered_at', 'remote_projects', 'imported_projects', 'synced_at', 'last_seen_at');
