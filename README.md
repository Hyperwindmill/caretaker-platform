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
> orchestrator that hands tasks to caretaker, the YouTrack connector and the MCP
> server work.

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
| `OIDC_TRUST_EMAIL` | `true` takes emails as verified when the provider sends no `email_verified` claim (Entra ID, for one). Only for a provider where people cannot choose their own email. |
| `OIDC_ALLOW_HTTP` | `true` allows a plain-http provider. Development only. |
| `ALLOWED_EMAILS` | Emails or `@domains` allowed in; matched against verified emails only. Empty: anyone the provider lets in. |
| `SECRETS_KEY` | Encrypts the connectors' tokens (`openssl rand -base64 32`). Without it connectors are off. |
| `SECRETS_KEY_PREVIOUS` | The old key while you change it: at startup its tokens move to `SECRETS_KEY`. |
| `CONNECTOR_PRIVATE_HOSTS` | Private hosts, addresses or ranges connectors may call, comma separated. By default only public `https` addresses. |

## Users, groups and private projects

People appear under **Administration → Users** the first time they sign in. Roles live in the
tracker, whatever your identity provider: **administrators** manage users and
groups and see every project; there can be several, and always at least one. A
person who leaves is deactivated: they are signed out, their access tokens stop
working, and what they wrote stays.

A project is open to the whole workspace, or **private**: then only the people
and groups given access see it, its tasks and anything about them, in the portal
and through MCP. Whoever creates a project is its **manager** and decides who
sees it, from the button in the project's header.

A **group** gives several people access at once. Administrators create groups; a
group's **managers** invite people to it, remove them and name other managers. Who
is invited is in the group at once, and the invite says which private projects and
boards that opens to them.

A person is recognised by their **verified email**: if your provider gives them
another id, or you change provider, they find their user, role and tasks again. An
email the provider does not vouch for never opens an existing account. When
upgrading a tracker that already has users, have them sign in once before you
change provider: that is when their email is recorded as verified.

## Boards

A **board** shows tasks in columns by status, from all projects or some of them,
optionally only with certain labels. You choose the columns and which statuses
each one groups. A new board is yours alone; share it with people, groups or
the whole workspace, as viewers or as editors. Sharing a board opens no private
project: each person finds only the tasks they see anyway.

Drag a card to change its status. A task that was sent to an executor takes its
status from there: its card can only ask the executor to pause it or resume it.

A board can have a **backlog**, taken from a saved search: the board's draft
tasks that the search finds wait beside the columns, and dragging one into a
column starts it. With `milestone:none`, for example, the backlog holds what is
not planned yet, and a draft given a milestone moves to the column of drafts.
Whoever sees the board sees that search too.

## Search

**Ctrl+K** searches from any page: tasks as you type, in their titles, texts,
checklists, comments, plans and reviews, and the projects and boards to go to.
A task's key opens it. Ctrl+Enter shows every result, with the places where it
was found. The box on a list or a board looks the same way inside that page.

Word forms are matched in Italian and English together, accents and case do not
count; other languages are found word by word. `"In quotes"` finds a phrase,
`-word` leaves out the tasks that have it. Nobody finds, or sees counted, what
is in a project they do not see.

Filters go among the words, or alone. The box suggests them as you write, the
menus of a list or a board write them too, and the address of the page keeps
them, to bookmark or to send.

| Filter | Takes |
| --- | --- |
| `status:blocked,paused` | one of these statuses |
| `assignee:me` | `me`, `none` or a person's name, in full or in part (`assignee:ada`) |
| `reporter:` | the same, for who created the task |
| `agent:`, `source:` | an agent, a connector, or `none` |
| `project:web` | a project's id or name |
| `label:bug`, `priority:high` | a label (or `none`), a priority |
| `milestone:"First release"` | a milestone's name, or `none` |
| `updated:last-7d`, `created:last-4w` | the last hours (`h`), days (`d`) or weeks (`w`) |

A comma means either; two filters mean both; `-status:done` leaves out. Names
with spaces go in quotes, and so does text with a colon in it (`"error:foo"`): a
filter that does not exist is reported, not ignored.

A search can be **saved** from the results page, by name. It is yours until you
share it with people, groups or everyone, as viewers or editors. It is kept as
written and runs as whoever opens it: `assignee:me` is them, and they find only
the tasks they see. If something it names is renamed, it says so until it is
corrected.

Search is Postgres's own, with nothing else to run: it needs the `unaccent`
extension, which comes with Postgres and is created by the tracker, so its
database user must own the database or be allowed to create extensions there.
The first start after the upgrade indexes what is already there: seconds for
most, about two minutes in a test with 330,000 messages.

## Milestones

A project can have **milestones**, each with a due date, and a task can belong to
one of them. They stand above the project's tasks with the percentage of tasks
done, in the colour of how close the date is: green, yellow from 14 days
before, orange from 3 days before, red when late, blue once every task is done.
Click one to see only its tasks. An archived task counts only if it was done;
a closed milestone takes no more tasks.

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

An executor belongs to who connected it. Everyone sees and uses their own: they
link it to a project that has none, start tasks on it and revoke it.
Administrators see and manage all of them: they link any executor to any
project, also to one that has an executor already. Anyone who sees a task can
pause it and comment on it, whoever the executor belongs to.

## Work on issues from YouTrack

If your issues live in YouTrack, a connector brings them in as **external
tasks**, so that your agents can work on them. It only reads: nothing is
written to YouTrack.

1. Set `SECRETS_KEY` (see above) and restart the tracker.
2. In YouTrack, create a permanent token (profile → Account Security) for an
   account that sees only what you want here.
3. In the tracker an administrator opens **Administration → Connectors → New connector**: name,
   address, token, a search in YouTrack's syntax (`project: PAY #Unresolved`) and
   the project the tasks go to. **Test** says how many issues it finds.

Every five minutes title, text and comments follow YouTrack, and are changed
there. Status, priority, labels, assignee, agent and links are yours; the
issue's state is shown next to its code, for information. When the issue is
closed the task becomes done (an executor working on it is asked to stop); if it
is reopened, who follows the task is told and decides. The issues imported are
followed even when the search no longer finds them.

What is written in YouTrack never reaches an agent by itself. An agent gets the
text you see when you activate the task; if it changes later, you choose to send
the new one. A comment from YouTrack reaches it only if you quote it. **Notes for
the agent** are your own instructions on an external task. Comments restricted
to a group in YouTrack are not imported.

## Inbox

The portal opens on your **Inbox**: the blocked tasks you follow, until someone
unblocks them, and what is new since you last looked. You follow the tasks
assigned to you and the ones you created; a mention (`@Name`) or a quote of
your message reaches you on any task. A task has an **assignee**, the person
who follows it, and an **agent**, which does the work on the executor.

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
`task_link`, `task_unlink`, `milestone_list`, `milestone_create`,
`milestone_update`, `milestone_delete`, `people_list`, `inbox_list`, `inbox_mark_read`,
`agent_list`, `agent_create`, `agent_update`, `agent_delete`,
`executor_list`. Tokens, for executors and for people, are created in the web
interface only.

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

Layout: `apps/server` (Hono, Drizzle, Postgres), `apps/web` (React, Vite).
See [CLAUDE.md](CLAUDE.md) for the architecture and the rules the code follows.

## License

[MIT](LICENSE)
