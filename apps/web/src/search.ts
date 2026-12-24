import type { Segment, SearchMatch } from './api';

/** Lower case, without accents: how names are compared here. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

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
