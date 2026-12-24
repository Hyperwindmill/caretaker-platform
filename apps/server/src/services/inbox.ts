import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db/client.js';
import { agents, executors, inboxItems, projects, taskMessages, tasks, users } from '../db/schema.js';
import type { TaskStatus } from '../protocol/index.js';
import type { Principal } from './auth.js';
import { managesExecutor } from './executors.js';
import { notFound } from './errors.js';
import type { InboxKind } from './notify.js';
import type { Mention } from './people.js';
import { getTask, messageAuthor, toQuote, type QuoteView } from './tasks.js';
import { excerpt } from './text.js';

/** Most entries one answer lists, newest first. */
export const MAX_INBOX_ITEMS = 200;

export interface BlockedTask {
  key: string;
  title: string;
  projectName: string;
  reason: string | null;
  agentName: string | null;
  executorName: string | null;
  /** Whether the person can resume it: it lives on an executor they manage. */
  canResume: boolean;
  since: Date;
}

export interface InboxItem {
  id: string;
  kind: InboxKind;
  read: boolean;
  createdAt: Date;
  task: { key: string; title: string; status: TaskStatus };
  message: { n: number; author: string; excerpt: string; mentions: Mention[]; quote: QuoteView | null };
}

const followedBy = (userId: string) => or(eq(tasks.assigneeUserId, userId), eq(tasks.reporterUserId, userId));
const blockedFor = (p: Principal) =>
  and(eq(tasks.workspaceId, p.workspaceId), eq(tasks.status, 'blocked'), eq(tasks.archived, false), followedBy(p.userId));
const mine = (p: Principal) => and(eq(inboxItems.workspaceId, p.workspaceId), eq(inboxItems.userId, p.userId));

/** What waits for a person: the blocked tasks they follow, and what they have not read. */
export async function countInbox(db: Db, principal: Principal): Promise<number> {
  const blocked = await db.$count(tasks, blockedFor(principal));
  const unread = await db.$count(inboxItems, and(mine(principal), isNull(inboxItems.readAt)));
  return blocked + unread;
}

export async function getInbox(
  db: Db,
  principal: Principal,
  opts: { includeRead?: boolean } = {},
): Promise<{ count: number; blocked: BlockedTask[]; items: InboxItem[] }> {
  return {
    count: await countInbox(db, principal),
    blocked: await listBlocked(db, principal),
    items: await listItems(db, principal, opts.includeRead ?? false),
  };
}

async function listBlocked(db: Db, principal: Principal): Promise<BlockedTask[]> {
  const rows = await db
    .select({
      id: tasks.id,
      key: tasks.key,
      title: tasks.title,
      projectName: projects.name,
      reason: tasks.blockedReason,
      agentName: agents.name,
      executorName: executors.name,
      executorTaskId: tasks.executorTaskId,
      managesExecutor,
      updatedAt: tasks.updatedAt,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(agents, eq(agents.id, tasks.assigneeAgentId))
    .leftJoin(executors, eq(executors.id, tasks.executorId))
    .where(blockedFor(principal));
  if (rows.length === 0) return [];
  // Since when: the last status entry of the timeline that says so.
  const moves = await db
    .selectDistinctOn([taskMessages.taskId], { taskId: taskMessages.taskId, at: taskMessages.createdAt })
    .from(taskMessages)
    .where(
      and(
        inArray(taskMessages.taskId, rows.map((r) => r.id)),
        sql`${taskMessages.meta}->>'event' = 'status'`,
        sql`${taskMessages.meta}->>'after' = 'blocked'`,
      ),
    )
    .orderBy(taskMessages.taskId, desc(taskMessages.n));
  const since = new Map(moves.map((m) => [m.taskId, m.at]));
  return rows
    .map(({ id, executorTaskId, managesExecutor, updatedAt, ...r }) => ({ ...r, canResume: !!executorTaskId && managesExecutor, since: since.get(id) ?? updatedAt }))
    .sort((a, b) => b.since.getTime() - a.since.getTime());
}

async function listItems(db: Db, principal: Principal, includeRead: boolean): Promise<InboxItem[]> {
  const quoted = alias(taskMessages, 'quoted');
  const rows = await db
    .select({
      item: inboxItems,
      message: taskMessages,
      quoted,
      authorName: users.name,
      key: tasks.key,
      title: tasks.title,
      status: tasks.status,
    })
    .from(inboxItems)
    .innerJoin(taskMessages, eq(taskMessages.id, inboxItems.messageId))
    .innerJoin(tasks, eq(tasks.id, inboxItems.taskId))
    .leftJoin(quoted, eq(quoted.id, taskMessages.quotedMessageId))
    .leftJoin(users, eq(users.id, taskMessages.authorUserId))
    .where(includeRead ? mine(principal) : and(mine(principal), isNull(inboxItems.readAt)))
    .orderBy(desc(inboxItems.createdAt), desc(taskMessages.n))
    .limit(MAX_INBOX_ITEMS);
  return rows.map(({ item, message, quoted: q, authorName, ...task }) => ({
    id: item.id,
    kind: item.kind,
    read: !!item.readAt,
    createdAt: item.createdAt,
    task,
    message: {
      n: message.n,
      author: authorName ?? messageAuthor(message),
      excerpt: excerpt(message.content, 600),
      mentions: (message.meta.mentions as Mention[] | undefined) ?? [],
      quote: q ? toQuote(q) : null,
    },
  }));
}

export async function setItemRead(db: Db, principal: Principal, id: string, read: boolean): Promise<void> {
  const rows = await db
    .update(inboxItems)
    .set({ readAt: read ? new Date() : null })
    .where(and(mine(principal), eq(inboxItems.id, id)))
    .returning({ id: inboxItems.id });
  if (rows.length === 0) throw notFound('Inbox item');
}

/** Marks as read everything, or what concerns one task. Blocked tasks stay until they are unblocked. */
export async function markRead(db: Db, principal: Principal, taskKey?: string): Promise<void> {
  const task = taskKey === undefined ? null : await getTask(db, principal.workspaceId, taskKey);
  await db
    .update(inboxItems)
    .set({ readAt: new Date() })
    .where(and(mine(principal), isNull(inboxItems.readAt), task ? eq(inboxItems.taskId, task.id) : undefined));
}
