import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { badRequest } from './errors.js';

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

/** The words and "phrases" of a search; a minus in front leaves out what has them. */
export function parseQuery(q: string): Word[] {
  const words: Word[] = [];
  for (const m of q.matchAll(/(-?)"([^"]*)"?|(\S+)/g)) {
    const bare = m[3];
    const not = bare ? /^-./.test(bare) : m[1] === '-';
    const text = (bare ? (not ? bare.slice(1) : bare) : m[2]!).trim();
    if (!text) continue;
    words.push({ text, not, phrase: !bare, prefix: !!bare && !not && m.index + m[0].length === q.length });
  }
  return words;
}

/** A search ready for the database: each term is a tsquery, written out. */
export interface TextQuery {
  /** The whole search in lower case, to compare with keys. */
  key: string;
  /** A task has each of them somewhere: title, text or timeline. */
  terms: string[];
  /** And none of these anywhere. */
  without: string[];
  /** Any of `terms`, to order and to highlight; null when there are none. */
  any: string | null;
}

/** Null when nothing was asked. */
export async function resolveText(db: Db, q: string | undefined): Promise<TextQuery | null> {
  const trimmed = q?.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_QUERY_CHARS) throw badRequest(`A search has at most ${MAX_QUERY_CHARS} characters`);
  // Postgres overrates what these queries cost and would spend longer compiling them than running them.
  await db.execute(sql`select set_config('jit', 'off', true)`);
  // Untrimmed on the right: a space after the last word says it is finished.
  const words = parseQuery(q!).slice(0, MAX_TERMS);
  if (words.length === 0) return { key: trimmed.toLowerCase(), terms: [], without: [], any: null };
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
    key: trimmed.toLowerCase(),
    terms,
    without: found.filter((r) => r.word.not).map((r) => r.term),
    any: terms.length ? terms.map((t) => `(${t})`).join(' | ') : null,
  };
}
type Row = { term: string; common: boolean };
