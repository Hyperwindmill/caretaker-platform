import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { groupMembers, groups, users } from '../db/schema.js';
import { audit } from './audit.js';
import { requireAdmin } from './access.js';
import { badRequest, conflict, notFound } from './errors.js';
import { memberOf, type Person } from './people.js';
import type { Actor } from './projects.js';

/** People given access to projects together. Administrators manage them, everyone sees them. */
export interface GroupView {
  id: string;
  name: string;
  description: string | null;
  members: Person[];
}

export interface GroupInput {
  name: string;
  description?: string | null;
}

export async function listGroups(db: Db, workspaceId: string): Promise<GroupView[]> {
  const rows = await db
    .select({ id: groups.id, name: groups.name, description: groups.description })
    .from(groups)
    .where(eq(groups.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${groups.name})`));
  const people = await db
    .select({ groupId: groupMembers.groupId, id: users.id, name: users.name })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(eq(groupMembers.workspaceId, workspaceId))
    .orderBy(asc(users.name), asc(users.id));
  return rows.map((g) => ({
    ...g,
    members: people.filter((p) => p.groupId === g.id).map(({ id, name }) => ({ id, name })),
  }));
}

export async function getGroup(db: Db, workspaceId: string, id: string): Promise<GroupView> {
  const found = (await listGroups(db, workspaceId)).find((g) => g.id === id);
  if (!found) throw notFound('Group');
  return found;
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
  return getGroup(db, workspaceId, row.id);
}

export async function updateGroup(db: Db, actor: Actor, id: string, patch: Partial<GroupInput>): Promise<GroupView> {
  requireAdmin(actor);
  const { workspaceId } = actor.principal;
  const current = await getGroup(db, workspaceId, id);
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
  return getGroup(db, workspaceId, id);
}

/** The access the group gave goes with it. */
export async function deleteGroup(db: Db, actor: Actor, id: string): Promise<void> {
  requireAdmin(actor);
  const current = await getGroup(db, actor.principal.workspaceId, id);
  await db.delete(groups).where(eq(groups.id, id));
  await audit(db, actor, 'group.delete', { type: 'group', id }, { name: current.name, members: current.members }, null);
}

export async function addToGroup(db: Db, actor: Actor, id: string, userId: string): Promise<GroupView> {
  requireAdmin(actor);
  const { workspaceId } = actor.principal;
  const group = await getGroup(db, workspaceId, id);
  const person = await memberOf(db, workspaceId, userId);
  const added = await db
    .insert(groupMembers)
    .values({ workspaceId, groupId: group.id, userId })
    .onConflictDoNothing()
    .returning();
  if (added.length) await audit(db, actor, 'group.add-member', { type: 'group', id }, null, { userId, name: person.name });
  return getGroup(db, workspaceId, id);
}

export async function removeFromGroup(db: Db, actor: Actor, id: string, userId: string): Promise<GroupView> {
  requireAdmin(actor);
  const { workspaceId } = actor.principal;
  const group = await getGroup(db, workspaceId, id);
  const removed = await db
    .delete(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)))
    .returning();
  if (removed.length) await audit(db, actor, 'group.remove-member', { type: 'group', id }, { userId }, null);
  return getGroup(db, workspaceId, id);
}
