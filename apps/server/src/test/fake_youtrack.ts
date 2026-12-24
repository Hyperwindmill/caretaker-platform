import type { Http, HttpRequest, HttpResponse } from '../connectors/types.js';

interface FakeComment {
  id: string;
  text: string;
  created: number;
  deleted?: boolean;
  author: { fullName: string };
  visibility?: { $type: string; permittedGroups?: unknown[] };
}
interface FakeIssue {
  id: string;
  idReadable: string;
  summary: string;
  description: string | null;
  created: number;
  updated: number;
  resolved: number | null;
  reporter: { fullName: string };
  state: string;
  comments: FakeComment[];
}

/**
 * The part of YouTrack's REST API the connector uses, answered from memory.
 * The only search it knows is `#Unresolved`; anything with "bad" is an
 * error of syntax, and the rest finds every issue.
 */
export class FakeYouTrack {
  readonly token = 'perm-fake.token';
  readonly issues = new Map<string, FakeIssue>();
  readonly requests: HttpRequest[] = [];
  /** Answers everything with this instead. */
  down: HttpResponse | Error | null = null;
  private clock = Date.parse('2026-12-01T09:00:00Z');
  private seq = 0;

  constructor(readonly baseUrl = 'https://example.youtrack.cloud') {}

  private tick() {
    return (this.clock += 60_000);
  }

  add(key: string, summary: string, description: string | null = null, state = 'Open'): FakeIssue {
    const now = this.tick();
    const issue: FakeIssue = {
      id: `2-${++this.seq}`,
      idReadable: key,
      summary,
      description,
      created: now,
      updated: now,
      resolved: null,
      reporter: { fullName: 'Marta Riva' },
      state,
      comments: [],
    };
    this.issues.set(issue.id, issue);
    return issue;
  }

  edit(issue: FakeIssue, change: Partial<Pick<FakeIssue, 'summary' | 'description' | 'state' | 'idReadable'>>) {
    Object.assign(issue, change, { updated: this.tick() });
  }

  close(issue: FakeIssue, state = 'Fixed') {
    issue.resolved = this.tick();
    this.edit(issue, { state });
  }

  reopen(issue: FakeIssue) {
    issue.resolved = null;
    this.edit(issue, { state: 'Reopened' });
  }

  comment(issue: FakeIssue, text: string, author = 'Marta Riva', visibility?: FakeComment['visibility']): FakeComment {
    const comment = { id: `4-${++this.seq}`, text, created: this.tick(), author: { fullName: author }, visibility };
    issue.comments.push(comment);
    issue.updated = comment.created;
    return comment;
  }

  readonly http: Http = async (request) => {
    this.requests.push(request);
    if (this.down instanceof Error) throw this.down;
    return this.down ?? this.answer(request);
  };

  private answer({ method, url, headers, body }: HttpRequest): HttpResponse {
    const json = (status: number, value: unknown) => ({ status, body: JSON.stringify(value) });
    if (headers.authorization !== `Bearer ${this.token}`) return json(401, { error: 'Unauthorized' });
    const { pathname, searchParams } = new URL(url);
    const path = pathname.slice(new URL(`${this.baseUrl}/api`).pathname.length);
    const page = <T>(all: T[]) => {
      const skip = Number(searchParams.get('$skip') ?? 0);
      return all.slice(skip, skip + Number(searchParams.get('$top') ?? 42));
    };
    const search = (query: string) => {
      if (query.includes('bad')) {
        return json(400, { error: 'invalid_query', error_description: `Can't parse search query [${query}]` });
      }
      const open = query.includes('#Unresolved');
      return [...this.issues.values()].filter((i) => !open || !i.resolved).sort((a, b) => b.updated - a.updated);
    };
    if (method === 'POST' && path === '/issuesGetter/count') {
      const found = search(JSON.parse(body!).query);
      return Array.isArray(found) ? json(200, { count: found.length }) : found;
    }
    if (path === '/issues') {
      const found = search(searchParams.get('query') ?? '');
      return Array.isArray(found) ? json(200, page(found).map(view)) : found;
    }
    const [, id, comments] = /^\/issues\/([^/]+)(\/comments)?$/.exec(path) ?? [];
    const issue = id && this.issues.get(decodeURIComponent(id));
    if (!issue) return json(404, { error: 'Not Found', error_description: `Entity with id ${id} not found` });
    return json(200, comments ? page(issue.comments) : view(issue));
  }
}

function view({ state, comments, ...issue }: FakeIssue) {
  return {
    ...issue,
    commentsCount: comments.filter((c) => !c.deleted).length,
    customFields: [
      { $type: 'SingleEnumIssueCustomField', name: 'Priority', value: { name: 'Normal' } },
      { $type: 'StateIssueCustomField', name: 'State', value: { name: state } },
    ],
    $type: 'Issue',
  };
}
