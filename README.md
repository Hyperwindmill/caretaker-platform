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

> Status: early development. Projects, tasks, the timeline, executor tokens and
> sign-in work; the orchestrator that hands tasks to executors and the MCP
> server are next.

## Run it

You need Docker.

```bash
cp .env.example .env
docker compose --profile keycloak up -d --build
```

Open http://localhost:8080 and sign in as `dev` / `dev` (the bundled
development Keycloak, admin console at http://localhost:8081 as `admin` /
`admin`). The first person to sign in owns the workspace.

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

## Develop

Node 26 and pnpm 11.

```bash
pnpm install
docker compose --profile keycloak up -d db keycloak   # Postgres on the compose network, Keycloak on :8081
```

The dev server needs Postgres reachable from the host: either add
`ports: ["5432:5432"]` to `db` in a `docker-compose.override.yml`, or point
`DATABASE_URL` at any Postgres 17.

```bash
# apps/server
DATABASE_URL=postgres://caretaker:caretaker@localhost:5432/caretaker \
PUBLIC_URL=http://localhost:5173 \
OIDC_ISSUER=http://localhost:8081/realms/caretaker \
OIDC_CLIENT_ID=caretaker-platform OIDC_CLIENT_SECRET=dev-secret-change-me OIDC_ALLOW_HTTP=true \
pnpm dev:server

pnpm dev:web     # Vite on http://localhost:5173, proxies /api to :8080
```

```bash
pnpm test        # server tests run on PGlite (in-memory Postgres): no database needed
pnpm typecheck
pnpm build
```

Layout: `apps/server` (Hono, Drizzle, Postgres), `apps/web` (React, Vite).
See [CLAUDE.md](CLAUDE.md) for the architecture and the rules the code follows.

## License

[MIT](LICENSE)
