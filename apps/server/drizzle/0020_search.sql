-- Full text search over tasks and their timelines.
--
-- The `search` columns are written by the database and left out of
-- schema.ts, so that no query carries them around. A text is indexed three
-- times: with Italian rules, with English ones, and as it is (other
-- languages, code). Accents do not count.
CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint
CREATE TEXT SEARCH CONFIGURATION search_it (COPY = pg_catalog.italian);
--> statement-breakpoint
ALTER TEXT SEARCH CONFIGURATION search_it ALTER MAPPING FOR hword, hword_part, word WITH unaccent, italian_stem;
--> statement-breakpoint
CREATE TEXT SEARCH CONFIGURATION search_en (COPY = pg_catalog.english);
--> statement-breakpoint
ALTER TEXT SEARCH CONFIGURATION search_en ALTER MAPPING FOR hword, hword_part, word WITH unaccent, english_stem;
--> statement-breakpoint
CREATE TEXT SEARCH CONFIGURATION search_raw (COPY = pg_catalog.simple);
--> statement-breakpoint
ALTER TEXT SEARCH CONFIGURATION search_raw ALTER MAPPING FOR hword, hword_part, word WITH unaccent, simple;
--> statement-breakpoint
-- The words inside names: src/db/client.ts, sync-messages, inWorkspace. Every
-- ASCII sign is a space.
CREATE FUNCTION search_split(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT pg_catalog.btrim(pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(t, '([a-z0-9])([A-Z])', '\1 \2', 'g'),
      '[\u0001-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007f]+', ' ', 'g'))
  $$;
--> statement-breakpoint
-- Only the start of a very long text: Postgres refuses a tsvector over 1 MB,
-- and with it the row. At its worst one of these takes about 270 kB, and a
-- task has three.
CREATE FUNCTION search_vector(t text, weight "char") RETURNS tsvector
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT pg_catalog.setweight(
      pg_catalog.to_tsvector('public.search_it'::regconfig, s.t)
        || pg_catalog.to_tsvector('public.search_en'::regconfig, s.t)
        || pg_catalog.to_tsvector('public.search_raw'::regconfig, s.t || ' ' || public.search_split(s.t)),
      weight)
    FROM (SELECT pg_catalog.left(coalesce(t, ''), 40000) AS t) s
  $$;
--> statement-breakpoint
CREATE FUNCTION checklist_text(checklist jsonb) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT coalesce(pg_catalog.string_agg(i ->> 'text', E'\n'), '') FROM pg_catalog.jsonb_array_elements(checklist) i $$;
--> statement-breakpoint
CREATE FUNCTION labels_text(labels text[]) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT pg_catalog.array_to_string(labels, E'\n') $$;
--> statement-breakpoint
-- One word or phrase a person typed, in every form it is indexed in. With
-- `prefix` its last word may be unfinished.
CREATE FUNCTION search_term(t text, prefix boolean) RETURNS tsquery
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT pg_catalog.phraseto_tsquery('public.search_it'::regconfig, t)
      || pg_catalog.phraseto_tsquery('public.search_en'::regconfig, t)
      || pg_catalog.phraseto_tsquery('public.search_raw'::regconfig, t)
      || pg_catalog.phraseto_tsquery('public.search_raw'::regconfig, public.search_split(t))
      || CASE WHEN prefix AND public.search_split(t) <> ''
           THEN pg_catalog.to_tsquery('public.search_raw'::regconfig,
             pg_catalog.replace(public.search_split(t), ' ', ' <-> ') || ':*')
           ELSE ''::tsquery END
  $$;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN search tsvector GENERATED ALWAYS AS (
  search_vector(title, 'A')
    || search_vector(labels_text(labels) || E'\n' || objective, 'B')
    || search_vector(checklist_text(checklist) || E'\n' || agent_notes || E'\n' || coalesce(blocked_reason, ''), 'C')
) STORED;
--> statement-breakpoint
-- What people and agents wrote; not the entries the tracker or a cycle writes by itself.
ALTER TABLE task_messages ADD COLUMN search tsvector GENERATED ALWAYS AS (
  CASE WHEN type IN ('chat', 'plan', 'review', 'handoff', 'block') THEN search_vector(content, 'C') END
) STORED;
--> statement-breakpoint
CREATE INDEX tasks_search_idx ON tasks USING gin (search);
--> statement-breakpoint
CREATE INDEX task_messages_search_idx ON task_messages USING gin (search);
--> statement-breakpoint
-- Where a term is found in the workspace. Row-level security keeps Postgres
-- from using an index for a text match, so this runs as the tables' owner
-- and answers with ids only, private projects included: whoever calls it
-- reads those tasks through their policies before counting, ordering or
-- showing anything.
CREATE FUNCTION search_hits(q tsquery) RETURNS TABLE (task_id uuid, message_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT t.id, NULL::uuid FROM public.tasks t
    WHERE t.search @@ q AND t.workspace_id = public.current_workspace_id()
    UNION ALL
    SELECT m.task_id, m.id FROM public.task_messages m
    WHERE m.search @@ q AND m.workspace_id = public.current_workspace_id()
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION search_hits(tsquery) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION search_hits(tsquery) TO caretaker_app;
