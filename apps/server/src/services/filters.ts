import { and, arrayOverlaps, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { agents, connectors, members, milestones, projects, taskPriority, tasks, taskSources, users } from '../db/schema.js';
import { TASK_STATUSES, type TaskStatus } from '../protocol/index.js';
import { badRequest } from './errors.js';

/**
 * The filters written in a search: `status:blocked,paused -label:bug`. Here
 * their names become conditions on `tasks` (joined with `taskSources`); the
 * words around them are text_query.ts's. A name that is nowhere to be seen is
 * an error, the same whether it does not exist or is in a hidden project.
 */

export const FILTERS = [
  'status', 'assignee', 'agent', 'reporter', 'project', 'label', 'priority', 'milestone', 'source', 'updated', 'created',
] as const;
export type FilterName = (typeof FILTERS)[number];

export interface FilterValue {
  text: string;
  /** In quotes it is a name, though it reads like a keyword: `assignee:"none"`. */
  quoted: boolean;
}

export interface Filter {
  field: FilterName;
  /** `-status:done`: tasks for which it does not hold. */
  not: boolean;
  /** Any of these. */
  values: FilterValue[];
}

const PRIORITIES = taskPriority.enumValues;

/** Names are compared without case, accents and quotes, which a filter cannot hold. */
const fold = (s: string) => s.normalize('NFD').replace(/[\p{M}"]/gu, '').trim().toLowerCase();

export function readFilter(name: string, not: boolean, value: string): Filter {
  const field = FILTERS.find((f) => f === name.toLowerCase());
  if (!field) {
    throw badRequest(`There is no filter ${name}: use ${FILTERS.join(', ')}. To search for the text, write "${name}:${value.replaceAll('"', '')}" in quotes`);
  }
  const values = [...value.matchAll(/"([^"]*)"?|([^,"]+)/g)]
    .map((m) => ({ text: (m[1] ?? m[2]!).trim(), quoted: m[1] !== undefined }))
    .filter((v) => v.text);
  if (values.length === 0) throw badRequest(`${field}: needs a value right after the colon`);
  return { field, not, values };
}

export async function filterConditions(db: Db, workspaceId: string, filters: Filter[]): Promise<SQL[]> {
  const conds: SQL[] = [];
  for (const f of filters) {
    const cond = await condition(db, workspaceId, f);
    // What has no assignee is not Ada's: a null counts as no.
    conds.push(f.not ? sql`(${cond}) IS NOT TRUE` : cond);
  }
  return conds;
}

async function condition(db: Db, workspaceId: string, { field, values }: Filter): Promise<SQL> {
  /** The ids that the values name; the keywords are taken by `special` first. */
  const named = (
    column: SQL,
    known: { id: string; names: string[] }[],
    special: Record<string, SQL> = {},
  ): SQL => {
    const ways: SQL[] = [];
    const ids: string[] = [];
    for (const v of values) {
      const wanted = fold(v.text);
      const keyword = !v.quoted && Object.hasOwn(special, wanted) ? special[wanted] : undefined;
      if (keyword) {
        ways.push(keyword);
        continue;
      }
      const found = known.filter((k) => k.names.some((n) => fold(n) === wanted));
      if (found.length === 0) throw badRequest(`${field}: there is no "${v.text}"`);
      ids.push(...found.map((k) => k.id));
    }
    if (ids.length) ways.push(inArray(column, ids));
    return or(...ways)!;
  };
  const oneOf = <T extends string>(allowed: readonly T[]): T[] =>
    values.map((v) => {
      const found = allowed.find((a) => a === v.text.toLowerCase());
      if (!found) throw badRequest(`${field}: there is no "${v.text}"; use ${allowed.join(', ')}`);
      return found;
    });
  const none = (column: SQL) => ({ none: sql`${column} IS NULL` });
  const me = (column: SQL) => ({ me: sql`${column}::text = current_setting('app.user_id', true)` });

  switch (field) {
    case 'status':
      return inArray(tasks.status, oneOf(TASK_STATUSES as readonly TaskStatus[]));
    case 'priority':
      return inArray(tasks.priority, oneOf(PRIORITIES));
    case 'assignee':
    case 'reporter': {
      const column = field === 'assignee' ? sql`${tasks.assigneeUserId}` : sql`${tasks.reporterUserId}`;
      // Those deactivated too: their tasks are still there to find.
      const people = await db
        .select({ id: users.id, name: users.name })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(eq(members.workspaceId, workspaceId));
      const full = new Set(people.map((p) => fold(p.name)));
      return named(
        column,
        // "ada" is every Ada, unless someone is called just that.
        people.map((p) => ({ id: p.id, names: [p.name, ...p.name.split(/\s+/).filter((w) => !full.has(fold(w)))] })),
        { ...none(column), ...me(column) },
      );
    }
    case 'agent': {
      const rows = await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.workspaceId, workspaceId));
      const column = sql`${tasks.assigneeAgentId}`;
      return named(column, rows.map((a) => ({ id: a.id, names: [a.name] })), none(column));
    }
    case 'project': {
      const rows = await db
        .select({ id: projects.id, slug: projects.slug, name: projects.name })
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId));
      return named(sql`${tasks.projectId}`, rows.map((p) => ({ id: p.id, names: [p.slug, p.name] })));
    }
    case 'milestone': {
      const rows = await db
        .select({ id: milestones.id, name: milestones.name })
        .from(milestones)
        .where(eq(milestones.workspaceId, workspaceId));
      const column = sql`${tasks.milestoneId}`;
      return named(column, rows.map((m) => ({ id: m.id, names: [m.name] })), none(column));
    }
    case 'source': {
      const rows = await sourceNames(db, workspaceId);
      return named(
        sql`coalesce(${taskSources.connectorId}::text, ${taskSources.connectorName})`,
        rows.map((r) => ({ id: r.id, names: [r.name] })),
        { none: sql`${taskSources.taskId} IS NULL` },
      );
    }
    case 'label': {
      const ways: SQL[] = [];
      const wanted: string[] = [];
      for (const v of values) {
        if (!v.quoted && v.text.toLowerCase() === 'none') ways.push(sql`cardinality(${tasks.labels}) = 0`);
        else wanted.push(v.text);
      }
      if (wanted.length) {
        const written = await labelsLike(db, workspaceId, wanted);
        ways.push(written.length ? arrayOverlaps(tasks.labels, written) : sql`false`);
      }
      return or(...ways)!;
    }
    case 'updated':
    case 'created': {
      const column = field === 'updated' ? tasks.updatedAt : tasks.createdAt;
      const hours = values.map((v) => {
        const m = /^last-(\d{1,4})([hdw])$/i.exec(v.text);
        if (!m || Number(m[1]) === 0) throw badRequest(`${field}: "${v.text}" is not a time; write last-24h, last-7d or last-4w`);
        return Number(m[1]) * { h: 1, d: 24, w: 168 }[m[2]!.toLowerCase() as 'h' | 'd' | 'w'];
      });
      return sql`${column} >= now() - make_interval(hours => ${Math.max(...hours)}::int)`;
    }
  }
}

/** The labels in use, on tasks the person sees. */
export async function listLabels(db: Db, workspaceId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ label: sql<string>`unnest(${tasks.labels})` })
    .from(tasks)
    .where(eq(tasks.workspaceId, workspaceId));
  return rows.map((r) => r.label).sort((a, b) => a.localeCompare(b));
}

const labelsLike = async (db: Db, workspaceId: string, wanted: string[]) => {
  const names = new Set(wanted.map(fold));
  return (await listLabels(db, workspaceId)).filter((l) => names.has(fold(l)));
};

/** The connectors, and by name those removed that left tasks behind. */
async function sourceNames(db: Db, workspaceId: string): Promise<{ id: string; name: string }[]> {
  const live = await db
    .select({ id: connectors.id, name: connectors.name })
    .from(connectors)
    .innerJoin(projects, eq(projects.id, connectors.projectId))
    .where(eq(connectors.workspaceId, workspaceId));
  const gone = await db
    .selectDistinct({ id: taskSources.connectorName, name: taskSources.connectorName })
    .from(taskSources)
    .innerJoin(tasks, eq(tasks.id, taskSources.taskId))
    .where(and(eq(taskSources.workspaceId, workspaceId), isNull(taskSources.connectorId)));
  return [...live, ...gone];
}

/** What can follow each filter, as far as this person sees, for the search box to suggest. */
export async function filterValues(db: Db, workspaceId: string): Promise<Partial<Record<FilterName, { value: string; name?: string }[]>>> {
  const values = (names: string[]) => [...new Set(names)].map((value) => ({ value }));
  const people = await db
    .select({ name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), isNull(members.deactivatedAt)))
    .orderBy(asc(users.name));
  const everyone = values(people.map((p) => p.name));
  const ours = await db
    .select({ value: projects.slug, name: projects.name })
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), eq(projects.archived, false)))
    .orderBy(asc(projects.name));
  const open = await db
    .select({ name: milestones.name })
    .from(milestones)
    .where(and(eq(milestones.workspaceId, workspaceId), isNull(milestones.closedAt)))
    .orderBy(asc(milestones.dueDate));
  const bots = await db.select({ name: agents.name }).from(agents).where(eq(agents.workspaceId, workspaceId)).orderBy(asc(agents.name));
  return {
    status: values([...TASK_STATUSES]),
    priority: values([...PRIORITIES]),
    assignee: everyone,
    reporter: everyone,
    agent: values(bots.map((a) => a.name)),
    project: ours,
    milestone: values(open.map((m) => m.name)),
    label: values(await listLabels(db, workspaceId)),
    source: values((await sourceNames(db, workspaceId)).map((s) => s.name)),
  };
}
