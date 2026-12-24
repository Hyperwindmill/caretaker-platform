import { and, asc, eq, isNull, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { groupMembers, groups, members, projectAccess, projects, users } from '../db/schema.js';
import type { Principal } from './auth.js';
import { badRequest, notFound } from './errors.js';

export interface Person {
  id: string;
  name: string;
}

/**
 * A condition: the member sees the project. It is the policy on `projects`
 * (drizzle/0012), which answers for the current person only.
 */
const sees = (projectId: string) => sql`(
  ${members.role} = 'admin'
  or exists (select 1 from ${projects} where ${projects.id} = ${projectId} and ${projects.visibility} = 'workspace')
  or exists (
    select 1 from ${projectAccess}
    where ${projectAccess.projectId} = ${projectId}
      and (
        ${projectAccess.userId} = ${members.userId}
        or ${projectAccess.groupId} in (
          select ${groupMembers.groupId} from ${groupMembers} where ${groupMembers.userId} = ${members.userId}
        )
      )
  )
)`;

/**
 * The people of a workspace, by name, without those deactivated. With a
 * project, only those who see it: who can be assigned its tasks and be
 * mentioned there.
 */
export async function listPeople(db: Db, workspaceId: string, projectId?: string): Promise<Person[]> {
  return db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), isNull(members.deactivatedAt), projectId ? sees(projectId) : undefined))
    .orderBy(asc(users.name), asc(users.id));
}

/** A condition: every word of `q` is in one of the texts, whatever its case and accents. */
export function hasWords(q: string | undefined, ...texts: SQLWrapper[]): SQL | undefined {
  const words = q?.trim().split(/\s+/).filter(Boolean) ?? [];
  const text = sql`unaccent(lower(concat_ws(' ', ${sql.join(texts, sql`, `)})))`;
  return and(...words.map((w) => sql`position(unaccent(lower(${w})) in ${text}) > 0`));
}

/** Where people are looked for: emails too, but only by who may read them. */
export const personHas = (principal: Principal, q: string | undefined) =>
  principal.role === 'admin' ? hasWords(q, users.name, users.email) : hasWords(q, users.name);

/** A person to pick from a list. */
export interface PersonOption extends Person {
  /** Only administrators get it. */
  email: string | null;
  /** Two of their groups: they tell apart people with the same name. */
  groups: string[];
  /** Already in the group asked about. */
  inGroup: boolean;
}

const OPTIONS = 20;

/** The first active people that a search finds. With a group, those already in it come last; with a project, only who sees it. */
export async function findPeople(
  db: Db,
  principal: Principal,
  { q, groupId, projectId }: { q?: string; groupId?: string; projectId?: string } = {},
): Promise<PersonOption[]> {
  const inGroup = groupId
    ? sql<boolean>`exists (select 1 from ${groupMembers} where ${groupMembers.groupId} = ${groupId} and ${groupMembers.userId} = ${members.userId})`
    : sql<boolean>`false`;
  const inGroups = sql<string[]>`array(
    select ${groups.name} from ${groupMembers} join ${groups} on ${groups.id} = ${groupMembers.groupId}
    where ${groupMembers.userId} = ${members.userId} and ${groupMembers.workspaceId} = ${members.workspaceId}
    order by lower(${groups.name}) limit 2
  )`;
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email, groups: inGroups, inGroup })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.workspaceId, principal.workspaceId),
        isNull(members.deactivatedAt),
        projectId ? sees(projectId) : undefined,
        personHas(principal, q),
      ),
    )
    .orderBy(...(groupId ? [inGroup] : []), sql`lower(${users.name})`, asc(users.id))
    .limit(OPTIONS);
  return rows.map((r) => ({ ...r, email: principal.role === 'admin' ? r.email : null }));
}

/** An active person of the workspace, by id. */
export async function memberOf(db: Db, workspaceId: string, userId: string): Promise<Person> {
  const [found] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId), isNull(members.deactivatedAt)));
  if (!found) throw notFound('Person');
  return found;
}

/** A person by id or name. */
export async function getPerson(db: Db, workspaceId: string, ref: string): Promise<Person> {
  const people = await listPeople(db, workspaceId);
  const byId = people.find((p) => p.id === ref);
  if (byId) return byId;
  const named = people.filter((p) => p.name.toLowerCase() === ref.trim().toLowerCase());
  if (named.length > 1) throw badRequest(`Several people are called ${ref}: use the id`);
  if (!named[0]) throw notFound(`Person ${ref}`);
  return named[0];
}

/** A person called in a comment, and the text that called them. */
export interface Mention {
  userId: string;
  text: string;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The people a Markdown text mentions: `@Full Name`, or `@First` when only
 * one person has that first name. Code is skipped. People with the same full
 * name are all mentioned: the text cannot tell them apart.
 */
export function findMentions(markdown: string, people: Person[]): Mention[] {
  if (!markdown.includes('@')) return [];
  let text = markdown
    .replace(/^\s*(```|~~~)[\s\S]*?(^\s*\1|$(?![\s\S]))/gm, ' ')
    .replace(/(`+)[^`][\s\S]*?\1/g, ' ')
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, '$1');
  const names = new Map<string, Person[]>();
  const add = (name: string, p: Person) => names.set(name, [...(names.get(name) ?? []), p]);
  for (const p of people) add(p.name.trim().toLowerCase(), p);
  const firsts = new Map<string, Person[]>();
  for (const p of people) {
    const first = p.name.trim().split(/\s+/)[0].toLowerCase();
    firsts.set(first, [...(firsts.get(first) ?? []), p]);
  }
  for (const [first, who] of firsts) if (who.length === 1 && !names.has(first)) add(first, who[0]);
  const found = new Map<string, Mention>();
  // Longest first, and each match is taken out: "@Ada Lovelace" does not also call "Ada".
  for (const [name, who] of [...names].sort((a, b) => b[0].length - a[0].length)) {
    if (!name) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}_@.])@${name.split(/\s+/).map(escapeRegExp).join('\\s+')}(?![\\p{L}\\p{N}_])`, 'giu');
    text = text.replace(re, (match) => {
      for (const p of who) if (!found.has(p.id)) found.set(p.id, { userId: p.id, text: match });
      return ' ';
    });
  }
  return [...found.values()];
}
