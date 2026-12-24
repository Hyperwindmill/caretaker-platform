import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { and, eq } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { auditLog, envelopes } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

describe('MCP server', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let cookie = '';
  let secret = '';
  let client: Client;

  const web = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };

  const connect = async (token: string) => {
    const c = new Client({ name: 'test', version: '1.0.0' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL('http://tracker.test/mcp'), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (url, init) => app.request(String(url), init as RequestInit),
      }),
    );
    return c;
  };

  /** Calls a tool and parses its JSON answer; an error answer throws its text. */
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };

  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc: createFakeOidc() });
    const start = await app.request('/api/auth/login');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const pending = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('ct_login='))!;
    const back = await app.request(`/api/auth/callback?code=good&state=${state}`, { headers: { cookie: pending } });
    cookie = back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    const created = await web('POST', '/api/tokens', { name: 'claude-code' });
    assert.equal(created.status, 201);
    secret = created.json.secret;
    assert.match(secret, /^ctp_/);
    assert.equal(created.json.mcpUrl, 'http://tracker.test/mcp');
    client = await connect(secret);
  });
  after(async () => {
    await client.close();
    await close();
  });

  it('shows a token once and keeps only its hash', async () => {
    const list = await web('GET', '/api/tokens');
    assert.equal(list.json.tokens.length, 1);
    assert.equal(list.json.tokens[0].name, 'claude-code');
    assert.equal(list.json.tokens[0].tokenHash, undefined);
    assert.ok(!JSON.stringify(list.json).includes(secret));
  });

  it('refuses a request without a personal token', async () => {
    const res = await app.request('/mcp', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    const executorToken = await app.request('/mcp', { method: 'POST', headers: { authorization: 'Bearer cte_nope' } });
    assert.equal(executorToken.status, 401);
  });

  it('lists the task, project, agent and executor tools', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    for (const n of ['project_create', 'project_link_executor', 'task_create', 'task_update', 'task_comment', 'agent_create', 'executor_list']) {
      assert.ok(names.includes(n), n);
    }
    assert.equal(tools.find((t) => t.name === 'task_list')!.annotations?.readOnlyHint, true);
    assert.equal(tools.find((t) => t.name === 'agent_delete')!.annotations?.destructiveHint, true);
  });

  it('manages projects, agents and tasks, recording the MCP client', async () => {
    await call('project_create', { slug: 'web', name: 'Web' });
    const agent = await call('agent_create', { name: 'Builder', runner: 'claude-code', executor_agent: 'dev-1' });
    assert.equal(agent.executorAgent, 'dev-1');
    const task = await call('task_create', {
      project: 'web',
      title: 'Add login',
      objective: 'People sign in.',
      priority: 'high',
      agent: 'builder',
      assignee: 'me',
    });
    assert.equal(task.key, 'web-1');
    assert.equal(task.agent, 'Builder');
    assert.equal(task.assignee, (await call('people_list'))[0].name);
    assert.equal(task.status, 'draft');

    const updated = await call('task_update', { key: 'web-1', title: 'Add sign-in', labels: ['auth'] });
    assert.equal(updated.title, 'Add sign-in');
    assert.deepEqual(updated.labels, ['auth']);
    await call('task_comment', { key: 'web-1', content: 'Use the existing session table.' });

    const listed = await call('task_list', { project: 'web', status: ['draft'] });
    assert.deepEqual(listed.map((t: { key: string }) => t.key), ['web-1']);
    const timeline = await call('task_messages', { key: 'web-1' });
    assert.ok(timeline.some((m: { content: string }) => m.content === 'Use the existing session table.'));

    const { total, tasks: found } = await call('task_search', { query: 'sessions table' });
    assert.equal((await call('task_search', { query: 'sessions table status:draft assignee:me' })).total, total);
    assert.equal(total, 1);
    assert.equal(found[0].key, 'web-1');
    assert.match(found[0].matches[0].text, /existing \*\*session\*\* \*\*table\*\*/);
    assert.equal(found[0].matches[0].n, timeline.find((m: { content: string }) => m.content.startsWith('Use the')).n);

    const moved = await call('task_set_status', { key: 'web-1', status: 'reviewing' });
    assert.equal(moved.status, 'reviewing');
    await call('task_set_status', { key: 'web-1', status: 'draft' });
    const written = await call('task_set_checklist', { key: 'web-1', checklist: [{ text: 'Add the button' }] });
    assert.deepEqual(
      written.checklist.map((i: any) => [i.text, i.status]),
      [['Add the button', 'pending']],
    );

    const gone = await call('agent_delete', { agent: 'Builder' });
    assert.equal(gone.deleted, 'Builder');
    assert.equal((await call('task_get', { key: 'web-1' })).agent, null);

    const audit = await db.select().from(auditLog).where(eq(auditLog.action, 'agent.create'));
    assert.equal(audit[0].client, 'mcp:claude-code');
    // The web sees what MCP did, and the reverse.
    const fromWeb = await web('GET', '/api/tasks/web-1');
    assert.equal(fromWeb.json.task.title, 'Add sign-in');
  });

  it('reaches the token owner in their inbox when an agent calls them by name', async () => {
    const [me] = await call('people_list');
    assert.deepEqual((await call('inbox_list')).items, [], 'what the token does is its owner\'s own doing');
    const { n } = await call('task_comment', { key: 'web-1', content: `@${me.name} which table?` });
    await call('task_comment', { key: 'web-1', content: 'The first one', quote: n });
    const { items } = await call('inbox_list');
    assert.deepEqual(items.map((i: any) => [i.kind, i.task.key, i.message.n]), [['mention', 'web-1', n]]);
    const timeline = await call('task_messages', { key: 'web-1' });
    assert.equal(timeline.at(-1).quote.n, n);
    await call('inbox_mark_read', { key: 'web-1' });
    assert.deepEqual((await call('inbox_list')).items, []);
  });

  it('links tasks', async () => {
    await call('project_create', { slug: 'docs', name: 'Docs' });
    await call('task_create', { project: 'docs', title: 'Write the guide' });
    const links = await call('task_link', { key: 'docs-1', relation: 'depends_on', other: 'web-1' });
    assert.deepEqual(links, [
      { relation: 'depends_on', key: 'web-1', title: 'Add sign-in', status: 'draft', archived: false },
    ]);
    assert.equal((await call('task_get', { key: 'web-1' })).links[0].relation, 'required_by');
    await assert.rejects(call('task_link', { key: 'web-1', relation: 'depends_on', other: 'docs-1' }), /already linked/);
    assert.deepEqual(await call('task_unlink', { key: 'web-1', other: 'docs-1' }), []);
  });

  it('answers a refused change as a tool error', async () => {
    await assert.rejects(call('project_create', { slug: 'Bad Slug', name: 'X' }), /slug/);
    await assert.rejects(call('task_get', { key: 'nope-1' }), /not found/);
    await assert.rejects(call('project_create', { slug: 'web', name: 'Again' }), /already exists/);
  });

  it('links a project to an executor and starts a task there', async () => {
    const ex = await web('POST', '/api/executors', { name: 'Laptop' });
    await assert.rejects(call('project_link_executor', { project: 'web', executor: 'Laptop' }), /executor_project/);
    const linked = await call('project_link_executor', { project: 'web', executor: 'laptop', executor_project: 'acme' });
    assert.equal(linked.defaultExecutorId, ex.json.executor.id);
    assert.deepEqual(
      linked.executors.map((l: any) => [l.executorId, l.executorProjectId, l.name]),
      [[ex.json.executor.id, 'acme', 'Laptop']],
    );
    const task = await call('task_create', { project: 'web', title: 'Ship it', start: true });
    assert.equal(task.executor, 'Laptop');
    const queued = await db
      .select()
      .from(envelopes)
      .where(and(eq(envelopes.executorId, ex.json.executor.id), eq(envelopes.purpose, 'create-task')));
    assert.equal(queued.length, 1);
    assert.equal(queued[0].path, '/api/projects/acme/tasks');
    assert.equal(task.key, 'web-2');
    await assert.rejects(call('task_set_status', { key: 'web-2', status: 'done' }), /executor/);
    await assert.rejects(call('task_set_checklist', { key: 'web-2', checklist: [] }), /executor/);
    // A second executor: a task can name it, the default can move to it.
    const other = await web('POST', '/api/executors', { name: 'CI box' });
    await call('project_link_executor', { project: 'web', executor: 'CI box', executor_project: 'ci' });
    const there = await call('task_create', { project: 'web', title: 'Run nightly', start: true, executor: 'ci box' });
    assert.equal(there.executor, 'CI box');
    await assert.rejects(call('task_activate', { key: 'web-2', executor: 'CI box' }), /already starting on the executor/i);
    const moved = await call('project_set_default_executor', { project: 'web', executor: 'CI box' });
    assert.equal(moved.defaultExecutorId, other.json.executor.id);
    const left = await call('project_unlink_executor', { project: 'web', executor: 'CI box' });
    assert.equal(left.defaultExecutorId, ex.json.executor.id);
    // Tokens are made in the web interface only: no tool creates one.
    const { tools } = await client.listTools();
    assert.ok(!tools.some((t) => /token/.test(t.name)));
  });

  it('manages milestones by name and puts tasks in them', async () => {
    await call('project_create', { slug: 'ship', name: 'Ship' });
    await call('milestone_create', { project: 'ship', name: 'Beta', due_date: '2027-01-31' });
    await assert.rejects(call('milestone_create', { project: 'ship', name: 'GA', due_date: 'soon' }));
    const task = await call('task_create', { project: 'ship', title: 'One', milestone: 'beta' });
    assert.equal(task.milestone, 'Beta');
    await call('task_create', { project: 'ship', title: 'Two' });
    assert.deepEqual((await call('task_list', { project: 'ship', milestone: 'Beta' })).map((t: any) => t.key), ['ship-1']);
    await assert.rejects(call('task_list', { milestone: 'Beta' }), /needs project/);
    await call('task_set_status', { key: 'ship-1', status: 'done' });
    const [m] = await call('milestone_list', { project: 'ship' });
    assert.deepEqual([m.name, m.dueDate, m.done, m.total], ['Beta', '2027-01-31', 1, 1]);
    assert.equal((await call('task_update', { key: 'ship-1', title: 'Uno' })).milestone, 'Beta', 'left alone when not given');
    assert.equal((await call('task_update', { key: 'ship-1', milestone: null })).milestone, null);
    assert.ok((await call('milestone_update', { project: 'ship', milestone: 'Beta', closed: true })).closedAt);
    assert.deepEqual(await call('milestone_list'), []);
    assert.deepEqual(await call('milestone_delete', { project: 'ship', milestone: 'Beta' }), { deleted: 'Beta' });
  });

  it('stops answering a revoked token', async () => {
    const other = await web('POST', '/api/tokens', { name: 'short-lived' });
    const c = await connect(other.json.secret);
    assert.ok((await c.listTools()).tools.length > 0);
    await c.close();
    const revoked = await web('POST', `/api/tokens/${other.json.token.id}/revoke`);
    assert.ok(revoked.json.token.revokedAt);
    await assert.rejects(connect(other.json.secret), /401|Unauthorized|personal token/i);
  });
});
