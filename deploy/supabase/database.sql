-- Run by Supabase's Postgres image on an empty volume, as its superuser.
\set password `echo "$POSTGRES_PASSWORD"`

ALTER ROLE supabase_auth_admin WITH PASSWORD :'password';

-- The tracker's own role and database. Supabase's APIs serve the `postgres`
-- database: outside it, the tracker's tables cannot be reached through them.
-- CREATEROLE because the tracker's migrations create caretaker_app.
CREATE ROLE caretaker LOGIN CREATEROLE PASSWORD :'password';
CREATE DATABASE caretaker OWNER caretaker;
REVOKE CONNECT, TEMPORARY ON DATABASE caretaker FROM PUBLIC;
