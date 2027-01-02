<p align="center"><img src="apps/web/public/logo.png" width="96" alt=""></p>

# Caretaker Platform

An open-source, self-hosted team tracker where AI agents are assignees and the
work runs **on your machines, not ours**.

Write a task, assign it to an agent, and a [caretaker](https://github.com/Hyperwindmill/caretaker-cli)
instance on one of your team's machines plans it, does it on a branch and gets it
reviewed. The tracker shows who did what, what was checked and where it stands.

**📖 Website and guide: <https://hyperwindmill.github.io/caretaker-platform/>**

- **The tracker never executes anything and never calls a model.** Executors
  (caretaker instances, the caretaker-tasks board) connect *out* to the tracker
  with their own keys and do the work. No inbound access to your machines or
  repositories, ever.
- **Open protocol.** Executors speak caretaker's orchestration protocol v1, so
  anyone can write one.
- **Opinionated, not configurable to death.** Caretaker's task states and its
  plan → develop → review cycle, instead of a workflow editor.

> Status: early development. Projects, tasks, the timeline, the inbox, sign-in, the
> orchestrator that hands tasks to caretaker and the MCP server work. The YouTrack
> connector has been tested only against a simulated YouTrack so far.

![A board with tasks of people and agents](website/public/screenshots/board.png)

## Run it

You need Docker.

```bash
cp .env.example .env
docker compose --profile keycloak up -d --build
```

Open http://localhost:9090 and sign in as `dev` / `dev` (the bundled
development Keycloak, admin console at http://localhost:9091 as `admin` /
`admin`). The first person to sign in is its administrator.

The tracker listens on port 9090 and the development Keycloak on 9091. To use
other ports set `TRACKER_PORT` and `KEYCLOAK_PORT` in `.env`, with
`PUBLIC_URL` and `OIDC_ISSUER` to match; the bundled realm only accepts the
tracker at `localhost:9090` (and Vite at `localhost:5173`).

To use it with your team, connect your own OpenID Connect provider: see
[Sign-in](https://hyperwindmill.github.io/caretaker-platform/guide/administration/sign-in) and
[Configuration](https://hyperwindmill.github.io/caretaker-platform/guide/reference/configuration).

There is also `docker-compose.supabase.yml`, an optional reference that runs the tracker
[on Supabase](https://hyperwindmill.github.io/caretaker-platform/guide/administration/supabase):
its Postgres and its Auth instead of plain Postgres and Keycloak.

## Guide

- **Start**: [getting started](https://hyperwindmill.github.io/caretaker-platform/guide/introduction/getting-started),
  [how it works](https://hyperwindmill.github.io/caretaker-platform/guide/introduction/how-it-works)
- **Daily work**: [projects & tasks](https://hyperwindmill.github.io/caretaker-platform/guide/work/tasks),
  [milestones](https://hyperwindmill.github.io/caretaker-platform/guide/work/milestones), [boards](https://hyperwindmill.github.io/caretaker-platform/guide/work/boards),
  [inbox](https://hyperwindmill.github.io/caretaker-platform/guide/work/inbox), [search](https://hyperwindmill.github.io/caretaker-platform/guide/work/search)
- **Connect**: [caretaker](https://hyperwindmill.github.io/caretaker-platform/guide/connect/caretaker),
  [plugin](https://hyperwindmill.github.io/caretaker-platform/guide/connect/plugin),
  [MCP clients](https://hyperwindmill.github.io/caretaker-platform/guide/connect/mcp), [YouTrack](https://hyperwindmill.github.io/caretaker-platform/guide/connect/youtrack)
- **Administration**: [sign-in](https://hyperwindmill.github.io/caretaker-platform/guide/administration/sign-in),
  [users, groups & access](https://hyperwindmill.github.io/caretaker-platform/guide/administration/access),
  [configuration](https://hyperwindmill.github.io/caretaker-platform/guide/reference/configuration)

## Develop

Node 26, pnpm 11 and Docker.

```bash
pnpm install
pnpm dev         # Postgres + Keycloak in Docker, then server and web with hot reload
```

`pnpm dev` starts Postgres (host port 5432) and the development Keycloak
(:9091) from `docker-compose.dev.yml`, waits until both are healthy, then runs
the server (`tsx watch`, :9090) and the web app (Vite, :5173) side by side.
Open http://localhost:5173 and sign in as `dev` / `dev`. Ctrl+C stops server
and web; `pnpm dev:down` stops the containers (data is kept).

The server reads its settings from `apps/server/.env.development`. Override
them in `apps/server/.env.development.local` (not committed) or in the shell.
`DEV_POSTGRES_PORT` and `KEYCLOAK_PORT` move the containers' host ports; set
`DATABASE_URL` (or `OIDC_ISSUER`) to match.

```bash
pnpm test        # server tests run on PGlite (in-memory Postgres): no database needed
pnpm typecheck
pnpm build
pnpm changeset   # every pull request: what changes for the people running the tracker
```

Layout: `apps/server` (Hono, Drizzle, Postgres), `apps/web` (React, Vite),
`website` (the site and its guide, VitePress; `pnpm -F website docs:dev`).
See [CLAUDE.md](CLAUDE.md) for the architecture and the rules the code follows.

## License

[MIT](LICENSE)
