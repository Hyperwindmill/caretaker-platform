import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { groupMembers, groups, members, projectAccess, projects, users } from '../db/schema.js';
import { audit } from './audit.js';
import type { Principal } from './auth.js';
import { conflict, forbidden, notFound } from './errors.js';
import { memberOf } from './people.js';
import { getProject, type Actor, type Project } from './projects.js';

/**
 * Who sees a project. A project is open to the workspace or private: then
 * only its people and groups, and the administrators, see it. The
 * database enforces that (drizzle/0012); this file changes who they are,
 * which administrators and the project's managers may do.
 */
export type ProjectVisibility = Project['visibility'];
export type ProjectRole = (typeof projectAccess.$inferSelect)['role'];
export type AccessKind = 'user' | 'group';

export interface AccessEntry {
  kind: AccessKind;
  id: string;
  name: string;
  role: ProjectRole;
  /** False for a person who was deactivated: the access is back if they are. */
  active: boolean;
}

export interface ProjectAccessView {
  visibility: ProjectVisibility;
  /** Whether the person asking may change it. */
  canManage: boolean;
  entries: AccessEntry[];
}

export function requireAdmin(actor: Actor) {
  if (actor.principal.role !== 'admin') throw forbidden('Only an administrator can do this');
}

export async function canManageProject(db: Db, principal: Principal, projectId: string): Promise<boolean> {
  if (principal.role === 'admin') return true;
  const mine = db
    .select({ id: groupMembers.groupId })
    .from(groupMembers)
    .where(eq(groupMembers.userId, principal.userId));
  const [row] = await db
    .select({ id: projectAccess.id })
    .from(projectAccess)
    .where(
      and(
        eq(projectAccess.projectId, projectId),
        eq(projectAccess.role, 'manager'),
        or(eq(projectAccess.userId, principal.userId), inArray(projectAccess.groupId, mine)),
      ),
    )
    .limit(1);
  return !!row;
}

async function managed(db: Db, actor: Actor, slug: string): Promise<Project> {
  const project = await getProject(db, actor.principal.workspaceId, slug);
  if (!(await canManageProject(db, actor.principal, project.id))) {
    throw forbidden('Only a manager of the project or an administrator can change who sees it');
  }
  return project;
}

/** A manager does not lock themselves out: another manager or an administrator takes them off. */
async function stillManaged(db: Db, actor: Actor, project: Project) {
  if (!(await canManageProject(db, actor.principal, project.id))) {
    throw conflict('You would no longer manage this project: ask another manager or an administrator to do it');
  }
}

export async function getProjectAccess(db: Db, principal: Principal, slug: string): Promise<ProjectAccessView> {
  const project = await getProject(db, principal.workspaceId, slug);
  const rows = await db
    .select({
      userId: projectAccess.userId,
      groupId: projectAccess.groupId,
      role: projectAccess.role,
      userName: users.name,
      groupName: groups.name,
      deactivatedAt: members.deactivatedAt,
    })
    .from(projectAccess)
    .leftJoin(users, eq(users.id, projectAccess.userId))
    .leftJoin(members, and(eq(members.userId, projectAccess.userId), eq(members.workspaceId, projectAccess.workspaceId)))
    .leftJoin(groups, eq(groups.id, projectAccess.groupId))
    .where(eq(projectAccess.projectId, project.id))
    .orderBy(asc(groups.name), asc(users.name));
  return {
    visibility: project.visibility,
    canManage: await canManageProject(db, principal, project.id),
    entries: rows.map((r) => ({
      kind: r.groupId ? 'group' : 'user',
      id: (r.groupId ?? r.userId)!,
      name: r.groupName ?? r.userName ?? '',
      role: r.role,
      active: !r.deactivatedAt,
    })),
  };
}

export async function setProjectVisibility(db: Db, actor: Actor, slug: string, visibility: ProjectVisibility) {
  const project = await managed(db, actor, slug);
  if (project.visibility !== visibility) {
    await db.update(projects).set({ visibility, updatedAt: new Date() }).where(eq(projects.id, project.id));
    await audit(db, actor, 'project.visibility', { type: 'project', id: slug }, { visibility: project.visibility }, { visibility });
  }
  return getProjectAccess(db, actor.principal, slug);
}

const subject = (kind: AccessKind, id: string) =>
  kind === 'group' ? eq(projectAccess.groupId, id) : eq(projectAccess.userId, id);

/** Gives a person or a group access to a project, or changes their role in it. */
export async function grantAccess(db: Db, actor: Actor, slug: string, kind: AccessKind, id: string, role: ProjectRole) {
  const project = await managed(db, actor, slug);
  const { workspaceId } = actor.principal;
  if (kind === 'user') {
    await memberOf(db, workspaceId, id);
  } else {
    const [group] = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, id));
    if (!group) throw notFound('Group');
  }
  const [before] = await db
    .select({ role: projectAccess.role })
    .from(projectAccess)
    .where(and(eq(projectAccess.projectId, project.id), subject(kind, id)));
  if (before?.role !== role) {
    await db
      .insert(projectAccess)
      .values({ workspaceId, projectId: project.id, role, ...(kind === 'group' ? { groupId: id } : { userId: id }) })
      .onConflictDoUpdate({
        target: [projectAccess.projectId, kind === 'group' ? projectAccess.groupId : projectAccess.userId],
        set: { role },
      });
    await stillManaged(db, actor, project);
    await audit(db, actor, 'project.grant', { type: 'project', id: slug }, before ? { kind, id, role: before.role } : null, { kind, id, role });
  }
  return getProjectAccess(db, actor.principal, slug);
}

export async function revokeAccess(db: Db, actor: Actor, slug: string, kind: AccessKind, id: string) {
  const project = await managed(db, actor, slug);
  const [gone] = await db
    .delete(projectAccess)
    .where(and(eq(projectAccess.projectId, project.id), subject(kind, id)))
    .returning();
  if (!gone) throw notFound('Access');
  await stillManaged(db, actor, project);
  await audit(db, actor, 'project.revoke', { type: 'project', id: slug }, { kind, id, role: gone.role }, null);
  return getProjectAccess(db, actor.principal, slug);
}
