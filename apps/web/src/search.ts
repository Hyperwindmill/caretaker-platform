import type { Segment, SearchMatch } from './api';

/** Lower case, without accents: how names are compared here. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** A name with the words of a search marked where they begin a word; null when one is missing. */
export function markName(name: string, q: string): Segment[] | null {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [{ text: name, match: false }];
  // Folding one character at a time keeps the places of the original.
  const chars = [...name];
  const folded = chars.map((c) => fold(c) || c);
  const on = chars.map(() => false);
  for (const word of words) {
    let found = false;
    for (let i = 0; i < chars.length; i++) {
      if (i > 0 && /[\p{L}\p{N}]/u.test(chars[i - 1]!)) continue;
      let end = i;
      let text = '';
      while (end < chars.length && text.length < word.length) text += folded[end++];
      if (!text.startsWith(word)) continue;
      found = true;
      on.fill(true, i, end);
    }
    if (!found) return null;
  }
  const out: Segment[] = [];
  chars.forEach((c, i) => {
    const last = out.at(-1);
    if (last && last.match === on[i]) last.text += c;
    else out.push({ text: c, match: on[i]! });
  });
  return out;
}

const PLACES = { objective: 'Objective', checklist: 'Checklist', notes: 'Notes for the agent', blocked: 'Blocked' };
const MESSAGES: Record<string, string> = { plan: 'Plan', review: 'Review', handoff: 'Handoff', block: 'Blocked' };

/** Where a match is, in words. */
export function matchPlace(m: SearchMatch): string {
  if (m.where !== 'message') return PLACES[m.where];
  return MESSAGES[m.type] ?? m.author ?? 'Comment';
}

/** The address of a match: its message, or the task. */
export const matchLink = (key: string, m?: SearchMatch) => `/tasks/${key}${m?.where === 'message' ? `#m-${m.n}` : ''}`;

export const searchLink = (q: string) => `/search?${new URLSearchParams({ q: q.trim() })}`;

// --- Filters: `field:value`, as the server reads them (services/filters.ts) ---

export const FILTERS = {
  status: 'blocked, active, done…',
  assignee: 'a person, me or none',
  project: 'its id or its name',
  label: 'a label, or none',
  priority: 'urgent, high…',
  milestone: 'its name, or none',
  agent: 'an agent, or none',
  reporter: 'who created it, or me',
  source: 'a connector, or none',
  updated: 'last-24h, last-7d…',
  created: 'last-24h, last-7d…',
} as const;
export type FilterName = keyof typeof FILTERS;

/** Words that are not names; in quotes they are. */
const KEYWORDS: Partial<Record<FilterName, string[]>> = {
  assignee: ['me', 'none'],
  reporter: ['me', 'none'],
  agent: ['none'],
  label: ['none'],
  milestone: ['none'],
  source: ['none'],
  updated: ['last-24h', 'last-7d', 'last-30d'],
  created: ['last-24h', 'last-7d', 'last-30d'],
};

interface Token {
  start: number;
  end: number;
  field: FilterName;
  not: boolean;
  /** As written after the colon. */
  value: string;
}

/** The filters written in a search, with their places. */
function tokens(q: string): Token[] {
  const found: Token[] = [];
  for (const m of q.matchAll(/-?"[^"]*"?|(-?)([a-z]{2,}):((?:"[^"]*"?|[^\s"])*)|\S+/gi)) {
    const field = m[2]?.toLowerCase();
    if (!field || !Object.hasOwn(FILTERS, field)) continue;
    found.push({ start: m.index, end: m.index + m[0].length, field: field as FilterName, not: m[1] === '-', value: m[3]! });
  }
  return found;
}

const valuesOf = (value: string) => [...value.matchAll(/"([^"]*)"?|([^,"]+)/g)].map((m) => (m[1] ?? m[2]!).trim()).filter(Boolean);

/** The values a search asks of a field; those left out with a minus are not among them. */
export const filterValues = (q: string, field: FilterName): string[] => {
  const token = tokens(q).find((t) => t.field === field && !t.not);
  return token ? valuesOf(token.value) : [];
};

/** A name as a filter takes it: in quotes when it would not be read whole. */
export const filterName = (field: FilterName, name: string) =>
  /[\s,"]/.test(name) || KEYWORDS[field]?.includes(name.toLowerCase()) ? `"${name.replaceAll('"', '')}"` : name;

/** The same search asking these values of a field (written as `filterName` gives them), or none. */
export function withFilter(q: string, field: FilterName, values: string[]): string {
  const written = values.length ? `${field}:${values.join(',')}` : '';
  let out = '';
  let end = 0;
  let placed = false;
  for (const t of tokens(q)) {
    if (t.field !== field || t.not) continue;
    out += q.slice(end, t.start) + (placed ? '' : written);
    placed = true;
    end = t.end;
  }
  out += q.slice(end);
  if (!placed) out += ` ${written}`;
  // Spaces inside quotes are part of a name.
  return out.replace(/("[^"]*"?)|\s+/g, (_m, quoted?: string) => quoted ?? ' ').trim();
}

export type FilterOptions = Partial<Record<FilterName, { value: string; name?: string }[]>>;

export interface Suggestion {
  label: string;
  hint?: string;
  /** The whole search with it written in. */
  text: string;
}

export interface Suggestions {
  /** After a colon the filter is unfinished; before, these are only what could be written. */
  unfinished: boolean;
  items: Suggestion[];
}

const NOTHING: Suggestions = { unfinished: false, items: [] };

/** What could follow, writing at the end of a search. */
export function suggest(q: string, options: FilterOptions): Suggestions {
  const last = tokens(q).at(-1);
  if (last && last.end === q.length) {
    const open = last.value.split('"').length % 2 === 0;
    // Closed quotes: the name is whole.
    if (!open && last.value.endsWith('"')) return NOTHING;
    const partial = open ? last.value.slice(last.value.lastIndexOf('"')) : /[^,"]*$/.exec(last.value)![0];
    const typed = fold(partial.replace('"', '')).trim();
    const chosen = new Set(valuesOf(last.value.slice(0, last.value.length - partial.length)).map(fold));
    const before = q.slice(0, q.length - partial.length);
    const all = [
      ...(partial.startsWith('"') ? [] : (KEYWORDS[last.field] ?? []).map((value) => ({ value, name: undefined, written: value }))),
      ...(options[last.field] ?? []).map((o) => ({ ...o, written: filterName(last.field, o.value) })),
    ].filter((o) => !chosen.has(fold(o.value)));
    if (all.some((o) => fold(o.value) === typed)) return NOTHING;
    const items = all
      .filter((o) => [o.value, o.name ?? ''].some((n) => fold(n).startsWith(typed) || fold(n).split(/\s+/).some((w) => w.startsWith(typed))))
      .slice(0, 8)
      .map((o) => ({ label: o.value, hint: o.name, text: `${before}${o.written} ` }));
    return { unfinished: items.length > 0, items };
  }
  const word = /(?:^|\s)-?([a-z]*)$/i.exec(q);
  if (!word || (!word[1] && q.trim())) return NOTHING;
  const typed = word[1]!.toLowerCase();
  const items = Object.entries(FILTERS)
    .filter(([name]) => name.startsWith(typed))
    .map(([name, hint]) => ({ label: `${name}:`, hint, text: `${q.slice(0, q.length - typed.length)}${name}:` }));
  return { unfinished: false, items };
}
