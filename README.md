<p align="center"><img src="apps/web/public/logo.png" width="96" alt=""></p>

# Caretaker Platform

An open-source, self-hosted team tracker where AI agents are assignees and the
work runs **on your machines, not ours**.

Write a task, assign it to an agent, and a [caretaker](https://github.com/Hyperwindmill/caretaker-cli)
instance on one of your team's machines plans it, does it on a branch and gets it
reviewed. The tracker shows who did what, what was checked and where it stands.

- **The tracker never executes anything and never calls a model.** Executors
  (caretaker instances, the caretaker-tasks board) connect *out* to the tracker
  with their own keys and do the work. No inbound access to your machines or
  repositories, ever.
- **Open protocol.** Executors speak caretaker's orchestration protocol v1, so
  anyone can write one.
- **Opinionated, not configurable to death.** Caretaker's task states and its
  plan → develop → review cycle, instead of a workflow editor.

> Status: early development. Projects, tasks, the timeline, sign-in, the
> orchestrator that hands tasks to caretaker and the MCP server work.

## Run it

You need Docker.

```bash
cp .env.example .env
docker compose --profile keycloak up -d --build
```

Open http://localhost:9090 and sign in as `dev` / `dev` (the bundled
development Keycloak, admin console at http://localhost:9091 as `admin` /
`admin`). The first person to sign in owns the workspace.

The tracker listens on port 9090 and the development Keycloak on 9091. To use
other ports set `TRACKER_PORT` and `KEYCLOAK_PORT` in `.env`, with
`PUBLIC_URL` and `OIDC_ISSUER` to match; the bundled realm only accepts the
tracker at `localhost:9090` (and Vite at `localhost:5173`).

### With your own identity provider

The tracker signs people in with **OpenID Connect** and stores no passwords.
Any provider works: Keycloak, Authentik, Zitadel, Entra ID, Google, ...

1. Register a confidential client with redirect URI
   `<PUBLIC_URL>/api/auth/callback` and post-logout redirect URI `<PUBLIC_URL>/`.
2. In `.env` set `PUBLIC_URL`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`,
   `OIDC_CLIENT_SECRET`, leave `OIDC_DISCOVERY_URL` empty and
   `OIDC_ALLOW_HTTP=false`. Optionally restrict who may sign in with
   `ALLOWED_EMAILS` (`ada@acme.com,@acme.com`).
3. `docker compose up -d --build` (without the keycloak profile).

| Variable | |
|---|---|
| `PUBLIC_URL` | Address browsers use. With `https://` session cookies are `Secure`. |
| `DATABASE_URL` | Postgres connection string (set by the compose file). |
| `OIDC_ISSUER` | The provider's issuer URL. |
| `OIDC_DISCOVERY_URL` | Only when the tracker reaches the provider at another address than browsers do. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The client. Without a secret the tracker acts as a public client (PKCE only). |
| `OIDC_SCOPES` | Default `openid profile email`. |
| `OIDC_ALLOW_HTTP` | `true` allows a plain-http provider. Development only. |
| `ALLOWED_EMAILS` | Emails or `@domains` allowed in; matched against verified emails only. Empty: anyone the provider lets in. |

## Connect caretaker

An executor is a caretaker instance (or the caretaker-tasks board) that does
the work on its own machine with its own keys. It polls the tracker; the
tracker never opens a connection to it.

1. In the tracker, **Executors → Connect executor**. Copy the endpoint
   (`<PUBLIC_URL>/orchestrator/v1`) and the token, which is shown once.
2. In caretaker (`caretaker-cli web` or the desktop app), **Settings →
   Orchestration**: paste both and enable it. With the `approve` policy
   caretaker holds every write for you to approve; `auto` applies them.
3. Back in the tracker, open a project and **Link an executor**: pick the
   executor and the caretaker project its tasks go to.
4. **Activate** a task. It is created on caretaker, which plans, develops and
   reviews it with its own agents; status, checklist, branch and every cycle
   come back to the task's timeline. Comments and title or objective edits go
   to caretaker; **Pause** stops it there.

## Connect an MCP client

The tracker is an MCP server at `<PUBLIC_URL>/mcp` (Streamable HTTP). Agents,
projects and their executor link are configured through it, and it reads and
changes tasks like the web interface does.

1. In the tracker, **Access tokens → New token**. The token acts as you and is
   shown once; every change it makes is recorded under its name.
2. Add the server to your client. For Claude Code:

   ```bash
   claude mcp add --transport http caretaker http://localhost:9090/mcp \
     --header "Authorization: Bearer ctp_…"
   ```

Tools: `project_list`, `project_get`, `project_create`, `project_update`,
`project_link_executor`, `task_list`, `task_get`, `task_messages`,
`task_create`, `task_update`, `task_comment`, `task_activate`, `task_pause`,
`agent_list`, `agent_create`, `agent_update`, `agent_delete`,
`executor_list`. Tokens, for executors and for people, are created in the web
interface only.

## Develop

Node 26 and pnpm 11.

```bash
pnpm install
docker compose --profile keycloak up -d db keycloak   # Postgres on the compose network, Keycloak on :9091
```

The dev server needs Postgres reachable from the host: either add
`ports: ["5432:5432"]` to `db` in a `docker-compose.override.yml`, or point
`DATABASE_URL` at any Postgres 17.

```bash
# apps/server
DATABASE_URL=postgres://caretaker:caretaker@localhost:5432/caretaker \
PUBLIC_URL=http://localhost:5173 \
OIDC_ISSUER=http://localhost:9091/realms/caretaker \
OIDC_CLIENT_ID=caretaker-platform OIDC_CLIENT_SECRET=dev-secret-change-me OIDC_ALLOW_HTTP=true \
pnpm dev:server

pnpm dev:web     # Vite on http://localhost:5173, proxies /api to :9090
```

```bash
pnpm test        # server tests run on PGlite (in-memory Postgres): no database needed
pnpm typecheck
pnpm build
pnpm changeset   # every pull request: what changes for the people running the tracker
```

Layout: `apps/server` (Hono, Drizzle, Postgres), `apps/web` (React, Vite).
See [CLAUDE.md](CLAUDE.md) for the architecture and the rules the code follows.

## License

[MIT](LICENSE)
