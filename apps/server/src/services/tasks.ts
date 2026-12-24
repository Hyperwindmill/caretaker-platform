import { and, arrayOverlaps, asc, count, desc, eq, gt, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db, Tx } from '../db/client.js';
import { agents, connectors, executors, milestones, projects, taskMessages, tasks, taskSources, users } from '../db/schema.js';
import { managesExecutor } from './executors.js';
import { TASK_STATUSES, type TaskMessageType, type TaskStatus } from '../protocol/index.js';
import type { Actor } from './projects.js';
import { getProject } from './projects.js';
import { badRequest, conflict, notFound } from './errors.js';
import { dropDone, notify, notifyFollowers, type InboxKind } from './notify.js';
import { getMilestone } from './milestones.js';
import { findMentions, listPeople } from './people.js';
import { excerpt } from './text.js';
import { resolveText, type TextQuery } from './text_query.js';
import type { ConnectorType } from '../connectors/types.js';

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
  /** One of the project's milestones, still open. */
  milestoneId?: string | null;
}

export type TaskPatch = Partial<TaskInput> & { archived?: boolean; agentNotes?: string };

export interface TaskFilter {
  projectSlug?: string;
  status?: TaskStatus[];
  assigneeAgentId?: string;
  assigneeUserId?: string;
  /** Only the tasks this connector brought in, or with `none` only those that came from nowhere else. */
  source?: string;
  milestoneId?: string;
  includeArchived?: boolean;
  /** Words, phrases and `field:value` filters, or a task's key: see text_query.ts. */
  q?: string;
  /** Draft tasks that this search finds are a backlog: only those, or all the others. */
  backlog?: { search: TextQuery; only: boolean };
  /** These tasks only. */
  ids?: string[];
  /** Tasks of these projects only. */
  projectIds?: string[];
  /** Tasks with at least one of these labels. */
  labels?: string[];
  /** Leaves out the tasks of archived projects. */
  liveProjects?: boolean;
  limit?: number;
  /** Latest activity first (default), or the most urgent first and then the oldest. */
  order?: 'activity' | 'priority';
}

/** Where an external task comes from, as people see it. */
export interface SourceView {
  /** Null once the connector was removed: from then on the task is ours to edit. */
  connectorId: string | null;
  type: ConnectorType;
  /** The connector's name. */
  name: string;
  key: string;
  url: string;
  state: string;
  reporter: string | null;
  closedAt: Date | null;
  missingAt: Date | null;
  checkedAt: Date;
  /** The title and text the executor still has, when they changed since: a person sends the new ones. */
  outdated: { title: string; objective: string } | null;
}

/** A task with the names the list and detail views show next to it. */
export interface TaskView extends Task {
  projectSlug: string;
  projectName: string;
  assigneeAgentName: string | null;
  assigneeUserName: string | null;
  reporterName: string | null;
  /** Who `updatedAt` is about: a person, an executor or another tracker. Null when unknown. */
  updatedBy: string | null;
  /** The executor the task was sent to, if any. */
  executorName: string | null;
  /** Whether the person asking manages that executor, and so can resume the task. */
  managesExecutor: boolean;
  /** Set on a task that a connector brought in. */
  source: SourceView | null;
  milestoneName: string | null;
}

const reporters = alias(users, 'reporters');
const editors = alias(users, 'editors');

const taskViewColumns = {
  task: tasks,
  projectSlug: projects.slug,
  projectName: projects.name,
  assigneeAgentName: agents.name,
  assigneeUserName: users.name,
  reporterName: reporters.name,
  editorName: editors.name,
  executorName: executors.name,
  managesExecutor,
  source: taskSources,
  connectorName: connectors.name,
  milestoneName: milestones.name,
};

function toView(row: {
  task: Task;
  projectSlug: string;
  projectName: string;
  assigneeAgentName: string | null;
  assigneeUserName: string | null;
  reporterName: string | null;
  editorName: string | null;
  executorName: string | null;
  managesExecutor: boolean;
  source: typeof taskSources.$inferSelect | null;
  connectorName: string | null;
  milestoneName: string | null;
}): TaskView {
  const { task, source, connectorName, editorName, ...rest } = row;
  const updatedBy = {
    user: editorName,
    agent: rest.assigneeAgentName ?? 'An agent',
    executor: rest.executorName ?? 'An executor',
    external: connectorName ?? source?.connectorName ?? 'Another tracker',
    system: 'The tracker',
  };
  return {
    ...task,
    ...rest,
    updatedBy: task.updatedByKind && updatedBy[task.updatedByKind],
    source: source && toSource(task, source, connectorName),
  };
}

function toSource(task: Task, s: typeof taskSources.$inferSelect, connectorName: string | null): SourceView {
  const changed = !!task.executorTaskId && !!s.sent && (s.sent.title !== task.title || s.sent.objective !== task.objective);
  return {
    connectorId: s.connectorId,
    type: s.type,
    name: connectorName ?? s.connectorName,
    key: s.externalKey,
    url: s.url,
    state: s.state,
    reporter: s.reporter,
    closedAt: s.closedAt,
    missingAt: s.missingAt,
    checkedAt: s.checkedAt,
    outdated: changed ? s.sent : null,
  };
}

function cleanLabels(labels: string[] | undefined): string[] | undefined {
  if (!labels) return undefined;
  return [...new Set(labels.map((l) => l.trim()).filter(Boolean))];
}

export function truncate(content: string): string {
  if (content.length <= MAX_MESSAGE_CHARS) return content;
  const omitted = content.length - MAX_MESSAGE_CHARS;
  return `${content.slice(0, MAX_MESSAGE_CHARS)}\n[truncated: ${omitted} characters omitted]`;
}

async function checkReferences(db: Db, workspaceId: string, projectId: string, input: TaskPatch) {
  if (input.assigneeAgentId) {
    const [a] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.id, input.assigneeAgentId), eq(agents.workspaceId, workspaceId)));
    if (!a) throw badRequest('Unknown agent');
  }
  if (input.assigneeUserId) {
    const people = await listPeople(db, workspaceId, projectId);
    if (!people.some((p) => p.id === input.assigneeUserId)) throw badRequest('That person does not see this project');
  }
  if (input.milestoneId) {
    const milestone = await getMilestone(db, workspaceId, input.milestoneId);
    if (milestone.projectId !== projectId) throw badRequest('That milestone belongs to another project');
    if (milestone.closedAt) throw badRequest(`Milestone ${milestone.name} is closed`);
  }
}

/** This task, by the key written in full, ours or the external tracker's. */
export const isKey = (key: string): SQL =>
  sql`(lower(${tasks.key}) = ${key} OR lower(${taskSources.externalKey}) = ${key})`;

/** The tasks a search finds: its filters, and its words wherever they are. */
function found(text: TextQuery): SQL {
  const conds = [...text.filters];
  if (text.key) {
    const like = `%${text.key.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    const ways: SQL[] = [ilike(tasks.title, like)];
    // Part of a key has a digit in it: a project's name alone is not all its tasks.
    if (/^\S*\d\S*$/.test(text.key)) ways.push(ilike(tasks.key, like), ilike(taskSources.externalKey, like));
    const hits = (term: string) => sql`${tasks.id} IN (SELECT h.task_id FROM search_hits(${term}::tsquery) h)`;
    // Each word may be in a different place: one in the title, one in a comment.
    if (text.terms.length || text.without.length) {
      ways.push(and(...text.terms.map(hits), ...text.without.map((t) => sql`NOT ${hits(t)}`))!);
    }
    conds.push(or(...ways)!);
  }
  return and(...conds) ?? sql`true`;
}

/** What a filter asks of `tasks` joined with `projects` and `taskSources`; `text` is its `q`, resolved. */
export function taskConditions(workspaceId: string, filter: TaskFilter, text: TextQuery | null): SQL | undefined {
  const conds: SQL[] = [eq(tasks.workspaceId, workspaceId)];
  if (filter.projectSlug) conds.push(eq(projects.slug, filter.projectSlug));
  if (filter.status?.length) conds.push(inArray(tasks.status, filter.status));
  if (filter.assigneeAgentId) conds.push(eq(tasks.assigneeAgentId, filter.assigneeAgentId));
  if (filter.assigneeUserId) conds.push(eq(tasks.assigneeUserId, filter.assigneeUserId));
  if (filter.source) conds.push(filter.source === 'none' ? isNull(taskSources.taskId) : eq(taskSources.connectorId, filter.source));
  if (filter.milestoneId) conds.push(eq(tasks.milestoneId, filter.milestoneId));
  // A task asked for by its key is found though archived.
  const asked = text?.key && isKey(text.key);
  const unlessAsked = (cond: SQL) => conds.push(asked ? or(cond, asked)! : cond);
  if (!filter.includeArchived) unlessAsked(eq(tasks.archived, false));
  if (text) conds.push(found(text));
  if (filter.backlog) {
    const waiting = and(eq(tasks.status, 'draft'), found(filter.backlog.search))!;
    conds.push(filter.backlog.only ? waiting : sql`(${waiting}) IS NOT TRUE`);
  }
  if (filter.ids) conds.push(inArray(tasks.id, filter.ids));
  if (filter.projectIds) conds.push(inArray(tasks.projectId, filter.projectIds));
  if (filter.labels?.length) conds.push(arrayOverlaps(tasks.labels, filter.labels));
  if (filter.liveProjects) unlessAsked(eq(projects.archived, false));
  return and(...conds);
}

/** How many tasks match, by status, whatever the filter's limit. */
export async function countTasks(db: Db, workspaceId: string, filter: TaskFilter = {}): Promise<Map<TaskStatus, number>> {
  const rows = await db
    .select({ status: tasks.status, n: count() })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(taskSources, eq(taskSources.taskId, tasks.id))
    .where(taskConditions(workspaceId, filter, await resolveText(db, workspaceId, filter.q)))
    .groupBy(tasks.status);
  return new Map(rows.map((r) => [r.status, r.n]));
}

export async function listTasks(db: Db, workspaceId: string, filter: TaskFilter = {}): Promise<TaskView[]> {
  const rows = await db
    .select(taskViewColumns)
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(agents, eq(agents.id, tasks.assigneeAgentId))
    .leftJoin(users, eq(users.id, tasks.assigneeUserId))
    .leftJoin(reporters, eq(reporters.id, tasks.reporterUserId))
    .leftJoin(editors, eq(editors.id, tasks.updatedByUserId))
    .leftJoin(executors, eq(executors.id, tasks.executorId))
    .leftJoin(taskSources, eq(taskSources.taskId, tasks.id))
    .leftJoin(connectors, eq(connectors.id, taskSources.connectorId))
    .leftJoin(milestones, eq(milestones.id, tasks.milestoneId))
    .where(taskConditions(workspaceId, filter, await resolveText(db, workspaceId, filter.q)))
    .orderBy(...(filter.order === 'priority' ? [desc(tasks.priority), asc(tasks.createdAt)] : [desc(tasks.updatedAt)]))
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
    .leftJoin(reporters, eq(reporters.id, tasks.reporterUserId))
    .leftJoin(editors, eq(editors.id, tasks.updatedByUserId))
    .leftJoin(executors, eq(executors.id, tasks.executorId))
    .leftJoin(taskSources, eq(taskSources.taskId, tasks.id))
    .leftJoin(connectors, eq(connectors.id, taskSources.connectorId))
    .leftJoin(milestones, eq(milestones.id, tasks.milestoneId))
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
    authorKind: TaskMessage['authorKind'];
    authorUserId?: string | null;
    authorLabel?: string | null;
    content: string;
    meta?: Record<string, unknown>;
    executorMessageId?: string | null;
    externalMessageId?: string | null;
    quotedMessageId?: string | null;
    /** When it was written, if not now. */
    createdAt?: Date;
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
      externalMessageId: msg.externalMessageId ?? null,
      ...(msg.createdAt ? { createdAt: msg.createdAt } : {}),
      quotedMessageId: msg.quotedMessageId ?? null,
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
  await checkReferences(db, workspaceId, project.id, input);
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
        milestoneId: input.milestoneId ?? null,
        reporterUserId: actor.principal.userId,
      })
      .returning();
    const created = await appendMessage(tx, task, {
      type: 'system',
      authorKind: 'user',
      authorUserId: actor.principal.userId,
      content: `Task created by ${actor.principal.name}.`,
      meta: { event: 'created', client: actor.client },
    });
    await notifyAssignee(tx, actor, task, created, task.assigneeUserId);
    return key;
  });
  return getTask(db, workspaceId, key);
}

async function notifyAssignee(tx: Tx, actor: Actor, task: Task, message: TaskMessage, userId: string | null | undefined) {
  if (userId && userId !== actor.principal.userId) await notify(tx, task, message.id, new Map([[userId, 'assigned']]));
}

/** Field names as the timeline says them, where they differ from the API's. */
const FIELD_WORDS: Record<string, string> = {
  assigneeAgentId: 'agent',
  assigneeUserId: 'assignee',
  milestoneId: 'milestone',
  agentNotes: 'notes for the agent',
};

const PATCHABLE = [
  'title',
  'objective',
  'priority',
  'labels',
  'assigneeAgentId',
  'assigneeUserId',
  'milestoneId',
  'archived',
  'agentNotes',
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
  // Who is already on the task may have lost the project since, and its milestone may be closed: sending them again is no change.
  const referenced = { ...patch };
  if (patch.assigneeUserId === current.assigneeUserId) delete referenced.assigneeUserId;
  if (patch.milestoneId === current.milestoneId) delete referenced.milestoneId;
  await checkReferences(db, workspaceId, current.projectId, referenced);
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
  if (current.source?.connectorId && ('title' in changes || 'objective' in changes)) {
    throw conflict(`The title and text of this task come from ${current.source.name}: change them there`);
  }
  if ('agentNotes' in changes && !current.source) {
    throw badRequest('Notes for the agent are for external tasks: write in the objective');
  }
  await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(tasks.id, current.id));
    const message = await appendMessage(tx, current, {
      type: 'system',
      authorKind: 'user',
      authorUserId: actor.principal.userId,
      content: `${actor.principal.name} changed ${Object.keys(changes)
        .map((f) => FIELD_WORDS[f] ?? f)
        .join(', ')}.`,
      meta: { event: 'updated', client: actor.client, before, after: changes },
    });
    await notifyAssignee(tx, actor, current, message, changes.assigneeUserId as string | null | undefined);
  });
  return getTask(db, workspaceId, key);
}

/** Moves by the same person closer together than this are one entry on the timeline. */
export const STATUS_MERGE_WINDOW_MS = 60_000;

/**
 * Writes a manual status move on the timeline. A quick correction is not
 * news: when the timeline ends with this person's own move, made less than
 * a minute ago, that entry is rewritten to go from where it started to the
 * new status, and removed if the task is back where it started. A task
 * finished by someone else goes to its followers' inboxes.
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
  let messageId: string;
  if (merge) {
    messageId = last.id;
    await tx.update(taskMessages).set({ ...entry, createdAt: new Date() }).where(eq(taskMessages.id, last.id));
    await dropDone(tx, messageId);
  } else {
    const message = await appendMessage(tx, task, { type: 'system', authorKind: 'user', authorUserId: actor.principal.userId, ...entry });
    messageId = message.id;
  }
  if (after === 'done') await notifyFollowers(tx, task, messageId, 'done', actor.principal.userId);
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

/** The message a comment answers, as shown above it. */
export interface QuoteView {
  n: number;
  author: string;
  excerpt: string;
}

export type TaskMessageView = Omit<TaskMessage, 'quotedMessageId'> & { quote: QuoteView | null };

/** How much of a quoted message an executor's agents get, as a Markdown quote above the comment. */
const FORWARDED_QUOTE_CHARS = 2_000;

export function messageAuthor(m: { authorLabel: string | null; authorKind: string }): string {
  return m.authorLabel ?? m.authorKind;
}

export function toQuote(m: Pick<TaskMessage, 'n' | 'authorLabel' | 'authorKind' | 'content'>): QuoteView {
  return { n: m.n, author: messageAuthor(m), excerpt: excerpt(m.content) };
}

/**
 * A person's comment. It can quote a message of the same task (by its `n`)
 * and mention people with @name: the quoted person, those mentioned and the
 * task's followers find it in their inbox. With `forwarded` the executor
 * gets the text too, with the quote written out: what to send is `outgoing`.
 */
export async function addComment(
  db: Db,
  actor: Actor,
  key: string,
  content: string,
  opts: { forwarded?: boolean; quote?: number } = {},
): Promise<{ message: TaskMessageView; outgoing: string }> {
  if (!content.trim()) throw badRequest('content is required');
  const { workspaceId, userId, name } = actor.principal;
  const task = await getTask(db, workspaceId, key);
  let quoted: TaskMessage | undefined;
  if (opts.quote !== undefined) {
    [quoted] = await db
      .select()
      .from(taskMessages)
      .where(and(eq(taskMessages.taskId, task.id), eq(taskMessages.n, opts.quote)));
    if (!quoted) throw badRequest(`${key} has no message ${opts.quote}`);
    if (quoted.type === 'system' || !quoted.content.trim()) throw badRequest('Only comments and agent messages can be quoted');
  }
  const mentions = findMentions(content, await listPeople(db, workspaceId, task.projectId));
  let outgoing = content;
  if (quoted) {
    const text = quoted.content.length > FORWARDED_QUOTE_CHARS ? `${quoted.content.slice(0, FORWARDED_QUOTE_CHARS)}…` : quoted.content;
    const lines = `${messageAuthor(quoted)} wrote:\n\n${text.trim()}`.split('\n');
    outgoing = `${lines.map((l) => `> ${l}`.trimEnd()).join('\n')}\n\n${content}`;
  }
  const recipients = new Map<string, InboxKind>();
  for (const id of [task.reporterUserId, task.assigneeUserId]) if (id) recipients.set(id, 'comment');
  for (const m of mentions) recipients.set(m.userId, 'mention');
  if (quoted?.authorUserId) recipients.set(quoted.authorUserId, 'quote');
  // One's own comment is not news, unless an agent holding one's token calls them by name.
  const calledByAgent = actor.client !== 'web' && mentions.some((m) => m.userId === userId);
  if (calledByAgent) recipients.set(userId, 'mention');
  else recipients.delete(userId);
  const message = await db.transaction(async (tx) => {
    const row = await appendMessage(tx, task, {
      type: 'chat',
      authorKind: 'user',
      authorUserId: userId,
      authorLabel: name,
      content,
      quotedMessageId: quoted?.id,
      meta: {
        client: actor.client,
        ...(mentions.length ? { mentions } : {}),
        // forwarded: also sent to the executor, whose copy is linked when it comes back.
        ...(opts.forwarded ? { forwarded: true } : {}),
        ...(opts.forwarded && quoted ? { forwardedAs: outgoing } : {}),
      },
    });
    await notify(tx, task, row.id, recipients);
    return row;
  });
  return { message: toMessageView(message, quoted), outgoing };
}

function toMessageView(message: TaskMessage, quoted: TaskMessage | null | undefined): TaskMessageView {
  const { quotedMessageId: _, ...rest } = message;
  return { ...rest, quote: quoted ? toQuote(quoted) : null };
}

/** The timeline in pages: messages with `n` greater than `after`, oldest first. */
export async function listMessages(
  db: Db,
  workspaceId: string,
  key: string,
  page: { after?: number; limit?: number } = {},
): Promise<TaskMessageView[]> {
  const task = await getTask(db, workspaceId, key);
  const conds: SQL[] = [eq(taskMessages.taskId, task.id)];
  if (page.after !== undefined) conds.push(gt(taskMessages.n, page.after));
  const quoted = alias(taskMessages, 'quoted');
  const rows = await db
    .select({ message: taskMessages, quoted })
    .from(taskMessages)
    .leftJoin(quoted, eq(quoted.id, taskMessages.quotedMessageId))
    .where(and(...conds))
    .orderBy(asc(taskMessages.n))
    .limit(Math.min(Math.max(page.limit ?? 200, 1), 500));
  return hideLinkedTasks(db, workspaceId, rows.map((r) => toMessageView(r.message, r.quoted)));
}

/** An entry about a link names the other task: not to someone who does not see that task's project. */
async function hideLinkedTasks(db: Db, workspaceId: string, messages: TaskMessageView[]): Promise<TaskMessageView[]> {
  const otherKey = (m: TaskMessageView) => {
    const meta = m.meta as { event?: string; before?: { key: string } | null; after?: { key: string } | null };
    return meta.event === 'link' ? (meta.after ?? meta.before)?.key : undefined;
  };
  const keys = [...new Set(messages.map(otherKey).filter((k): k is string => !!k))];
  if (keys.length === 0) return messages;
  const seen = await db
    .select({ key: tasks.key })
    .from(tasks)
    .where(and(eq(tasks.workspaceId, workspaceId), inArray(tasks.key, keys)));
  const visible = new Set(seen.map((t) => t.key));
  return messages.map((m) => {
    const key = otherKey(m);
    if (!key || visible.has(key)) return m;
    return { ...m, content: 'A link to a task in a private project changed.', meta: { event: 'link' } };
  });
}

export function parseStatuses(value: string | undefined): TaskStatus[] | undefined {
  if (!value) return undefined;
  const list = value.split(',').map((s) => s.trim());
  for (const s of list) {
    if (!(TASK_STATUSES as readonly string[]).includes(s)) throw badRequest(`Unknown status ${s}`);
  }
  return list as TaskStatus[];
}
