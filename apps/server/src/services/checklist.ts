import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db, Tx } from '../db/client.js';
import { taskMessages, tasks } from '../db/schema.js';
import { CHECKLIST_STATUSES, type ChecklistItem, type ChecklistStatus } from '../protocol/index.js';
import type { Actor } from './projects.js';
import { badRequest, conflict } from './errors.js';
import { appendMessage, getTask, STATUS_MERGE_WINDOW_MS, type TaskView } from './tasks.js';

export const MAX_CHECKLIST_ITEMS = 200;
export const MAX_CHECKLIST_TEXT = 1_000;

/** One item as a client sends it: an id keeps an existing item, no id adds one. */
export interface ChecklistItemInput {
  id?: string;
  text: string;
  status?: ChecklistStatus;
}

/**
 * A person writes the checklist of a task no executor works on: adds,
 * ticks, rewords, reorders and removes items by sending the whole list.
 * The rule is the status's (protocol v1): once the task is sent to an
 * executor, the checklist goes with it and from then on is the executor's,
 * mirrored here. Every real change leaves a system message with before and after.
 */
export async function setTaskChecklist(
  db: Db,
  actor: Actor,
  key: string,
  input: ChecklistItemInput[],
): Promise<TaskView> {
  const workspaceId = actor.principal.workspaceId;
  const current = await getTask(db, workspaceId, key);
  if (current.executorId) {
    throw conflict('The checklist of this task comes from its executor');
  }
  if (input.length > MAX_CHECKLIST_ITEMS) throw badRequest(`At most ${MAX_CHECKLIST_ITEMS} checklist items`);
  const known = new Map(current.checklist.map((i) => [i.id, i]));
  const seen = new Set<string>();
  const next: ChecklistItem[] = input.map((i) => {
    const text = i.text.trim();
    if (!text) throw badRequest('A checklist item needs text');
    if (text.length > MAX_CHECKLIST_TEXT) throw badRequest(`A checklist item is at most ${MAX_CHECKLIST_TEXT} characters`);
    if (i.status !== undefined && !(CHECKLIST_STATUSES as readonly string[]).includes(i.status)) {
      throw badRequest(`Unknown checklist status ${i.status}`);
    }
    if (i.id !== undefined) {
      if (!known.has(i.id)) throw badRequest(`Unknown checklist item ${i.id}`);
      if (seen.has(i.id)) throw badRequest(`Checklist item ${i.id} appears twice`);
      seen.add(i.id);
    }
    const old = i.id !== undefined ? known.get(i.id) : undefined;
    return { id: i.id ?? randomUUID(), text, status: i.status ?? old?.status ?? 'pending' };
  });
  if (JSON.stringify(next) === JSON.stringify(current.checklist)) return current;
  await db.transaction(async (tx) => {
    // The condition holds in the same statement: a task sent to an executor meanwhile is left alone.
    const written = await tx
      .update(tasks)
      .set({ checklist: next, updatedAt: new Date() })
      .where(and(eq(tasks.id, current.id), isNull(tasks.executorId)))
      .returning({ id: tasks.id });
    if (written.length === 0) throw conflict('The task was just sent to an executor');
    await recordChecklistEdit(tx, actor, current, current.checklist, next);
  });
  return getTask(db, workspaceId, key);
}

/**
 * Writes a checklist edit on the timeline. As with manual status moves,
 * edits by the same person less than a minute apart are one entry: the last
 * one is rewritten to go from where it started, and removed if the
 * checklist is back where it started.
 */
async function recordChecklistEdit(
  tx: Tx,
  actor: Actor,
  task: TaskView,
  before: ChecklistItem[],
  after: ChecklistItem[],
) {
  const [last] = await tx
    .select()
    .from(taskMessages)
    .where(eq(taskMessages.taskId, task.id))
    .orderBy(desc(taskMessages.n))
    .limit(1);
  const meta = (last?.meta ?? {}) as { event?: string; before?: ChecklistItem[]; after?: ChecklistItem[] };
  const merge =
    last &&
    last.type === 'system' &&
    meta.event === 'checklist' &&
    last.authorKind === 'user' &&
    last.authorUserId === actor.principal.userId &&
    JSON.stringify(meta.after) === JSON.stringify(before) &&
    Date.now() - last.createdAt.getTime() < STATUS_MERGE_WINDOW_MS;
  const from = merge ? (meta.before ?? []) : before;
  if (merge && JSON.stringify(from) === JSON.stringify(after)) {
    await tx.delete(taskMessages).where(eq(taskMessages.id, last.id));
    return;
  }
  const entry = {
    content: `${actor.principal.name} ${describe(from, after)}.`,
    meta: { event: 'checklist', client: actor.client, before: from, after },
  };
  if (merge) {
    await tx.update(taskMessages).set({ ...entry, createdAt: new Date() }).where(eq(taskMessages.id, last.id));
  } else {
    await appendMessage(tx, task, { type: 'system', authorKind: 'user', authorUserId: actor.principal.userId, ...entry });
  }
}

/** "added 1 checklist item, ticked 2" for the timeline. */
function describe(before: ChecklistItem[], after: ChecklistItem[]): string {
  const old = new Map(before.map((i) => [i.id, i]));
  const kept = new Set(after.map((i) => i.id));
  let added = 0;
  let edited = 0;
  let done = 0;
  let reopened = 0;
  for (const i of after) {
    const o = old.get(i.id);
    if (!o) {
      added++;
      continue;
    }
    if (o.text !== i.text) edited++;
    if (o.status !== i.status) {
      if (i.status === 'done' || i.status === 'skipped') done++;
      else reopened++;
    }
  }
  const removed = before.filter((i) => !kept.has(i.id)).length;
  const parts: string[] = [];
  const n = (count: number, verb: string) => {
    if (count) parts.push(`${verb} ${count} checklist item${count === 1 ? '' : 's'}`);
  };
  n(added, 'added');
  n(edited, 'reworded');
  n(done, 'checked off');
  n(reopened, 'reopened');
  n(removed, 'removed');
  return parts.length ? parts.join(', ') : 'reordered the checklist';
}
