import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { groupMembers, groups, members, savedSearchAccess, savedSearches, users } from '../db/schema.js';
import type { AccessKind } from './access.js';
import { audit } from './audit.js';
import type { Principal } from './auth.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { memberOf } from './people.js';
import type { Actor } from './projects.js';
import { resolveText } from './text_query.js';

/**
 * Searches kept by name. One is only its text, with the order and whether
 * archived tasks are shown: whoever opens it runs it as themselves, so
 * `assignee:me` is them and it finds only the tasks they see. Who sees and
 * changes a search is as for boards, enforced by the database (drizzle/0022).
 */
export type SavedSearch = typeof savedSearches.$inferSelect;
export type SavedSearchRole = (typeof savedSearchAccess.$inferSelect)['role'];

export interface SavedSearchInput {
  name: string;
  query: string;
  sort?: SavedSearch['sort'];
  includeArchived?: boolean;
}

export interface SavedSearchView {
  id: string;
  name: string;
  query: string;
  sort: SavedSearch['sort'];
  includeArchived: boolean;
  visibility: SavedSearch['visibility'];
  createdBy: string | null;
  /** Whether the person asking may change it, its sharing included. */
  canEdit: boolean;
  /** False when only an administrator's role shows it to them. */
  shared: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SavedSearchAccessView {
  visibility: SavedSearch['visibility'];
  canManage: boolean;
  entries: { kind: AccessKind; id: string; name: string; role: SavedSearchRole; active: boolean }[];
}

async function read(db: Db, principal: Principal, id?: string): Promise<SavedSearchView[]> {
  const rows = await db
    .select({ search: savedSearches, createdBy: users.name })
    .from(savedSearches)
    .leftJoin(users, eq(users.id, savedSearches.createdByUserId))
    .where(and(eq(savedSearches.workspaceId, principal.workspaceId), id ? eq(savedSearches.id, id) : undefined))
    .orderBy(asc(sql`lower(${savedSearches.name})`), asc(savedSearches.createdAt));
  if (rows.length === 0) return [];
  const mine = db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, principal.userId));
  const roles = await db
    .select({ searchId: savedSearchAccess.searchId, role: savedSearchAccess.role })
    .from(savedSearchAccess)
    .where(
      and(
        inArray(savedSearchAccess.searchId, rows.map((r) => r.search.id)),
        or(eq(savedSearchAccess.userId, principal.userId), inArray(savedSearchAccess.groupId, mine)),
      ),
    );
  return rows.map(({ search, createdBy }) => {
    const { workspaceId: _w, createdByUserId: _c, ...rest } = search;
    const given = roles.filter((r) => r.searchId === search.id);
    return {
      ...rest,
      createdBy,
      canEdit: principal.role === 'admin' || given.some((r) => r.role === 'editor'),
      shared: search.visibility === 'workspace' || given.length > 0,
    };
  });
}

export const listSavedSearches = (db: Db, principal: Principal) => read(db, principal);

export async function getSavedSearch(db: Db, principal: Principal, id: string): Promise<SavedSearchView> {
  const [search] = await read(db, principal, id);
  if (!search) throw notFound('Saved search');
  return search;
}

async function editable(db: Db, actor: Actor, id: string): Promise<SavedSearchView> {
  const search = await getSavedSearch(db, actor.principal, id);
  if (!search.canEdit) throw forbidden('Only an editor of the search or an administrator can change it');
  return search;
}

const cleanName = (name: string) => {
  if (!name.trim()) throw badRequest('name is required');
  return name.trim();
};

/** One that would only answer with an error is not kept. */
async function cleanQuery(db: Db, workspaceId: string, query: string) {
  if (!(await resolveText(db, workspaceId, query))) throw badRequest('query is required');
  return query.trim();
}

/** Whoever saves a search edits it. It is theirs alone until they share it. */
export async function createSavedSearch(db: Db, actor: Actor, input: SavedSearchInput): Promise<SavedSearchView> {
  const { workspaceId, userId } = actor.principal;
  const values = {
    name: cleanName(input.name),
    query: await cleanQuery(db, workspaceId, input.query),
    sort: input.sort ?? 'relevance',
    includeArchived: input.includeArchived ?? false,
  };
  const id = await db.transaction(async (tx) => {
    // Made private once its creator has access: a row one cannot see cannot be written.
    const [row] = await tx
      .insert(savedSearches)
      .values({ ...values, workspaceId, visibility: 'workspace', createdByUserId: userId })
      .returning({ id: savedSearches.id });
    await tx.insert(savedSearchAccess).values({ workspaceId, searchId: row.id, userId, role: 'editor' });
    await tx.update(savedSearches).set({ visibility: 'private' }).where(eq(savedSearches.id, row.id));
    return row.id;
  });
  await audit(db, actor, 'saved_search.create', { type: 'saved_search', id }, null, values);
  return getSavedSearch(db, actor.principal, id);
}

export async function updateSavedSearch(db: Db, actor: Actor, id: string, patch: Partial<SavedSearchInput>): Promise<SavedSearchView> {
  const current = await editable(db, actor, id);
  const wanted: Partial<SavedSearchInput> = {
    ...(patch.name !== undefined && { name: cleanName(patch.name) }),
    // As it was, it may name something since renamed: that does not stop other changes.
    ...(patch.query !== undefined &&
      patch.query.trim() !== current.query && { query: await cleanQuery(db, actor.principal.workspaceId, patch.query) }),
    ...(patch.sort !== undefined && { sort: patch.sort }),
    ...(patch.includeArchived !== undefined && { includeArchived: patch.includeArchived }),
  };
  const changed = (Object.keys(wanted) as (keyof SavedSearchInput)[]).filter((k) => wanted[k] !== current[k]);
  if (changed.length === 0) return current;
  const after = Object.fromEntries(changed.map((k) => [k, wanted[k]]));
  await db.update(savedSearches).set({ ...after, updatedAt: new Date() }).where(eq(savedSearches.id, id));
  const before = Object.fromEntries(changed.map((k) => [k, current[k]]));
  await audit(db, actor, 'saved_search.update', { type: 'saved_search', id }, before, after);
  return getSavedSearch(db, actor.principal, id);
}

export async function deleteSavedSearch(db: Db, actor: Actor, id: string): Promise<void> {
  const search = await editable(db, actor, id);
  await db.delete(savedSearches).where(eq(savedSearches.id, id));
  await audit(db, actor, 'saved_search.delete', { type: 'saved_search', id }, { name: search.name, query: search.query }, null);
}

// --- Sharing ----------------------------------------------------------------

export async function getSavedSearchAccess(db: Db, principal: Principal, id: string): Promise<SavedSearchAccessView> {
  const search = await getSavedSearch(db, principal, id);
  const rows = await db
    .select({
      userId: savedSearchAccess.userId,
      groupId: savedSearchAccess.groupId,
      role: savedSearchAccess.role,
      userName: users.name,
      groupName: groups.name,
      deactivatedAt: members.deactivatedAt,
    })
    .from(savedSearchAccess)
    .leftJoin(users, eq(users.id, savedSearchAccess.userId))
    .leftJoin(members, and(eq(members.userId, savedSearchAccess.userId), eq(members.workspaceId, savedSearchAccess.workspaceId)))
    .leftJoin(groups, eq(groups.id, savedSearchAccess.groupId))
    .where(eq(savedSearchAccess.searchId, id))
    .orderBy(asc(groups.name), asc(users.name));
  return {
    visibility: search.visibility,
    canManage: search.canEdit,
    entries: rows.map((r) => ({
      kind: r.groupId ? 'group' : 'user',
      id: (r.groupId ?? r.userId)!,
      name: r.groupName ?? r.userName ?? '',
      role: r.role,
      active: !r.deactivatedAt,
    })),
  };
}

/** An editor does not lock themselves out: another editor or an administrator takes them off. */
async function stillEditable(db: Db, actor: Actor, id: string) {
  const [search] = await read(db, actor.principal, id);
  if (!search?.canEdit) {
    throw conflict('You would no longer edit this search: ask another editor or an administrator to do it');
  }
}

export async function setSavedSearchVisibility(db: Db, actor: Actor, id: string, visibility: SavedSearch['visibility']) {
  const search = await editable(db, actor, id);
  if (search.visibility !== visibility) {
    await db.update(savedSearches).set({ visibility, updatedAt: new Date() }).where(eq(savedSearches.id, id));
    await audit(db, actor, 'saved_search.visibility', { type: 'saved_search', id }, { visibility: search.visibility }, { visibility });
  }
  return getSavedSearchAccess(db, actor.principal, id);
}

const subject = (kind: AccessKind, id: string) =>
  kind === 'group' ? eq(savedSearchAccess.groupId, id) : eq(savedSearchAccess.userId, id);

/** Shares a search with a person or a group, or changes what they may do with it. */
export async function shareSavedSearch(db: Db, actor: Actor, searchId: string, kind: AccessKind, id: string, role: SavedSearchRole) {
  await editable(db, actor, searchId);
  const { workspaceId } = actor.principal;
  if (kind === 'user') {
    await memberOf(db, workspaceId, id);
  } else {
    const [group] = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, id));
    if (!group) throw notFound('Group');
  }
  const [before] = await db
    .select({ role: savedSearchAccess.role })
    .from(savedSearchAccess)
    .where(and(eq(savedSearchAccess.searchId, searchId), subject(kind, id)));
  if (before?.role !== role) {
    await db
      .insert(savedSearchAccess)
      .values({ workspaceId, searchId, role, ...(kind === 'group' ? { groupId: id } : { userId: id }) })
      .onConflictDoUpdate({
        target: [savedSearchAccess.searchId, kind === 'group' ? savedSearchAccess.groupId : savedSearchAccess.userId],
        set: { role },
      });
    await stillEditable(db, actor, searchId);
    await audit(db, actor, 'saved_search.share', { type: 'saved_search', id: searchId }, before ? { kind, id, role: before.role } : null, { kind, id, role });
  }
  return getSavedSearchAccess(db, actor.principal, searchId);
}

export async function unshareSavedSearch(db: Db, actor: Actor, searchId: string, kind: AccessKind, id: string) {
  await editable(db, actor, searchId);
  const [gone] = await db
    .delete(savedSearchAccess)
    .where(and(eq(savedSearchAccess.searchId, searchId), subject(kind, id)))
    .returning();
  if (!gone) throw notFound('Access');
  await stillEditable(db, actor, searchId);
  await audit(db, actor, 'saved_search.unshare', { type: 'saved_search', id: searchId }, { kind, id, role: gone.role }, null);
  return getSavedSearchAccess(db, actor.principal, searchId);
}
