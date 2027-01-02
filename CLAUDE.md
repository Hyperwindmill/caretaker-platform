# CLAUDE.md

Guidance for agents working in this repository. Keep it short and current: it
describes how the code works now, not its history.

## What this is

A self-hosted team tracker. It is the **remote orchestrator** of caretaker's
orchestration protocol v1: executors (caretaker instances, the caretaker-tasks
board) poll it over outbound HTTPS and do the work with their own keys.

Two rules shape everything:

- **The tracker never executes and never calls an LLM.** No code runs user
  commands, clones repositories or talks to a model provider.
- **Every connection starts at the executor.** The tracker never opens a
  connection to an executor, a machine or a repository. The one thing it calls
  is another tracker, read-only, through a connector an administrator set up.

## Layout

pnpm workspace, Node 26, TypeScript, ESM.

- `apps/server` — Hono API + static host for the web build.
  - `src/protocol/` — re-exports `@hyperwindmill/caretaker-protocol` (owned
    and published by caretaker-cli, pinned to an exact version) and adds only
    the tracker's own bits. Import protocol types, statuses and rules from
    here, never from the package directly and never redeclared. After a
    version bump, `src/protocol/protocol.test.ts` says which enum migration
    is missing.
  - `src/db/schema.ts` — Drizzle schema. `drizzle/` holds the SQL migrations
    (`pnpm -F @caretaker-platform/server db:generate` after a schema change;
    hand-written SQL goes in a `--custom` migration).
  - `src/services/` — data operations, one file per area. Services take a
    `Db` and never touch HTTP.
  - `src/app.ts` — routes. `src/auth/` — OIDC and secrets.
  - `src/services/orchestrator.ts` — protocol v1 at `/orchestrator/v1`
    (`health`, `register`, `poll`; Bearer executor token). Every request to
    an executor is an `envelopes` row (queued → offered → done), offered on
    each poll until its result arrives (at-least-once; results are applied
    once, by envelope id). The tracker only ever asks for documented routes
    (`isDocumentedRoute`): it creates tasks, changes their status, forwards
    comments and edits, and reads back projects, tasks and messages
    (`sync-*` envelopes, scheduled by the poll itself). Mirrored messages are
    deduplicated by the executor's message id; a forwarded comment is linked
    to its copy instead of being stored twice. A project links several
    executors (`project_executors`, each with its project id there) and has
    a default; a task picks one at activation and keeps it
    (`tasks.executorId` + `executorProjectId`): v1 tasks live in that
    executor's store.
  - `src/connectors/` — other trackers, read-only. `types.ts` is what a kind of
    connector gives (preview, search, look, read), whatever the tracker;
    `youtrack.ts` is the only kind. `http.ts` is their only way out: https to
    public addresses, checked on the address the socket connects to, no
    redirects, time and size limits; private hosts only from
    `CONNECTOR_PRIVATE_HOSTS`. `services/connectors.ts` configures them,
    `services/connector_sync.ts` reads them (`startConnectorSync` in
    `index.ts`; a lease on the row keeps it to one round at a time). No
    transaction stays open during a call: their routes are the only ones not
    wrapped in one.
  - `src/mcp/server.ts` — the MCP server at `/mcp`: Streamable HTTP,
    stateless (one server per request), JSON responses, `Bearer ctp_…`
    personal token (`services/tokens.ts`). Each tool call runs in its own
    `inWorkspace` transaction as the token's owner, with client
    `mcp:<token name>`. Tools call the same services as the web routes
    (`services/task_actions.ts` holds what both do to a task, forwarding to
    the executor included); a `ServiceError` becomes a tool error. Agents are
    configured only here.
- `apps/web` — React 19 + Vite, React Router, TanStack Query, plain CSS with
  tokens in `src/styles.css` (dark, cyan accent: caretaker's look grown into a
  portal; `data-theme` picks light or dark, `theme.ts`). Colours come from the
  tokens, so that both themes get them. No component library. Task text and comments are written in
  `components/MarkdownEditor.tsx` (Tiptap with `@tiptap/markdown`, loaded
  lazily): markdown stays the stored format. `/tasks/new` creates a task with
  the task page's layout.
- `docker-compose.supabase.yml`, `deploy/supabase/` — an optional reference:
  Supabase's Postgres and Auth instead of plain Postgres and Keycloak, with our
  own sign-in page. The server knows nothing of it: OIDC stays generic.
  Migrations must also run there, as a role that is no superuser; its
  `supautils` extension crashes on `GRANT … TO CURRENT_USER`.
- `plugin`, `.claude-plugin/marketplace.json` — the plugin for Claude Code and
  caretaker: two settings and the address of `/mcp`, no code. Its `.mcp.json`
  stays in `plugin/`: at the root, Claude Code would load it for whoever works
  on this repository. People get a change only when `version` in `plugin.json`
  goes up. Check it with `claude plugin validate ./plugin`.
- `website` — the public site and guide (VitePress), deployed to GitHub Pages
  by `.github/workflows/pages.yml` on every push to `main` that touches it. A
  feature that changes what people see updates its page there: the README only
  introduces, runs and develops the project. Its
  screenshots are the real portal on invented data
  (`pnpm -F website screenshots`, see `website/scripts/README.md`): never real
  names or machines. Changesets ignore it: a pull request that touches only
  the site adds an empty one (`pnpm changeset --empty`).

## Rules

- **Workspace isolation is enforced by Postgres.** Every table holding team
  data has `workspace_id` and a row-level security policy
  (`drizzle/0001_row_level_security.sql`). Requests on behalf of a person run
  through `inWorkspace()`: one transaction as role `caretaker_app` with
  `app.workspace_id` and `app.user_id` set (`userId: null` is the tracker
  itself, for polls). A new team table needs `workspace_id`, a grant to
  `caretaker_app` and a policy in a new migration, plus a case in
  `src/db/rls.test.ts`. Only sign-in, session lookup and the executor
  token lookup run outside `inWorkspace`, as the owner role; a poll then runs
  inside the executor's workspace.
- **Project visibility is enforced there too** (`drizzle/0012`). A project is
  open to the workspace (default) or `private`: seen by administrators and by
  the people and groups in `project_access`. A table that hangs from a project
  or a task gets a policy that looks at its parent, as `tasks` and
  `task_messages` do. What is hidden answers 404. Assignees and mentions come
  from `listPeople(…, projectId)`. What must look past visibility (the
  dependency loop check) is a `SECURITY DEFINER` function that says no names.
- **Roles are the tracker's own** (`members.role`), never read from a claim of
  the identity provider: `admin` manages people, creates groups and sees every
  project, `member` is everyone else (`viewer` is in the enum, not enforced
  and not offered). The workspace always keeps an active administrator. A
  project's `manager`s (its creator, and who they name) edit it and decide who sees it.
  People are deactivated, never deleted. People, groups and access are changed
  in the web interface only, not through MCP. The sidebar's Administration
  section holds what only administrators do (Users, Groups, Connectors);
  everyone else finds Groups under Workspace, since a group's managers need it.
- **People are invited to groups** (`services/groups.ts`, `drizzle/0024`): no
  acceptance, they are in at once. A group's `manager`s, like administrators,
  invite, remove and change roles there; only administrators create, rename and
  delete groups. `inviteToGroup` is the only way in and returns who was
  invited: notices start there. The database refuses other writes
  (`can_manage_group`).
- **Lists of people and groups can be long**: they are searched and paged by the
  server (`services/paging.ts`), and picked with `components/Picker.tsx`
  (`PersonMenu.tsx` where a menu fits), not a `<select>`. Emails are
  read and searched by administrators only.
- **An executor belongs to who connected it** (`executors.createdByUserId`,
  `drizzle/0026`): they and the administrators manage it
  (`can_manage_executor`, `managesExecutor` in `services/executors.ts`), and
  only those are in `listExecutors`. The others get its name from the
  projects and tasks they see, and nothing else. Who is no administrator links
  their own to a project that has none, changes or removes only their own, and
  starts or resumes tasks only there; pausing and commenting take no more than
  seeing the task.
- **Ownership in protocol v1.** The tracker owns title, objective, priority,
  labels, assignment. The executor owns status, checklist, branch and cycle
  messages; the tracker only mirrors them. Do not make those editable in the
  API. The one exception: while a task has not been sent to an executor
  (`executorId` null), a person sets its status by hand
  (`setTaskStatus`, `PUT /api/tasks/:key/status`, MCP `task_set_status`) and its checklist (`setTaskChecklist`, `PUT /api/tasks/:key/checklist`, MCP `task_set_checklist`); the checklist goes to the executor in the create request.
- **External tasks** (`task_sources`, one per issue and connector). Title,
  objective and comments come from the other tracker and are read-only while
  the connector exists; the rest is ours, `agentNotes` included. Issues are
  followed by id, not through the search. Closing the issue finishes the task,
  once, at the transition (`finishTask`); reopening changes nothing by itself.
  **External text never reaches an executor without a person**: at activation,
  with `sendNewText` (web only) or by quoting it. `task_sources.sent` is what
  the executor has: anything forwarded starts from there.
- **Search is Postgres full text** (`drizzle/0020_search.sql`,
  `services/text_query.ts`, `services/search.ts`). `tasks.search` and
  `task_messages.search` are generated columns, deliberately not in
  `schema.ts` so no query carries them: a new field to search goes into their
  expression in a new migration. Row-level security keeps Postgres from using
  a text index, so `search_hits` (`SECURITY DEFINER`) returns ids only,
  hidden projects included: always read those tasks through their policies
  before counting, ordering or quoting. The same `q` filters lists, boards and
  MCP (`taskConditions`); each word may be in a different place of the task.
  An indexed message type must be one of `0000_init.sql`'s: an enum value
  added later cannot be used in the migration run that adds it.
- **Filters are part of the search text** (`status:blocked -label:bug`):
  `text_query.ts` splits them from the words, `services/filters.ts` turns each
  into a condition, so every `q` takes them. An unknown filter or name is an
  error that reads the same for what is hidden. In the web `q` lives in the
  address (`useAddressSearch`) and is the only state: menus rewrite it with
  `withFilter`. A new filter goes in both `FILTERS` (server and
  `apps/web/src/search.ts`).
- **A saved search is only its text** (`saved_searches`,
  `services/saved_searches.ts`, `drizzle/0022`), run as whoever opens it. It is
  shared like a board (`saved_search_access`) and has no snapshot of ids or
  results. A board's backlog (`boards.backlogSearchId`) is its **draft** tasks
  that the search finds, kept off the columns; a task begun is always in its
  column. Who sees the board sees that search, by policy, so a private one is
  linked only by its editors. A search that stopped working (a name changed)
  empties the backlog and says so, never breaks the board.
- **A board is a view of tasks, never a way to them** (`boards`,
  `services/boards.ts`, `drizzle/0017`). Its columns group the fixed
  statuses, each in one column at most, and a dropped card takes the column's
  first. It is private to its creator until shared with people, groups
  (`board_access`: `viewer` or `editor`) or the workspace; administrators see
  them all. Its cards come from `tasks` under the viewer's own visibility, so
  sharing opens no private project. Moving a card is the task's own change
  and follows the rule above: `apps/web/src/board.ts` says what a drop does
  (status by hand, or pause and resume on an executor) or why it cannot.
- **Task links are the tracker's own** (`task_links`, `services/links.ts`):
  `depends_on` and `relates_to`, at most one link per pair, no dependency
  loops. They are information only: they never gate or trigger an activation
  and are not sent to executors.
- **Milestones belong to a project** (`milestones`, `services/milestones.ts`)
  and a task to at most one (`tasks.milestoneId`, same project, checked by
  the service). The due date is a calendar day, not an instant. Progress is
  counted from the tasks at each read, never stored. The web turns the date into a colour in
  the reader's time zone (`milestoneState` in `format.ts`). Executors don't
  see them; whoever sees the project manages them.
- **The inbox is per person** (`inbox_items`, `services/notify.ts` writes,
  `services/inbox.ts` reads). Each entry points at a timeline message, one per
  person and message, with the closest reason (quote, mention, then the rest).
  Followers are the assignee (a person) and the reporter; the agent is
  `assigneeAgentId`, shown as "Agent". Nobody is told what they did
  themselves, except when an agent with their token mentions them. Blocked
  tasks are not entries: they are read from `tasks`, so they stay until
  unblocked.
- **Messages are addressed by number** (`n`, `#m-<n>` on the task page). A
  comment can quote one (`quotedMessageId`) and mention people as plain text,
  `@Full Name`; who was found is kept in `meta.mentions`. An executor gets the
  quote written out as a markdown quote.
- **Every change leaves a trace.** Task edits write a `system` timeline
  message with before/after. Configuration changes (projects, executors,
  agents, later MCP admin tools) write `audit_log` with the client
  (`web`, `mcp:<name>`).
- **Every row says who and when** (`stamps()` in `schema.ts`,
  `drizzle/0028`): created and last updated, by whom (`…ByUserId`) and what
  (`…ByKind`: a person, an executor, another tracker, the tracker). Triggers
  write them from the scope of `inWorkspace`, services never do. A new table
  takes `stamps()` and the two triggers, or its reason not to in
  `src/db/stamps.test.ts`. A column the tracker keeps for itself (last poll,
  next number) goes in the arguments of the table's `stamp_updated`, or
  writing it counts as a change. An agent with a person's token is that
  person; the timeline and `audit_log` have the client.
- **Secrets are stored hashed.** Session cookies, personal tokens and
  executor tokens: SHA-256 only, shown once. No token can mint a token:
  executor and personal tokens are created only from the web UI. What must be
  read again (connector tokens) is encrypted instead (`auth/secret_box.ts`, key
  in `SECRETS_KEY`), in a table that `caretaker_app` can write but not read;
  it goes in no answer, log or audit entry.
- **Authentication is generic OIDC** (`openid-client`, code + PKCE). No
  provider-specific code. The verified email (any case) is the key that ties
  a person to their user when issuer or subject change; issuer + subject finds
  them when the email changes (`provisionUser`). An unverified email never
  links: `OIDC_TRUST_EMAIL` covers providers that send no `email_verified`.
  The first person to sign in administers the workspace.
- **Local access** (`LOCAL_ACCESS_SECRET`; `auth/local.ts`, `services/local.ts`)
  takes the place of OIDC, never beside it: one person, on a tracker that
  caretaker starts on their computer. A single-use ticket opens the session.
  At startup the tracker makes the owner, and the personal and executor token
  given in the environment: the one exception to tokens made in the web UI.
  Only local `Host`s are answered. `poll` gives each of that executor's
  projects one here, once (`executors.importedProjects`). Outside this mode
  its routes are 404. The container must run read-only, writing only in `/tmp`.
  `plugin/.caretaker-plugin/extensions.json` is how caretaker starts it: a
  change to these variables, the routes or the `Dockerfile` goes there too.
- **Custom fields** (`custom_fields`, `task_custom_values`) add to the primary
  task fields and never replace them. Not exposed yet.

- **Every pull request adds a changeset** (`pnpm changeset`; CI checks it).
  Server and web are one fixed group with one version. Bump `minor` for a
  feature, `patch` for a fix, `major` for a breaking change to the API, the
  database or the deployment. Release: `pnpm version-packages`, commit,
  tag `v<version>`.

## Commands

```bash
pnpm install
pnpm dev             # Postgres + Keycloak (docker-compose.dev.yml), server + web with hot reload
pnpm test            # node:test via tsx; server tests on PGlite, no database needed
pnpm typecheck
pnpm build
pnpm -F website docs:dev   # the site
docker compose --profile keycloak up -d --build   # full stack with a dev Keycloak (dev/dev)
```

Tests sit next to the code as `*.test.ts`. Server tests use `createTestDb()`
(`src/test/db.ts`, PGlite with all migrations) and `createFakeOidc()` for
sign-in.
