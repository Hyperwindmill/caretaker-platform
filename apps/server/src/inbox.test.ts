import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { envelopes, executors } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

const INSTANCE = '3ff5e5ff-4423-44fe-b73a-9b3ba88ddbb9';

describe('inbox', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let token = '';
  let executorId = '';

  const as = async (who: string, method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { cookie: cookies[who], ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const exec = async (call: string, body: unknown) => {
    const res = await app.request(`/orchestrator/v1/${call}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await res.json()) as any;
  };
  const poll = (results: unknown[] = []) => exec('poll', { instanceId: INSTANCE, results });
  const inbox = async (who: string, all = false) => (await as(who, 'GET', `/api/inbox${all ? '?read=true' : ''}`)).json;
  const kinds = async (who: string) => (await inbox(who)).items.map((i: any) => `${i.kind} ${i.task.key}`);
  const clear = async () => {
    for (const who of Object.keys(cookies)) await as(who, 'POST', '/api/inbox/read-all');
  };

  before(async () => {
    ({ db, close } = await createTestDb());
    const oidc = createFakeOidc();
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    for (const name of ['Ada', 'Bruno', 'Carla']) {
      oidc.signInAs({ iss: 'https://idp.test', sub: name, email: `${name}@example.com`, emailVerified: true, name });
      const start = await app.request('/api/auth/login');
      const state = new URL(start.headers.get('location')!).searchParams.get('state');
      const pending = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('ct_login='))!;
      const back = await app.request(`/api/auth/callback?code=good&state=${state}`, { headers: { cookie: pending } });
      cookies[name] = back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    }
    const people = (await as('Ada', 'GET', '/api/people')).json.people;
    assert.deepEqual(people.map((p: any) => p.name), ['Ada', 'Bruno', 'Carla']);
    assert.deepEqual(Object.keys(people[0]).sort(), ['id', 'name'], 'no email');
    for (const p of people) ids[p.name] = p.id;
    await as('Ada', 'POST', '/api/projects', { slug: 'api', name: 'API' });
  });
  after(() => close());

  it('tells a person that a task is theirs, not the one who assigned it', async () => {
    await as('Ada', 'POST', '/api/projects/api/tasks', { title: 'One', assigneeUserId: ids.Bruno });
    assert.deepEqual(await kinds('Bruno'), ['assigned api-1']);
    assert.deepEqual(await kinds('Ada'), []);
    await as('Bruno', 'PATCH', '/api/tasks/api-1', { assigneeUserId: ids.Carla });
    assert.deepEqual(await kinds('Carla'), ['assigned api-1']);
    await as('Carla', 'PATCH', '/api/tasks/api-1', { assigneeUserId: ids.Bruno });
    const last = (await as('Ada', 'GET', '/api/tasks/api-1/messages')).json.messages.at(-1);
    assert.equal(last.content, 'Carla changed assignee.');
    await clear();
  });

  it('gives each person one entry per comment, with the closest reason', async () => {
    const first = await as('Ada', 'POST', '/api/tasks/api-1/messages', { content: 'Comma or semicolon?' });
    assert.equal(first.json.message.quote, null);
    assert.deepEqual(await kinds('Bruno'), ['comment api-1']);
    const n = first.json.message.n;
    const r = await as('Bruno', 'POST', '/api/tasks/api-1/messages', { content: 'Semicolon. @Ada @Carla ok?', quote: n });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.message.quote, { n, author: 'Ada', excerpt: 'Comma or semicolon?' });
    assert.equal(r.json.message.quotedMessageId, undefined);
    assert.deepEqual(await kinds('Ada'), ['quote api-1']);
    assert.deepEqual(await kinds('Carla'), ['mention api-1']);
    const { items } = await inbox('Ada');
    assert.equal(items[0].message.quote.excerpt, 'Comma or semicolon?');
    assert.equal(items[0].message.author, 'Bruno');
    assert.deepEqual(items[0].message.mentions.map((m: any) => m.text).sort(), ['@Ada', '@Carla']);
    const timeline = (await as('Ada', 'GET', '/api/tasks/api-1/messages')).json.messages;
    assert.equal(timeline.at(-1).quote.n, n);
  });

  it('refuses to quote what is not a message of the task', async () => {
    const say = (quote: number) => as('Ada', 'POST', '/api/tasks/api-1/messages', { content: 'x', quote });
    assert.equal((await say(999)).status, 400);
    assert.equal((await say(1)).status, 400, 'a system entry');
  });

  it('marks as read one entry, a task or everything, for that person only', async () => {
    const [item] = (await inbox('Ada')).items;
    assert.equal((await as('Bruno', 'PUT', `/api/inbox/${item.id}`, { read: true })).status, 404);
    await as('Ada', 'PUT', `/api/inbox/${item.id}`, { read: true });
    assert.equal((await inbox('Ada')).items.length, 0);
    assert.equal((await inbox('Ada', true)).items[0].read, true);
    await as('Ada', 'PUT', `/api/inbox/${item.id}`, { read: false });
    assert.equal((await as('Ada', 'GET', '/api/inbox/count')).json.count, 1);
    await as('Ada', 'POST', '/api/tasks/api-1/read');
    assert.equal((await as('Ada', 'GET', '/api/inbox/count')).json.count, 0);
    assert.deepEqual(await kinds('Carla'), ['mention api-1']);
    await clear();
  });

  it('reports a task finished by someone else, unless they take it back at once', async () => {
    await as('Bruno', 'PUT', '/api/tasks/api-1/status', { status: 'done' });
    assert.deepEqual(await kinds('Ada'), ['done api-1']);
    assert.deepEqual(await kinds('Bruno'), []);
    await as('Bruno', 'PUT', '/api/tasks/api-1/status', { status: 'active' });
    assert.deepEqual(await kinds('Ada'), []);
  });

  it('keeps a blocked task until it is unblocked, read or not', async () => {
    await as('Bruno', 'PUT', '/api/tasks/api-1/status', { status: 'blocked' });
    await clear();
    for (const who of ['Ada', 'Bruno']) {
      const box = await inbox(who);
      assert.equal(box.count, 1);
      assert.deepEqual(box.blocked.map((b: any) => [b.key, b.canResume]), [['api-1', false]]);
    }
    assert.equal((await inbox('Carla')).count, 0, 'she does not follow it');
    await as('Bruno', 'PUT', '/api/tasks/api-1/status', { status: 'active' });
    assert.equal((await inbox('Ada')).count, 0);
  });

  it('sends an executor the quote written out, and knows its own comment when it comes back', async () => {
    const ex = (await as('Ada', 'POST', '/api/executors', { name: 'Box' })).json;
    token = ex.token;
    executorId = ex.executor.id;
    await exec('register', { protocol: 1, instanceId: INSTANCE, name: 'Box', version: '0.48.0' });
    await as('Ada', 'PUT', `/api/projects/api/executors/${executorId}`, { executorProjectId: 'acme' });
    await as('Ada', 'POST', '/api/projects/api/tasks', { title: 'Two', assigneeUserId: ids.Bruno });
    await as('Ada', 'POST', '/api/tasks/api-2/activate');
    const remote = (status: string, blockedReason: string | null = null) => ({ id: 'acme-7', status, checklist: [], branch: null, blockedReason });
    const create = (await poll()).messages.find((m: any) => m.path === '/api/projects/acme/tasks' && m.method === 'POST');
    await poll([{ id: create.id, status: 200, body: { ok: true, task: remote('planning') } }]);

    /** Answers the reads of one round with this state and thread. */
    const sync = async (task: unknown, thread: unknown[]) => {
      await db.update(executors).set({ syncedAt: null }).where(eq(executors.id, executorId));
      const { messages } = await poll();
      await poll(
        messages.flatMap((m: any) =>
          m.path === '/api/projects/acme/tasks' ? [{ id: m.id, status: 200, body: [task] }]
          : m.path.startsWith('/api/tasks/acme-7/messages') && m.method === 'GET' ? [{ id: m.id, status: 200, body: thread }]
          : [],
        ),
      );
    };
    await clear();
    await sync(remote('blocked', 'Which URL?'), [{ id: 1, role: 'assistant', messageType: 'block', content: 'Which URL?', agentLabel: 'Builder' }]);
    const box = await inbox('Bruno');
    assert.deepEqual(box.blocked.map((b: any) => [b.key, b.reason, b.executorName, b.canResume]), [['api-2', 'Which URL?', 'Box', false]], 'the executor is Ada’s: she resumes it');

    const timeline = async () => (await as('Bruno', 'GET', '/api/tasks/api-2/messages')).json.messages;
    const block = (await timeline()).find((m: any) => m.type === 'block');
    await as('Bruno', 'POST', '/api/tasks/api-2/messages', { content: 'The staging one.', quote: block.n });
    const [sent] = await db.select().from(envelopes).where(eq(envelopes.purpose, 'post-message'));
    const text = '> Builder wrote:\n>\n> Which URL?\n\nThe staging one.';
    assert.deepEqual(sent.body, { content: text });
    const before = (await timeline()).length;
    await poll([{ id: sent.id, status: 200, body: { ok: true } }]);
    await sync(remote('active'), [{ id: 2, role: 'user', messageType: 'chat', content: text }]);
    assert.equal((await timeline()).filter((m: any) => m.type === 'chat').length, 1);
    assert.equal((await timeline()).length, before + 1, 'only the status entry is new');
    assert.equal((await inbox('Bruno')).blocked.length, 0);

    await clear();
    await sync(remote('done'), []);
    assert.deepEqual(await kinds('Bruno'), ['done api-2']);
    assert.deepEqual(await kinds('Ada'), ['done api-2']);
  });

  it('reports what an executor refused', async () => {
    await as('Ada', 'POST', '/api/projects/api/tasks', { title: 'Three' });
    await as('Ada', 'POST', '/api/tasks/api-3/activate');
    await clear();
    const create = (await poll()).messages.find((m: any) => m.path === '/api/projects/acme/tasks' && m.method === 'POST');
    await poll([{ id: create.id, status: 403, body: {} }]);
    assert.deepEqual(await kinds('Ada'), ['problem api-3']);
  });
});
