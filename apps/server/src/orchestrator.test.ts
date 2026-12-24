import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { envelopes, executors } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

const INSTANCE = '3ff5e5ff-4423-44fe-b73a-9b3ba88ddbb9';

describe('orchestrator protocol v1', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let cookie = '';
  let token = '';
  let executorId = '';

  /** A person in the portal. */
  const web = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  /** The executor calling in. */
  const exec = async (method: string, call: string, body?: unknown, auth = `Bearer ${token}`) => {
    const res = await app.request(`/orchestrator/v1/${call}`, {
      method,
      headers: { authorization: auth, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any, res };
  };
  const pollWith = (results: unknown[] = []) => exec('POST', 'poll', { instanceId: INSTANCE, results });
  /** Lets the next poll queue the periodic reads again. */
  const expireSync = () => db.update(executors).set({ syncedAt: null }).where(eq(executors.id, executorId));

  before(async () => {
    ({ db, close } = await createTestDb());
    const oidc = createFakeOidc();
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    const start = await app.request('/api/auth/login');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const pending = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('ct_login='))!;
    const back = await app.request(`/api/auth/callback?code=good&state=${state}`, { headers: { cookie: pending } });
    cookie = back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    await web('POST', '/api/projects', { slug: 'api', name: 'API' });
    const created = await web('POST', '/api/executors', { name: 'Ada workstation' });
    token = created.json.token;
    executorId = created.json.executor.id;
  });
  after(() => close());

  it('refuses calls without a valid token', async () => {
    const none = await exec('GET', 'health', undefined, '');
    assert.equal(none.status, 401);
    assert.equal(none.res.headers.get('www-authenticate'), 'Bearer');
    assert.equal((await exec('GET', 'health', undefined, 'Bearer cte_nope')).status, 401);
  });

  it('answers health without registering', async () => {
    const r = await exec('GET', 'health');
    assert.deepEqual(r.json, { ok: true, protocol: 1, name: 'Caretaker Platform' });
    const [row] = await db.select().from(executors).where(eq(executors.id, executorId));
    assert.equal(row.instanceId, null);
  });

  it('asks an unregistered instance to register', async () => {
    assert.equal((await pollWith()).status, 409);
  });

  it('registers, then asks for the executor projects first', async () => {
    const r = await exec('POST', 'register', { protocol: 1, instanceId: INSTANCE, name: 'Ada laptop', version: '0.48.0' });
    assert.deepEqual(r.json, { ok: true, name: 'Caretaker Platform' });
    assert.equal((await exec('POST', 'register', { protocol: 2, instanceId: INSTANCE, name: 'x', version: '1' })).status, 400);
    const p = await pollWith();
    assert.equal(p.status, 200);
    assert.equal(p.json.messages.length, 1);
    assert.deepEqual({ ...p.json.messages[0], id: undefined }, { id: undefined, method: 'GET', path: '/api/projects' });
    // At least once: offered again until a result comes back.
    const again = await pollWith();
    assert.equal(again.json.messages[0].id, p.json.messages[0].id);
    const done = await pollWith([{ id: p.json.messages[0].id, status: 200, body: [{ id: 'acme', name: 'Acme API' }] }]);
    assert.equal(done.json.messages.length, 0);
    const list = await web('GET', '/api/executors');
    assert.equal(list.json.executors[0].online, true);
    assert.equal(list.json.executors[0].instanceName, 'Ada laptop');
    assert.deepEqual(list.json.executors[0].remoteProjects, [{ id: 'acme', name: 'Acme API' }]);
  });

  it('needs a linked executor before a task can start', async () => {
    await web('POST', '/api/projects/api/tasks', { title: 'Add CSV export', objective: 'Export tasks' });
    assert.equal((await web('POST', '/api/tasks/api-1/activate')).status, 409);
    assert.equal(
      (await web('PUT', `/api/projects/api/executors/${executorId}`, { executorProjectId: '../etc' })).status,
      400,
    );
    const bound = await web('PUT', `/api/projects/api/executors/${executorId}`, { executorProjectId: 'acme' });
    assert.deepEqual(bound.json.project.executors, [
      { executorId, executorProjectId: 'acme', name: 'Ada workstation', online: true, revoked: false, canManage: true },
    ]);
    assert.equal(bound.json.project.defaultExecutorId, executorId, 'the first executor linked is the default');
    // A checklist written before the task leaves goes with it.
    const list = await web('PUT', '/api/tasks/api-1/checklist', {
      checklist: [{ text: 'Pick the columns' }, { text: 'Write the endpoint', status: 'in_progress' }],
    });
    assert.equal(list.status, 200);
  });

  it('creates the task on the executor and mirrors what comes back', async () => {
    assert.equal((await web('POST', '/api/tasks/api-1/activate')).status, 200);
    assert.equal((await web('POST', '/api/tasks/api-1/activate')).status, 409, 'no double start');
    const p = await pollWith();
    const create = p.json.messages.find((m: any) => m.path === '/api/projects/acme/tasks');
    assert.ok(create);
    assert.equal(create.method, 'POST');
    assert.deepEqual(create.body, {
      title: 'Add CSV export',
      objective: 'Export tasks',
      startActive: true,
      checklist: [
        { text: 'Pick the columns', status: 'pending' },
        { text: 'Write the endpoint', status: 'in_progress' },
      ],
    });
    assert.equal((await web('PUT', '/api/tasks/api-1/checklist', { checklist: [] })).status, 409, 'on its way');

    await pollWith([
      {
        id: create.id,
        status: 200,
        body: {
          ok: true,
          task: {
            id: 'acme-7',
            projectId: 'acme',
            seq: 7,
            title: 'Add CSV export',
            objective: 'Export tasks',
            status: 'planning',
            checklist: [
              { id: 'c1', text: 'Pick the columns', status: 'pending', order: 0 },
              { id: 'c2', text: 'Write the endpoint', status: 'in_progress', order: 1 },
            ],
          },
        },
      },
    ]);
    const t = await web('GET', '/api/tasks/api-1');
    assert.deepEqual(
      t.json.task.checklist.map((i: any) => i.id),
      ['c1', 'c2'],
      "the executor's ids replace the tracker's",
    );
    assert.equal((await web('PUT', '/api/tasks/api-1/checklist', { checklist: [] })).status, 409);
    assert.equal(t.json.task.status, 'planning');
    assert.equal(t.json.task.executorTaskId, 'acme-7');
    // The executor owns the status now: a person activates or pauses instead.
    assert.equal((await web('PUT', '/api/tasks/api-1/status', { status: 'done' })).status, 409);
  });

  it('reads state and thread of moving tasks, in pages, without duplicates', async () => {
    await expireSync();
    const p = await pollWith();
    const tasksRead = p.json.messages.find((m: any) => m.path === '/api/projects/acme/tasks');
    const thread = p.json.messages.find((m: any) => m.path.startsWith('/api/tasks/acme-7/messages'));
    assert.ok(tasksRead && thread);
    assert.equal(thread.path, '/api/tasks/acme-7/messages?limit=200');
    const messages = [
      { id: 11, taskId: 'acme-7', role: 'assistant', messageType: 'plan', content: '1. parse\n2. export', agentLabel: 'planner · fable', createdAt: '2026-12-20T10:00:00Z' },
      { id: 12, taskId: 'acme-7', role: 'assistant', messageType: 'tool_call', content: 'noise', createdAt: '2026-12-20T10:00:01Z' },
      { id: 13, taskId: 'acme-7', role: 'assistant', messageType: 'cycle', content: 'planner cycle', cycleRole: 'planner', cycleOutcome: 'plan', createdAt: '2026-12-20T10:00:02Z' },
    ];
    await pollWith([
      {
        id: tasksRead.id,
        status: 200,
        body: [
          {
            id: 'acme-7',
            status: 'active',
            branch: 'caretaker/task-acme-7-csv',
            checklist: [
              { id: 'b', text: 'export', status: 'pending', order: 1 },
              { id: 'a', text: 'parse', status: 'done', order: 0 },
            ],
          },
        ],
      },
      { id: thread.id, status: 200, body: messages },
    ]);
    const t = await web('GET', '/api/tasks/api-1');
    assert.equal(t.json.task.status, 'active');
    assert.equal(t.json.task.branch, 'caretaker/task-acme-7-csv');
    assert.deepEqual(t.json.task.checklist.map((i: any) => i.text), ['parse', 'export']);
    const tl = await web('GET', '/api/tasks/api-1/messages');
    const mirrored = tl.json.messages.filter((m: any) => m.authorKind === 'agent');
    assert.deepEqual(mirrored.map((m: any) => m.type), ['plan', 'cycle']);
    assert.equal(mirrored[0].authorLabel, 'planner · fable');
    assert.equal(mirrored[1].meta.cycleOutcome, 'plan');
    assert.ok(tl.json.messages.some((m: any) => m.content === 'Status planning → active.'));

    // The next read continues after the last id; a re-delivered message is not stored twice.
    await expireSync();
    const next = await pollWith();
    const thread2 = next.json.messages.find((m: any) => m.path.startsWith('/api/tasks/acme-7/messages'));
    assert.equal(thread2.path, '/api/tasks/acme-7/messages?limit=200&after=13');
    await pollWith([{ id: thread2.id, status: 200, body: [messages[2]] }]);
    const tl2 = await web('GET', '/api/tasks/api-1/messages');
    assert.equal(tl2.json.messages.filter((m: any) => m.type === 'cycle').length, 1);

    // A cycle still running holds the cursor before it, and its outcome is taken when read again.
    const running = { id: 14, taskId: 'acme-7', role: 'assistant', messageType: 'cycle', content: '', cycleRole: 'developer', cycleOutcome: 'running', agentLabel: 'dev · fable', createdAt: '2026-12-20T10:01:00Z' };
    const note = { id: 15, taskId: 'acme-7', role: 'assistant', messageType: 'chat', content: 'exported', createdAt: '2026-12-20T10:01:30Z' };
    await expireSync();
    const p3 = await pollWith();
    const thread3 = p3.json.messages.find((m: any) => m.path.startsWith('/api/tasks/acme-7/messages'));
    await pollWith([{ id: thread3.id, status: 200, body: [running, note] }]);
    await expireSync();
    const p4 = await pollWith();
    const thread4 = p4.json.messages.find((m: any) => m.path.startsWith('/api/tasks/acme-7/messages'));
    assert.equal(thread4.path, '/api/tasks/acme-7/messages?limit=200&after=13');
    await pollWith([{ id: thread4.id, status: 200, body: [{ ...running, cycleOutcome: 'completed' }, note] }]);
    const tl3 = await web('GET', '/api/tasks/api-1/messages');
    const dev = tl3.json.messages.filter((m: any) => m.meta?.cycleRole === 'developer');
    assert.equal(dev.length, 1);
    assert.equal(dev[0].meta.cycleOutcome, 'completed');
    assert.equal(tl3.json.messages.filter((m: any) => m.content === 'exported').length, 1);
    await expireSync();
    const p5 = await pollWith();
    const thread5 = p5.json.messages.find((m: any) => m.path.startsWith('/api/tasks/acme-7/messages'));
    assert.equal(thread5.path, '/api/tasks/acme-7/messages?limit=200&after=15');
  });

  it('forwards comments and edits, and links the comment when it comes back', async () => {
    await web('POST', '/api/tasks/api-1/messages', { content: 'Use ; as separator' });
    await web('PATCH', '/api/tasks/api-1', { objective: 'Export tasks to CSV' });
    await web('PATCH', '/api/tasks/api-1', { priority: 'high' }); // tracker-only: not forwarded
    const p = await pollWith();
    const post = p.json.messages.find((m: any) => m.method === 'POST' && m.path === '/api/tasks/acme-7/messages');
    const patch = p.json.messages.find((m: any) => m.method === 'PATCH');
    assert.deepEqual(post.body, { content: 'Use ; as separator' });
    assert.deepEqual(patch.body, { objective: 'Export tasks to CSV' });
    assert.equal(p.json.messages.filter((m: any) => m.method === 'PATCH').length, 1);
    await pollWith([
      { id: post.id, status: 200, body: { ok: true } },
      { id: patch.id, status: 200, body: { ok: true } },
    ]);
    await expireSync();
    const n = await pollWith();
    const thread = n.json.messages.find((m: any) => m.path.startsWith('/api/tasks/acme-7/messages'));
    await pollWith([
      {
        id: thread.id,
        status: 200,
        body: [{ id: 14, role: 'user', messageType: 'chat', content: 'Use ; as separator', createdAt: '2026-12-20T10:01:00Z' }],
      },
    ]);
    const tl = await web('GET', '/api/tasks/api-1/messages');
    const comments = tl.json.messages.filter((m: any) => m.content === 'Use ; as separator');
    assert.equal(comments.length, 1, 'our comment is linked, not duplicated');
  });

  it('tells the task when the executor owner rejects a write', async () => {
    await web('POST', '/api/tasks/api-1/pause');
    const p = await pollWith();
    const pause = p.json.messages.find((m: any) => m.path === '/api/tasks/acme-7/status');
    assert.deepEqual(pause.body, { status: 'paused' });
    await pollWith([{ id: pause.id, status: 403, body: { error: 'Rejected by the user' } }]);
    const tl = await web('GET', '/api/tasks/api-1/messages');
    assert.ok(tl.json.messages.some((m: any) => /owner rejected it/.test(m.content)));
  });

  it('lets each task choose among several executors, and keeps it there', async () => {
    const second = await web('POST', '/api/executors', { name: 'Build server' });
    const otherId = second.json.executor.id;
    await web('POST', '/api/projects/api/tasks', { title: 'Nightly report' });
    await web('POST', '/api/projects/api/tasks', { title: 'Docs' });
    // Not linked yet: refused.
    assert.equal((await web('POST', '/api/tasks/api-2/activate', { executorId: otherId })).status, 400);
    const linked = await web('PUT', `/api/projects/api/executors/${otherId}`, { executorProjectId: 'ops' });
    assert.equal(linked.json.project.executors.length, 2);
    assert.equal(linked.json.project.defaultExecutorId, executorId, 'adding one keeps the default');

    const chosen = await web('POST', '/api/tasks/api-2/activate', { executorId: otherId });
    assert.equal(chosen.status, 200);
    assert.equal(chosen.json.task.executorId, otherId);
    assert.equal(chosen.json.task.executorName, 'Build server');
    const [create] = await db
      .select()
      .from(envelopes)
      .where(and(eq(envelopes.executorId, otherId), eq(envelopes.purpose, 'create-task')));
    assert.equal(create.path, '/api/projects/ops/tasks');

    // Without a choice, the default.
    const byDefault = await web('POST', '/api/tasks/api-3/activate');
    assert.equal(byDefault.json.task.executorId, executorId);
    const [onFirst] = await db
      .select()
      .from(envelopes)
      .where(and(eq(envelopes.executorId, executorId), eq(envelopes.purpose, 'create-task'), eq(envelopes.state, 'queued')));
    assert.equal(onFirst.path, '/api/projects/acme/tasks');

    // A task created on an executor stays there.
    assert.equal((await web('POST', '/api/tasks/api-1/activate', { executorId: otherId })).status, 409);

    // The default moves; removing it hands the default to the one left.
    const moved = await web('PUT', '/api/projects/api/default-executor', { executorId: otherId });
    assert.equal(moved.json.project.defaultExecutorId, otherId);
    assert.equal((await web('PUT', '/api/projects/api/default-executor', { executorId: INSTANCE })).status, 400);
    const removed = await web('DELETE', `/api/projects/api/executors/${otherId}`);
    assert.deepEqual(removed.json.project.executors.map((l: any) => l.executorId), [executorId]);
    assert.equal(removed.json.project.defaultExecutorId, executorId);
    assert.equal((await web('DELETE', `/api/projects/api/executors/${otherId}`)).status, 404);
    // Its task keeps its executor and the project it lives in there.
    const kept = await web('GET', '/api/tasks/api-2');
    assert.equal(kept.json.task.executorId, otherId);
    assert.equal(kept.json.task.executorProjectId, 'ops');
  });

  it('ignores results for unknown ids and other executors', async () => {
    const r = await pollWith([{ id: '00000000-0000-0000-0000-000000000000', status: 200, body: null }]);
    assert.equal(r.status, 200);
  });

  it('stops a revoked executor', async () => {
    await web('POST', `/api/executors/${executorId}/revoke`);
    assert.equal((await pollWith()).status, 403);
    const pendingLeft = await db.select().from(envelopes).where(eq(envelopes.executorId, executorId));
    assert.ok(pendingLeft.length > 0);
  });
});
