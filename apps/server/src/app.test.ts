import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { sql } from 'drizzle-orm';
import { auditLog, taskMessages } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

const ADA = { iss: 'https://idp.test', sub: 'ada', email: 'ada@example.com', emailVerified: true, name: 'Ada' };

const cookieValue = (res: Response, name: string) =>
  (res.headers.getSetCookie?.() ?? [])
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith(`${name}=`) && c.length > name.length + 1);

describe('tracker API', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let oidc: ReturnType<typeof createFakeOidc>;
  let cookie = '';

  /** Runs the whole redirect round-trip and returns the session cookie. */
  const signIn = async (claims = ADA, code = 'good', returnTo = '/tasks/api-1') => {
    oidc.signInAs(claims);
    const start = await app.request(`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
    assert.equal(start.status, 302);
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const pending = cookieValue(start, 'ct_login')!;
    const back = await app.request(`/api/auth/callback?code=${code}&state=${state}`, {
      headers: { cookie: pending },
    });
    return { res: back, session: cookieValue(back, SESSION_COOKIE) };
  };

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any, res };
  };

  before(async () => {
    ({ db, close } = await createTestDb());
    oidc = createFakeOidc();
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc, allowedEmails: ['@example.com'] });
  });
  after(() => close());

  it('answers health without a session', async () => {
    const r = await call('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, protocol: 1 });
  });

  it('refuses the API without a session', async () => {
    assert.equal((await call('GET', '/api/projects')).status, 401);
  });

  it('sends the browser to the provider and back with a session', async () => {
    const { res, session } = await signIn();
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/tasks/api-1');
    assert.match(session!, new RegExp(`^${SESSION_COOKIE}=cts_`));
    cookie = session!;
    const me = await call('GET', '/api/auth/me');
    assert.equal(me.json.user.name, 'Ada');
    assert.equal(me.json.user.role, 'admin', 'the first person to sign in administers the workspace');
  });

  it('refuses a callback without the pending login cookie or with a bad code', async () => {
    const noCookie = await app.request('/api/auth/callback?code=good&state=s0');
    assert.equal(noCookie.headers.get('location'), '/login?error=expired');
    const { res, session } = await signIn(ADA, 'bad');
    assert.equal(res.headers.get('location'), '/login?error=failed');
    assert.equal(session, undefined);
  });

  it('never redirects off-site after sign-in', async () => {
    for (const evil of ['//evil.test/x', 'https://evil.test', '/\\evil.test']) {
      const { res } = await signIn(ADA, 'good', evil);
      assert.equal(res.headers.get('location'), '/');
    }
  });

  it('refuses people outside the allow list, and unverified emails', async () => {
    const outsider = await signIn({ ...ADA, sub: 'eve', email: 'eve@evil.test' });
    assert.equal(outsider.res.headers.get('location'), '/login?error=denied');
    const unverified = await signIn({ ...ADA, sub: 'mallory', email: 'mallory@example.com', emailVerified: false });
    assert.equal(unverified.res.headers.get('location'), '/login?error=denied');
  });

  it('creates projects with valid, unique slugs', async () => {
    assert.equal((await call('POST', '/api/projects', { slug: 'Bad Slug', name: 'x' })).status, 400);
    const r = await call('POST', '/api/projects', { slug: 'api', name: 'API' });
    assert.equal(r.status, 201);
    assert.equal(r.json.project.nextTaskSeq, 1);
    assert.equal((await call('POST', '/api/projects', { slug: 'api', name: 'Again' })).status, 409);
    const list = await call('GET', '/api/projects');
    assert.deepEqual(list.json.projects.map((p: any) => p.slug), ['api']);
  });

  it('numbers tasks per project and never reuses a number', async () => {
    const a = await call('POST', '/api/projects/api/tasks', { title: '  Add CSV export ', objective: 'Export tasks' });
    assert.equal(a.status, 201);
    assert.equal(a.json.task.key, 'api-1');
    assert.equal(a.json.task.title, 'Add CSV export');
    assert.equal(a.json.task.status, 'draft');
    assert.equal(a.json.task.projectSlug, 'api');
    const b = await call('POST', '/api/projects/api/tasks', { title: 'Second', labels: ['ui', 'ui', ' '] });
    assert.equal(b.json.task.key, 'api-2');
    assert.deepEqual(b.json.task.labels, ['ui']);
    assert.equal((await call('POST', '/api/projects/api/tasks', { title: '   ' })).status, 400);
    assert.equal((await call('POST', '/api/projects/nope/tasks', { title: 'x' })).status, 404);
    // A refused create does not burn a number.
    const c = await call('POST', '/api/projects/api/tasks', { title: 'Third' });
    assert.equal(c.json.task.key, 'api-3');
  });

  it('creates tasks concurrently without duplicate keys', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => call('POST', '/api/projects/api/tasks', { title: `Burst ${i}` })),
    );
    const keys = results.map((r) => r.json.task.key).sort();
    assert.equal(new Set(keys).size, 5);
  });

  it('edits owned fields and records the change on the timeline', async () => {
    const r = await call('PATCH', '/api/tasks/api-1', { title: 'Add CSV and JSON export', priority: 'high' });
    assert.equal(r.status, 200);
    assert.equal(r.json.task.priority, 'high');
    const same = await call('PATCH', '/api/tasks/api-1', { priority: 'high' });
    assert.equal(same.status, 200);
    const msgs = await call('GET', '/api/tasks/api-1/messages');
    const system = msgs.json.messages.filter((m: any) => m.type === 'system');
    assert.equal(system.length, 2, 'created + one update; a no-op patch writes nothing');
    assert.deepEqual(system[1].meta.before, { title: 'Add CSV export', priority: 'none' });
    assert.equal((await call('PATCH', '/api/tasks/api-1', { priority: 'whatever' })).status, 400);
    assert.equal((await call('PATCH', '/api/tasks/api-1', { status: 'done' })).json.task.status, 'draft');
  });

  it('comments and pages the timeline by n', async () => {
    for (const text of ['one', 'two', 'three']) {
      assert.equal((await call('POST', '/api/tasks/api-2/messages', { content: text })).status, 201);
    }
    const all = await call('GET', '/api/tasks/api-2/messages');
    assert.deepEqual(all.json.messages.map((m: any) => m.n), [1, 2, 3, 4]);
    const page = await call('GET', '/api/tasks/api-2/messages?after=2&limit=1');
    assert.deepEqual(page.json.messages.map((m: any) => m.content), ['two']);
    assert.equal((await call('GET', '/api/tasks/api-2/messages?after=-1')).status, 400);
    assert.equal((await call('POST', '/api/tasks/api-2/messages', { content: ' ' })).status, 400);
  });

  it('lists and filters tasks across the workspace', async () => {
    const q = await call('GET', '/api/tasks?q=csv');
    assert.deepEqual(q.json.tasks.map((t: any) => t.key), ['api-1']);
    const st = await call('GET', '/api/tasks?status=done');
    assert.equal(st.json.tasks.length, 0);
    assert.equal((await call('GET', '/api/tasks?status=bogus')).status, 400);
    await call('PATCH', '/api/tasks/api-3', { archived: true });
    const visible = await call('GET', '/api/projects/api/tasks');
    assert.ok(!visible.json.tasks.some((t: any) => t.key === 'api-3'));
    const withArchived = await call('GET', '/api/projects/api/tasks?archived=true');
    assert.ok(withArchived.json.tasks.some((t: any) => t.key === 'api-3'));
  });

  it('lets a person move the status of a task no executor works on', async () => {
    const created = await call('POST', '/api/projects/api/tasks', { title: 'Write the release notes' });
    const key = created.json.task.key;
    const r = await call('PUT', `/api/tasks/${key}/status`, { status: 'active' });
    assert.equal(r.status, 200);
    assert.equal(r.json.task.status, 'active');
    assert.equal((await call('PUT', `/api/tasks/${key}/status`, { status: 'active' })).status, 200, 'no-op');
    assert.equal((await call('PUT', `/api/tasks/${key}/status`, { status: 'finished' })).status, 400);
    const moves = async () =>
      (await call('GET', `/api/tasks/${key}/messages`)).json.messages
        .filter((m: any) => m.meta?.event === 'status')
        .map((m: any) => [m.meta.before, m.meta.after, m.meta.client]);
    assert.deepEqual(await moves(), [['draft', 'active', 'web']]);

    // A quick correction rewrites the last move instead of adding one...
    const done = await call('PUT', `/api/tasks/${key}/status`, { status: 'done' });
    assert.equal(done.json.task.status, 'done');
    assert.deepEqual(await moves(), [['draft', 'done', 'web']]);
    // ...and going back to where it started leaves no trace.
    await call('PUT', `/api/tasks/${key}/status`, { status: 'draft' });
    assert.deepEqual(await moves(), []);

    // A move older than the window stays as it was.
    await call('PUT', `/api/tasks/${key}/status`, { status: 'active' });
    await db
      .update(taskMessages)
      .set({ createdAt: new Date(Date.now() - 2 * 60_000) })
      .where(sql`${taskMessages.meta}->>'event' = 'status'`);
    await call('PUT', `/api/tasks/${key}/status`, { status: 'done' });
    assert.deepEqual(await moves(), [
      ['draft', 'active', 'web'],
      ['active', 'done', 'web'],
    ]);
    // Anything said in between keeps both moves.
    await call('POST', `/api/tasks/${key}/messages`, { content: 'Reopening: the changelog is missing.' });
    await call('PUT', `/api/tasks/${key}/status`, { status: 'active' });
    assert.equal((await moves()).length, 3);
    assert.equal((await call('PUT', '/api/tasks/nope-1/status', { status: 'done' })).status, 404);
  });

  it('lets a person write the checklist of a task no executor works on', async () => {
    const created = await call('POST', '/api/projects/api/tasks', { title: 'Prepare the launch' });
    const key = created.json.task.key;
    const put = (checklist: unknown) => call('PUT', `/api/tasks/${key}/checklist`, { checklist });
    const a = await put([{ text: ' Write the post ' }, { text: 'Record the demo', status: 'in_progress' }]);
    assert.equal(a.status, 200);
    const [post, demo] = a.json.task.checklist;
    assert.deepEqual(
      a.json.task.checklist.map((i: any) => [i.text, i.status]),
      [
        ['Write the post', 'pending'],
        ['Record the demo', 'in_progress'],
      ],
    );
    assert.ok(post.id && demo.id && post.id !== demo.id);
    // Reorder, tick one, keep the other's status, add a third.
    const b = await put([{ id: demo.id, text: 'Record the demo' }, { id: post.id, text: 'Write the post', status: 'done' }, { text: 'Tweet' }]);
    assert.deepEqual(
      b.json.task.checklist.map((i: any) => [i.id === demo.id || i.id === post.id ? i.id : 'new', i.status]),
      [
        [demo.id, 'in_progress'],
        [post.id, 'done'],
        ['new', 'pending'],
      ],
    );
    assert.equal((await put(b.json.task.checklist)).status, 200, 'no-op');
    const c = await put([{ id: post.id, text: 'Write the post', status: 'done' }]);
    assert.equal(c.json.task.checklist.length, 1);

    assert.equal((await put([{ text: '  ' }])).status, 400);
    assert.equal((await put([{ id: 'nope', text: 'x' }])).status, 400);
    assert.equal((await put([{ id: post.id, text: 'x' }, { id: post.id, text: 'y' }])).status, 400);
    assert.equal((await put([{ text: 'x', status: 'finished' }])).status, 400);
    assert.equal((await call('PUT', '/api/tasks/nope-1/checklist', { checklist: [] })).status, 404);

    const events = async () =>
      (await call('GET', `/api/tasks/${key}/messages`)).json.messages.filter((m: any) => m.meta?.event === 'checklist');
    // Quick edits by the same person are one entry, from where they started.
    const merged = await events();
    assert.deepEqual(
      merged.map((m: any) => [m.content, m.meta.before.length, m.meta.after.length, m.meta.client]),
      [['Ada added 1 checklist item.', 0, 1, 'web']],
    );
    // An edit older than the window stays; the next one is new.
    await db
      .update(taskMessages)
      .set({ createdAt: new Date(Date.now() - 2 * 60_000) })
      .where(sql`${taskMessages.meta}->>'event' = 'checklist'`);
    await put([{ id: post.id, text: 'Write the post', status: 'pending' }]);
    assert.deepEqual(
      (await events()).map((m: any) => m.content),
      ['Ada added 1 checklist item.', 'Ada reopened 1 checklist item.'],
    );
    // Undoing it at once leaves no trace.
    await put([{ id: post.id, text: 'Write the post', status: 'done' }]);
    assert.equal((await events()).length, 1);
  });

  it('creates an executor token once, lists it without secrets, revokes it', async () => {
    const r = await call('POST', '/api/executors', { name: 'Ada workstation' });
    assert.equal(r.status, 201);
    assert.match(r.json.token, /^cte_/);
    assert.equal(r.json.endpoint, 'http://tracker.test/orchestrator/v1');
    const list = await call('GET', '/api/executors');
    assert.equal(list.json.executors.length, 1);
    assert.equal(list.json.executors[0].tokenHash, undefined);
    assert.equal(list.json.executors[0].online, false);
    const rev = await call('POST', `/api/executors/${r.json.executor.id}/revoke`);
    assert.ok(rev.json.executor.revokedAt);
    assert.equal((await call('POST', `/api/executors/${r.json.executor.id}/revoke`)).status, 404);
  });

  it('writes configuration changes to the audit log', async () => {
    const rows = await db.select().from(auditLog);
    const actions = rows.map((r) => r.action).sort();
    assert.deepEqual(actions, ['executor.create', 'executor.revoke', 'project.create']);
    assert.ok(rows.every((r) => r.client === 'web'));
  });

  it('lets a second person in as a member of the same workspace', async () => {
    const { session } = await signIn({ ...ADA, sub: 'bob', email: 'bob@example.com', name: 'Bob' });
    const res = await app.request('/api/auth/me', { headers: { cookie: session! } });
    const me = (await res.json()) as any;
    assert.equal(me.user.role, 'member');
    const tasks = await app.request('/api/tasks', { headers: { cookie: session! } });
    assert.ok(((await tasks.json()) as any).tasks.length > 0);
  });

  it('signs out and returns the provider logout URL', async () => {
    const r = await call('POST', '/api/auth/logout');
    assert.equal(r.status, 200);
    assert.match(r.json.logoutUrl, /id_token_hint=id-token-for-ada/);
    assert.equal((await call('GET', '/api/projects')).status, 401);
  });
});
