import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { inWorkspace, type Db } from './db/client.js';
import {
  closeSession,
  openSession,
  principalForSession,
  provisionUser,
  UnverifiedEmailError,
  SESSION_TTL_MS,
  type Principal,
} from './services/auth.js';
import { isLocalHost, LOCAL_CSP, type Tickets } from './auth/local.js';
import type { LoginChecks, OidcProvider } from './auth/oidc.js';
import { ServiceError } from './services/errors.js';
import { createExecutor, listExecutors, revokeExecutor } from './services/executors.js';
import { listAgents } from './services/agents.js';
import {
  createProject,
  getProject,
  getProjectView,
  listProjects,
  toProjectViews,
  updateProject,
  type Actor,
} from './services/projects.js';
import { createTask, getTask, listMessages, listTasks, parseStatuses, PRIORITIES, setTaskStatus, type TaskView } from './services/tasks.js';
import { searchTasks, whyListed } from './services/search.js';
import {
  createSavedSearch,
  deleteSavedSearch,
  getSavedSearch,
  getSavedSearchAccess,
  listSavedSearches,
  setSavedSearchVisibility,
  shareSavedSearch,
  unshareSavedSearch,
  updateSavedSearch,
} from './services/saved_searches.js';
import { filterValues } from './services/filters.js';
import { countInbox, getInbox, markRead, setItemRead } from './services/inbox.js';
import { findPeople, listPeople } from './services/people.js';
import { listMembers, MEMBER_ROLES, updateMember } from './services/members.js';
import {
  createGroup,
  deleteGroup,
  getGroup,
  groupAccess,
  inviteToGroup,
  listGroupMembers,
  listGroups,
  removeFromGroup,
  setGroupRole,
  updateGroup,
} from './services/groups.js';
import { getProjectAccess, grantAccess, revokeAccess, setProjectVisibility, type AccessKind } from './services/access.js';
import { commentOnTask, editTask, sendNewText } from './services/task_actions.js';
import {
  CONNECTOR_TYPES,
  createConnector,
  deleteConnector,
  getConnector,
  listConnectors,
  previewConnector,
  requireBox,
  updateConnector,
  type ConnectorRuntime,
} from './services/connectors.js';
import { syncConnector } from './services/connector_sync.js';
import {
  createBoard,
  deleteBoard,
  getBoard,
  getBoardAccess,
  getBoardCards,
  listBoards,
  setBoardVisibility,
  shareBoard,
  unshareBoard,
  updateBoard,
} from './services/boards.js';
import { createMilestone, deleteMilestone, listMilestones, updateMilestone } from './services/milestones.js';
import { setTaskChecklist } from './services/checklist.js';
import { linkTasks, listTaskLinks, TASK_RELATIONS, unlinkTasks } from './services/links.js';
import {
  activateTask,
  executorForToken,
  linkExecutor,
  setDefaultExecutor,
  unlinkExecutor,
  ORCHESTRATOR_NAME,
  pauseTask,
  poll,
  register,
} from './services/orchestrator.js';
import { CHECKLIST_STATUS_VALUES, PROTOCOL_VERSION, TASK_STATUS_VALUES } from './protocol/index.js';
import { createPersonalToken, listPersonalTokens, revokePersonalToken } from './services/tokens.js';
import { handleMcp } from './mcp/server.js';
import type { LocalOwner } from './services/local.js';

export const SESSION_COOKIE = 'ct_session';
const LOGIN_COOKIE = 'ct_login';

export interface AppOptions {
  db: Db;
  publicUrl: string;
  secureCookies?: boolean;
  /** Built web app to serve at `/` (SPA fallback to index.html). */
  webDir?: string;
  /** Left out with `local`, which takes its place. */
  oidc?: OidcProvider;
  /** The tracker of one person on their own computer: see auth/local.ts. */
  local?: LocalOwner & { tickets: Tickets };
  allowedEmails?: string[];
  /** Left out, connectors are off. */
  connectors?: ConnectorRuntime;
}

/** Only same-site paths may be a post-login destination. */
export function safeReturnTo(value: string | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}

/** `db` in a handler is the request's workspace-confined transaction. */
type Env = { Variables: { principal: Principal; db: Db } };

const projectCreate = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  repositoryUrl: z.string().nullish(),
  defaultBranch: z.string().nullish(),
  visibility: z.enum(['workspace', 'private']).optional(),
});
const projectPatch = projectCreate.omit({ slug: true, visibility: true }).partial().extend({ archived: z.boolean().optional() });
const taskCreate = z.object({
  title: z.string(),
  objective: z.string().optional(),
  priority: z.enum(PRIORITIES).optional(),
  labels: z.array(z.string()).optional(),
  assigneeAgentId: z.string().uuid().nullish(),
  assigneeUserId: z.string().uuid().nullish(),
  milestoneId: z.string().uuid().nullish(),
});
const boardColumn = z.object({ name: z.string(), statuses: z.array(z.enum(TASK_STATUS_VALUES)) });
const boardCreate = z.object({
  name: z.string(),
  columns: z.array(boardColumn).optional(),
  projects: z.array(z.string()).nullish(),
  labels: z.array(z.string()).optional(),
  backlogSearchId: z.string().uuid().nullish(),
  visibility: z.enum(['workspace', 'private']).optional(),
});
const boardPatch = boardCreate.omit({ visibility: true }).partial();
const savedSearchCreate = z.object({
  name: z.string(),
  query: z.string(),
  sort: z.enum(['relevance', 'updated']).optional(),
  includeArchived: z.boolean().optional(),
});
const taskPatch = taskCreate.partial().extend({ archived: z.boolean().optional(), agentNotes: z.string().optional() });

const milestoneCreate = z.object({ name: z.string(), dueDate: z.iso.date(), description: z.string().nullish() });
const milestonePatch = milestoneCreate.partial().extend({ closed: z.boolean().optional() });

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: 'Body must be JSON' });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new HTTPException(400, { message: z.prettifyError(parsed.error) });
  }
  return parsed.data;
}

/** The query string, checked. A parameter left empty is as if it were not there. */
function query<T>(c: Context, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(c.req.query()).filter(([, v]) => v !== '')));
  if (!parsed.success) throw new HTTPException(400, { message: z.prettifyError(parsed.error) });
  return parsed.data;
}

/** Like `body`, for a route whose body may be left out: then it is `{}`. */
async function optionalBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const text = (await c.req.text()).trim();
  let raw: unknown = {};
  if (text) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new HTTPException(400, { message: 'Body must be JSON' });
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new HTTPException(400, { message: z.prettifyError(parsed.error) });
  return parsed.data;
}

function uuidParam(value: string): string {
  if (!z.uuid().safeParse(value).success) throw new HTTPException(404, { message: 'Not found' });
  return value;
}

function intParam(value: string | undefined, name: string): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new HTTPException(400, { message: `${name} must be a non-negative integer` });
  return n;
}

export function createApp(opts: AppOptions) {
  const { db, oidc, local } = opts;
  if (!oidc === !local) throw new Error('Either oidc or local, and not both');
  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof ServiceError) return c.json({ error: err.message }, err.status);
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'Internal error' }, 500);
  });

  const actor = (c: Context<Env>): Actor => ({ principal: c.get('principal'), client: 'web' });

  if (local) {
    app.use('*', async (c, next) => {
      const host = c.req.header('host');
      if (!isLocalHost(host)) return c.json({ error: 'This tracker answers only on localhost' }, 403);
      // The cookie also comes with requests from pages on other ports of this computer, a page
      // that another program shows: they may not write.
      const origin = c.req.header('origin');
      if (origin && !['GET', 'HEAD'].includes(c.req.method) && c.req.path.startsWith('/api/') && origin !== `http://${host}` && origin !== `https://${host}`) {
        return c.json({ error: 'Requests from another page are refused' }, 403);
      }
      await next();
      c.res.headers.set('Content-Security-Policy', LOCAL_CSP);
    });
  }

  const startSession = async (c: Context, userId: string, idToken?: string) => {
    setCookie(c, SESSION_COOKIE, await openSession(db, userId, idToken), {
      httpOnly: true,
      sameSite: 'Lax',
      secure: opts.secureCookies ?? false,
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
  };

  // --- Public ---------------------------------------------------------------

  app.get('/api/health', (c) => c.json({ ok: true, protocol: PROTOCOL_VERSION }));

  // What the sign-in page offers: a provider to go to, or nothing but caretaker itself.
  app.get('/api/auth/method', (c) => c.json({ method: local ? 'local' : 'oidc' }));

  if (local) {
    // Caretaker asks for a ticket with its secret, then sends the browser in with it.
    app.post('/api/local/ticket', (c) => {
      const ticket = local.tickets.issue(c.req.header('authorization'));
      if (!ticket) return c.json({ error: 'The local access secret is required' }, 401, { 'WWW-Authenticate': 'Bearer' });
      return c.json({ ticket }, 200, { 'Cache-Control': 'no-store' });
    });
    app.get('/api/local/enter', async (c) => {
      c.header('Cache-Control', 'no-store');
      if (!local.tickets.redeem(c.req.query('ticket') ?? '')) return c.redirect('/login?error=ticket', 302);
      await startSession(c, local.userId);
      // The web app keeps the theme for as long as this tab or frame lives (apps/web/src/theme.ts).
      const theme = c.req.query('theme');
      return c.redirect(theme === 'light' || theme === 'dark' ? `/?theme=${theme}` : '/', 302);
    });
  }
  const notHere = (c: Context) => c.json({ error: 'Not found' }, 404);
  app.all('/api/local/*', notHere);
  if (!oidc) for (const path of ['/api/auth/login', '/api/auth/callback']) app.all(path, notHere);

  // Sign-in: redirect to the OpenID Provider, then back to /api/auth/callback.
  // The PKCE verifier, state and nonce wait in a short-lived HttpOnly cookie.
  app.get('/api/auth/login', async (c) => {
    const { url, checks } = await oidc!.startLogin();
    const pending = { ...checks, returnTo: safeReturnTo(c.req.query('returnTo')) };
    setCookie(c, LOGIN_COOKIE, Buffer.from(JSON.stringify(pending)).toString('base64url'), {
      httpOnly: true,
      sameSite: 'Lax',
      secure: opts.secureCookies ?? false,
      path: '/api/auth',
      maxAge: 600,
    });
    return c.redirect(url, 302);
  });

  app.get('/api/auth/callback', async (c) => {
    const raw = getCookie(c, LOGIN_COOKIE);
    deleteCookie(c, LOGIN_COOKIE, { path: '/api/auth' });
    let pending: (LoginChecks & { returnTo: string }) | null = null;
    try {
      pending = raw ? JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) : null;
    } catch {
      pending = null;
    }
    if (!pending?.state || !pending.codeVerifier || !pending.nonce) {
      return c.redirect('/login?error=expired', 302);
    }
    // The provider redirected to the public URL: rebuild it from there, not
    // from the Host header a proxy may have rewritten.
    const reqUrl = new URL(c.req.url);
    const callbackUrl = new URL(`${opts.publicUrl}/api/auth/callback${reqUrl.search}`);
    let result;
    try {
      result = await oidc!.finishLogin(callbackUrl, pending);
    } catch (err) {
      console.warn('OIDC callback failed:', err instanceof Error ? err.message : err);
      return c.redirect('/login?error=failed', 302);
    }
    let userId: string;
    try {
      userId = await provisionUser(db, result.claims, opts.allowedEmails ?? []);
    } catch (err) {
      if (err instanceof UnverifiedEmailError) return c.redirect('/login?error=email', 302);
      if (err instanceof ServiceError && err.status === 403) return c.redirect('/login?error=denied', 302);
      throw err;
    }
    await startSession(c, userId, result.idToken);
    return c.redirect(safeReturnTo(pending.returnTo), 302);
  });

  // Ends the tracker session and answers where to send the browser to end
  // the provider's session too (null when it has no end_session_endpoint).
  app.post('/api/auth/logout', async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const idToken = token ? await closeSession(db, token) : null;
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    let logoutUrl: string | null = null;
    try {
      logoutUrl = (await oidc?.logoutUrl(idToken)) ?? null;
    } catch {
      logoutUrl = null;
    }
    return c.json({ ok: true, logoutUrl });
  });

  // --- Session-authenticated API --------------------------------------------

  const signedIn = async (c: Context<Env>) => {
    const token = getCookie(c, SESSION_COOKIE);
    const principal = token ? await principalForSession(db, token) : null;
    if (principal) c.set('principal', principal);
    return !!principal;
  };

  // Connectors call another server, so these requests have no transaction
  // around them: the services open their own, also through inWorkspace.
  const connectors = new Hono<Env>();
  const runtime: ConnectorRuntime = opts.connectors ?? {
    box: null,
    http: () => Promise.reject(new Error('Connectors are off')),
  };
  const connectorInput = z.object({
    type: z.enum(CONNECTOR_TYPES),
    name: z.string(),
    projectSlug: z.string(),
    baseUrl: z.string(),
    query: z.string(),
    token: z.string(),
  });
  /** Starts a round and does not wait for it: the page asks how it is going. */
  const startSync = (id: string) =>
    void syncConnector(db, runtime, id, { all: true }).catch((err) => console.error(`Connector ${id}:`, err));
  connectors.use('*', async (c, next) => ((await signedIn(c)) ? next() : c.json({ error: 'Not signed in' }, 401)));
  connectors.get('/', async (c) =>
    c.json({
      enabled: !!runtime.box,
      connectors: await inWorkspace(db, c.get('principal'), (tx) => listConnectors(tx, c.get('principal'))),
    }),
  );
  connectors.post('/', async (c) => {
    const connector = await createConnector(db, runtime, actor(c), await body(c, connectorInput));
    startSync(connector.id);
    return c.json({ connector }, 201);
  });
  connectors.post('/preview', async (c) => {
    const input = await body(
      c,
      connectorInput
        .pick({ type: true, baseUrl: true, query: true })
        .extend({ token: z.string().optional(), connectorId: z.string().uuid().optional() }),
    );
    return c.json({ preview: await previewConnector(db, runtime, actor(c), input) });
  });
  connectors.get('/:id', async (c) => {
    const id = uuidParam(c.req.param('id'));
    return c.json({ connector: await inWorkspace(db, c.get('principal'), (tx) => getConnector(tx, actor(c), id)) });
  });
  connectors.patch('/:id', async (c) => {
    const patch = await body(c, connectorInput.omit({ type: true, projectSlug: true }).partial());
    const connector = await updateConnector(db, runtime, actor(c), uuidParam(c.req.param('id')), patch);
    startSync(connector.id);
    return c.json({ connector });
  });
  connectors.post('/:id/sync', async (c) => {
    requireBox(runtime);
    const id = uuidParam(c.req.param('id'));
    await inWorkspace(db, c.get('principal'), (tx) => getConnector(tx, actor(c), id));
    startSync(id);
    return c.json({ ok: true }, 202);
  });
  connectors.delete('/:id', async (c) => {
    const id = uuidParam(c.req.param('id'));
    await inWorkspace(db, c.get('principal'), (tx) => deleteConnector(tx, actor(c), id));
    return c.json({ ok: true });
  });
  app.route('/api/connectors', connectors);

  // Every API request on behalf of a person runs in one transaction confined
  // to what they see in their workspace by row-level security (see inWorkspace). The session
  // lookup itself happens before, as the owner role.
  const requireSession: MiddlewareHandler<Env> = async (c, next) => {
    if (!(await signedIn(c))) return c.json({ error: 'Not signed in' }, 401);
    await inWorkspace(db, c.get('principal'), async (tx) => {
      c.set('db', tx as unknown as Db);
      await next();
      // A handler that failed has already been answered by onError: roll back.
      if (c.error) throw c.error;
    });
  };

  const api = new Hono<Env>();
  api.use('*', requireSession);

  api.get('/auth/me', (c) => c.json({ user: c.get('principal'), publicUrl: opts.publicUrl }));

  api.get('/projects', async (c) => {
    const all = c.req.query('archived') === 'true';
    return c.json({ projects: await listProjects(c.get('db'), c.get('principal').workspaceId, all) });
  });
  api.post('/projects', async (c) => {
    const project = await createProject(c.get('db'), actor(c), await body(c, projectCreate));
    return c.json({ project: (await toProjectViews(c.get('db'), [project]))[0] }, 201);
  });
  // The executors a project's tasks can go to; one of them is the default.
  api.put('/projects/:slug/executors/:executorId', async (c) => {
    const link = await body(c, z.object({ executorProjectId: z.string(), default: z.boolean().optional() }));
    const project = await linkExecutor(c.get('db'), actor(c), c.req.param('slug'), {
      executorId: uuidParam(c.req.param('executorId')),
      executorProjectId: link.executorProjectId,
      makeDefault: link.default,
    });
    return c.json({ project });
  });
  api.delete('/projects/:slug/executors/:executorId', async (c) =>
    c.json({
      project: await unlinkExecutor(c.get('db'), actor(c), c.req.param('slug'), uuidParam(c.req.param('executorId'))),
    }),
  );
  api.put('/projects/:slug/default-executor', async (c) => {
    const { executorId } = await body(c, z.object({ executorId: z.string().uuid().nullable() }));
    return c.json({ project: await setDefaultExecutor(c.get('db'), actor(c), c.req.param('slug'), executorId) });
  });
  api.get('/projects/:slug', async (c) =>
    c.json({ project: await getProjectView(c.get('db'), c.get('principal').workspaceId, c.req.param('slug')) }),
  );
  api.patch('/projects/:slug', async (c) => {
    await updateProject(c.get('db'), actor(c), c.req.param('slug'), await body(c, projectPatch));
    return c.json({ project: await getProjectView(c.get('db'), c.get('principal').workspaceId, c.req.param('slug')) });
  });

  // Who sees the project: people and groups, each a member or a manager.
  const accessKind = (c: Context<Env>): AccessKind => {
    const kind = c.req.param('kind');
    if (kind !== 'user' && kind !== 'group') throw new HTTPException(404, { message: 'Not found' });
    return kind;
  };
  api.get('/projects/:slug/access', async (c) =>
    c.json({ access: await getProjectAccess(c.get('db'), c.get('principal'), c.req.param('slug')) }),
  );
  api.put('/projects/:slug/visibility', async (c) => {
    const { visibility } = await body(c, z.object({ visibility: z.enum(['workspace', 'private']) }));
    return c.json({ access: await setProjectVisibility(c.get('db'), actor(c), c.req.param('slug'), visibility) });
  });
  api.put('/projects/:slug/access/:kind/:id', async (c) => {
    const { role } = await body(c, z.object({ role: z.enum(['member', 'manager']) }));
    const id = uuidParam(c.req.param('id'));
    return c.json({ access: await grantAccess(c.get('db'), actor(c), c.req.param('slug'), accessKind(c), id, role) });
  });
  api.delete('/projects/:slug/access/:kind/:id', async (c) => {
    const id = uuidParam(c.req.param('id'));
    return c.json({ access: await revokeAccess(c.get('db'), actor(c), c.req.param('slug'), accessKind(c), id) });
  });

  // Kanban boards: views of the tasks by status, shared like projects but on their own.
  const boardId = (c: Context<Env>) => uuidParam(c.req.param('id') ?? '');
  api.get('/boards', async (c) => c.json({ boards: await listBoards(c.get('db'), c.get('principal')) }));
  api.post('/boards', async (c) =>
    c.json({ board: await createBoard(c.get('db'), actor(c), await body(c, boardCreate)) }, 201),
  );
  api.get('/boards/:id', async (c) => c.json({ board: await getBoard(c.get('db'), c.get('principal'), boardId(c)) }));
  api.patch('/boards/:id', async (c) =>
    c.json({ board: await updateBoard(c.get('db'), actor(c), boardId(c), await body(c, boardPatch)) }),
  );
  api.delete('/boards/:id', async (c) => {
    await deleteBoard(c.get('db'), actor(c), boardId(c));
    return c.json({ ok: true });
  });
  api.get('/boards/:id/cards', async (c) => {
    const { q, assigneeUserId } = taskQuery(c);
    const cards = await getBoardCards(c.get('db'), c.get('principal'), boardId(c), { q, assigneeUserId });
    const lanes = [...cards.columns, ...(cards.backlog ? [cards.backlog] : [])];
    const tasks = new Map((await withFound(c, lanes.flatMap((l) => l.tasks))).map((t) => [t.id, t]));
    const shown = <T extends { tasks: TaskView[] }>(lane: T) => ({ ...lane, tasks: lane.tasks.map((t) => tasks.get(t.id)) });
    return c.json({ ...cards, backlog: cards.backlog && shown(cards.backlog), columns: cards.columns.map(shown) });
  });
  api.get('/boards/:id/access', async (c) =>
    c.json({ access: await getBoardAccess(c.get('db'), c.get('principal'), boardId(c)) }),
  );
  api.put('/boards/:id/visibility', async (c) => {
    const { visibility } = await body(c, z.object({ visibility: z.enum(['workspace', 'private']) }));
    return c.json({ access: await setBoardVisibility(c.get('db'), actor(c), boardId(c), visibility) });
  });
  api.put('/boards/:id/access/:kind/:subject', async (c) => {
    const { role } = await body(c, z.object({ role: z.enum(['viewer', 'editor']) }));
    const subject = uuidParam(c.req.param('subject'));
    return c.json({ access: await shareBoard(c.get('db'), actor(c), boardId(c), accessKind(c), subject, role) });
  });
  api.delete('/boards/:id/access/:kind/:subject', async (c) => {
    const subject = uuidParam(c.req.param('subject'));
    return c.json({ access: await unshareBoard(c.get('db'), actor(c), boardId(c), accessKind(c), subject) });
  });

  // Searches kept by name, shared like boards.
  const searchId = (c: Context<Env>) => uuidParam(c.req.param('id') ?? '');
  api.get('/searches', async (c) => c.json({ searches: await listSavedSearches(c.get('db'), c.get('principal')) }));
  api.post('/searches', async (c) =>
    c.json({ search: await createSavedSearch(c.get('db'), actor(c), await body(c, savedSearchCreate)) }, 201),
  );
  api.get('/searches/:id', async (c) => c.json({ search: await getSavedSearch(c.get('db'), c.get('principal'), searchId(c)) }));
  api.patch('/searches/:id', async (c) =>
    c.json({ search: await updateSavedSearch(c.get('db'), actor(c), searchId(c), await body(c, savedSearchCreate.partial())) }),
  );
  api.delete('/searches/:id', async (c) => {
    await deleteSavedSearch(c.get('db'), actor(c), searchId(c));
    return c.json({ ok: true });
  });
  api.get('/searches/:id/access', async (c) =>
    c.json({ access: await getSavedSearchAccess(c.get('db'), c.get('principal'), searchId(c)) }),
  );
  api.put('/searches/:id/visibility', async (c) => {
    const { visibility } = await body(c, z.object({ visibility: z.enum(['workspace', 'private']) }));
    return c.json({ access: await setSavedSearchVisibility(c.get('db'), actor(c), searchId(c), visibility) });
  });
  api.put('/searches/:id/access/:kind/:subject', async (c) => {
    const { role } = await body(c, z.object({ role: z.enum(['viewer', 'editor']) }));
    const subject = uuidParam(c.req.param('subject'));
    return c.json({ access: await shareSavedSearch(c.get('db'), actor(c), searchId(c), accessKind(c), subject, role) });
  });
  api.delete('/searches/:id/access/:kind/:subject', async (c) => {
    const subject = uuidParam(c.req.param('subject'));
    return c.json({ access: await unshareSavedSearch(c.get('db'), actor(c), searchId(c), accessKind(c), subject) });
  });

  // Open milestones, or with closed=true all of them: of every project the person sees, or of one.
  const withClosed = (c: Context<Env>) => c.req.query('closed') === 'true';
  api.get('/milestones', async (c) =>
    c.json({ milestones: await listMilestones(c.get('db'), c.get('principal').workspaceId, { includeClosed: withClosed(c) }) }),
  );
  api.get('/projects/:slug/milestones', async (c) => {
    const ws = c.get('principal').workspaceId;
    const project = await getProject(c.get('db'), ws, c.req.param('slug'));
    return c.json({ milestones: await listMilestones(c.get('db'), ws, { projectId: project.id, includeClosed: withClosed(c) }) });
  });
  api.post('/projects/:slug/milestones', async (c) => {
    const milestone = await createMilestone(c.get('db'), actor(c), c.req.param('slug'), await body(c, milestoneCreate));
    return c.json({ milestone }, 201);
  });
  api.patch('/milestones/:id', async (c) => {
    const patch = await body(c, milestonePatch);
    return c.json({ milestone: await updateMilestone(c.get('db'), actor(c), uuidParam(c.req.param('id')), patch) });
  });
  api.delete('/milestones/:id', async (c) => {
    await deleteMilestone(c.get('db'), actor(c), uuidParam(c.req.param('id')));
    return c.json({ ok: true });
  });

  const taskQuery = (c: Context<Env>) => ({
    status: parseStatuses(c.req.query('status')),
    assigneeAgentId: c.req.query('agent') || undefined,
    assigneeUserId: c.req.query('user') === 'me' ? c.get('principal').userId : c.req.query('user') || undefined,
    milestoneId: c.req.query('milestone') ? uuidParam(c.req.query('milestone')!) : undefined,
    includeArchived: c.req.query('archived') === 'true',
    source: c.req.query('source') === 'none' ? 'none' : c.req.query('source') ? uuidParam(c.req.query('source')!) : undefined,
    q: c.req.query('q'),
  });

  /** With a search, each task says where it was found, unless its title does. */
  const withFound = async (c: Context<Env>, list: TaskView[]) => {
    const found = await whyListed(c.get('db'), c.get('principal').workspaceId, list.map((t) => t.id), c.req.query('q'));
    return found.size ? list.map((t) => ({ ...t, found: found.get(t.id) ?? null })) : list;
  };
  api.get('/projects/:slug/tasks', async (c) => {
    const ws = c.get('principal').workspaceId;
    await getProject(c.get('db'), ws, c.req.param('slug'));
    const list = await listTasks(c.get('db'), ws, { ...taskQuery(c), projectSlug: c.req.param('slug') });
    return c.json({ tasks: await withFound(c, list) });
  });
  api.post('/projects/:slug/tasks', async (c) => {
    const task = await createTask(c.get('db'), actor(c), c.req.param('slug'), await body(c, taskCreate));
    return c.json({ task }, 201);
  });

  // The tasks of archived projects are archived with them.
  api.get('/tasks', async (c) => {
    const query = taskQuery(c);
    const list = await listTasks(c.get('db'), c.get('principal').workspaceId, { ...query, liveProjects: !query.includeArchived });
    return c.json({ tasks: await withFound(c, list) });
  });
  // What the search box suggests after each filter.
  api.get('/search/filters', async (c) =>
    c.json({ filters: await filterValues(c.get('db'), c.get('principal').workspaceId) }),
  );
  // Everywhere the person sees, with the places where it was found.
  api.get('/search', async (c) =>
    c.json(
      await searchTasks(c.get('db'), c.get('principal').workspaceId, {
        ...taskQuery(c),
        q: c.req.query('q') ?? '',
        projectSlug: c.req.query('project') || undefined,
        sort: c.req.query('sort') === 'updated' ? 'updated' : 'relevance',
        limit: intParam(c.req.query('limit'), 'limit'),
        offset: intParam(c.req.query('offset'), 'offset'),
      }),
    ),
  );
  api.get('/tasks/:key', async (c) =>
    c.json({ task: await getTask(c.get('db'), c.get('principal').workspaceId, c.req.param('key')) }),
  );
  api.patch('/tasks/:key', async (c) =>
    c.json({ task: await editTask(c.get('db'), actor(c), c.req.param('key'), await body(c, taskPatch)) }),
  );
  api.post('/tasks/:key/activate', async (c) => {
    // Without an executor, a task not sent yet goes to the project's default.
    const opts = await optionalBody(c, z.object({ executorId: z.string().uuid().optional() }));
    return c.json({ task: await activateTask(c.get('db'), actor(c), c.req.param('key'), opts) });
  });
  api.post('/tasks/:key/send-text', async (c) =>
    c.json({ task: await sendNewText(c.get('db'), actor(c), c.req.param('key')) }),
  );
  api.post('/tasks/:key/pause', async (c) =>
    c.json({ task: await pauseTask(c.get('db'), actor(c), c.req.param('key')) }),
  );
  api.put('/tasks/:key/status', async (c) => {
    const { status } = await body(c, z.object({ status: z.enum(TASK_STATUS_VALUES) }));
    return c.json({ task: await setTaskStatus(c.get('db'), actor(c), c.req.param('key'), status) });
  });
  api.put('/tasks/:key/checklist', async (c) => {
    const { checklist } = await body(
      c,
      z.object({
        checklist: z.array(
          z.object({ id: z.string().optional(), text: z.string(), status: z.enum(CHECKLIST_STATUS_VALUES).optional() }),
        ),
      }),
    );
    return c.json({ task: await setTaskChecklist(c.get('db'), actor(c), c.req.param('key'), checklist) });
  });
  api.get('/tasks/:key/links', async (c) =>
    c.json({ links: await listTaskLinks(c.get('db'), c.get('principal').workspaceId, c.req.param('key')) }),
  );
  api.post('/tasks/:key/links', async (c) => {
    const link = await body(c, z.object({ relation: z.enum(TASK_RELATIONS), key: z.string() }));
    return c.json({ links: await linkTasks(c.get('db'), actor(c), c.req.param('key'), link.relation, link.key) }, 201);
  });
  api.delete('/tasks/:key/links/:other', async (c) =>
    c.json({ links: await unlinkTasks(c.get('db'), actor(c), c.req.param('key'), c.req.param('other')) }),
  );
  api.get('/tasks/:key/messages', async (c) => {
    const messages = await listMessages(c.get('db'), c.get('principal').workspaceId, c.req.param('key'), {
      after: intParam(c.req.query('after'), 'after'),
      limit: intParam(c.req.query('limit'), 'limit'),
    });
    return c.json({ messages });
  });
  api.post('/tasks/:key/messages', async (c) => {
    // quote: the number (n) of the message of this task the comment answers.
    const { content, quote } = await body(c, z.object({ content: z.string(), quote: z.number().int().positive().optional() }));
    return c.json({ message: await commentOnTask(c.get('db'), actor(c), c.req.param('key'), content, quote) }, 201);
  });
  api.post('/tasks/:key/read', async (c) => {
    await markRead(c.get('db'), c.get('principal'), c.req.param('key'));
    return c.json({ ok: true });
  });

  api.get('/inbox', async (c) =>
    c.json(await getInbox(c.get('db'), c.get('principal'), { includeRead: c.req.query('read') === 'true' })),
  );
  api.get('/inbox/count', async (c) => c.json({ count: await countInbox(c.get('db'), c.get('principal')) }));
  api.post('/inbox/read-all', async (c) => {
    await markRead(c.get('db'), c.get('principal'));
    return c.json({ ok: true });
  });
  api.put('/inbox/:id', async (c) => {
    const { read } = await body(c, z.object({ read: z.boolean() }));
    await setItemRead(c.get('db'), c.get('principal'), uuidParam(c.req.param('id')), read);
    return c.json({ ok: true });
  });

  // Who can be assigned and mentioned: in the workspace, or on a project's or a task's (its project's) page.
  const whereToLook = z.object({ project: z.string().optional(), task: z.string().optional() });
  const projectAsked = async (c: Context<Env>, { project, task }: z.infer<typeof whereToLook>) => {
    const ws = c.get('principal').workspaceId;
    if (task) return (await getTask(c.get('db'), ws, task)).projectId;
    return project ? (await getProject(c.get('db'), ws, project)).id : undefined;
  };
  api.get('/people', async (c) => {
    const projectId = await projectAsked(c, query(c, whereToLook));
    return c.json({ people: await listPeople(c.get('db'), c.get('principal').workspaceId, projectId) });
  });
  // People to pick from, the first that match; with a group, who is in it already is marked.
  api.get('/people/search', async (c) => {
    const { q, group, ...where } = query(c, whereToLook.extend({ q: z.string().optional(), group: z.uuid().optional() }));
    const projectId = await projectAsked(c, where);
    return c.json({ people: await findPeople(c.get('db'), c.get('principal'), { q, groupId: group, projectId }) });
  });

  const listQuery = z.object({ q: z.string().optional(), page: z.coerce.number().int().min(1).max(1_000_000).optional() });
  const memberQuery = listQuery.extend({
    role: z.enum(MEMBER_ROLES).optional(),
    status: z.enum(['active', 'deactivated']).optional(),
  });
  api.get('/members', async (c) => {
    const { status, ...filter } = query(c, memberQuery);
    return c.json(await listMembers(c.get('db'), c.get('principal'), { ...filter, active: status && status === 'active' }));
  });
  api.patch('/members/:id', async (c) => {
    const patch = await body(c, z.object({ role: z.enum(MEMBER_ROLES).optional(), active: z.boolean().optional() }));
    return c.json({ member: await updateMember(c.get('db'), actor(c), uuidParam(c.req.param('id')), patch) });
  });

  const groupInput = z.object({ name: z.string(), description: z.string().nullish() });
  const groupQuery = listQuery.extend({ mine: z.enum(['true', 'false']).optional() });
  api.get('/groups', async (c) => {
    const { mine, ...filter } = query(c, groupQuery);
    return c.json(await listGroups(c.get('db'), c.get('principal'), { ...filter, mine: mine === 'true' }));
  });
  api.get('/groups/:id', async (c) =>
    c.json({ group: await getGroup(c.get('db'), c.get('principal'), uuidParam(c.req.param('id'))) }),
  );
  api.get('/groups/:id/access', async (c) =>
    c.json({ access: await groupAccess(c.get('db'), c.get('principal'), uuidParam(c.req.param('id'))) }),
  );
  api.post('/groups', async (c) =>
    c.json({ group: await createGroup(c.get('db'), actor(c), await body(c, groupInput)) }, 201),
  );
  api.patch('/groups/:id', async (c) => {
    const patch = await body(c, groupInput.partial());
    return c.json({ group: await updateGroup(c.get('db'), actor(c), uuidParam(c.req.param('id')), patch) });
  });
  api.delete('/groups/:id', async (c) => {
    await deleteGroup(c.get('db'), actor(c), uuidParam(c.req.param('id')));
    return c.json({ ok: true });
  });
  // Who is in the group. An invite puts people in it at once.
  api.get('/groups/:id/members', async (c) =>
    c.json(await listGroupMembers(c.get('db'), c.get('principal'), uuidParam(c.req.param('id')), query(c, listQuery))),
  );
  const groupRole = z.enum(['member', 'manager']);
  api.post('/groups/:id/invites', async (c) => {
    const { userIds, role } = await body(c, z.object({ userIds: z.array(z.uuid()).max(200), role: groupRole.optional() }));
    return c.json({ invited: await inviteToGroup(c.get('db'), actor(c), uuidParam(c.req.param('id')), userIds, role) });
  });
  api.put('/groups/:id/members/:userId', async (c) => {
    const { role } = await body(c, z.object({ role: groupRole }));
    await setGroupRole(c.get('db'), actor(c), uuidParam(c.req.param('id')), uuidParam(c.req.param('userId')), role);
    return c.json({ ok: true });
  });
  api.delete('/groups/:id/members/:userId', async (c) => {
    await removeFromGroup(c.get('db'), actor(c), uuidParam(c.req.param('id')), uuidParam(c.req.param('userId')));
    return c.json({ ok: true });
  });

  api.get('/agents', async (c) => c.json({ agents: await listAgents(c.get('db'), c.get('principal').workspaceId) }));

  api.get('/executors', async (c) =>
    c.json({ executors: await listExecutors(c.get('db'), c.get('principal').workspaceId) }),
  );
  api.post('/executors', async (c) => {
    const { name } = await body(c, z.object({ name: z.string() }));
    const created = await createExecutor(c.get('db'), actor(c), name);
    return c.json({ ...created, endpoint: `${opts.publicUrl}/orchestrator/v1` }, 201);
  });
  api.post('/executors/:id/revoke', async (c) =>
    c.json({ executor: await revokeExecutor(c.get('db'), actor(c), c.req.param('id')) }),
  );

  api.get('/tokens', async (c) => c.json({ tokens: await listPersonalTokens(c.get('db'), c.get('principal')) }));
  api.post('/tokens', async (c) => {
    const { name } = await body(c, z.object({ name: z.string() }));
    const created = await createPersonalToken(c.get('db'), actor(c), name);
    return c.json({ ...created, mcpUrl: `${opts.publicUrl}/mcp` }, 201);
  });
  api.post('/tokens/:id/revoke', async (c) =>
    c.json({ token: await revokePersonalToken(c.get('db'), actor(c), c.req.param('id')) }),
  );

  app.route('/api', api);

  // --- Orchestration protocol v1 (executors call in) ------------------------
  // The bearer token names the executor, and through it the workspace; the
  // service then works inside that workspace only.

  const orch = new Hono();
  const withExecutor = async (c: Context) => {
    const found = await executorForToken(db, c.req.header('authorization'));
    if ('error' in found) {
      if (found.status === 401) c.header('WWW-Authenticate', 'Bearer');
      return { response: c.json({ error: found.error }, found.status) };
    }
    return { executor: found.executor };
  };
  const json = async (c: Context): Promise<unknown> => {
    try {
      return await c.req.json();
    } catch {
      throw new HTTPException(400, { message: 'Body must be JSON' });
    }
  };
  orch.get('/health', async (c) => {
    const r = await withExecutor(c);
    if ('response' in r) return r.response;
    return c.json({ ok: true, protocol: PROTOCOL_VERSION, name: ORCHESTRATOR_NAME });
  });
  orch.post('/register', async (c) => {
    const r = await withExecutor(c);
    if ('response' in r) return r.response;
    return c.json(await register(db, r.executor, await json(c)));
  });
  orch.post('/poll', async (c) => {
    const r = await withExecutor(c);
    if ('response' in r) return r.response;
    return c.json(await poll(db, r.executor, await json(c), { importProjects: r.executor.id === local?.executorId }));
  });
  app.route('/orchestrator/v1', orch);
  app.all('/orchestrator/*', (c) => c.json({ error: 'Not found' }, 404));

  // --- MCP server (personal token; see mcp/server.ts) -----------------------
  app.all('/mcp', (c) => handleMcp(db, c.req.raw));
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  // --- Web app ----------------------------------------------------------------

  if (opts.webDir && existsSync(path.join(opts.webDir, 'index.html'))) {
    const indexHtml = readFileSync(path.join(opts.webDir, 'index.html'), 'utf8');
    app.use('/*', serveStatic({ root: path.relative(process.cwd(), opts.webDir) || '.' }));
    app.get('*', (c) => c.html(indexHtml));
  }

  return app;
}
