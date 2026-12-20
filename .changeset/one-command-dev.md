---
'@caretaker-platform/server': patch
'@caretaker-platform/web': patch
---

`pnpm dev` starts a development environment in one command: Postgres and Keycloak in Docker (`docker-compose.dev.yml`, Postgres exposed on the host), then the server and the web app with hot reload, with defaults from `apps/server/.env.development`.
