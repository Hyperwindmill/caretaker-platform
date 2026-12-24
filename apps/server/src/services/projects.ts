import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { auditLog, executors, projectAccess, projectExecutors, projects } from '../db/schema.js';
import { canManageProject } from './access.js';
import type { Principal } from './auth.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { isOnline, managesExecutor } from './executors.js';

export type Project = typeof projects.$inferSelect;

/** An executor linked to a project, with the project id its tasks go to there. */
export interface ProjectExecutorLink {
  executorId: string;
  executorProjectId: string;
  name: string;
  online: boolean;
  revoked: boolean;
  /** Whether the person asking manages it: who connected it, or an administrator. */
  canManage: boolean;
}

/** What the API shows of a project: the row and its linked executors, oldest first. */
export type ProjectView = Project & { executors: ProjectExecutorLink[] };

export async function toProjectViews(db: Db, rows: Project[]): Promise<ProjectView[]> {
  if (rows.length === 0) return [];
  const links = await db
    .select({ link: projectExecutors, executor: executors, canManage: managesExecutor })
    .from(projectExecutors)
    .innerJoin(executors, eq(executors.id, projectExecutors.executorId))
    .where(inArray(projectExecutors.projectId, rows.map((p) => p.id)))
    .orderBy(asc(projectExecutors.createdAt));
  return rows.map((p) => ({
    ...p,
    executors: links
      .filter((l) => l.link.projectId === p.id)
      .map(({ link, executor, canManage }) => ({
        executorId: link.executorId,
        executorProjectId: link.executorProjectId,
        name: executor.name,
        online: isOnline(executor),
        revoked: !!executor.revokedAt,
        canManage,
      })),
  }));
}

/** Same rule as caretaker's project slugs: lowercase, digits, dashes, starts with a letter. */
export const SLUG_RE = /^[a-z][a-z0-9-]{0,39}$/;

export interface ProjectInput {
  slug: string;
  name: string;
  description?: string | null;
  repositoryUrl?: string | null;
  defaultBranch?: string | null;
  /** Private: only the people and groups given access see it, and the administrators. Changed later with `setProjectVisibility`. */
  visibility?: Project['visibility'];
}

export type ProjectPatch = Partial<Omit<ProjectInput, 'slug' | 'visibility'>> & { archived?: boolean };

/** Who made a change and from where, for the audit log. */
export interface Actor {
  principal: Principal;
  client: string;
}

export async function listProjects(db: Db, workspaceId: string, includeArchived = false) {
  const where = includeArchived
    ? eq(projects.workspaceId, workspaceId)
    : and(eq(projects.workspaceId, workspaceId), eq(projects.archived, false));
  return toProjectViews(db, await db.select().from(projects).where(where).orderBy(asc(projects.name)));
}

export async function getProject(db: Db, workspaceId: string, slug: string): Promise<Project> {
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), eq(projects.slug, slug)));
  if (!row) throw notFound(`Project ${slug}`);
  return row;
}

export async function getProjectView(db: Db, workspaceId: string, slug: string): Promise<ProjectView> {
  const [view] = await toProjectViews(db, [await getProject(db, workspaceId, slug)]);
  return view;
}

/** Whoever creates a project manages it. */
export async function createProject(db: Db, actor: Actor, input: ProjectInput): Promise<Project> {
  if (!SLUG_RE.test(input.slug)) {
    throw badRequest('slug: lowercase letters, digits and dashes, starting with a letter (max 40)');
  }
  if (!input.name.trim()) throw badRequest('name is required');
  const workspaceId = actor.principal.workspaceId;
  return db.transaction(async (tx) => {
    // The slug may be taken by a private project this person does not see: the index tells, not a read.
    let [row] = await tx
      .insert(projects)
      .values({
        workspaceId,
        slug: input.slug,
        name: input.name.trim(),
        description: input.description ?? null,
        repositoryUrl: input.repositoryUrl ?? null,
        defaultBranch: input.defaultBranch ?? null,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) throw conflict(`Project ${input.slug} already exists`);
    await tx.insert(projectAccess).values({ workspaceId, projectId: row.id, userId: actor.principal.userId, role: 'manager' });
    // Made private once its creator has access: a row one cannot see cannot be written.
    if (input.visibility === 'private') {
      [row] = await tx.update(projects).set({ visibility: 'private' }).where(eq(projects.id, row.id)).returning();
    }
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: 'user',
      actorUserId: actor.principal.userId,
      client: actor.client,
      action: 'project.create',
      targetType: 'project',
      targetId: row.slug,
      after: { slug: row.slug, name: row.name, visibility: row.visibility },
    });
    return row;
  });
}

/** Its managers and the administrators edit a project. The slug never changes: task keys are built from it. */
export async function updateProject(
  db: Db,
  actor: Actor,
  slug: string,
  patch: ProjectPatch,
): Promise<Project> {
  const workspaceId = actor.principal.workspaceId;
  const current = await getProject(db, workspaceId, slug);
  if (!(await canManageProject(db, actor.principal, current.id))) {
    throw forbidden('Only a manager of the project or an administrator can edit it');
  }
  const wanted = patch.name === undefined ? patch : { ...patch, name: patch.name.trim() };
  if (wanted.name === '') throw badRequest('name cannot be blank');
  const changes: Partial<Project> = {};
  for (const key of ['name', 'description', 'repositoryUrl', 'defaultBranch', 'archived'] as const) {
    if (wanted[key] !== undefined && wanted[key] !== current[key]) {
      (changes as Record<string, unknown>)[key] = wanted[key];
    }
  }
  if (Object.keys(changes).length === 0) return current;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(projects)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(projects.id, current.id))
      .returning();
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, current[k as keyof Project]]));
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: 'user',
      actorUserId: actor.principal.userId,
      client: actor.client,
      action: 'project.update',
      targetType: 'project',
      targetId: slug,
      before,
      after: changes,
    });
    return row;
  });
}
