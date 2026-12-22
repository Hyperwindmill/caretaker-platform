import { and, eq } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import { inboxItems } from '../db/schema.js';

export type InboxKind = (typeof inboxItems.$inferSelect)['kind'];

/**
 * Puts a timeline message in people's inboxes, each with the reason that
 * concerns them. One entry per person and message: a message that changed
 * is unread again.
 */
export async function notify(
  tx: Tx,
  task: { id: string; workspaceId: string },
  messageId: string,
  recipients: Map<string, InboxKind>,
) {
  for (const [userId, kind] of recipients) {
    await tx
      .insert(inboxItems)
      .values({ workspaceId: task.workspaceId, taskId: task.id, messageId, userId, kind })
      .onConflictDoUpdate({
        target: [inboxItems.userId, inboxItems.messageId],
        set: { kind, readAt: null, createdAt: new Date() },
      });
  }
}

/** A task is followed by the person it is assigned to and the one who created it. */
export async function notifyFollowers(
  tx: Tx,
  task: { id: string; workspaceId: string; assigneeUserId: string | null; reporterUserId: string | null },
  messageId: string,
  kind: InboxKind,
  /** Who did it, if a person: it is not news to them. */
  exceptUserId?: string,
) {
  const followers = [task.assigneeUserId, task.reporterUserId].filter((id): id is string => !!id && id !== exceptUserId);
  await notify(tx, task, messageId, new Map(followers.map((id) => [id, kind])));
}

/** A status entry was rewritten: it may no longer say that the task is done. */
export async function dropDone(tx: Tx, messageId: string) {
  await tx.delete(inboxItems).where(and(eq(inboxItems.messageId, messageId), eq(inboxItems.kind, 'done')));
}
