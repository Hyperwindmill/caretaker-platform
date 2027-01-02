import { and, asc, eq, sql } from 'drizzle-orm';
import type { LocalSettings } from '../auth/local.js';
import { sha256 } from '../auth/crypto.js';
import { inWorkspace, type Db, type Tx } from '../db/client.js';
import {
  apiTokens,
  auditLog,
  executors,
  members,
  projectExecutors,
  projects,
  users,
  workspaces,
  type RemoteProject,
} from '../db/schema.js';
import { REMOTE_PROJECT_RE } from '../protocol/index.js';

/**
 * Local access (auth/local.ts): what caretaker finds ready when it starts a
 * tracker for one person, and the projects that come with it.
 */

/** The owner as a user: no identity provider has this issuer. */
const OWNER = { oidcIssuer: 'local', oidcSubject: 'owner' };
/** Fixed, so that every start finds the rows it made, whatever they are called by now. */
const TOKEN_ID = '10ca1000-0000-4000-8000-000000000001';
const EXECUTOR_ID = '10ca1000-0000-4000-8000-000000000002';

export interface LocalOwner {
  userId: string;
  executorId: string;
}

/**
 * Creates what is missing among the owner, who administers the workspace,
 * their personal token and the executor Caretaker. Done at every start: a
 * token that changed takes the place of the one before. One revoked in the
 * web interface stays so until it changes.
 */
export async function ensureLocalOwner(db: Db, settings: LocalSettings): Promise<LocalOwner> {
  const { userId, workspaceId } = await db.transaction(async (tx) => {
    // The same lock as a sign-in.
    await tx.execute(sql`select pg_advisory_xact_lock(4242)`);
    await tx.insert(users).values({ ...OWNER, name: 'Owner' }).onConflictDoNothing();
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.oidcIssuer, OWNER.oidcIssuer), eq(users.oidcSubject, OWNER.oidcSubject)));
    let [ws] = await tx.select({ id: workspaces.id }).from(workspaces).orderBy(asc(workspaces.createdAt)).limit(1);
    if (!ws) [ws] = await tx.insert(workspaces).values({ name: 'Default', slug: 'default' }).returning({ id: workspaces.id });
    await tx.insert(members).values({ workspaceId: ws.id, userId: user.id, role: 'admin' }).onConflictDoNothing();
    return { userId: user.id, workspaceId: ws.id };
  });

  await inWorkspace(db, { workspaceId, userId }, async (tx) => {
    const record = (action: string, targetType: string, targetId: string) =>
      tx.insert(auditLog).values({ workspaceId, actorKind: 'system', client: 'local', action, targetType, targetId, after: { name: 'Caretaker' } });

    const token = { tokenHash: sha256(settings.personalToken), prefix: settings.personalToken.slice(0, 10) };
    const [hadToken] = await tx.select().from(apiTokens).where(eq(apiTokens.id, TOKEN_ID));
    if (!hadToken) {
      await tx.insert(apiTokens).values({ id: TOKEN_ID, workspaceId, userId, name: 'Caretaker', ...token });
      await record('token.create', 'api_token', TOKEN_ID);
    } else if (hadToken.tokenHash !== token.tokenHash) {
      await tx.update(apiTokens).set({ ...token, revokedAt: null }).where(eq(apiTokens.id, TOKEN_ID));
      await record('token.replace', 'api_token', TOKEN_ID);
    }

    const access = { tokenHash: sha256(settings.executorToken), prefix: settings.executorToken.slice(0, 10) };
    const [hadExecutor] = await tx.select().from(executors).where(eq(executors.id, EXECUTOR_ID));
    if (!hadExecutor) {
      await tx.insert(executors).values({ id: EXECUTOR_ID, workspaceId, name: 'Caretaker', ...access });
      await record('executor.create', 'executor', EXECUTOR_ID);
    } else if (hadExecutor.tokenHash !== access.tokenHash) {
      await tx.update(executors).set({ ...access, revokedAt: null }).where(eq(executors.id, EXECUTOR_ID));
      await record('executor.replace-token', 'executor', EXECUTOR_ID);
    }
  });
  return { userId, executorId: EXECUTOR_ID };
}

/** A project key made from the executor's project id, within SLUG_RE and not in `taken`. */
function freeSlug(remoteId: string, taken: Set<string>): string {
  const base = /^[a-z]/.test(remoteId) ? remoteId : `p-${remoteId}`;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : `-${n}`;
    const slug = base.slice(0, 40 - suffix.length) + suffix;
    if (!taken.has(slug)) return slug;
  }
}

/**
 * Gives each of the executor's projects one here, linked to it, unless it has
 * one. Each gets its chance once: a project that a person unlinked or
 * deleted does not come back at the next listing.
 */
export async function importProjects(tx: Tx, executor: { id: string; workspaceId: string }, remote: RemoteProject[]) {
  const { id: executorId, workspaceId } = executor;
  const [{ done }] = await tx.select({ done: executors.importedProjects }).from(executors).where(eq(executors.id, executorId));
  const fresh = [...new Map(remote.map((p) => [p.id, p])).values()].filter((p) => REMOTE_PROJECT_RE.test(p.id) && !done.includes(p.id));
  if (!fresh.length) return;
  const links = await tx
    .select({ id: projectExecutors.executorProjectId })
    .from(projectExecutors)
    .where(eq(projectExecutors.executorId, executorId));
  const linked = new Set(links.map((l) => l.id));
  const taken = new Set((await tx.select({ slug: projects.slug }).from(projects)).map((p) => p.slug));
  for (const p of fresh) {
    if (linked.has(p.id)) continue;
    const slug = freeSlug(p.id, taken);
    taken.add(slug);
    const name = p.name.trim().slice(0, 200) || p.id;
    const [row] = await tx.insert(projects).values({ workspaceId, slug, name, defaultExecutorId: executorId }).returning({ id: projects.id });
    await tx.insert(projectExecutors).values({ workspaceId, projectId: row.id, executorId, executorProjectId: p.id });
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: 'executor',
      client: 'local',
      action: 'project.create',
      targetType: 'project',
      targetId: slug,
      after: { slug, name, executorId, executorProjectId: p.id },
    });
  }
  await tx
    .update(executors)
    .set({ importedProjects: [...done, ...fresh.map((p) => p.id)] })
    .where(eq(executors.id, executorId));
}
