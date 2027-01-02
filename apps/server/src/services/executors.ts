import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { auditLog, executors, users } from '../db/schema.js';
import { newSecret, sha256 } from '../auth/crypto.js';
import type { Actor } from './projects.js';
import { badRequest, notFound } from './errors.js';

export type Executor = typeof executors.$inferSelect;

/** What the API shows of an executor: never the token hash. */
export type ExecutorView = Omit<Executor, 'tokenHash' | 'importedProjects'> & { online: boolean; createdByName: string | null };

/** An executor polling at its slowest still checks in well within this. */
export const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export function isOnline(e: Pick<Executor, 'revokedAt' | 'lastSeenAt'>, now = Date.now()): boolean {
  return !e.revokedAt && !!e.lastSeenAt && now - e.lastSeenAt.getTime() < ONLINE_WINDOW_MS;
}

export function toExecutorView(e: Executor, createdByName: string | null): ExecutorView {
  const { tokenHash: _omit, importedProjects: _ours, ...rest } = e;
  return { ...rest, createdByName, online: isOnline(e) };
}

/** Whether the person asking manages this executor: they connected it, or administer the workspace (drizzle/0026). */
export const managesExecutor = sql<boolean>`can_manage_executor(${executors.id})`;

/**
 * The executors the person manages: their own, or all of them for an
 * administrator. Those of others that work on a project they see are named
 * by the project, not here.
 */
export async function listExecutors(db: Db, workspaceId: string): Promise<ExecutorView[]> {
  const rows = await db
    .select({ executor: executors, createdByName: users.name })
    .from(executors)
    .leftJoin(users, eq(users.id, executors.createdByUserId))
    .where(and(eq(executors.workspaceId, workspaceId), managesExecutor))
    .orderBy(asc(executors.createdAt));
  return rows.map((r) => toExecutorView(r.executor, r.createdByName));
}

/**
 * The id of an executor given by id, or by name among those not revoked:
 * one the person manages first, else one at work on what they see.
 */
export async function findExecutorId(db: Db, workspaceId: string, ref: string): Promise<string> {
  const [row] = await db
    .select({ id: executors.id })
    .from(executors)
    .where(
      and(
        eq(executors.workspaceId, workspaceId),
        or(
          sql`${executors.id}::text = ${ref}`,
          and(isNull(executors.revokedAt), sql`lower(${executors.name}) = lower(${ref})`),
        ),
      ),
    )
    .orderBy(desc(sql`${executors.id}::text = ${ref}`), desc(managesExecutor), asc(executors.createdAt))
    .limit(1);
  if (!row) throw notFound(`Executor ${ref}`);
  return row.id;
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
  return { executor: toExecutorView(row, actor.principal.name), token };
}

/** By who connected it or an administrator; for anyone else it is not there. */
export async function revokeExecutor(db: Db, actor: Actor, id: string): Promise<ExecutorView> {
  const workspaceId = actor.principal.workspaceId;
  const [row] = await db
    .update(executors)
    .set({ revokedAt: new Date() })
    .where(and(eq(executors.id, id), eq(executors.workspaceId, workspaceId), isNull(executors.revokedAt), managesExecutor))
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
  const [owner] = row.createdByUserId ? await db.select({ name: users.name }).from(users).where(eq(users.id, row.createdByUserId)) : [];
  return toExecutorView(row, owner?.name ?? null);
}
