import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { projects, tasks, taskSources } from '../db/schema.js';
import type { TaskMessageType } from '../protocol/index.js';
import { isKey, listTasks, taskConditions, type TaskFilter, type TaskView } from './tasks.js';
import { plain } from './text.js';
import { resolveText, type TextQuery } from './text_query.js';

/**
 * Search. What matches is decided by the same filter as the task lists; here
 * it is ordered, and shown with the places where it was found. Everything is
 * read through row-level security: `search_hits` gives ids only
 * (drizzle/0020).
 */

/** A piece of text, highlighted or not. */
export type Segment = { text: string; match: boolean };

/** One place of a task where the search was found. */
export type Match = { text: Segment[] } & (
  | { where: 'objective' | 'checklist' | 'notes' | 'blocked' }
  | { where: 'message'; n: number; type: TaskMessageType; author: string | null }
);

export interface SearchResult {
  task: TaskView;
  /** The title, with what matches marked. */
  title: Segment[];
  /** The best places, the task's own text first. */
  matches: Match[];
  /** Messages found, those not in `matches` too. */
  messages: number;
}

export interface SearchOptions extends Omit<TaskFilter, 'order' | 'limit' | 'ids'> {
  q: string;
  sort?: 'relevance' | 'updated';
  limit?: number;
  offset?: number;
}

export const SEARCH_LIMIT = 100;

// Private-use characters: nobody writes them, so they mark a match until it is cut into segments.
const ON = '\uE000';
const OFF = '\uE001';

const rowsOf = <T>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? result) as T[];

export async function searchTasks(
  db: Db,
  workspaceId: string,
  { q, sort = 'relevance', limit = 30, offset = 0, ...filter }: SearchOptions,
): Promise<{ total: number; results: SearchResult[] }> {
  const text = await resolveText(db, workspaceId, q);
  if (!text) return { total: 0, results: [] };
  const where = taskConditions(workspaceId, { ...filter, q, liveProjects: !filter.includeArchived }, text);
  // A title counts more than a text and a text more than a comment (the weights in the
  // index); then open tasks before finished ones, and recent before old.
  const relevance = text.any
    ? sql`(ts_rank(tasks.search, ${text.any}::tsquery) + coalesce(messages.rank, 0))
        * CASE WHEN tasks.status = 'done' THEN 0.7 ELSE 1 END
        * (0.6 + 0.4 * exp(-extract(epoch FROM now() - tasks.updated_at) / 7776000))`
    : sql`now()`;
  const messages = text.any
    ? sql`LEFT JOIN (
        SELECT m.task_id, max(ts_rank(m.search, ${text.any}::tsquery)) AS rank
        FROM search_hits(${text.any}::tsquery) h
        JOIN matched ON matched.id = h.task_id
        JOIN task_messages m ON m.id = h.message_id
        GROUP BY m.task_id
      ) messages ON messages.task_id = tasks.id`
    : sql``;
  const page = rowsOf<{ id: string; total: number }>(
    await db.execute(sql`
      WITH matched AS MATERIALIZED (
        SELECT ${tasks.id} AS id, ${text.key ? isKey(text.key) : sql`false`} IS TRUE AS asked
        FROM ${tasks}
        JOIN ${projects} ON ${eq(projects.id, tasks.projectId)}
        LEFT JOIN ${taskSources} ON ${eq(taskSources.taskId, tasks.id)}
        WHERE ${where}
      )
      SELECT tasks.id, (count(*) OVER ())::int AS total
      FROM matched JOIN tasks ON tasks.id = matched.id
      ${messages}
      ORDER BY matched.asked DESC, ${sort === 'relevance' ? sql`${relevance} DESC,` : sql``} tasks.updated_at DESC, tasks.id
      LIMIT ${Math.min(limit, SEARCH_LIMIT)} OFFSET ${offset}`),
  );
  if (page.length === 0) return { total: 0, results: [] };
  const ids = page.map((r) => r.id);
  const views = new Map(
    (await listTasks(db, workspaceId, { ids, includeArchived: true })).map((t) => [t.id, t]),
  );
  const places = await findMatches(db, ids, text, 3);
  return {
    total: page[0]!.total,
    results: ids.map((id) => ({ task: views.get(id)!, ...places.get(id)! })),
  };
}

type Places = Omit<SearchResult, 'task'>;

/** Where a search is found in each of these tasks, `each` places at most. */
export async function findMatches(db: Db, ids: string[], text: TextQuery, each: number): Promise<Map<string, Places>> {
  if (ids.length === 0) return new Map();
  const heads = (content: unknown, all = false) => {
    const options = `StartSel=${ON}, StopSel=${OFF}, ${all ? 'HighlightAll=true' : 'MaxFragments=1, MaxWords=26, MinWords=12'}`;
    const head = (config: string) => sql`ts_headline(${config}::regconfig, left(${content}, 40000), ${text.any}::tsquery, ${options})`;
    // Each language marks the forms it knows: `marked` keeps the one that found more.
    return sql`ARRAY[${head('search_it')}, ${head('search_en')}]`;
  };
  if (!text.any) {
    const rows = await db.select({ id: tasks.id, title: tasks.title }).from(tasks).where(inArray(tasks.id, ids));
    return new Map(rows.map((r) => [r.id, { title: [{ text: r.title, match: false }], matches: [], messages: 0 }]));
  }
  const own = await db
    .select({
      id: tasks.id,
      title: sql<string[]>`${heads(tasks.title, true)}`,
      objective: sql<string[]>`${heads(tasks.objective)}`,
      checklist: sql<string[]>`${heads(sql`checklist_text(${tasks.checklist})`)}`,
      notes: sql<string[]>`${heads(tasks.agentNotes)}`,
      blocked: sql<string[]>`${heads(sql`coalesce(${tasks.blockedReason}, '')`)}`,
    })
    .from(tasks)
    .where(and(inArray(tasks.id, ids)));
  const said = rowsOf<{
    task_id: string; n: number; type: TaskMessageType; author: string | null; heads: string[]; total: number;
  }>(
    await db.execute(sql`
      SELECT b.task_id, b.n, b.type, coalesce(u.name, b.author_label) AS author, b.total, ${heads(sql`b.content`)} AS heads
      FROM (
        SELECT m.*, (count(*) OVER (PARTITION BY m.task_id))::int AS total,
          row_number() OVER (PARTITION BY m.task_id ORDER BY ts_rank(m.search, ${text.any}::tsquery) DESC, m.n DESC) AS place
        FROM task_messages m
        WHERE ${inArray(sql`m.task_id`, ids)} AND m.search @@ ${text.any}::tsquery
      ) b
      LEFT JOIN users u ON u.id = b.author_user_id
      WHERE b.place <= ${each}
      ORDER BY b.task_id, b.place`),
  );
  const places = new Map<string, Places>();
  for (const t of own) {
    const matches: Match[] = [];
    for (const where of ['objective', 'checklist', 'notes', 'blocked'] as const) {
      const text = marked(t[where]);
      if (text.some((s) => s.match)) matches.push({ where, text });
    }
    places.set(t.id, { title: segments(best(t.title)), matches, messages: 0 });
  }
  for (const m of said) {
    const place = places.get(m.task_id)!;
    place.messages = m.total;
    place.matches.push({ where: 'message', n: m.n, type: m.type, author: m.author, text: marked(m.heads) });
  }
  for (const p of places.values()) p.matches = p.matches.slice(0, each);
  return places;
}

/** The first place that says why each task is listed; null when its title already does. */
export async function whyListed(db: Db, workspaceId: string, ids: string[], q: string | undefined): Promise<Map<string, Match | null>> {
  const text = await resolveText(db, workspaceId, q);
  if (!text?.any) return new Map();
  const places = await findMatches(db, ids.slice(0, SEARCH_LIMIT), text, 1);
  return new Map([...places].map(([id, p]) => [id, p.title.some((s) => s.match) ? null : (p.matches[0] ?? null)]));
}

const marks = (s: string) => s.split(ON).length;
const best = (heads: string[]) => heads.reduce((a, b) => (marks(b) > marks(a) ? b : a));
const marked = (heads: string[]) => segments(plain(best(heads)));

export function segments(text: string): Segment[] {
  return text
    .split(new RegExp(`(${ON}[^${OFF}]*${OFF})`))
    .map((part) => ({ text: part.replace(/[\uE000\uE001]/g, ''), match: part.startsWith(ON) }))
    .filter((s) => s.text);
}
