/**
 * Fills an empty tracker with an invented team, for the site's screenshots.
 * People, projects and tasks are made up; everything goes through the
 * tracker's own API, and the executors are answered for by `FakeExecutor`,
 * which speaks the real protocol. Generic names only.
 */
import { eq, sql } from 'drizzle-orm';
import type { createApp } from '../../apps/server/src/app.js';
import type { Db } from '../../apps/server/src/db/client.js';
import { executors } from '../../apps/server/src/db/schema.js';
import type { createFakeOidc } from '../../apps/server/src/test/fake_oidc.js';
import type { FakeYouTrack } from '../../apps/server/src/test/fake_youtrack.js';

type App = ReturnType<typeof createApp>;
type CheckStatus = 'pending' | 'in_progress' | 'done';

interface RemoteMessage {
  messageType: string;
  content: string;
  agentLabel?: string;
  cycleRole?: string;
  cycleOutcome?: string;
}
interface RemoteTask {
  id: string;
  status: string;
  branch: string | null;
  blockedReason: string | null;
  checklist: { id: string; text: string; status: CheckStatus; order: number }[];
  messages: (RemoteMessage & { id: number; taskId: string; role: string; createdAt: string })[];
}
/** What a task has become on the executor by the time it is photographed. */
interface Outcome {
  status: string;
  blockedReason?: string;
  checklist?: [string, CheckStatus][];
  messages?: RemoteMessage[];
}

/** An executor as the tracker sees it: it registers, polls and answers. */
class FakeExecutor {
  readonly tasks: RemoteTask[] = [];
  private seq = 0;

  constructor(
    private readonly app: App,
    private readonly db: Db,
    readonly id: string,
    private readonly token: string,
    private readonly instance: { id: string; name: string },
    private readonly projects: { id: string; name: string }[],
    private readonly outcomes: Record<string, Outcome>,
  ) {}

  private async call(path: string, body: unknown): Promise<any> {
    const res = await this.app.request(`/orchestrator/v1/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json();
  }

  register() {
    return this.call('register', {
      protocol: 1,
      instanceId: this.instance.id,
      name: this.instance.name,
      version: '0.48.0',
    });
  }

  /** Polls and answers until the tracker has nothing left to ask. */
  async work() {
    await this.db.update(executors).set({ syncedAt: null }).where(eq(executors.id, this.id));
    let results: unknown[] = [];
    do {
      const { messages } = await this.call('poll', { instanceId: this.instance.id, results });
      results = messages.map((m: any) => ({ id: m.id, ...this.answer(m.method, m.path, m.body) }));
    } while (results.length);
  }

  private answer(method: string, path: string, body: any): { status: number; body: unknown } {
    const ok = (value: unknown) => ({ status: 200, body: value });
    if (path === '/api/projects') return ok(this.projects);
    const inProject = /^\/api\/projects\/([^/]+)\/tasks$/.exec(path)?.[1];
    if (inProject && method === 'POST') return ok({ ok: true, task: this.create(inProject, body) });
    if (inProject) return ok(this.tasks.filter((t) => t.id.startsWith(`${inProject}-`)));
    const thread = /^\/api\/tasks\/([^/]+)\/messages/.exec(path)?.[1];
    if (thread && method === 'GET') {
      const after = Number(new URL(path, 'http://x').searchParams.get('after') ?? 0);
      return ok(this.tasks.find((t) => t.id === thread)!.messages.filter((m) => m.id > after));
    }
    return ok({ ok: true });
  }

  private create(project: string, body: any): RemoteTask {
    const outcome = this.outcomes[body.title];
    if (!outcome) throw new Error(`No outcome written for "${body.title}"`);
    const id = `${project}-${this.tasks.length + 1}`;
    const slug = body.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const task: RemoteTask = {
      id,
      status: outcome.status,
      branch: `caretaker/task-${id}-${slug}`,
      blockedReason: outcome.blockedReason ?? null,
      checklist: (outcome.checklist ?? []).map(([text, status], order) => ({ id: `${id}-c${order}`, text, status, order })),
      messages: (outcome.messages ?? []).map((m) => ({
        ...m,
        id: ++this.seq,
        taskId: id,
        role: 'assistant',
        createdAt: new Date().toISOString(),
      })),
    };
    this.tasks.push(task);
    return task;
  }
}

const PLANNER = 'Planner';
const DEVELOPER = 'Developer';
const REVIEWER = 'Reviewer';
const cycle = (cycleRole: string, agentLabel: string, cycleOutcome: string): RemoteMessage => ({
  messageType: 'cycle',
  content: '',
  cycleRole,
  agentLabel,
  cycleOutcome,
});

const FULL_STORY: RemoteMessage[] = [
  cycle('planner', PLANNER, 'plan'),
  {
    messageType: 'plan',
    agentLabel: PLANNER,
    content:
      'Remember the cart of someone who is not signed in, and merge it into their account at sign-in.\n\n' +
      '1. Store the anonymous cart under a cookie id, in `carts`\n' +
      '2. Merge the two carts in `signIn()`, summing quantities up to the stock\n' +
      '3. Cover the merge with tests: same product in both, product no longer sold\n',
  },
  cycle('developer', DEVELOPER, 'completed'),
  {
    messageType: 'chat',
    agentLabel: DEVELOPER,
    content:
      'Anonymous carts are stored and merged at sign-in. `pnpm test cart` passes: 14 tests, 5 of them new. Quantities stop at what is in stock.',
  },
  cycle('reviewer', REVIEWER, 'changes_requested'),
  {
    messageType: 'review',
    agentLabel: REVIEWER,
    content:
      '**Changes requested.** `mergeCarts()` keeps a product that is no longer sold: the plan asks to drop it, and no test covers it.',
  },
  cycle('developer', DEVELOPER, 'running'),
];

const BUILD_BOX: Record<string, Outcome> = {
  'Keep the cart when a visitor signs in': {
    status: 'active',
    checklist: [
      ['Store the anonymous cart', 'done'],
      ['Merge the carts at sign-in', 'done'],
      ['Drop products no longer sold', 'in_progress'],
      ['Tests for the merge', 'pending'],
    ],
    messages: FULL_STORY,
  },
  'Show delivery dates at checkout': {
    status: 'reviewing',
    checklist: [
      ['Read the carrier calendar', 'done'],
      ['Show the date under each option', 'done'],
      ['Handle public holidays', 'done'],
    ],
    messages: [
      cycle('developer', DEVELOPER, 'completed'),
      { messageType: 'chat', agentLabel: DEVELOPER, content: 'The date is under each delivery option, holidays included. Ready for review.' },
    ],
  },
  'Load product images lazily': {
    status: 'done',
    checklist: [
      ['Lazy-load below the fold', 'done'],
      ['Reserve the space of each image', 'done'],
    ],
    messages: [
      cycle('reviewer', REVIEWER, 'approved'),
      { messageType: 'review', agentLabel: REVIEWER, content: '**Approved.** Images below the fold load on scroll, and the page no longer jumps.' },
    ],
  },
  'Round totals the same way everywhere': {
    status: 'planning',
  },
};
const LAPTOP: Record<string, Outcome> = {
  'Retry failed webhooks': {
    status: 'blocked',
    blockedReason: 'How long should we keep retrying before giving up: one day or one week?',
    checklist: [
      ['Queue the failed calls', 'done'],
      ['Back off between attempts', 'in_progress'],
      ['Tell the merchant when we give up', 'pending'],
    ],
    messages: [cycle('developer', DEVELOPER, 'blocked')],
  },
};

export interface Seeded {
  cookie: string;
  boardId: string;
  /** Keeps the executors online: call it before each shot. */
  keepAlive: () => Promise<void>;
}

export async function seed(app: App, db: Db, oidc: ReturnType<typeof createFakeOidc>, youtrack: FakeYouTrack): Promise<Seeded> {
  const cookieOf = (res: Response, name: string) =>
    res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`))!;
  const signIn = async (name: string) => {
    const sub = name.split(' ')[0].toLowerCase();
    oidc.signInAs({ iss: 'https://idp.test', sub, email: `${sub}@example.com`, emailVerified: true, name });
    const start = await app.request('/api/auth/login');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const back = await app.request(`/api/auth/callback?code=good&state=${state}`, {
      headers: { cookie: cookieOf(start, 'ct_login') },
    });
    return cookieOf(back, 'ct_session');
  };
  const as = (cookie: string) => async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };

  // The first to sign in is the administrator.
  const cookie = await signIn('Ada Moreau');
  const ada = as(cookie);
  const ben = as(await signIn('Ben Carter'));
  await signIn('Clara Novak');
  await signIn('Dev Patel');
  const { people } = await ada('GET', '/people');
  const person = (first: string): string => people.find((p: any) => p.name.startsWith(first)).id;

  // Agents are configured through MCP only.
  const { secret } = await ada('POST', '/tokens', { name: 'claude-code' });
  for (const [name, role] of [
    [PLANNER, 'planner'],
    [DEVELOPER, 'developer'],
    [REVIEWER, 'reviewer'],
  ]) {
    const res = await app.request('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secret}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'agent_create', arguments: { name, default_role: role } },
      }),
    });
    const answer = (await res.json()) as any;
    if (answer.error || answer.result?.isError) throw new Error(JSON.stringify(answer));
  }
  const { agents } = await ada('GET', '/agents');
  const developer: string = agents.find((a: any) => a.name === DEVELOPER).id;

  await ada('POST', '/projects', { slug: 'shop', name: 'Storefront', description: 'The online shop.' });
  await ada('POST', '/projects', { slug: 'pay', name: 'Payments API', description: 'Charges, refunds and webhooks.' });
  await ada('POST', '/projects', { slug: 'ops', name: 'Infrastructure', visibility: 'private' });

  const connect = async (name: string, n: number, projects: { id: string; name: string }[], outcomes: Record<string, Outcome>) => {
    const made = await ada('POST', '/executors', { name });
    const instance = { id: `00000000-0000-4000-8000-00000000000${n}`, name };
    const executor = new FakeExecutor(app, db, made.executor.id, made.token, instance, projects, outcomes);
    await executor.register();
    await executor.work();
    return executor;
  };
  const box = await connect('build-box', 1, [{ id: 'shop', name: 'shop' }], BUILD_BOX);
  const laptop = await connect('ada-laptop', 2, [{ id: 'payments', name: 'payments' }], LAPTOP);
  await ada('PUT', `/projects/shop/executors/${box.id}`, { executorProjectId: 'shop' });
  await ada('PUT', `/projects/pay/executors/${laptop.id}`, { executorProjectId: 'payments' });

  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const milestone = async (slug: string, name: string, due: number): Promise<string> =>
    (await ada('POST', `/projects/${slug}/milestones`, { name, dueDate: day(due) })).milestone.id;
  const spring = await milestone('shop', 'Spring release', 9);
  const redesign = await milestone('shop', 'New catalogue', 40);
  const audit = await milestone('pay', 'Audit', 2);

  const add = async (slug: string, title: string, more: object = {}): Promise<string> =>
    (await ada('POST', `/projects/${slug}/tasks`, { title, ...more })).task.key;
  const start = (key: string) => ada('POST', `/tasks/${key}/activate`);

  const images = await add('shop', 'Load product images lazily', {
    assigneeUserId: person('Clara'), assigneeAgentId: developer, labels: ['performance'], milestoneId: spring,
  });
  const cart = await add('shop', 'Keep the cart when a visitor signs in', {
    objective:
      'Someone who fills a cart and then signs in finds it empty. Keep what they had picked, **merged** with the cart of their account.\n\n' +
      'If a product is in both, add the quantities.',
    priority: 'high', labels: ['checkout'], assigneeUserId: person('Ada'), assigneeAgentId: developer, milestoneId: spring,
  });
  const delivery = await add('shop', 'Show delivery dates at checkout', {
    labels: ['checkout'], assigneeUserId: person('Ben'), assigneeAgentId: developer, milestoneId: spring,
  });
  const copy = await add('shop', 'Rewrite the returns page', { labels: ['content'], assigneeUserId: person('Clara') });
  const filters = await add('shop', 'Filter the catalogue by size', {
    labels: ['catalogue'], priority: 'high', assigneeUserId: person('Dev'), milestoneId: redesign,
  });
  await add('shop', 'Compare up to three products', { labels: ['catalogue'], milestoneId: redesign });
  const photos = await add('shop', 'Pick the photos for the home page', { labels: ['content'], assigneeUserId: person('Clara') });
  const totals = await add('shop', 'Round totals the same way everywhere', {
    labels: ['checkout'], assigneeUserId: person('Dev'), assigneeAgentId: developer,
  });
  const webhooks = await add('pay', 'Retry failed webhooks', {
    objective: 'A webhook that fails is lost today. Try again, waiting longer each time.',
    priority: 'urgent', labels: ['reliability'], assigneeUserId: person('Ada'), assigneeAgentId: developer, milestoneId: audit,
  });
  const refunds = await add('pay', 'Partial refunds', { labels: ['refunds'], assigneeUserId: person('Ben'), milestoneId: audit });
  await add('ops', 'Move the backups to the new region');

  await ada('POST', `/tasks/${cart}/links`, { relation: 'relates_to', key: delivery });
  await ada('POST', `/tasks/${filters}/links`, { relation: 'depends_on', key: images });
  await ada('PUT', `/tasks/${copy}/status`, { status: 'active' });
  await ada('PUT', `/tasks/${photos}/status`, { status: 'done' });
  await ada('PUT', `/tasks/${refunds}/checklist`, {
    checklist: [{ text: 'Agree on the rounding', status: 'done' }, { text: 'Add the amount to the endpoint' }],
  });

  for (const key of [images, cart, delivery, totals]) await start(key);
  await box.work();
  await box.work();
  await start(webhooks);
  await laptop.work();
  await laptop.work();
  await ben('POST', `/tasks/${cart}/messages`, {
    content: '@Ada Moreau a cart can hold gift cards too: they have no stock to check.',
  });
  await ben('POST', `/tasks/${refunds}/messages`, { content: '@Ada Moreau can you look at the rounding before I go on?' });

  // Issues from another tracker.
  youtrack.add('PAY-412', 'Card declined without a reason', 'The customer only reads "Payment failed". Say why, when the bank tells us.');
  youtrack.add('PAY-398', 'Currency symbol missing on invoices', null, 'In Progress');
  await ada('POST', '/connectors', {
    type: 'youtrack',
    name: 'Support',
    projectSlug: 'pay',
    baseUrl: youtrack.baseUrl,
    query: 'project: PAY #Unresolved',
    token: youtrack.token,
  });
  for (let i = 0; (await ada('GET', '/projects/pay/tasks')).tasks.filter((t: any) => t.source).length < 2; i++) {
    if (i > 100) throw new Error('The connector imported nothing');
    await new Promise((r) => setTimeout(r, 50));
  }

  // The backlog takes the drafts without a milestone.
  await add('shop', 'Gift wrapping as an option', { labels: ['checkout'] });
  await add('shop', 'Wish lists to share', { labels: ['catalogue'] });
  const { search } = await ada('POST', '/searches', { name: 'Not planned yet', query: 'project:shop milestone:none' });
  const { board } = await ada('POST', '/boards', { name: 'Launch', projects: ['shop', 'pay'], backlogSearchId: search.id, visibility: 'workspace' });

  const { group } = await ada('POST', '/groups', { name: 'Platform team', description: 'Who runs the servers.' });
  await ada('POST', `/groups/${group.id}/invites`, { userIds: [person('Ben')], role: 'manager' });
  await ada('POST', `/groups/${group.id}/invites`, { userIds: [person('Dev')] });
  await ada('PUT', `/projects/ops/access/group/${group.id}`, { role: 'member' });

  await spreadOverTime(db);
  return {
    cookie,
    boardId: board.id,
    keepAlive: async () => {
      await box.register();
      await box.work();
      await laptop.register();
      await laptop.work();
    },
  };
}

/** Everything was written in a second: space the timelines out over the last days. */
async function spreadOverTime(db: Db) {
  await db.transaction(async (tx) => {
    // Without the triggers, which would sign and date these writes.
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.execute(sql`
      with placed as (
        select m.id, row_number() over (partition by m.task_id order by m.n desc) as back,
               row_number() over (partition by m.task_id order by m.n) as first,
               dense_rank() over (order by m.task_id) as spread
        from task_messages m
      )
      update task_messages m
      set created_at = now() - (p.back * 11 + p.spread * 17) * interval '1 minute'
                             - case when p.first = 1 then interval '2 days' else interval '0' end
      from placed p where p.id = m.id`);
    await tx.execute(sql`
      update tasks t set created_at = m.first, updated_at = m.last
      from (select task_id, min(created_at) as first, max(created_at) as last from task_messages group by task_id) m
      where m.task_id = t.id`);
    await tx.execute(sql`
      update inbox_items i set created_at = m.created_at from task_messages m where m.id = i.message_id`);
  });
}
