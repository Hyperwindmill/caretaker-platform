import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { groupMembers, groups, members, users } from '../db/schema.js';
import { audit } from './audit.js';
import { requireAdmin } from './access.js';
import type { Principal } from './auth.js';
import { conflict, notFound } from './errors.js';
import type { Actor } from './projects.js';

/** The roles a person can be given. `viewer` is in the schema but nothing enforces it yet. */
export const MEMBER_ROLES = ['admin', 'member'] as const;

/** A person of the workspace as the Users page shows them. */
export interface MemberView {
  id: string;
  name: string;
  /** Only administrators get it. */
  email: string | null;
  role: Principal['role'];
  active: boolean;
  lastLoginAt: Date | null;
  joinedAt: Date;
  groups: { id: string; name: string }[];
}

/** Everyone who signed in at least once, deactivated people included. */
export async function listMembers(db: Db, principal: Principal): Promise<MemberView[]> {
  const rows = await db
    .select({ user: users, member: members })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.workspaceId, principal.workspaceId))
    .orderBy(asc(users.name), asc(users.id));
  const inGroups = await db
    .select({ userId: groupMembers.userId, id: groups.id, name: groups.name })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(eq(groupMembers.workspaceId, principal.workspaceId))
    .orderBy(asc(groups.name));
  return rows.map(({ user, member }) => ({
    id: user.id,
    name: user.name,
    email: principal.role === 'admin' ? user.email : null,
    role: member.role,
    active: !member.deactivatedAt,
    lastLoginAt: user.lastLoginAt,
    joinedAt: member.createdAt,
    groups: inGroups.filter((g) => g.userId === user.id).map(({ id, name }) => ({ id, name })),
  }));
}

/**
 * Changes a person's role, or deactivates them. People are never deleted:
 * their name stays on what they did, and the identity provider could sign
 * them in again. The workspace always keeps an active administrator.
 */
export async function updateMember(
  db: Db,
  actor: Actor,
  userId: string,
  patch: { role?: (typeof MEMBER_ROLES)[number]; active?: boolean },
): Promise<MemberView> {
  requireAdmin(actor);
  const { workspaceId } = actor.principal;
  // One change at a time, so two administrators cannot take each other's role away.
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`members:${workspaceId}`}, 0))`);
  const [current] = await db
    .select()
    .from(members)
    .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId)));
  if (!current) throw notFound('Person');
  const active = !current.deactivatedAt;
  const before: typeof patch = {};
  const after: typeof patch = {};
  if (patch.role !== undefined && patch.role !== current.role) {
    before.role = current.role as 'member';
    after.role = patch.role;
  }
  if (patch.active !== undefined && patch.active !== active) {
    if (!patch.active && userId === actor.principal.userId) throw conflict('You cannot deactivate yourself');
    before.active = active;
    after.active = patch.active;
  }
  if (Object.keys(after).length) {
    await db
      .update(members)
      .set({
        ...(after.role ? { role: after.role } : {}),
        ...(after.active === undefined ? {} : { deactivatedAt: after.active ? null : new Date() }),
      })
      .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId)));
    const admins = await db.$count(
      members,
      and(eq(members.workspaceId, workspaceId), eq(members.role, 'admin'), isNull(members.deactivatedAt)),
    );
    if (admins === 0) throw conflict('The workspace needs an active administrator: make someone else one first');
    await audit(db, actor, 'member.update', { type: 'user', id: userId }, before, after);
  }
  return (await listMembers(db, actor.principal)).find((m) => m.id === userId)!;
}
