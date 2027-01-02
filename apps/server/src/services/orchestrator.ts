/**
 * The tracker as a caretaker orchestrator (protocol v1).
 *
 * Executors call in: /health, /register, /poll. The tracker answers a poll
 * with REST envelopes from the `envelopes` table and records each result on a
 * later poll. Nothing here opens a connection to an executor.
 *
 * What the tracker asks for:
 * - `list-projects`   GET  /api/projects                   which projects the executor has
 * - `create-task`     POST /api/projects/{id}/tasks        a task activated for the first time
 * - `set-status`      POST /api/tasks/{id}/status          activate again, pause, finish (closed in the external tracker)
 * - `post-message`    POST /api/tasks/{id}/messages        a person's comment
 * - `update-details`  PATCH /api/tasks/{id}                title or objective edited here
 * - `sync-tasks`      GET  /api/projects/{id}/tasks        status, checklist, branch of mirrored tasks
 * - `sync-messages`   GET  /api/tasks/{id}/messages?after= the thread, in pages
 *
 * Results are untrusted input: every body is checked before use.
 */
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../db/client.js';
import { inWorkspace } from '../db/client.js';
import { agents, auditLog, envelopes, executors, projectExecutors, projects, taskMessages, tasks, taskSources } from '../db/schema.js';
import { sha256 } from '../auth/crypto.js';
import {
  isBoardExecutor,
  isDocumentedRoute,
  PROTOCOL_VERSION,
  REMOTE_PROJECT_RE,
  type MessageResult,
  type RemoteMessage,
  type TaskStatus,
} from '../protocol/index.js';
import type { Actor, ProjectView } from './projects.js';
import { getProject, getProjectView } from './projects.js';
import { appendMessage, getTask } from './tasks.js';
import { notifyFollowers } from './notify.js';
import { badRequest, conflict, forbidden, notFound, ServiceError } from './errors.js';
import { managesExecutor } from './executors.js';
import { importProjects } from './local.js';

export type Executor = typeof executors.$inferSelect;

export const ORCHESTRATOR_NAME = 'Caretaker Platform';
/** Least time between two rounds of periodic reads for one executor. */
export const SYNC_INTERVAL_MS = 10_000;
/** Projects are re-listed this often, and at every registration. */
export const PROJECT_LIST_INTERVAL_MS = 5 * 60_000;
/** Most envelopes handed out in one poll answer. */
export const MAX_MESSAGES_PER_POLL = 50;
/** Thread page size; far below the executor's 1 MB result cap. */
export const MESSAGE_PAGE = 200;
/** Executor message types that are noise on a team timeline. The cursor still moves past them. */
const SKIPPED_TYPES = new Set(['heartbeat_live', 'tool_call']);

// --- Authentication ---------------------------------------------------------

/**
 * The executor behind a bearer token, or why not. Runs as the owner role:
 * the token is what tells the workspace.
 */
export async function executorForToken(
  db: Db,
  authorization: string | undefined,
): Promise<{ executor: Executor } | { status: 401 | 403; error: string }> {
  const m = /^Bearer\s+(\S+)$/i.exec(authorization ?? '');
  if (!m) return { status: 401, error: 'Bearer token required' };
  const [row] = await db.select().from(executors).where(eq(executors.tokenHash, sha256(m[1])));
  if (!row) return { status: 401, error: 'Unknown token' };
  if (row.revokedAt) return { status: 403, error: 'This executor was revoked' };
  return { executor: row };
}

// --- Register -----------------------------------------------------------------

const registerBody = z.object({
  protocol: z.literal(PROTOCOL_VERSION),
  instanceId: z.string().min(1).max(200),
  name: z.string().max(200),
  version: z.string().max(100),
});

/** Idempotent: the token's row takes the instance's id, label and version. */
export async function register(db: Db, executor: Executor, raw: unknown) {
  const body = registerBody.safeParse(raw);
  if (!body.success) throw badRequest(`Invalid register request: ${z.prettifyError(body.error)}`);
  const now = new Date();
  await inWorkspace(db, { workspaceId: executor.workspaceId, userId: null, origin: 'executor' }, async (tx) => {
    await tx
      .update(executors)
      .set({
        instanceId: body.data.instanceId,
        instanceName: body.data.name.trim() || null,
        version: body.data.version,
        kind: isBoardExecutor(body.data.version) ? 'board' : 'caretaker',
        registeredAt: now,
        lastSeenAt: now,
      })
      .where(eq(executors.id, executor.id));
    // A new or restarted instance: learn its projects first thing.
    await enqueue(tx, executor, { purpose: 'list-projects', method: 'GET', path: '/api/projects' });
  });
  return { ok: true as const, name: ORCHESTRATOR_NAME };
}

// --- Poll ---------------------------------------------------------------------

const pollBody = z.object({
  instanceId: z.string().min(1),
  results: z
    .array(z.object({ id: z.string(), status: z.number().int(), body: z.unknown() }))
    .optional()
    .default([]),
});

/**
 * Records the results, queues the periodic reads that are due, and answers
 * with every envelope that has no result yet (at-least-once). With
 * `importProjects` (local access) the executor's projects get one here.
 */
export async function poll(
  db: Db,
  executor: Executor,
  raw: unknown,
  opts: { importProjects?: boolean } = {},
): Promise<{ messages: RemoteMessage[] }> {
  const body = pollBody.safeParse(raw);
  if (!body.success) throw badRequest(`Invalid poll request: ${z.prettifyError(body.error)}`);
  if (!executor.instanceId || executor.instanceId !== body.data.instanceId) {
    // 409 makes caretaker register again.
    throw new ServiceError(409, 'Unknown instance: register first');
  }
  return inWorkspace(db, { workspaceId: executor.workspaceId, userId: null, origin: 'executor' }, async (tx) => {
    // One poll at a time per executor.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${executor.id}))`);
    const now = new Date();
    await tx.update(executors).set({ lastSeenAt: now }).where(eq(executors.id, executor.id));
    for (const result of body.data.results) await recordResult(tx, executor, result, opts);
    await scheduleSync(tx, executor, now);
    const pending = await tx
      .select()
      .from(envelopes)
      .where(and(eq(envelopes.executorId, executor.id), ne(envelopes.state, 'done')))
      .orderBy(asc(envelopes.createdAt))
      .limit(MAX_MESSAGES_PER_POLL);
    const offered = pending.filter((e) => e.state === 'queued').map((e) => e.id);
    if (offered.length) {
      await tx.update(envelopes).set({ state: 'offered', offeredAt: now }).where(inArray(envelopes.id, offered));
    }
    return {
      messages: pending.map((e) => ({
        id: e.id,
        method: e.method,
        path: e.path,
        ...(e.body !== null && e.body !== undefined ? { body: e.body } : {}),
      })),
    };
  });
}

// --- Queueing -----------------------------------------------------------------

interface Outgoing {
  purpose: string;
  method: string;
  path: string;
  body?: unknown;
  taskId?: string | null;
}

async function enqueue(tx: Tx, executor: { id: string; workspaceId: string }, msg: Outgoing) {
  const pathname = new URL(msg.path, 'http://x').pathname;
  if (!isDocumentedRoute(msg.method, pathname)) {
    // Never queue what the executor would refuse anyway: it is a bug here.
    throw new Error(`Not a documented executor route: ${msg.method} ${msg.path}`);
  }
  const [row] = await tx
    .insert(envelopes)
    .values({
      workspaceId: executor.workspaceId,
      executorId: executor.id,
      taskId: msg.taskId ?? null,
      purpose: msg.purpose,
      method: msg.method,
      path: msg.path,
      body: msg.body ?? null,
    })
    .returning();
  return row;
}

/** Whether an envelope of this purpose (and task) still waits for its result. */
async function hasPending(tx: Tx, executorId: string, purpose: string, taskId?: string) {
  const conds = [eq(envelopes.executorId, executorId), eq(envelopes.purpose, purpose), ne(envelopes.state, 'done')];
  if (taskId) conds.push(eq(envelopes.taskId, taskId));
  const [row] = await tx.select({ id: envelopes.id }).from(envelopes).where(and(...conds)).limit(1);
  return !!row;
}

/**
 * The periodic reads: the executor's project list now and then, and for
 * every project with mirrored tasks still moving, their state and threads.
 */
async function scheduleSync(tx: Tx, executor: Executor, now: Date) {
  if (executor.syncedAt && now.getTime() - executor.syncedAt.getTime() < SYNC_INTERVAL_MS) return;
  await tx.update(executors).set({ syncedAt: now }).where(eq(executors.id, executor.id));

  const listedLongAgo =
    !executor.syncedAt || Math.floor(now.getTime() / PROJECT_LIST_INTERVAL_MS) !== Math.floor(executor.syncedAt.getTime() / PROJECT_LIST_INTERVAL_MS);
  if (listedLongAgo && !(await hasPending(tx, executor.id, 'list-projects'))) {
    await enqueue(tx, executor, { purpose: 'list-projects', method: 'GET', path: '/api/projects' });
  }

  // Mirrored tasks, except finished ones whose thread we already caught up on.
  const mirrored = await tx
    .select({
      id: tasks.id,
      status: tasks.status,
      executorTaskId: tasks.executorTaskId,
      executorCursor: tasks.executorCursor,
      executorProjectId: tasks.executorProjectId,
    })
    .from(tasks)
    .where(and(eq(tasks.executorId, executor.id), isNotNull(tasks.executorTaskId), eq(tasks.archived, false)));

  const moving = mirrored.filter((t) => t.status !== 'done' && t.status !== 'draft');
  const remoteProjectIds = new Set(moving.map((t) => t.executorProjectId).filter((p): p is string => !!p));
  for (const pid of remoteProjectIds) {
    const purpose = `sync-tasks:${pid}`;
    if (await hasPending(tx, executor.id, purpose)) continue;
    await enqueue(tx, executor, { purpose, method: 'GET', path: `/api/projects/${encodeURIComponent(pid)}/tasks` });
  }
  // A task can turn done before its last cycle's outcome was read: its thread is read until it was.
  const openCycles = await tx
    .selectDistinct({ taskId: taskMessages.taskId })
    .from(taskMessages)
    .innerJoin(tasks, eq(tasks.id, taskMessages.taskId))
    .where(and(eq(tasks.executorId, executor.id), eq(taskMessages.type, 'cycle'), sql`${taskMessages.meta}->>'cycleOutcome' = 'running'`));
  const open = new Set(openCycles.map((r) => r.taskId));
  for (const t of mirrored) {
    if (!moving.includes(t) && !(t.status === 'done' && open.has(t.id))) continue;
    if (await hasPending(tx, executor.id, 'sync-messages', t.id)) continue;
    const after = t.executorCursor ? `&after=${encodeURIComponent(t.executorCursor)}` : '';
    await enqueue(tx, executor, {
      purpose: 'sync-messages',
      taskId: t.id,
      method: 'GET',
      path: `/api/tasks/${encodeURIComponent(t.executorTaskId!)}/messages?limit=${MESSAGE_PAGE}${after}`,
    });
  }
}

// --- Results --------------------------------------------------------------------

const remoteTask = z.object({
  id: z.string(),
  status: z.string(),
  checklist: z
    .array(z.object({ id: z.string(), text: z.string(), status: z.string(), order: z.number().optional() }))
    .optional(),
  branch: z.string().nullish(),
  blockedReason: z.string().nullish(),
});
const remoteMessage = z.object({
  id: z.union([z.number(), z.string()]),
  role: z.string().optional(),
  messageType: z.string(),
  content: z.string(),
  agentLabel: z.string().nullish(),
  cycleRole: z.string().nullish(),
  cycleOutcome: z.string().nullish(),
  sessionId: z.string().nullish(),
  createdAt: z.string().optional(),
});
const STATUSES = new Set(['draft', 'planning', 'active', 'reviewing', 'paused', 'blocked', 'done']);
const CHECK_STATUSES = new Set(['pending', 'in_progress', 'done', 'skipped']);

async function recordResult(tx: Tx, executor: Executor, result: MessageResult, opts: { importProjects?: boolean }) {
  const [env] = await tx
    .select()
    .from(envelopes)
    .where(and(eq(envelopes.id, result.id), eq(envelopes.executorId, executor.id)));
  if (!env || env.state === 'done') return; // unknown, or a duplicate delivery
  await tx
    .update(envelopes)
    .set({ state: 'done', resultStatus: result.status, resultBody: (result.body ?? null) as never, completedAt: new Date() })
    .where(eq(envelopes.id, env.id));

  const ok = result.status >= 200 && result.status < 300;
  const task = env.taskId ? (await tx.select().from(tasks).where(eq(tasks.id, env.taskId)))[0] : undefined;

  if (!ok) {
    // A refused write is worth telling the people on the task; a failed read just retries later.
    if (task && env.method !== 'GET') {
      const reason =
        result.status === 403
          ? 'the executor owner rejected it'
          : `the executor answered ${result.status}${errorText(result.body)}`;
      const message = await appendMessage(tx, task, {
        type: 'system',
        authorKind: 'executor',
        authorLabel: executor.name,
        content: `Could not ${describe(env.purpose)}: ${reason}.`,
        meta: { event: 'executor-error', purpose: env.purpose, status: result.status },
      });
      await notifyFollowers(tx, task, message.id, 'problem');
      if (env.purpose === 'create-task' && (await takeCloseOnCreate(tx, task.id))) await finishHere(tx, task);
    }
    return;
  }

  if (env.purpose === 'list-projects') {
    const list = z.array(z.object({ id: z.string(), name: z.string().optional() })).safeParse(result.body);
    if (list.success) {
      const remoteProjects = list.data.map((p) => ({ id: p.id, name: p.name ?? p.id }));
      await tx.update(executors).set({ remoteProjects }).where(eq(executors.id, executor.id));
      if (opts.importProjects) await importProjects(tx, executor, remoteProjects);
    }
    return;
  }

  if (env.purpose === 'create-task' && task) {
    const parsed = z.object({ task: remoteTask }).safeParse(result.body);
    if (!parsed.success) return;
    await tx
      .update(tasks)
      .set({ executorTaskId: parsed.data.task.id, executorCursor: null })
      .where(eq(tasks.id, task.id));
    const created = { ...task, executorTaskId: parsed.data.task.id };
    await applyRemoteTask(tx, created, parsed.data.task, executor);
    if (await takeCloseOnCreate(tx, task.id)) await enqueueStatus(tx, executor, created, 'done');
    return;
  }

  if (env.purpose === 'set-status' && task?.executorProjectId) {
    // Read what it did now: a finished task that was started again is in no periodic read.
    const pid = task.executorProjectId;
    await enqueue(tx, executor, {
      purpose: `sync-tasks:${pid}`,
      method: 'GET',
      path: `/api/projects/${encodeURIComponent(pid)}/tasks`,
    });
    return;
  }

  if (env.purpose.startsWith('sync-tasks:')) {
    const list = z.array(z.unknown()).safeParse(result.body);
    if (!list.success) return;
    const byRemoteId = new Map<string, z.infer<typeof remoteTask>>();
    for (const item of list.data) {
      const t = remoteTask.safeParse(item);
      if (t.success) byRemoteId.set(t.data.id, t.data);
    }
    const mine = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.executorId, executor.id), isNotNull(tasks.executorTaskId)));
    for (const t of mine) {
      const remote = byRemoteId.get(t.executorTaskId!);
      if (remote) await applyRemoteTask(tx, t, remote, executor);
    }
    return;
  }

  if (env.purpose === 'sync-messages' && task) {
    const list = z.array(z.unknown()).safeParse(result.body);
    if (!list.success) return;
    // `cursor` pages through the thread; `kept` is where the next round starts again:
    // before the first cycle still running, whose outcome only a later read can bring.
    let cursor = task.executorCursor;
    let kept = task.executorCursor;
    let held = false;
    for (const item of list.data) {
      const m = remoteMessage.safeParse(item);
      if (!m.success) continue;
      if (m.data.messageType === 'cycle' && m.data.cycleOutcome === 'running') held = true;
      cursor = String(m.data.id);
      if (!held) kept = cursor;
      await mirrorMessage(tx, task, m.data, executor);
    }
    if (kept !== task.executorCursor) {
      await tx.update(tasks).set({ executorCursor: kept }).where(eq(tasks.id, task.id));
    }
    // A full page means more is waiting: ask for the next one now.
    if (list.data.length >= MESSAGE_PAGE && task.executorTaskId) {
      await enqueue(tx, executor, {
        purpose: 'sync-messages',
        taskId: task.id,
        method: 'GET',
        path: `/api/tasks/${encodeURIComponent(task.executorTaskId)}/messages?limit=${MESSAGE_PAGE}&after=${encodeURIComponent(cursor ?? '')}`,
      });
    }
  }
}

function errorText(body: unknown): string {
  if (body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string') {
    return ` (${(body as { error: string }).error.slice(0, 300)})`;
  }
  return '';
}

function describe(purpose: string): string {
  switch (purpose) {
    case 'create-task':
      return 'start the task on the executor';
    case 'set-status':
      return 'change the task status on the executor';
    case 'post-message':
      return 'deliver the comment to the executor';
    case 'update-details':
      return 'update the task on the executor';
    default:
      return purpose;
  }
}

/** Takes the executor's view of the fields it owns: status, checklist, branch, block reason. */
async function applyRemoteTask(
  tx: Tx,
  task: typeof tasks.$inferSelect,
  remote: z.infer<typeof remoteTask>,
  executor: Executor,
) {
  const status = STATUSES.has(remote.status) ? (remote.status as TaskStatus) : task.status;
  const checklist = remote.checklist
    ? [...remote.checklist]
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((i) => ({
          id: i.id,
          text: i.text,
          status: (CHECK_STATUSES.has(i.status) ? i.status : 'pending') as 'pending',
        }))
    : task.checklist;
  const changes = {
    status,
    checklist,
    branch: remote.branch ?? task.branch,
    blockedReason: status === 'blocked' ? (remote.blockedReason ?? null) : null,
  };
  const same =
    changes.status === task.status &&
    JSON.stringify(changes.checklist) === JSON.stringify(task.checklist) &&
    changes.branch === task.branch &&
    changes.blockedReason === task.blockedReason;
  if (same) return;
  await tx
    .update(tasks)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(tasks.id, task.id));
  if (status !== task.status) {
    const message = await appendMessage(tx, task, {
      type: 'system',
      authorKind: 'executor',
      authorLabel: executor.name,
      content: `Status ${task.status} → ${status}.`,
      meta: { event: 'status', before: task.status, after: status },
    });
    // A blocked task shows in its followers' inbox by itself, until it is unblocked.
    if (status === 'done') await notifyFollowers(tx, task, message.id, 'done');
  }
}

async function mirrorMessage(
  tx: Tx,
  task: typeof tasks.$inferSelect,
  m: z.infer<typeof remoteMessage>,
  executor: Executor,
) {
  if (SKIPPED_TYPES.has(m.messageType)) return;
  const executorMessageId = String(m.id);
  const [seen] = await tx
    .select({ id: taskMessages.id, meta: taskMessages.meta })
    .from(taskMessages)
    .where(and(eq(taskMessages.taskId, task.id), eq(taskMessages.executorMessageId, executorMessageId)));
  if (seen) {
    // A cycle is stored when it starts and read again until it ends: only its outcome changes.
    const meta = (seen.meta ?? {}) as Record<string, unknown>;
    if (m.messageType === 'cycle' && m.cycleOutcome && meta.cycleOutcome !== m.cycleOutcome) {
      await tx
        .update(taskMessages)
        .set({ meta: { ...meta, cycleOutcome: m.cycleOutcome } })
        .where(eq(taskMessages.id, seen.id));
    }
    return;
  }

  // Our own comment coming back: link it instead of showing it twice.
  if (m.role === 'user' && m.messageType === 'chat') {
    const [mine] = await tx
      .select({ id: taskMessages.id })
      .from(taskMessages)
      .where(
        and(
          eq(taskMessages.taskId, task.id),
          eq(taskMessages.authorKind, 'user'),
          isNull(taskMessages.executorMessageId),
          // A comment with a quote was sent with the quote written out.
          or(eq(taskMessages.content, m.content), sql`${taskMessages.meta}->>'forwardedAs' = ${m.content}`),
          sql`${taskMessages.meta}->>'forwarded' = 'true'`,
        ),
      )
      .orderBy(asc(taskMessages.n))
      .limit(1);
    if (mine) {
      await tx.update(taskMessages).set({ executorMessageId }).where(eq(taskMessages.id, mine.id));
      return;
    }
  }

  const known = new Set(['chat', 'heartbeat', 'system', 'block', 'yield', 'review', 'plan', 'cycle', 'handoff']);
  const type = (known.has(m.messageType) ? m.messageType : 'system') as 'chat';
  const authorKind = m.role === 'user' ? 'user' : m.role === 'assistant' ? 'agent' : 'executor';
  await appendMessage(tx, task, {
    type,
    authorKind,
    authorLabel: m.agentLabel ?? (authorKind === 'user' ? `${executor.name} owner` : executor.name),
    content: m.content,
    executorMessageId,
    meta: {
      ...(m.cycleRole ? { cycleRole: m.cycleRole } : {}),
      ...(m.cycleOutcome ? { cycleOutcome: m.cycleOutcome } : {}),
      ...(m.sessionId ? { sessionId: m.sessionId } : {}),
      ...(m.createdAt ? { executorCreatedAt: m.createdAt } : {}),
    },
  });
}

// --- Actions from people ------------------------------------------------------------

async function auditProject(tx: Db, actor: Actor, slug: string, action: string, before: unknown, after: unknown) {
  await tx.insert(auditLog).values({
    workspaceId: actor.principal.workspaceId,
    actorKind: 'user',
    actorUserId: actor.principal.userId,
    client: actor.client,
    action,
    targetType: 'project',
    targetId: slug,
    before: before as never,
    after: after as never,
  });
}

/** Whether the person asking connected this executor, or administers the workspace. */
async function managesIt(tx: Db, executorId: string): Promise<boolean> {
  const [row] = await tx.select({ ok: managesExecutor }).from(executors).where(eq(executors.id, executorId));
  return !!row?.ok;
}

const NOT_YOURS_TO_START =
  'You can start tasks only on an executor of yours: ask who connected this one, or an administrator';
const NOT_YOURS = 'This executor is not yours: only who connected it or an administrator can do this';

/**
 * Links an executor to a project, with the project id its tasks go to there,
 * or changes that id. The first executor linked becomes the default; pass
 * `makeDefault` to make this one the default. Administrators link any
 * executor; anyone else only their own, to a project that has none, and what
 * someone else's executor holds stays as it is.
 */
export async function linkExecutor(
  tx: Db,
  actor: Actor,
  slug: string,
  link: { executorId: string; executorProjectId: string; makeDefault?: boolean },
): Promise<ProjectView> {
  const project = await getProject(tx, actor.principal.workspaceId, slug);
  const [ex] = await tx.select().from(executors).where(eq(executors.id, link.executorId));
  if (!ex || ex.revokedAt) throw badRequest('Unknown or revoked executor');
  if (!(await managesIt(tx, ex.id))) throw forbidden(NOT_YOURS);
  if (!REMOTE_PROJECT_RE.test(link.executorProjectId)) {
    throw badRequest("executorProjectId must be the executor's project id");
  }
  const [before] = await tx
    .select()
    .from(projectExecutors)
    .where(and(eq(projectExecutors.projectId, project.id), eq(projectExecutors.executorId, ex.id)));
  if (!before && actor.principal.role !== 'admin') {
    // One link at a time on the project: two people cannot both find it empty.
    await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, project.id)).for('update');
    const [taken] = await tx.select().from(projectExecutors).where(eq(projectExecutors.projectId, project.id)).limit(1);
    if (taken) throw forbidden('This project already has an executor: only an administrator can add another');
  }
  await tx
    .insert(projectExecutors)
    .values({
      workspaceId: project.workspaceId,
      projectId: project.id,
      executorId: ex.id,
      executorProjectId: link.executorProjectId,
    })
    .onConflictDoUpdate({
      target: [projectExecutors.projectId, projectExecutors.executorId],
      set: { executorProjectId: link.executorProjectId },
    });
  const makeDefault = link.makeDefault || !project.defaultExecutorId;
  if (makeDefault && project.defaultExecutorId && !(await managesIt(tx, project.defaultExecutorId))) throw forbidden(NOT_YOURS);
  if (makeDefault && project.defaultExecutorId !== ex.id) {
    await tx.update(projects).set({ defaultExecutorId: ex.id, updatedAt: new Date() }).where(eq(projects.id, project.id));
  }
  await auditProject(
    tx,
    actor,
    slug,
    'project.link-executor',
    before ? { executorId: ex.id, executorProjectId: before.executorProjectId } : null,
    { executorId: ex.id, executorProjectId: link.executorProjectId, ...(makeDefault ? { default: true } : {}) },
  );
  return getProjectView(tx, actor.principal.workspaceId, slug);
}

/**
 * Removes an executor from a project. Tasks already sent there stay on it.
 * If it was the default, the oldest remaining link becomes the default.
 * Administrators remove any executor, anyone else their own.
 */
export async function unlinkExecutor(tx: Db, actor: Actor, slug: string, executorId: string): Promise<ProjectView> {
  const project = await getProject(tx, actor.principal.workspaceId, slug);
  const [linked] = await tx
    .select({ canManage: managesExecutor })
    .from(projectExecutors)
    .innerJoin(executors, eq(executors.id, projectExecutors.executorId))
    .where(and(eq(projectExecutors.projectId, project.id), eq(projectExecutors.executorId, executorId)));
  if (!linked) throw notFound('Executor link');
  if (!linked.canManage) throw forbidden(NOT_YOURS);
  const [removed] = await tx
    .delete(projectExecutors)
    .where(and(eq(projectExecutors.projectId, project.id), eq(projectExecutors.executorId, executorId)))
    .returning();
  if (!removed) throw notFound('Executor link');
  if (project.defaultExecutorId === executorId) {
    const [next] = await tx
      .select()
      .from(projectExecutors)
      .where(eq(projectExecutors.projectId, project.id))
      .orderBy(asc(projectExecutors.createdAt))
      .limit(1);
    await tx
      .update(projects)
      .set({ defaultExecutorId: next?.executorId ?? null, updatedAt: new Date() })
      .where(eq(projects.id, project.id));
  }
  await auditProject(
    tx,
    actor,
    slug,
    'project.unlink-executor',
    { executorId, executorProjectId: removed.executorProjectId },
    null,
  );
  return getProjectView(tx, actor.principal.workspaceId, slug);
}

/**
 * Chooses which linked executor a task goes to when none is named: for who
 * is no administrator, only from and to an executor of their own.
 */
export async function setDefaultExecutor(
  tx: Db,
  actor: Actor,
  slug: string,
  executorId: string | null,
): Promise<ProjectView> {
  const project = await getProject(tx, actor.principal.workspaceId, slug);
  if (executorId) {
    const [link] = await tx
      .select()
      .from(projectExecutors)
      .where(and(eq(projectExecutors.projectId, project.id), eq(projectExecutors.executorId, executorId)));
    if (!link) throw badRequest('That executor is not linked to this project');
  }
  if (project.defaultExecutorId !== executorId) {
    for (const id of [project.defaultExecutorId, executorId]) {
      if (id && !(await managesIt(tx, id))) throw forbidden(NOT_YOURS);
    }
    await tx.update(projects).set({ defaultExecutorId: executorId, updatedAt: new Date() }).where(eq(projects.id, project.id));
    await auditProject(
      tx,
      actor,
      slug,
      'project.default-executor',
      { defaultExecutorId: project.defaultExecutorId },
      { defaultExecutorId: executorId },
    );
  }
  return getProjectView(tx, actor.principal.workspaceId, slug);
}

/**
 * The executor a task that is not there yet goes to, and the project id it
 * uses there: the one named, else the task's earlier choice (a create the
 * executor refused), else the project's default, else its only executor.
 * Tasks start only on an executor of the person asking, unless they
 * administer the workspace.
 */
async function executorFor(tx: Db, task: typeof tasks.$inferSelect, named: string | undefined) {
  const links = await tx
    .select({ link: projectExecutors, executor: executors })
    .from(projectExecutors)
    .innerJoin(executors, eq(executors.id, projectExecutors.executorId))
    .where(eq(projectExecutors.projectId, task.projectId))
    .orderBy(asc(projectExecutors.createdAt));
  if (links.length === 0) throw conflict('This project has no executor yet: link one from the project page');
  const [project] = await tx.select().from(projects).where(eq(projects.id, task.projectId));
  const preset = task.executorId ?? project?.defaultExecutorId ?? (links.length === 1 ? links[0].executor.id : null);
  const wanted = named ?? preset;
  if (!wanted) throw conflict('This project has several executors and no default: choose one');
  const chosen = links.find((l) => l.executor.id === wanted);
  if (!chosen) throw badRequest('That executor is not linked to this project');
  if (task.executorId && wanted !== task.executorId && !(await managesIt(tx, task.executorId))) throw forbidden(NOT_YOURS);
  if (!(await managesIt(tx, wanted))) throw forbidden(NOT_YOURS_TO_START);
  if (chosen.executor.revokedAt) throw conflict(`${chosen.executor.name} was revoked`);
  return { executor: chosen.executor, executorProjectId: chosen.link.executorProjectId };
}

/** The objective as an executor gets it: on an external task, with what our people add to it. */
export function withNotes(objective: string, notes: string): string {
  return notes.trim() ? `${objective.trimEnd()}\n\n## Notes\n\n${notes.trim()}`.trimStart() : objective;
}

async function enqueueStatus(
  tx: Tx,
  executor: Executor,
  task: { id: string; executorTaskId: string | null },
  status: 'active' | 'paused' | 'done',
) {
  await enqueue(tx, executor, {
    purpose: 'set-status',
    taskId: task.id,
    method: 'POST',
    path: `/api/tasks/${encodeURIComponent(task.executorTaskId!)}/status`,
    body: { status },
  });
}

/** Whether the task's issue was closed while the executor was creating the task; asked once. */
async function takeCloseOnCreate(tx: Tx, taskId: string): Promise<boolean> {
  const taken = await tx
    .update(taskSources)
    .set({ closeOnCreate: false })
    .where(and(eq(taskSources.taskId, taskId), eq(taskSources.closeOnCreate, true)))
    .returning({ id: taskSources.taskId });
  return taken.length > 0;
}

/** Marks as done a task that no executor can finish. */
async function finishHere(tx: Tx, task: typeof tasks.$inferSelect) {
  await tx.update(tasks).set({ status: 'done', blockedReason: null, updatedAt: new Date() }).where(eq(tasks.id, task.id));
  const message = await appendMessage(tx, task, {
    type: 'system',
    authorKind: 'system',
    content: `Status ${task.status} → done.`,
    meta: { event: 'status', before: task.status, after: 'done' },
  });
  await notifyFollowers(tx, task, message.id, 'done');
}

/**
 * The task's issue was closed in the external tracker: finishes the task.
 * On an executor that is a request (it stops a running cycle), and the task
 * is done when the executor says so. Returns the executor asked, if any.
 */
export async function finishTask(tx: Tx, task: typeof tasks.$inferSelect): Promise<Executor | null> {
  if (task.status === 'done') return null;
  const [executor] = task.executorId ? await tx.select().from(executors).where(eq(executors.id, task.executorId)) : [];
  if (executor && !executor.revokedAt) {
    if (task.executorTaskId) {
      await enqueueStatus(tx, executor, task, 'done');
      return executor;
    }
    if (await hasPending(tx, executor.id, 'create-task', task.id)) {
      await tx.update(taskSources).set({ closeOnCreate: true }).where(eq(taskSources.taskId, task.id));
      return executor;
    }
  }
  await finishHere(tx, task);
  return null;
}

/**
 * Starts the task on an executor: creates it there the first time, on the
 * executor named or the project's default, and reactivates it afterwards.
 * Once created there, a task stays on that executor (protocol v1: it lives
 * in that executor's store too). The executor decides planning or active.
 * Both take the executor's owner or an administrator; pausing and commenting
 * do not.
 */
export async function activateTask(tx: Db, actor: Actor, key: string, opts: { executorId?: string } = {}) {
  const task = await getTask(tx, actor.principal.workspaceId, key);
  // An external task can be done here and open again there: then it can start again.
  const openThere = !!task.source?.connectorId && !task.source.closedAt && !task.source.missingAt;
  if (task.status === 'done' && !openThere) throw conflict('The task is done');
  const t = tx as unknown as Tx;
  if (task.executorId && (await hasPending(t, task.executorId, 'create-task', task.id))) {
    throw conflict('Already starting on the executor');
  }
  let executor: Executor;
  if (task.executorTaskId && task.executorId) {
    const [row] = await tx.select().from(executors).where(eq(executors.id, task.executorId));
    if (!row) throw notFound('Executor');
    if (opts.executorId && opts.executorId !== row.id) {
      throw conflict(`The task already lives on ${row.name} and stays there`);
    }
    if (row.revokedAt) throw conflict(`${row.name} was revoked`);
    if (!task.managesExecutor) throw forbidden(NOT_YOURS_TO_START);
    executor = row;
    await enqueueStatus(t, executor, task, 'active');
  } else {
    const chosen = await executorFor(tx, task, opts.executorId);
    executor = chosen.executor;
    const agentName = task.assigneeAgentId
      ? (await tx.select({ n: agents.executorAgent }).from(agents).where(eq(agents.id, task.assigneeAgentId)))[0]?.n
      : null;
    await tx
      .update(tasks)
      .set({ executorId: executor.id, executorProjectId: chosen.executorProjectId })
      .where(eq(tasks.id, task.id));
    if (task.source) {
      const sent = { title: task.title, objective: task.objective };
      await tx.update(taskSources).set({ sent }).where(eq(taskSources.taskId, task.id));
    }
    await enqueue(t, executor, {
      purpose: 'create-task',
      taskId: task.id,
      method: 'POST',
      path: `/api/projects/${encodeURIComponent(chosen.executorProjectId)}/tasks`,
      body: {
        title: task.title,
        objective: withNotes(task.objective, task.agentNotes),
        startActive: true,
        // Items people wrote before the task left: the executor owns them from here.
        ...(task.checklist.length ? { checklist: task.checklist.map(({ text, status }) => ({ text, status })) } : {}),
        ...(agentName ? { agentId: agentName } : {}),
      },
    });
  }
  await appendMessage(t, task, {
    type: 'system',
    authorKind: 'user',
    authorUserId: actor.principal.userId,
    content: `${actor.principal.name} sent the task to ${executor.name}.`,
    meta: { event: 'activate', executorId: executor.id },
  });
  return getTask(tx, actor.principal.workspaceId, key);
}

export async function pauseTask(tx: Db, actor: Actor, key: string) {
  const task = await getTask(tx, actor.principal.workspaceId, key);
  if (!task.executorTaskId || !task.executorId) throw conflict('The task is not running on an executor');
  const [executor] = await tx.select().from(executors).where(eq(executors.id, task.executorId));
  if (!executor) throw notFound('Executor');
  const t = tx as unknown as Tx;
  await enqueueStatus(t, executor, task, 'paused');
  await appendMessage(t, task, {
    type: 'system',
    authorKind: 'user',
    authorUserId: actor.principal.userId,
    content: `${actor.principal.name} asked ${executor.name} to pause the task.`,
    meta: { event: 'pause' },
  });
  return getTask(tx, actor.principal.workspaceId, key);
}

/** After a comment or an edit here: pass it on if the task lives on an executor. */
export async function forwardToExecutor(
  tx: Db,
  task: { id: string; workspaceId: string; executorId: string | null; executorTaskId: string | null },
  what: { comment: string } | { title?: string; objective?: string },
) {
  if (!task.executorId || !task.executorTaskId) return false;
  const [executor] = await tx.select().from(executors).where(eq(executors.id, task.executorId));
  if (!executor || executor.revokedAt) return false;
  const t = tx as unknown as Tx;
  if ('comment' in what) {
    await enqueue(t, executor, {
      purpose: 'post-message',
      taskId: task.id,
      method: 'POST',
      path: `/api/tasks/${encodeURIComponent(task.executorTaskId)}/messages`,
      body: { content: what.comment },
    });
  } else {
    await enqueue(t, executor, {
      purpose: 'update-details',
      taskId: task.id,
      method: 'PATCH',
      path: `/api/tasks/${encodeURIComponent(task.executorTaskId)}`,
      body: what,
    });
  }
  return true;
}
