import { z } from 'zod';
import { ConnectorError, type ConnectorKind, type ExternalComment, type ExternalIssue, type ExternalRef, type Http } from './types.js';

/** YouTrack's REST API: https://www.jetbrains.com/help/youtrack/devportal/youtrack-rest-api.html */

const PAGE = 100;
const REF_FIELDS = 'id,updated,commentsCount';
const ISSUE_FIELDS = `${REF_FIELDS},idReadable,summary,description,created,resolved,reporter(fullName,login),customFields($type,name,value(name))`;
const COMMENT_FIELDS = 'id,text,created,deleted,author(fullName,login),visibility($type,permittedGroups(id),permittedUsers(id))';

const person = z.object({ fullName: z.string().nullish(), login: z.string().nullish() }).nullish();
const ref = z.object({ id: z.string(), updated: z.number().nullish(), commentsCount: z.number().nullish() });
const issue = ref.extend({
  idReadable: z.string(),
  summary: z.string().nullish(),
  description: z.string().nullish(),
  created: z.number().nullish(),
  resolved: z.number().nullish(),
  reporter: person,
  customFields: z.array(z.object({ $type: z.string().optional(), name: z.string().nullish(), value: z.unknown() })).nullish(),
});
const comment = z.object({
  id: z.string(),
  text: z.string().nullish(),
  created: z.number().nullish(),
  deleted: z.boolean().nullish(),
  author: person,
  visibility: z
    .object({
      $type: z.string().optional(),
      permittedGroups: z.array(z.unknown()).nullish(),
      permittedUsers: z.array(z.unknown()).nullish(),
    })
    .nullish(),
});

const nameOf = (p: z.infer<typeof person>) => p?.fullName?.trim() || p?.login || null;

const toRef = (r: z.infer<typeof ref>): ExternalRef => ({
  id: r.id,
  updatedAt: new Date(r.updated ?? 0),
  commentsCount: r.commentsCount ?? 0,
});

/** The name of the issue's state. Projects may call the field differently: its type tells. */
function stateOf(i: z.infer<typeof issue>): string {
  const fields = i.customFields ?? [];
  const field =
    fields.find((f) => f.$type === 'StateIssueCustomField' || f.$type === 'StateMachineIssueCustomField') ??
    fields.find((f) => f.name === 'State' || f.name === 'Stage');
  const value = field?.value as { name?: unknown } | null | undefined;
  if (typeof value?.name === 'string' && value.name) return value.name;
  return i.resolved ? 'Resolved' : 'Open';
}

function restricted(c: z.infer<typeof comment>): boolean {
  const v = c.visibility;
  return !!v && (v.$type === 'LimitedVisibility' || !!v.permittedGroups?.length || !!v.permittedUsers?.length);
}

export const youtrack: ConnectorKind = {
  label: 'YouTrack',

  normalizeUrl(address) {
    let url: URL;
    try {
      url = new URL(address.trim());
    } catch {
      throw new ConnectorError('Write the whole address, such as https://example.youtrack.cloud');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ConnectorError('The address must start with https://');
    if (url.username || url.password) throw new ConnectorError('The address cannot hold a user name or a password');
    return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/api$/, '')}`;
  },

  connect(http, { baseUrl, query }, token) {
    const call = async (method: 'GET' | 'POST', path: string, params: Record<string, string | number>, body?: unknown) => {
      const search = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
      return http({
        method,
        url: `${baseUrl}/api${path}?${search}`,
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    };
    const parse = <T>(response: Awaited<ReturnType<Http>>, schema: z.ZodType<T>): T => {
      if (response.status < 200 || response.status >= 300) throw new ConnectorError(errorText(response));
      let value: unknown;
      try {
        value = JSON.parse(response.body);
      } catch {
        throw new ConnectorError('This address does not answer like YouTrack');
      }
      const parsed = schema.safeParse(value);
      if (!parsed.success) throw new ConnectorError('This address does not answer like YouTrack');
      return parsed.data;
    };
    /** One issue's resource: null when YouTrack says it is not there, or not for this token. */
    const find = async <T>(id: string, path: string, params: Record<string, string | number>, schema: z.ZodType<T>) => {
      const response = await call('GET', `/issues/${encodeURIComponent(id)}${path}`, params);
      return response.status === 404 || response.status === 403 ? null : parse(response, schema);
    };

    return {
      async preview() {
        const found = parse(
          await call('GET', '/issues', { query, $top: 3, fields: 'idReadable,summary' }),
          z.array(z.object({ idReadable: z.string(), summary: z.string().nullish() })),
        );
        let count: number | null = null;
        // -1 means that it is still counting.
        for (let tries = 0; tries < 6 && count === null; tries++) {
          if (tries) await new Promise((r) => setTimeout(r, 500));
          const answer = parse(await call('POST', '/issuesGetter/count', { fields: 'count' }, { query }), z.object({ count: z.number() }));
          if (answer.count >= 0) count = answer.count;
        }
        return { count, sample: found.map((i) => ({ key: i.idReadable, title: i.summary ?? '' })) };
      },

      async search(limit) {
        const all = new Map<string, ExternalRef>();
        for (let skip = 0; skip < limit; skip += PAGE) {
          const top = Math.min(PAGE, limit - skip);
          const page = parse(await call('GET', '/issues', { query, $top: top, $skip: skip, fields: REF_FIELDS }), z.array(ref));
          for (const r of page) all.set(r.id, toRef(r));
          if (page.length < top) break;
        }
        return [...all.values()];
      },

      async look(id) {
        const found = await find(id, '', { fields: REF_FIELDS }, ref);
        return found && toRef(found);
      },

      async read(id): Promise<ExternalIssue | null> {
        const i = await find(id, '', { fields: ISSUE_FIELDS }, issue);
        if (!i) return null;
        const comments: ExternalComment[] = [];
        for (let skip = 0; ; skip += PAGE) {
          const page = await find(id, '/comments', { $top: PAGE, $skip: skip, fields: COMMENT_FIELDS }, z.array(comment));
          if (!page) return null;
          for (const c of page) {
            if (c.deleted || restricted(c) || !c.text?.trim()) continue;
            comments.push({ id: c.id, author: nameOf(c.author) ?? 'Someone', text: c.text, createdAt: new Date(c.created ?? 0) });
          }
          if (page.length < PAGE) break;
        }
        comments.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        return {
          ...toRef(i),
          key: i.idReadable,
          url: `${baseUrl}/issue/${encodeURIComponent(i.idReadable)}`,
          title: i.summary?.trim() || i.idReadable,
          text: i.description ?? '',
          state: stateOf(i),
          reporter: nameOf(i.reporter),
          createdAt: new Date(i.created ?? Date.now()),
          closedAt: i.resolved ? new Date(i.resolved) : null,
          comments,
        };
      },
    };
  },
};

/** YouTrack's own words, where it has any. */
function errorText({ status, body }: { status: number; body: string }): string {
  if (status === 401) return 'YouTrack refused the token (401)';
  let said = '';
  try {
    const e = JSON.parse(body) as { error?: unknown; error_description?: unknown };
    said = [e.error_description, e.error].find((x): x is string => typeof x === 'string' && !!x) ?? '';
  } catch {
    // Not JSON: a proxy's page, or not YouTrack.
  }
  return `YouTrack answered ${status}${said ? `: ${said.slice(0, 500)}` : ''}`;
}
