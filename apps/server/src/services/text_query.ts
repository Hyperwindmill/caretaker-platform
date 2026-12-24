import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { badRequest } from './errors.js';
import { filterConditions, readFilter, FILTERS, type Filter } from './filters.js';

/** Longest search, and most words and phrases in one. */
export const MAX_QUERY_CHARS = 300;
export const MAX_TERMS = 12;

export interface Word {
  text: string;
  /** `-word`: tasks that have it nowhere. */
  not: boolean;
  /** Written in quotes: the words in this order. */
  phrase: boolean;
  /** The last word, perhaps unfinished: it also finds the words it starts. */
  prefix: boolean;
}

export interface ParsedQuery {
  words: Word[];
  filters: Filter[];
  /** What was written, without the filters. */
  rest: string;
}

/** The words, "phrases" and `field:value` filters of a search; a minus in front leaves out what matches. */
export function parseQuery(q: string): ParsedQuery {
  const words: Word[] = [];
  const filters: Filter[] = [];
  let rest = '';
  let end = 0;
  for (const m of q.matchAll(/(-?)"([^"]*)"?|(-?)([a-z]{2,}):((?:"[^"]*"?|[^\s"])*)|(\S+)/gi)) {
    if (m[4] && isFilter(m[4], m[5]!)) {
      filters.push(readFilter(m[4], m[3] === '-', m[5]!));
      rest += q.slice(end, m.index);
      end = m.index + m[0].length;
      continue;
    }
    const bare = m[2] === undefined ? m[0] : undefined;
    const not = bare ? /^-./.test(bare) : m[1] === '-';
    const text = (bare ? (not ? bare.slice(1) : bare) : m[2]!).trim();
    if (!text) continue;
    words.push({ text, not, phrase: !bare, prefix: !!bare && !not && m.index + m[0].length === q.length });
  }
  return { words, filters, rest: (rest + q.slice(end)).replace(/\s+/g, ' ').trim() };
}

/** `https://…`, `std::sort`, `localhost:80` and `Note:` are text; `statsu:done` is a filter written wrong. */
const isFilter = (name: string, value: string) =>
  FILTERS.some((f) => f === name.toLowerCase()) || /^["\p{L}]/u.test(value);

/** A search ready for the database: each term is a tsquery, written out. */
export interface TextQuery {
  /** The search without its filters, in lower case, to compare with keys; null when it is all filters. */
  key: string | null;
  /** A task has each of them somewhere: title, text or timeline. */
  terms: string[];
  /** And none of these anywhere. */
  without: string[];
  /** Any of `terms`, to order and to highlight; null when there are none. */
  any: string | null;
  /** The filters written in it, on `tasks` joined with `taskSources`. */
  filters: SQL[];
}

/** Null when nothing was asked. */
export async function resolveText(db: Db, workspaceId: string, q: string | undefined): Promise<TextQuery | null> {
  const trimmed = q?.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_QUERY_CHARS) throw badRequest(`A search has at most ${MAX_QUERY_CHARS} characters`);
  // Untrimmed on the right: a space after the last word says it is finished.
  const parsed = parseQuery(q!);
  const filters = await filterConditions(db, workspaceId, parsed.filters);
  const key = parsed.rest.toLowerCase() || null;
  // Postgres overrates what these queries cost and would spend longer compiling them than running them.
  await db.execute(sql`select set_config('jit', 'off', true)`);
  const words = parsed.words.slice(0, MAX_TERMS);
  if (words.length === 0) return { key, terms: [], without: [], any: null, filters };
  const rows = (await db.execute(sql`
    SELECT search_term(w.t, w.prefix)::text AS term,
      numnode(plainto_tsquery('search_it', w.t)) = 0 OR numnode(plainto_tsquery('search_en', w.t)) = 0 AS common
    FROM jsonb_to_recordset(${JSON.stringify(words.map((w) => ({ t: w.text, prefix: w.prefix })))}::jsonb) AS w(t text, prefix boolean)
  `)) as unknown as { rows?: Row[] } & Row[];
  const found = (rows.rows ?? rows).map((r, i) => ({ ...r, word: words[i]! })).filter((r) => r.term);
  const wanted = found.filter((r) => !r.word.not);
  // "la", "the": they say little and are left out, unless there is nothing else.
  const telling = wanted.filter((r) => !r.common || r.word.phrase);
  const terms = (telling.length ? telling : wanted).map((r) => r.term);
  return {
    key,
    terms,
    without: found.filter((r) => r.word.not).map((r) => r.term),
    any: terms.length ? terms.map((t) => `(${t})`).join(' | ') : null,
    filters,
  };
}
type Row = { term: string; common: boolean };
