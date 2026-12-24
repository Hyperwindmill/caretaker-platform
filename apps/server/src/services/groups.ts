import { and, asc, count, desc, eq, inArray, isNull, ne, sql, type SQLWrapper } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db/client.js';
import {
  boardAccess,
  boards,
  groupMembers,
  groups,
  members,
  projectAccess,
  projects,
  savedSearchAccess,
  savedSearches,
  users,
} from '../db/schema.js';
import { audit } from './audit.js';
import { requireAdmin } from './access.js';
import type { Principal } from './auth.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { PAGE_SIZE, pageStart } from './paging.js';
import { hasWords, personHas, type Person } from './people.js';
import type { Actor } from './projects.js';

/**
 * People given access to projects together. Everyone sees them,
 * administrators create, rename and delete them, and a group's managers also
 * decide who is in it. The database enforces that (drizzle/0024).
 */
export interface GroupView {
  id: string;
  name: string;
  description: string | null;
  members: number;
  /** Whether the person asking decides who is in it. */
  canManage: boolean;
}

export type GroupRole = (typeof groupMembers.$inferSelect)['role'];

/** A person in a group, and who invited them. */
export interface GroupMemberView extends Person {
  /** Only administrators get it. */
  email: string | null;
  active: boolean;
  role: GroupRole;
  /** Null when it is not known. */
  invitedBy: string | null;
  invitedAt: Date;
}

/** What a group opens to its people, as far as the person asking sees it. */
export interface GroupAccess {
  kind: 'project' | 'board' | 'search';
  /** The slug of a project, the id of the rest. */
  id: string;
  name: string;
  role: string;
  /** Only who it is shared with sees it: whoever joins the group starts to. */
  private: boolean;
}

export interface GroupInput {
  name: string;
  description?: string | null;
}

const isIn = (userId: string, role?: GroupRole) => sql<boolean>`exists (
  select 1 from ${groupMembers}
  where ${groupMembers.groupId} = ${groups.id} and ${groupMembers.userId} = ${userId} ${role ? sql`and ${groupMembers.role} = ${role}` : sql``}
)`;

const groupRows = (db: Db, principal: Principal) =>
  db
    .select({
      id: groups.id,
      name: groups.name,
      description: groups.description,
      members: sql<number>`(select count(*)::int from ${groupMembers} where ${groupMembers.groupId} = ${groups.id})`,
      canManage: principal.role === 'admin' ? sql<boolean>`true` : isIn(principal.userId, 'manager'),
    })
    .from(groups);

/** A page of the groups whose name or description has the words of `q`; with `mine`, those the person is in. */
export async function listGroups(
  db: Db,
  principal: Principal,
  { q, mine, page }: { q?: string; mine?: boolean; page?: number } = {},
): Promise<{ groups: GroupView[]; total: number }> {
  const where = and(
    eq(groups.workspaceId, principal.workspaceId),
    hasWords(q, groups.name, groups.description),
    mine ? isIn(principal.userId) : undefined,
  );
  const rows = await groupRows(db, principal)
    .where(where)
    .orderBy(asc(sql`lower(${groups.name})`))
    .limit(PAGE_SIZE)
    .offset(pageStart(page));
  const [{ total }] = await db.select({ total: count() }).from(groups).where(where);
  return { groups: rows, total };
}

export async function getGroup(db: Db, principal: Principal, id: string): Promise<GroupView> {
  const [found] = await groupRows(db, principal).where(and(eq(groups.workspaceId, principal.workspaceId), eq(groups.id, id)));
  if (!found) throw notFound('Group');
  return found;
}

/** The group, for who decides who is in it. */
async function managed(db: Db, actor: Actor, id: string): Promise<GroupView> {
  const group = await getGroup(db, actor.principal, id);
  if (!group.canManage) throw forbidden('Only a manager of the group or an administrator can change who is in it');
  return group;
}

/** As in a project: a manager is taken off by someone else. */
async function stillManaged(db: Db, actor: Actor, id: string): Promise<GroupView> {
  const group = await getGroup(db, actor.principal, id);
  if (!group.canManage) {
    throw conflict('You would no longer manage this group: ask another manager or an administrator to do it');
  }
  return group;
}

/** A page of who is in a group: managers first, deactivated people last. */
export async function listGroupMembers(
  db: Db,
  principal: Principal,
  id: string,
  { q, page }: { q?: string; page?: number } = {},
): Promise<{ members: GroupMemberView[]; total: number }> {
  await getGroup(db, principal, id);
  const inviter = alias(users, 'inviter');
  const where = and(eq(groupMembers.groupId, id), personHas(principal, q));
  const [{ total }] = await db
    .select({ total: count() })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(where);
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      deactivatedAt: members.deactivatedAt,
      role: groupMembers.role,
      invitedBy: inviter.name,
      invitedAt: groupMembers.createdAt,
    })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .innerJoin(members, and(eq(members.workspaceId, groupMembers.workspaceId), eq(members.userId, groupMembers.userId)))
    .leftJoin(inviter, eq(inviter.id, groupMembers.invitedBy))
    .where(where)
    .orderBy(sql`${members.deactivatedAt} is not null`, desc(groupMembers.role), sql`lower(${users.name})`, asc(users.id))
    .limit(PAGE_SIZE)
    .offset(pageStart(page));
  return {
    members: rows.map(({ deactivatedAt, ...m }) => ({
      ...m,
      email: principal.role === 'admin' ? m.email : null,
      active: !deactivatedAt,
    })),
    total,
  };
}

/** The projects, boards and searches shared with a group. What the person asking does not see is left out by the policies. */
export async function groupAccess(db: Db, principal: Principal, id: string): Promise<GroupAccess[]> {
  await getGroup(db, principal, id);
  const byName = (name: SQLWrapper) => asc(sql`lower(${name})`);
  const inProjects = await db
    .select({ id: projects.slug, name: projects.name, visibility: projects.visibility, role: projectAccess.role })
    .from(projectAccess)
    .innerJoin(projects, eq(projects.id, projectAccess.projectId))
    .where(eq(projectAccess.groupId, id))
    .orderBy(byName(projects.name));
  const inBoards = await db
    .select({ id: boards.id, name: boards.name, visibility: boards.visibility, role: boardAccess.role })
    .from(boardAccess)
    .innerJoin(boards, eq(boards.id, boardAccess.boardId))
    .where(eq(boardAccess.groupId, id))
    .orderBy(byName(boards.name));
  const inSearches = await db
    .select({ id: savedSearches.id, name: savedSearches.name, visibility: savedSearches.visibility, role: savedSearchAccess.role })
    .from(savedSearchAccess)
    .innerJoin(savedSearches, eq(savedSearches.id, savedSearchAccess.searchId))
    .where(eq(savedSearchAccess.groupId, id))
    .orderBy(byName(savedSearches.name));
  return [
    ...inProjects.map((r) => ({ kind: 'project' as const, id: r.id, name: r.name, role: r.role, private: r.visibility === 'private' })),
    ...inBoards.map((r) => ({ kind: 'board' as const, id: r.id, name: r.name, role: r.role, private: r.visibility === 'private' })),
    ...inSearches.map((r) => ({ kind: 'search' as const, id: r.id, name: r.name, role: r.role, private: r.visibility === 'private' })),
  ];
}

async function assertNameFree(db: Db, workspaceId: string, name: string, except?: string) {
  const [taken] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(
      and(
        eq(groups.workspaceId, workspaceId),
        sql`lower(${groups.name}) = lower(${name})`,
        except ? ne(groups.id, except) : undefined,
      ),
    );
  if (taken) throw conflict(`A group named ${name} already exists`);
}

export async function createGroup(db: Db, actor: Actor, input: GroupInput): Promise<GroupView> {
  requireAdmin(actor);
  const { workspaceId } = actor.principal;
  const name = input.name.trim();
  if (!name) throw badRequest('name is required');
  await assertNameFree(db, workspaceId, name);
  const description = input.description?.trim() || null;
  const [row] = await db.insert(groups).values({ workspaceId, name, description }).returning();
  await audit(db, actor, 'group.create', { type: 'group', id: row.id }, null, { name, description });
  return getGroup(db, actor.principal, row.id);
}

export async function updateGroup(db: Db, actor: Actor, id: string, patch: Partial<GroupInput>): Promise<GroupView> {
  requireAdmin(actor);
  const { workspaceId } = actor.principal;
  const current = await getGroup(db, actor.principal, id);
  const before: Partial<GroupInput> = {};
  const after: Partial<GroupInput> = {};
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw badRequest('name cannot be blank');
    await assertNameFree(db, workspaceId, name, id);
    if (name !== current.name) [before.name, after.name] = [current.name, name];
  }
  if (patch.description !== undefined) {
    const description = patch.description?.trim() || null;
    if (description !== current.description) [before.description, after.description] = [current.description, description];
  }
  if (Object.keys(after).length === 0) return current;
  await db.update(groups).set({ ...after, updatedAt: new Date() }).where(eq(groups.id, id));
  await audit(db, actor, 'group.update', { type: 'group', id }, before, after);
  return getGroup(db, actor.principal, id);
}

/** The access the group gave goes with it. */
export async function deleteGroup(db: Db, actor: Actor, id: string): Promise<void> {
  requireAdmin(actor);
  const current = await getGroup(db, actor.principal, id);
  await db.delete(groups).where(eq(groups.id, id));
  await audit(db, actor, 'group.delete', { type: 'group', id }, { name: current.name, members: current.members }, null);
}

/**
 * Invites people to a group: they are in it at once, and see what it opens.
 * Who is already there is left as they are. Returns who was invited: whoever
 * will tell them starts here.
 */
export async function inviteToGroup(db: Db, actor: Actor, id: string, userIds: string[], role: GroupRole = 'member'): Promise<Person[]> {
  const group = await managed(db, actor, id);
  const { workspaceId } = actor.principal;
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) throw badRequest('Choose who to invite');
  const people = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), inArray(members.userId, wanted), isNull(members.deactivatedAt)));
  if (people.length !== wanted.length) throw notFound('Person');
  const added = await db
    .insert(groupMembers)
    .values(wanted.map((userId) => ({ workspaceId, groupId: id, userId, role, invitedBy: actor.principal.userId })))
    .onConflictDoNothing()
    .returning({ id: groupMembers.userId });
  const invited = people.filter((p) => added.some((a) => a.id === p.id));
  if (invited.length) {
    await audit(db, actor, 'group.invite', { type: 'group', id }, null, { group: group.name, role, people: invited });
  }
  return invited;
}

export async function setGroupRole(db: Db, actor: Actor, id: string, userId: string, role: GroupRole): Promise<void> {
  await managed(db, actor, id);
  const where = and(eq(groupMembers.groupId, id), eq(groupMembers.userId, userId));
  const [current] = await db.select({ role: groupMembers.role }).from(groupMembers).where(where);
  if (!current) throw notFound('Person');
  if (current.role === role) return;
  await db.update(groupMembers).set({ role }).where(where);
  await stillManaged(db, actor, id);
  await audit(db, actor, 'group.role', { type: 'group', id }, { userId, role: current.role }, { userId, role });
}

export async function removeFromGroup(db: Db, actor: Actor, id: string, userId: string): Promise<void> {
  await managed(db, actor, id);
  const [gone] = await db
    .delete(groupMembers)
    .where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, userId)))
    .returning();
  if (!gone) throw notFound('Person');
  await stillManaged(db, actor, id);
  await audit(db, actor, 'group.remove-member', { type: 'group', id }, { userId, role: gone.role }, null);
}
