import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client.js';
import { taskLinks, taskMessages, tasks } from '../db/schema.js';
import type { TaskStatus } from '../protocol/index.js';
import type { Actor } from './projects.js';
import { badRequest, conflict, notFound } from './errors.js';
import { appendMessage, getTask, STATUS_MERGE_WINDOW_MS, type Task } from './tasks.js';

/** How a task stands to a linked one. `required_by` is `depends_on` seen from the other side. */
export const TASK_RELATIONS = ['depends_on', 'required_by', 'relates_to'] as const;
export type TaskRelation = (typeof TASK_RELATIONS)[number];

/** One link as seen from a task: the relation and the task at the other end. */
export interface TaskLinkView {
  relation: TaskRelation;
  key: string;
  title: string;
  status: TaskStatus;
  archived: boolean;
}

const INVERSE: Record<TaskRelation, TaskRelation> = {
  depends_on: 'required_by',
  required_by: 'depends_on',
  relates_to: 'relates_to',
};

const WORDS: Record<TaskRelation, string> = {
  depends_on: 'depends on',
  required_by: 'is required by',
  relates_to: 'relates to',
};

export async function listTaskLinks(db: Db, workspaceId: string, key: string): Promise<TaskLinkView[]> {
  const task = await getTask(db, workspaceId, key);
  const rows = await db
    .select({
      type: taskLinks.type,
      from: taskLinks.taskId,
      key: tasks.key,
      title: tasks.title,
      status: tasks.status,
      archived: tasks.archived,
    })
    .from(taskLinks)
    .innerJoin(
      tasks,
      or(
        and(eq(taskLinks.taskId, task.id), eq(tasks.id, taskLinks.linkedTaskId)),
        and(eq(taskLinks.linkedTaskId, task.id), eq(tasks.id, taskLinks.taskId)),
      ),
    )
    .where(eq(taskLinks.workspaceId, workspaceId))
    .orderBy(taskLinks.createdAt, tasks.key);
  return rows
    .map(({ type, from, ...other }) => ({
      relation: type === 'depends_on' && from !== task.id ? ('required_by' as const) : type,
      ...other,
    }))
    .sort((a, b) => TASK_RELATIONS.indexOf(a.relation) - TASK_RELATIONS.indexOf(b.relation));
}

const pair = (a: string, b: string) =>
  or(
    and(eq(taskLinks.taskId, a), eq(taskLinks.linkedTaskId, b)),
    and(eq(taskLinks.taskId, b), eq(taskLinks.linkedTaskId, a)),
  );

/** Links of a workspace change one at a time, so two people cannot close a loop between them. */
async function lockLinks(tx: Tx, workspaceId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`task_links:${workspaceId}`}, 0))`);
}

/** Whether `from` depends on `to`, directly or through other tasks. */
async function dependsOn(tx: Tx, from: string, to: string): Promise<boolean> {
  const seen = new Set([from]);
  let level = [from];
  while (level.length) {
    const rows = await tx
      .select({ id: taskLinks.linkedTaskId })
      .from(taskLinks)
      .where(and(eq(taskLinks.type, 'depends_on'), inArray(taskLinks.taskId, level)));
    level = [...new Set(rows.map((r) => r.id))].filter((id) => !seen.has(id));
    if (level.includes(to)) return true;
    for (const id of level) seen.add(id);
  }
  return false;
}

/**
 * Links two tasks of the workspace. A link is information: it neither holds
 * a task back nor starts one. Both timelines record it.
 */
export async function linkTasks(
  db: Db,
  actor: Actor,
  key: string,
  relation: TaskRelation,
  otherKey: string,
): Promise<TaskLinkView[]> {
  const workspaceId = actor.principal.workspaceId;
  const task = await getTask(db, workspaceId, key);
  const other = await getTask(db, workspaceId, otherKey.trim());
  if (task.id === other.id) throw badRequest('A task cannot be linked to itself');
  await db.transaction(async (tx) => {
    await lockLinks(tx, workspaceId);
    const [existing] = await tx.select().from(taskLinks).where(pair(task.id, other.id));
    if (existing) throw conflict(`${task.key} and ${other.key} are already linked: remove that link first`);
    const [from, to] = relation === 'required_by' ? [other, task] : [task, other];
    if (relation !== 'relates_to' && (await dependsOn(tx, to.id, from.id))) {
      throw conflict(`${to.key} already depends on ${from.key} through other tasks: this link would close a loop`);
    }
    await tx.insert(taskLinks).values({
      workspaceId,
      taskId: from.id,
      linkedTaskId: to.id,
      type: relation === 'relates_to' ? 'relates_to' : 'depends_on',
    });
    await recordLink(tx, actor, task, relation, other, 'added');
    await recordLink(tx, actor, other, INVERSE[relation], task, 'added');
  });
  return listTaskLinks(db, workspaceId, task.key);
}

/** Removes the link between two tasks, whichever side it was added from. */
export async function unlinkTasks(db: Db, actor: Actor, key: string, otherKey: string): Promise<TaskLinkView[]> {
  const workspaceId = actor.principal.workspaceId;
  const task = await getTask(db, workspaceId, key);
  const other = await getTask(db, workspaceId, otherKey.trim());
  await db.transaction(async (tx) => {
    await lockLinks(tx, workspaceId);
    const [gone] = await tx.delete(taskLinks).where(pair(task.id, other.id)).returning();
    if (!gone) throw notFound(`A link between ${task.key} and ${other.key}`);
    const relation: TaskRelation =
      gone.type === 'relates_to' ? 'relates_to' : gone.taskId === task.id ? 'depends_on' : 'required_by';
    await recordLink(tx, actor, task, relation, other, 'removed');
    await recordLink(tx, actor, other, INVERSE[relation], task, 'removed');
  });
  return listTaskLinks(db, workspaceId, task.key);
}

/**
 * Writes a link change on one task's timeline. As with manual status moves,
 * a quick correction is not news: undoing one's own change less than a
 * minute later removes its entry instead of adding another.
 */
async function recordLink(
  tx: Tx,
  actor: Actor,
  task: Task,
  relation: TaskRelation,
  other: Task,
  change: 'added' | 'removed',
) {
  const link = { relation, key: other.key };
  const [last] = await tx
    .select()
    .from(taskMessages)
    .where(eq(taskMessages.taskId, task.id))
    .orderBy(desc(taskMessages.n))
    .limit(1);
  const meta = (last?.meta ?? {}) as { event?: string; before?: typeof link | null; after?: typeof link | null };
  const undone = change === 'added' ? meta.before : meta.after;
  if (
    last &&
    last.type === 'system' &&
    meta.event === 'link' &&
    last.authorKind === 'user' &&
    last.authorUserId === actor.principal.userId &&
    undone?.key === link.key &&
    undone.relation === link.relation &&
    Date.now() - last.createdAt.getTime() < STATUS_MERGE_WINDOW_MS
  ) {
    await tx.delete(taskMessages).where(eq(taskMessages.id, last.id));
    return;
  }
  await appendMessage(tx, task, {
    type: 'system',
    authorKind: 'user',
    authorUserId: actor.principal.userId,
    content: `${actor.principal.name} ${change} a link: ${WORDS[relation]} ${other.key}.`,
    meta: {
      event: 'link',
      client: actor.client,
      before: change === 'removed' ? link : null,
      after: change === 'added' ? link : null,
    },
  });
}
