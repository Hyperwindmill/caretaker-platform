import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  boardAccess,
  boardProjects,
  boards,
  groupMembers,
  groups,
  members,
  projects,
  savedSearches,
  users,
  type BoardColumn,
} from '../db/schema.js';
import { TASK_STATUSES, type TaskStatus } from '../protocol/index.js';
import type { AccessKind } from './access.js';
import { audit } from './audit.js';
import type { Principal } from './auth.js';
import { badRequest, conflict, forbidden, notFound, ServiceError } from './errors.js';
import { memberOf } from './people.js';
import type { Actor } from './projects.js';
import { getSavedSearch } from './saved_searches.js';
import { resolveText } from './text_query.js';
import { countTasks, listTasks, type TaskFilter, type TaskView } from './tasks.js';

/**
 * Kanban boards. A board is a way to look at tasks: its columns group the
 * fixed statuses, and its cards are the tasks the person looking sees, never
 * more. Who sees and changes a board is its own matter, enforced by the
 * database (drizzle/0017) and changed here by its editors and the
 * administrators. Moving a card is changing the task, under the task's rules.
 */
export type Board = typeof boards.$inferSelect;
export type BoardRole = (typeof boardAccess.$inferSelect)['role'];

export const DEFAULT_COLUMNS: BoardColumn[] = [
  { name: 'To do', statuses: ['draft'] },
  { name: 'In progress', statuses: ['active', 'planning'] },
  { name: 'Review', statuses: ['reviewing'] },
  { name: 'Waiting', statuses: ['paused', 'blocked'] },
  { name: 'Done', statuses: ['done'] },
];

/** Cards sent for each column; the column says how many there are in all. */
export const COLUMN_LIMIT = 100;

export interface BoardInput {
  name: string;
  columns?: BoardColumn[];
  /** Slugs; null for every project the person looking sees. */
  projects?: string[] | null;
  labels?: string[];
  /** A saved search: the board's draft tasks that it finds are its backlog. */
  backlogSearchId?: string | null;
  visibility?: Board['visibility'];
}

export type BoardPatch = Partial<Omit<BoardInput, 'visibility'>>;

export interface BoardView {
  id: string;
  name: string;
  columns: BoardColumn[];
  allProjects: boolean;
  /** Those the person asking sees. */
  projects: { slug: string; name: string }[];
  labels: string[];
  /** The saved search that fills the backlog. */
  backlog: { id: string; name: string; query: string } | null;
  visibility: Board['visibility'];
  createdBy: string | null;
  /** Whether the person asking may change it, its sharing included. */
  canEdit: boolean;
  /** False when only an administrator's role shows it to them. */
  shared: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface BoardAccessView {
  visibility: Board['visibility'];
  canManage: boolean;
  entries: { kind: AccessKind; id: string; name: string; role: BoardRole; active: boolean }[];
}

type BoardRow = { board: Board; createdBy: string | null; backlog: BoardView['backlog'] };

async function toViews(db: Db, principal: Principal, rows: BoardRow[]): Promise<BoardView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.board.id);
  const mine = db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, principal.userId));
  const roles = await db
    .select({ boardId: boardAccess.boardId, role: boardAccess.role })
    .from(boardAccess)
    .where(
      and(
        inArray(boardAccess.boardId, ids),
        or(eq(boardAccess.userId, principal.userId), inArray(boardAccess.groupId, mine)),
      ),
    );
  const named = await db
    .select({ boardId: boardProjects.boardId, slug: projects.slug, name: projects.name })
    .from(boardProjects)
    .innerJoin(projects, eq(projects.id, boardProjects.projectId))
    .where(inArray(boardProjects.boardId, ids))
    .orderBy(asc(projects.name));
  return rows.map(({ board, createdBy, backlog }) => {
    const { workspaceId: _w, createdByUserId: _c, backlogSearchId: _b, ...rest } = board;
    const given = roles.filter((r) => r.boardId === board.id);
    return {
      ...rest,
      createdBy,
      backlog,
      projects: named.filter((p) => p.boardId === board.id).map(({ slug, name }) => ({ slug, name })),
      canEdit: principal.role === 'admin' || given.some((r) => r.role === 'editor'),
      shared: board.visibility === 'workspace' || given.length > 0,
    };
  });
}

const boardRows = (db: Db) =>
  db
    .select({ board: boards, createdBy: users.name, backlog: { id: savedSearches.id, name: savedSearches.name, query: savedSearches.query } })
    .from(boards)
    .leftJoin(users, eq(users.id, boards.createdByUserId))
    .leftJoin(savedSearches, eq(savedSearches.id, boards.backlogSearchId));

export async function listBoards(db: Db, principal: Principal): Promise<BoardView[]> {
  const rows = await boardRows(db)
    .where(eq(boards.workspaceId, principal.workspaceId))
    .orderBy(asc(sql`lower(${boards.name})`), asc(boards.createdAt));
  return toViews(db, principal, rows);
}

export async function getBoard(db: Db, principal: Principal, id: string): Promise<BoardView> {
  const rows = await boardRows(db).where(and(eq(boards.workspaceId, principal.workspaceId), eq(boards.id, id)));
  if (!rows[0]) throw notFound('Board');
  return (await toViews(db, principal, rows))[0];
}

async function editable(db: Db, actor: Actor, id: string): Promise<BoardView> {
  const board = await getBoard(db, actor.principal, id);
  if (!board.canEdit) throw forbidden('Only an editor of the board or an administrator can change it');
  return board;
}

/** Each status is in one column at most: a card has one place. A status in none is not on the board. */
function cleanColumns(columns: BoardColumn[]): BoardColumn[] {
  if (columns.length === 0) throw badRequest('A board needs a column');
  const taken = new Set<TaskStatus>();
  return columns.map((c) => {
    const name = c.name.trim();
    if (!name) throw badRequest('Every column needs a name');
    if (c.statuses.length === 0) throw badRequest(`Column ${name} has no status`);
    for (const s of c.statuses) {
      if (!(TASK_STATUSES as readonly string[]).includes(s)) throw badRequest(`Unknown status ${s}`);
      if (taken.has(s)) throw badRequest(`${s} is in two columns`);
      taken.add(s);
    }
    return { name, statuses: [...c.statuses] };
  });
}

const cleanLabels = (labels: string[]) => [...new Set(labels.map((l) => l.trim()).filter(Boolean))];

async function projectIds(db: Db, workspaceId: string, slugs: string[]): Promise<string[]> {
  const wanted = [...new Set(slugs)];
  if (wanted.length === 0) throw badRequest('Choose at least a project, or all of them');
  const rows = await db
    .select({ id: projects.id, slug: projects.slug })
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), inArray(projects.slug, wanted)));
  const missing = wanted.find((s) => !rows.some((r) => r.slug === s));
  if (missing) throw notFound(`Project ${missing}`);
  return rows.map((r) => r.id);
}

/**
 * Who sees a board sees the search of its backlog too (drizzle/0022), so a
 * private search is linked only by who may share it.
 */
async function linkable(db: Db, principal: Principal, searchId: string) {
  const search = await getSavedSearch(db, principal, searchId);
  if (search.visibility !== 'workspace' && !search.canEdit) {
    throw forbidden(`${search.name} is private: only one of its editors can link it to a board. Save a copy of your own to use it`);
  }
  return search;
}

/** Whoever creates a board edits it. It is theirs alone until they share it. */
export async function createBoard(db: Db, actor: Actor, input: BoardInput): Promise<BoardView> {
  const { workspaceId, userId } = actor.principal;
  const name = input.name.trim();
  if (!name) throw badRequest('name is required');
  const columns = cleanColumns(input.columns ?? DEFAULT_COLUMNS);
  const labels = cleanLabels(input.labels ?? []);
  const ids = input.projects ? await projectIds(db, workspaceId, input.projects) : [];
  const backlogSearchId = input.backlogSearchId ?? null;
  if (backlogSearchId) await linkable(db, actor.principal, backlogSearchId);
  const visibility = input.visibility ?? 'private';
  const id = await db.transaction(async (tx) => {
    // Made private once its creator has access: a row one cannot see cannot be written.
    const [row] = await tx
      .insert(boards)
      .values({ workspaceId, name, columns, labels, allProjects: !input.projects, backlogSearchId, visibility: 'workspace', createdByUserId: userId })
      .returning({ id: boards.id });
    await tx.insert(boardAccess).values({ workspaceId, boardId: row.id, userId, role: 'editor' });
    if (visibility === 'private') await tx.update(boards).set({ visibility }).where(eq(boards.id, row.id));
    if (ids.length) await tx.insert(boardProjects).values(ids.map((projectId) => ({ workspaceId, boardId: row.id, projectId })));
    return row.id;
  });
  await audit(db, actor, 'board.create', { type: 'board', id }, null, { name, columns, labels, projects: input.projects ?? null, backlogSearchId, visibility });
  return getBoard(db, actor.principal, id);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function updateBoard(db: Db, actor: Actor, id: string, patch: BoardPatch): Promise<BoardView> {
  const { workspaceId } = actor.principal;
  const current = await editable(db, actor, id);
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const set: Partial<Board> = {};
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw badRequest('name cannot be blank');
    if (name !== current.name) [before.name, after.name, set.name] = [current.name, name, name];
  }
  if (patch.columns !== undefined) {
    const columns = cleanColumns(patch.columns);
    // Field by field: the database does not keep the order of an object's keys.
    const flat = (cs: BoardColumn[]) => cs.map((c) => [c.name, c.statuses]);
    if (!same(flat(columns), flat(current.columns))) [before.columns, after.columns, set.columns] = [current.columns, columns, columns];
  }
  if (patch.labels !== undefined) {
    const labels = cleanLabels(patch.labels);
    if (!same(labels, current.labels)) [before.labels, after.labels, set.labels] = [current.labels, labels, labels];
  }
  const backlogSearchId = patch.backlogSearchId;
  if (backlogSearchId !== undefined && backlogSearchId !== (current.backlog?.id ?? null)) {
    if (backlogSearchId) await linkable(db, actor.principal, backlogSearchId);
    [before.backlogSearchId, after.backlogSearchId, set.backlogSearchId] = [current.backlog?.id ?? null, backlogSearchId, backlogSearchId];
  }
  let ids: string[] | undefined;
  if (patch.projects !== undefined) {
    const old = current.allProjects ? null : current.projects.map((p) => p.slug).sort();
    const next = patch.projects && [...new Set(patch.projects)].sort();
    if (!same(old, next)) {
      ids = next ? await projectIds(db, workspaceId, next) : [];
      set.allProjects = !next;
      [before.projects, after.projects] = [old, next];
    }
  }
  if (Object.keys(after).length === 0) return current;
  await db.transaction(async (tx) => {
    await tx.update(boards).set({ ...set, updatedAt: new Date() }).where(eq(boards.id, id));
    if (ids) {
      // Row-level security spares the projects this person does not see: they stay on the board for who does.
      await tx.delete(boardProjects).where(eq(boardProjects.boardId, id));
      if (ids.length) await tx.insert(boardProjects).values(ids.map((projectId) => ({ workspaceId, boardId: id, projectId })));
    }
  });
  await audit(db, actor, 'board.update', { type: 'board', id }, before, after);
  return getBoard(db, actor.principal, id);
}

/** The tasks stay: a board holds none. */
export async function deleteBoard(db: Db, actor: Actor, id: string): Promise<void> {
  const board = await editable(db, actor, id);
  await db.delete(boards).where(eq(boards.id, id));
  await audit(db, actor, 'board.delete', { type: 'board', id }, { name: board.name, columns: board.columns }, null);
}

export interface BoardCards {
  /**
   * The board's draft tasks that its backlog search finds, kept off the
   * columns; null without one. `error` when that search no longer works, as
   * after a milestone it names was renamed: then nothing is held back.
   */
  backlog: { total: number; tasks: TaskView[]; error?: string } | null;
  columns: { name: string; statuses: TaskStatus[]; total: number; tasks: TaskView[] }[];
  /** Tasks that match, in statuses no column shows. */
  elsewhere: number;
}

/** The board's tasks by column: the most urgent first, or the latest where they are all done. */
export async function getBoardCards(
  db: Db,
  principal: Principal,
  id: string,
  narrow: Pick<TaskFilter, 'q' | 'assigneeUserId'> = {},
  limit = COLUMN_LIMIT,
): Promise<BoardCards> {
  const board = await getBoard(db, principal, id);
  const filter: TaskFilter = { ...narrow, labels: board.labels, liveProjects: true };
  if (!board.allProjects) {
    const rows = await db.select({ id: boardProjects.projectId }).from(boardProjects).where(eq(boardProjects.boardId, id));
    filter.projectIds = rows.map((r) => r.id);
  }
  let backlog: BoardCards['backlog'] = null;
  if (board.backlog) {
    const search = await resolveText(db, principal.workspaceId, board.backlog.query).catch((e: unknown) => {
      if (e instanceof ServiceError) return e;
      throw e;
    });
    if (search instanceof ServiceError) backlog = { total: 0, tasks: [], error: search.message };
    else if (search) {
      const waiting: TaskFilter = { ...filter, backlog: { search, only: true } };
      const total = (await countTasks(db, principal.workspaceId, waiting)).get('draft') ?? 0;
      backlog = { total, tasks: total ? await listTasks(db, principal.workspaceId, { ...waiting, order: 'priority', limit }) : [] };
      filter.backlog = { search, only: false };
    }
  }
  const counts = await countTasks(db, principal.workspaceId, filter);
  const columns: BoardCards['columns'] = [];
  let shown = 0;
  for (const column of board.columns) {
    const total = column.statuses.reduce((n, s) => n + (counts.get(s) ?? 0), 0);
    shown += total;
    const order = column.statuses.every((s) => s === 'done') ? 'activity' : 'priority';
    const tasks = total ? await listTasks(db, principal.workspaceId, { ...filter, status: column.statuses, order, limit }) : [];
    columns.push({ ...column, total, tasks });
  }
  return { backlog, columns, elsewhere: [...counts.values()].reduce((a, b) => a + b, 0) - shown };
}

// --- Sharing ----------------------------------------------------------------

export async function getBoardAccess(db: Db, principal: Principal, id: string): Promise<BoardAccessView> {
  const board = await getBoard(db, principal, id);
  const rows = await db
    .select({
      userId: boardAccess.userId,
      groupId: boardAccess.groupId,
      role: boardAccess.role,
      userName: users.name,
      groupName: groups.name,
      deactivatedAt: members.deactivatedAt,
    })
    .from(boardAccess)
    .leftJoin(users, eq(users.id, boardAccess.userId))
    .leftJoin(members, and(eq(members.userId, boardAccess.userId), eq(members.workspaceId, boardAccess.workspaceId)))
    .leftJoin(groups, eq(groups.id, boardAccess.groupId))
    .where(eq(boardAccess.boardId, id))
    .orderBy(asc(groups.name), asc(users.name));
  return {
    visibility: board.visibility,
    canManage: board.canEdit,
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
  const [row] = await boardRows(db).where(eq(boards.id, id));
  if (!row || !(await toViews(db, actor.principal, [row]))[0].canEdit) {
    throw conflict('You would no longer edit this board: ask another editor or an administrator to do it');
  }
}

export async function setBoardVisibility(db: Db, actor: Actor, id: string, visibility: Board['visibility']) {
  const board = await editable(db, actor, id);
  if (board.visibility !== visibility) {
    await db.update(boards).set({ visibility, updatedAt: new Date() }).where(eq(boards.id, id));
    await audit(db, actor, 'board.visibility', { type: 'board', id }, { visibility: board.visibility }, { visibility });
  }
  return getBoardAccess(db, actor.principal, id);
}

const subject = (kind: AccessKind, id: string) => (kind === 'group' ? eq(boardAccess.groupId, id) : eq(boardAccess.userId, id));

/** Shares a board with a person or a group, or changes what they may do with it. */
export async function shareBoard(db: Db, actor: Actor, boardId: string, kind: AccessKind, id: string, role: BoardRole) {
  await editable(db, actor, boardId);
  const { workspaceId } = actor.principal;
  if (kind === 'user') {
    await memberOf(db, workspaceId, id);
  } else {
    const [group] = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, id));
    if (!group) throw notFound('Group');
  }
  const [before] = await db
    .select({ role: boardAccess.role })
    .from(boardAccess)
    .where(and(eq(boardAccess.boardId, boardId), subject(kind, id)));
  if (before?.role !== role) {
    await db
      .insert(boardAccess)
      .values({ workspaceId, boardId, role, ...(kind === 'group' ? { groupId: id } : { userId: id }) })
      .onConflictDoUpdate({
        target: [boardAccess.boardId, kind === 'group' ? boardAccess.groupId : boardAccess.userId],
        set: { role },
      });
    await stillEditable(db, actor, boardId);
    await audit(db, actor, 'board.share', { type: 'board', id: boardId }, before ? { kind, id, role: before.role } : null, { kind, id, role });
  }
  return getBoardAccess(db, actor.principal, boardId);
}

export async function unshareBoard(db: Db, actor: Actor, boardId: string, kind: AccessKind, id: string) {
  await editable(db, actor, boardId);
  const [gone] = await db
    .delete(boardAccess)
    .where(and(eq(boardAccess.boardId, boardId), subject(kind, id)))
    .returning();
  if (!gone) throw notFound('Access');
  await stillEditable(db, actor, boardId);
  await audit(db, actor, 'board.unshare', { type: 'board', id: boardId }, { kind, id, role: gone.role }, null);
  return getBoardAccess(db, actor.principal, boardId);
}
