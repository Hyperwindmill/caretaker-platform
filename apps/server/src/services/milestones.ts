import { and, asc, eq, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { milestones, projects, tasks } from '../db/schema.js';
import { audit } from './audit.js';
import { badRequest, conflict, notFound } from './errors.js';
import { getProject, type Actor } from './projects.js';

/**
 * Milestones: dates a project works towards. Whoever sees the project works
 * on them, as on its tasks. Progress is counted from the tasks at each read.
 */
export interface MilestoneView {
  id: string;
  projectId: string;
  projectSlug: string;
  name: string;
  description: string | null;
  /** YYYY-MM-DD */
  dueDate: string;
  closedAt: Date | null;
  /** Tasks done, of all those that count: an archived task counts only if it was done. */
  done: number;
  total: number;
}

export interface MilestoneInput {
  name: string;
  dueDate: string;
  description?: string | null;
}

export type MilestonePatch = Partial<MilestoneInput> & { closed?: boolean };

async function select(db: Db, where: SQL | undefined): Promise<MilestoneView[]> {
  return db
    .select({
      id: milestones.id,
      projectId: milestones.projectId,
      projectSlug: projects.slug,
      name: milestones.name,
      description: milestones.description,
      dueDate: milestones.dueDate,
      closedAt: milestones.closedAt,
      done: sql<number>`(count(*) filter (where ${tasks.status} = 'done'))::int`,
      total: sql<number>`(count(${tasks.id}) filter (where ${tasks.status} = 'done' or not ${tasks.archived}))::int`,
    })
    .from(milestones)
    .innerJoin(projects, eq(projects.id, milestones.projectId))
    .leftJoin(tasks, eq(tasks.milestoneId, milestones.id))
    .where(where)
    .groupBy(milestones.id, projects.slug)
    .orderBy(asc(milestones.dueDate), asc(sql`lower(${milestones.name})`));
}

/** By due date. Without a project: those of every project that is not archived. */
export async function listMilestones(
  db: Db,
  workspaceId: string,
  filter: { projectId?: string; includeClosed?: boolean } = {},
): Promise<MilestoneView[]> {
  return select(
    db,
    and(
      eq(milestones.workspaceId, workspaceId),
      filter.projectId ? eq(milestones.projectId, filter.projectId) : eq(projects.archived, false),
      filter.includeClosed ? undefined : isNull(milestones.closedAt),
    ),
  );
}

export async function getMilestone(db: Db, workspaceId: string, id: string): Promise<MilestoneView> {
  const [row] = await select(db, and(eq(milestones.workspaceId, workspaceId), eq(milestones.id, id)));
  if (!row) throw notFound('Milestone');
  return row;
}

/** One of a project's milestones, by id or by name. */
export async function findMilestone(db: Db, workspaceId: string, projectSlug: string, ref: string): Promise<MilestoneView> {
  const project = await getProject(db, workspaceId, projectSlug);
  const all = await listMilestones(db, workspaceId, { projectId: project.id, includeClosed: true });
  const found = all.find((m) => m.id === ref) ?? all.find((m) => m.name.toLowerCase() === ref.trim().toLowerCase());
  if (!found) throw notFound(`Milestone ${ref}`);
  return found;
}

async function assertNameFree(db: Db, projectId: string, name: string, except?: string) {
  const [taken] = await db
    .select({ id: milestones.id })
    .from(milestones)
    .where(
      and(
        eq(milestones.projectId, projectId),
        sql`lower(${milestones.name}) = lower(${name})`,
        except ? ne(milestones.id, except) : undefined,
      ),
    );
  if (taken) throw conflict(`This project already has a milestone named ${name}`);
}

export async function createMilestone(db: Db, actor: Actor, projectSlug: string, input: MilestoneInput): Promise<MilestoneView> {
  const { workspaceId } = actor.principal;
  const project = await getProject(db, workspaceId, projectSlug);
  if (project.archived) throw badRequest(`Project ${projectSlug} is archived`);
  const name = input.name.trim();
  if (!name) throw badRequest('name is required');
  await assertNameFree(db, project.id, name);
  const values = { name, dueDate: input.dueDate, description: input.description?.trim() || null };
  const [row] = await db.insert(milestones).values({ workspaceId, projectId: project.id, ...values }).returning();
  await audit(db, actor, 'milestone.create', { type: 'milestone', id: row.id }, null, { project: projectSlug, ...values });
  return getMilestone(db, workspaceId, row.id);
}

export async function updateMilestone(db: Db, actor: Actor, id: string, patch: MilestonePatch): Promise<MilestoneView> {
  const { workspaceId } = actor.principal;
  const current = await getMilestone(db, workspaceId, id);
  const before: MilestonePatch = {};
  const after: MilestonePatch = {};
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw badRequest('name cannot be blank');
    if (name !== current.name) {
      await assertNameFree(db, current.projectId, name, id);
      [before.name, after.name] = [current.name, name];
    }
  }
  if (patch.dueDate !== undefined && patch.dueDate !== current.dueDate) {
    [before.dueDate, after.dueDate] = [current.dueDate, patch.dueDate];
  }
  if (patch.description !== undefined) {
    const description = patch.description?.trim() || null;
    if (description !== current.description) [before.description, after.description] = [current.description, description];
  }
  if (patch.closed !== undefined && patch.closed !== !!current.closedAt) {
    [before.closed, after.closed] = [!patch.closed, patch.closed];
  }
  if (Object.keys(after).length === 0) return current;
  const { closed, ...fields } = after;
  await db
    .update(milestones)
    .set({ ...fields, ...(closed === undefined ? {} : { closedAt: closed ? new Date() : null }), updatedAt: new Date() })
    .where(eq(milestones.id, id));
  await audit(db, actor, 'milestone.update', { type: 'milestone', id }, before, after);
  return getMilestone(db, workspaceId, id);
}

/** Its tasks stay, without a milestone: the audit log keeps which they were. */
export async function deleteMilestone(db: Db, actor: Actor, id: string): Promise<void> {
  const current = await getMilestone(db, actor.principal.workspaceId, id);
  const held = await db.select({ key: tasks.key }).from(tasks).where(eq(tasks.milestoneId, id)).orderBy(asc(tasks.seq));
  await db.delete(milestones).where(eq(milestones.id, id));
  await audit(
    db,
    actor,
    'milestone.delete',
    { type: 'milestone', id },
    { project: current.projectSlug, name: current.name, dueDate: current.dueDate, tasks: held.map((t) => t.key) },
    null,
  );
}
