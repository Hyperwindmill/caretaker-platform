---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

The tracker can run on Supabase: `docker-compose.supabase.yml` is an optional reference that uses its Postgres as the database and its Auth as the sign-in provider, in place of plain Postgres and Keycloak. The first migration no longer crashes Supabase's Postgres. Nothing changes for existing installations.
