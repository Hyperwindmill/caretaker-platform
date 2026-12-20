import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { auditLog, projectExecutors, projects } from '../db/schema.js';
import type { Principal } from './auth.js';
import { badRequest, conflict, notFound } from './errors.js';

export type Project = typeof projects.$inferSelect;

/** An executor linked to a project, with the project id its tasks go to there. */
export interface ProjectExecutorLink {
  executorId: string;
  executorProjectId: string;
}

/** What the API shows of a project: the row and its linked executors, oldest first. */
export type ProjectView = Project & { executors: ProjectExecutorLink[] };

export async function toProjectViews(db: Db, rows: Project[]): Promise<ProjectView[]> {
  if (rows.length === 0) return [];
  const links = await db
    .select()
    .from(projectExecutors)
    .where(inArray(projectExecutors.projectId, rows.map((p) => p.id)))
    .orderBy(asc(projectExecutors.createdAt));
  return rows.map((p) => ({
    ...p,
    executors: links
      .filter((l) => l.projectId === p.id)
      .map((l) => ({ executorId: l.executorId, executorProjectId: l.executorProjectId })),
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
}

export type ProjectPatch = Partial<Omit<ProjectInput, 'slug'>> & { archived?: boolean };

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

export async function createProject(db: Db, actor: Actor, input: ProjectInput): Promise<Project> {
  if (!SLUG_RE.test(input.slug)) {
    throw badRequest('slug: lowercase letters, digits and dashes, starting with a letter (max 40)');
  }
  if (!input.name.trim()) throw badRequest('name is required');
  const workspaceId = actor.principal.workspaceId;
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), eq(projects.slug, input.slug)));
    if (existing) throw conflict(`Project ${input.slug} already exists`);
    const [row] = await tx
      .insert(projects)
      .values({
        workspaceId,
        slug: input.slug,
        name: input.name.trim(),
        description: input.description ?? null,
        repositoryUrl: input.repositoryUrl ?? null,
        defaultBranch: input.defaultBranch ?? null,
      })
      .returning();
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: 'user',
      actorUserId: actor.principal.userId,
      client: actor.client,
      action: 'project.create',
      targetType: 'project',
      targetId: row.slug,
      after: { slug: row.slug, name: row.name },
    });
    return row;
  });
}

export async function updateProject(
  db: Db,
  actor: Actor,
  slug: string,
  patch: ProjectPatch,
): Promise<Project> {
  const workspaceId = actor.principal.workspaceId;
  const current = await getProject(db, workspaceId, slug);
  if (patch.name !== undefined && !patch.name.trim()) throw badRequest('name cannot be blank');
  const changes: Partial<Project> = {};
  for (const key of ['name', 'description', 'repositoryUrl', 'defaultBranch', 'archived'] as const) {
    if (patch[key] !== undefined && patch[key] !== current[key]) {
      (changes as Record<string, unknown>)[key] = key === 'name' ? patch.name!.trim() : patch[key];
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
