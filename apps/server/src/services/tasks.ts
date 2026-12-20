import { and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Db, Tx } from '../db/client.js';
import { agents, executors, projects, taskMessages, tasks, users } from '../db/schema.js';
import { TASK_STATUSES, type TaskMessageType, type TaskStatus } from '../protocol/index.js';
import type { Actor } from './projects.js';
import { getProject } from './projects.js';
import { badRequest, conflict, notFound } from './errors.js';

export type Task = typeof tasks.$inferSelect;
export type TaskMessage = typeof taskMessages.$inferSelect;

export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Longest content stored for one message, as in caretaker. */
export const MAX_MESSAGE_CHARS = 100_000;

export interface TaskInput {
  title: string;
  objective?: string;
  priority?: Priority;
  labels?: string[];
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
}

export type TaskPatch = Partial<TaskInput> & { archived?: boolean };

export interface TaskFilter {
  projectSlug?: string;
  status?: TaskStatus[];
  assigneeAgentId?: string;
  assigneeUserId?: string;
  includeArchived?: boolean;
  q?: string;
  limit?: number;
}

/** A task with the names the list and detail views show next to it. */
export interface TaskView extends Task {
  projectSlug: string;
  projectName: string;
  assigneeAgentName: string | null;
  assigneeUserName: string | null;
  /** The executor the task was sent to, if any. */
  executorName: string | null;
}

const taskViewColumns = {
  task: tasks,
  projectSlug: projects.slug,
  projectName: projects.name,
  assigneeAgentName: agents.name,
  assigneeUserName: users.name,
  executorName: executors.name,
};

function toView(row: {
  task: Task;
  projectSlug: string;
  projectName: string;
  assigneeAgentName: string | null;
  assigneeUserName: string | null;
  executorName: string | null;
}): TaskView {
  const { task, ...rest } = row;
  return { ...task, ...rest };
}

function cleanLabels(labels: string[] | undefined): string[] | undefined {
  if (!labels) return undefined;
  return [...new Set(labels.map((l) => l.trim()).filter(Boolean))];
}

function truncate(content: string): string {
  if (content.length <= MAX_MESSAGE_CHARS) return content;
  const omitted = content.length - MAX_MESSAGE_CHARS;
  return `${content.slice(0, MAX_MESSAGE_CHARS)}\n[truncated: ${omitted} characters omitted]`;
}

async function checkAssignees(db: Db, workspaceId: string, input: TaskPatch) {
  if (input.assigneeAgentId) {
    const [a] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.id, input.assigneeAgentId), eq(agents.workspaceId, workspaceId)));
    if (!a) throw badRequest('Unknown agent');
  }
  if (input.assigneeUserId) {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.assigneeUserId));
    if (!u) throw badRequest('Unknown user');
  }
}

export async function listTasks(db: Db, workspaceId: string, filter: TaskFilter = {}): Promise<TaskView[]> {
  const conds: SQL[] = [eq(tasks.workspaceId, workspaceId)];
  if (filter.projectSlug) conds.push(eq(projects.slug, filter.projectSlug));
  if (filter.status?.length) conds.push(inArray(tasks.status, filter.status));
  if (filter.assigneeAgentId) conds.push(eq(tasks.assigneeAgentId, filter.assigneeAgentId));
  if (filter.assigneeUserId) conds.push(eq(tasks.assigneeUserId, filter.assigneeUserId));
  if (!filter.includeArchived) conds.push(eq(tasks.archived, false));
  if (filter.q?.trim()) {
    const like = `%${filter.q.trim().replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    conds.push(or(ilike(tasks.title, like), ilike(tasks.key, like))!);
  }
  const rows = await db
    .select(taskViewColumns)
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(agents, eq(agents.id, tasks.assigneeAgentId))
    .leftJoin(users, eq(users.id, tasks.assigneeUserId))
    .leftJoin(executors, eq(executors.id, tasks.executorId))
    .where(and(...conds))
    .orderBy(desc(tasks.updatedAt))
    .limit(Math.min(filter.limit ?? 500, 500));
  return rows.map(toView);
}

export async function getTask(db: Db, workspaceId: string, key: string): Promise<TaskView> {
  const [row] = await db
    .select(taskViewColumns)
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(agents, eq(agents.id, tasks.assigneeAgentId))
    .leftJoin(users, eq(users.id, tasks.assigneeUserId))
    .leftJoin(executors, eq(executors.id, tasks.executorId))
    .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.key, key)));
  if (!row) throw notFound(`Task ${key}`);
  return toView(row);
}


/** Appends one message to a task's timeline, numbering it inside the transaction. */
export async function appendMessage(
  tx: Tx,
  task: { id: string; workspaceId: string },
  msg: {
    type: TaskMessageType;
    authorKind: 'user' | 'agent' | 'executor' | 'system';
    authorUserId?: string | null;
    authorLabel?: string | null;
    content: string;
    meta?: Record<string, unknown>;
    executorMessageId?: string | null;
  },
): Promise<TaskMessage> {
  const [{ n }] = await tx
    .update(tasks)
    .set({ nextMessageN: sql`${tasks.nextMessageN} + 1`, updatedAt: new Date() })
    .where(eq(tasks.id, task.id))
    .returning({ n: sql<number>`${tasks.nextMessageN} - 1` });
  const [row] = await tx
    .insert(taskMessages)
    .values({
      workspaceId: task.workspaceId,
      taskId: task.id,
      n,
      type: msg.type,
      authorKind: msg.authorKind,
      authorUserId: msg.authorUserId ?? null,
      authorLabel: msg.authorLabel ?? null,
      content: truncate(msg.content),
      meta: msg.meta ?? {},
      executorMessageId: msg.executorMessageId ?? null,
    })
    .returning();
  return row;
}

export async function createTask(
  db: Db,
  actor: Actor,
  projectSlug: string,
  input: TaskInput,
): Promise<TaskView> {
  const workspaceId = actor.principal.workspaceId;
  const title = input.title?.trim();
  if (!title) throw badRequest('title is required');
  const project = await getProject(db, workspaceId, projectSlug);
  if (project.archived) throw badRequest(`Project ${projectSlug} is archived`);
  await checkAssignees(db, workspaceId, input);
  const key = await db.transaction(async (tx) => {
    // Row lock on the project: two creates never get the same number.
    const [{ seq }] = await tx
      .update(projects)
      .set({ nextTaskSeq: sql`${projects.nextTaskSeq} + 1` })
      .where(eq(projects.id, project.id))
      .returning({ seq: sql<number>`${projects.nextTaskSeq} - 1` });
    const key = `${project.slug}-${seq}`;
    const [task] = await tx
      .insert(tasks)
      .values({
        workspaceId,
        projectId: project.id,
        key,
        seq,
        title,
        objective: input.objective ?? '',
        priority: input.priority ?? 'none',
        labels: cleanLabels(input.labels) ?? [],
        assigneeAgentId: input.assigneeAgentId ?? project.defaultAgentId ?? null,
        assigneeUserId: input.assigneeUserId ?? null,
        reporterUserId: actor.principal.userId,
      })
      .returning();
    await appendMessage(tx, task, {
      type: 'system',
      authorKind: 'user',
      authorUserId: actor.principal.userId,
      content: `Task created by ${actor.principal.name}.`,
      meta: { event: 'created', client: actor.client },
    });
    return key;
  });
  return getTask(db, workspaceId, key);
}

const PATCHABLE = [
  'title',
  'objective',
  'priority',
  'labels',
  'assigneeAgentId',
  'assigneeUserId',
  'archived',
] as const;

/**
 * Edits the fields the tracker owns. Status, checklist and branch belong to
 * the executor in protocol v1 and are not editable here (a person moves the
 * status of a task that is not on an executor with `setTaskStatus`). Every real change
 * leaves a system message on the timeline with before and after.
 */
export async function updateTask(db: Db, actor: Actor, key: string, patch: TaskPatch): Promise<TaskView> {
  const workspaceId = actor.principal.workspaceId;
  const current = await getTask(db, workspaceId, key);
  if (patch.title !== undefined && !patch.title.trim()) throw badRequest('title cannot be blank');
  if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) {
    throw badRequest('Unknown priority');
  }
  await checkAssignees(db, workspaceId, patch);
  const next: TaskPatch = {
    ...patch,
    title: patch.title?.trim(),
    labels: cleanLabels(patch.labels),
  };
  const changes: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  for (const field of PATCHABLE) {
    const value = next[field];
    if (value === undefined) continue;
    const old = current[field];
    if (JSON.stringify(value) === JSON.stringify(old)) continue;
    changes[field] = value;
    before[field] = old;
  }
  if (Object.keys(changes).length === 0) return current;
  await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(tasks.id, current.id));
    await appendMessage(tx, current, {
      type: 'system',
      authorKind: 'user',
      authorUserId: actor.principal.userId,
      content: `${actor.principal.name} changed ${Object.keys(changes).join(', ')}.`,
      meta: { event: 'updated', client: actor.client, before, after: changes },
    });
  });
  return getTask(db, workspaceId, key);
}

/** Moves by the same person closer together than this are one entry on the timeline. */
export const STATUS_MERGE_WINDOW_MS = 60_000;

/**
 * Writes a manual status move on the timeline. A quick correction is not
 * news: when the timeline ends with this person's own move, made less than
 * a minute ago, that entry is rewritten to go from where it started to the
 * new status, and removed if the task is back where it started.
 */
async function recordStatusMove(tx: Tx, actor: Actor, task: Task, before: TaskStatus, after: TaskStatus) {
  const [last] = await tx
    .select()
    .from(taskMessages)
    .where(eq(taskMessages.taskId, task.id))
    .orderBy(desc(taskMessages.n))
    .limit(1);
  const meta = (last?.meta ?? {}) as { event?: string; before?: TaskStatus; after?: TaskStatus };
  const merge =
    last &&
    last.type === 'system' &&
    meta.event === 'status' &&
    last.authorKind === 'user' &&
    last.authorUserId === actor.principal.userId &&
    meta.after === before &&
    Date.now() - last.createdAt.getTime() < STATUS_MERGE_WINDOW_MS;
  if (merge && meta.before === after) {
    await tx.delete(taskMessages).where(eq(taskMessages.id, last.id));
    return;
  }
  const from = merge ? meta.before! : before;
  const entry = {
    content: `${actor.principal.name} moved the task from ${from} to ${after}.`,
    meta: { event: 'status', client: actor.client, before: from, after },
  };
  if (merge) {
    await tx.update(taskMessages).set({ ...entry, createdAt: new Date() }).where(eq(taskMessages.id, last.id));
  } else {
    await appendMessage(tx, task, { type: 'system', authorKind: 'user', authorUserId: actor.principal.userId, ...entry });
  }
}

/**
 * A person moves a task that no executor works on, such as one done by
 * people. Once a task has been sent to an executor its status is the
 * executor's (protocol v1): the person activates or pauses it instead.
 */
export async function setTaskStatus(db: Db, actor: Actor, key: string, status: TaskStatus): Promise<TaskView> {
  if (!(TASK_STATUSES as readonly string[]).includes(status)) throw badRequest(`Unknown status ${status}`);
  const workspaceId = actor.principal.workspaceId;
  const current = await getTask(db, workspaceId, key);
  if (current.executorId) {
    throw conflict('The status of this task comes from its executor: activate or pause it instead');
  }
  if (current.status === status) return current;
  await db.transaction(async (tx) => {
    // The condition holds in the same statement: a task sent to an executor meanwhile is left alone.
    const moved = await tx
      .update(tasks)
      .set({ status, blockedReason: null, updatedAt: new Date() })
      .where(and(eq(tasks.id, current.id), isNull(tasks.executorId)))
      .returning({ id: tasks.id });
    if (moved.length === 0) throw conflict('The task was just sent to an executor');
    await recordStatusMove(tx, actor, current, current.status, status);
  });
  return getTask(db, workspaceId, key);
}

export async function addComment(
  db: Db,
  actor: Actor,
  key: string,
  content: string,
  opts: { forwarded?: boolean } = {},
): Promise<TaskMessage> {
  if (!content.trim()) throw badRequest('content is required');
  const task = await getTask(db, actor.principal.workspaceId, key);
  return db.transaction((tx) =>
    appendMessage(tx, task, {
      type: 'chat',
      authorKind: 'user',
      authorUserId: actor.principal.userId,
      authorLabel: actor.principal.name,
      content,
      // forwarded: also sent to the executor, whose copy is linked when it comes back.
      meta: { client: actor.client, ...(opts.forwarded ? { forwarded: true } : {}) },
    }),
  );
}

/** The timeline in pages: messages with `n` greater than `after`, oldest first. */
export async function listMessages(
  db: Db,
  workspaceId: string,
  key: string,
  page: { after?: number; limit?: number } = {},
): Promise<TaskMessage[]> {
  const task = await getTask(db, workspaceId, key);
  const conds: SQL[] = [eq(taskMessages.taskId, task.id)];
  if (page.after !== undefined) conds.push(gt(taskMessages.n, page.after));
  return db
    .select()
    .from(taskMessages)
    .where(and(...conds))
    .orderBy(asc(taskMessages.n))
    .limit(Math.min(Math.max(page.limit ?? 200, 1), 500));
}

export function parseStatuses(value: string | undefined): TaskStatus[] | undefined {
  if (!value) return undefined;
  const list = value.split(',').map((s) => s.trim());
  for (const s of list) {
    if (!(TASK_STATUSES as readonly string[]).includes(s)) throw badRequest(`Unknown status ${s}`);
  }
  return list as TaskStatus[];
}
