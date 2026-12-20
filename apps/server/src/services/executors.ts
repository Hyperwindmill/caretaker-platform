import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { agents, auditLog, executors } from '../db/schema.js';
import { newSecret, sha256 } from '../auth/crypto.js';
import type { Actor } from './projects.js';
import { badRequest, notFound } from './errors.js';

export type Executor = typeof executors.$inferSelect;

/** What the API shows of an executor: never the token hash. */
export type ExecutorView = Omit<Executor, 'tokenHash'> & { online: boolean };

/** An executor polling at its slowest still checks in well within this. */
export const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export function toExecutorView(e: Executor, now = Date.now()): ExecutorView {
  const { tokenHash: _omit, ...rest } = e;
  return {
    ...rest,
    online: !e.revokedAt && !!e.lastSeenAt && now - e.lastSeenAt.getTime() < ONLINE_WINDOW_MS,
  };
}

export async function listExecutors(db: Db, workspaceId: string): Promise<ExecutorView[]> {
  const rows = await db
    .select()
    .from(executors)
    .where(eq(executors.workspaceId, workspaceId))
    .orderBy(asc(executors.createdAt));
  return rows.map((e) => toExecutorView(e));
}

/**
 * Creates an executor and its token. The clear token is returned once and
 * never stored. Only the web interface calls this: no token mints a token.
 */
export async function createExecutor(
  db: Db,
  actor: Actor,
  name: string,
): Promise<{ executor: ExecutorView; token: string }> {
  if (!name.trim()) throw badRequest('name is required');
  const token = newSecret('cte_');
  const workspaceId = actor.principal.workspaceId;
  const row = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(executors)
      .values({ workspaceId, name: name.trim(), tokenHash: sha256(token), prefix: token.slice(0, 10) })
      .returning();
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: 'user',
      actorUserId: actor.principal.userId,
      client: actor.client,
      action: 'executor.create',
      targetType: 'executor',
      targetId: row.id,
      after: { name: row.name },
    });
    return row;
  });
  return { executor: toExecutorView(row), token };
}

export async function revokeExecutor(db: Db, actor: Actor, id: string): Promise<ExecutorView> {
  const workspaceId = actor.principal.workspaceId;
  const [row] = await db
    .update(executors)
    .set({ revokedAt: new Date() })
    .where(and(eq(executors.id, id), eq(executors.workspaceId, workspaceId), isNull(executors.revokedAt)))
    .returning();
  if (!row) throw notFound('Executor');
  await db.insert(auditLog).values({
    workspaceId,
    actorKind: 'user',
    actorUserId: actor.principal.userId,
    client: actor.client,
    action: 'executor.revoke',
    targetType: 'executor',
    targetId: id,
  });
  return toExecutorView(row);
}

export async function listAgents(db: Db, workspaceId: string) {
  return db.select().from(agents).where(eq(agents.workspaceId, workspaceId)).orderBy(asc(agents.name));
}
