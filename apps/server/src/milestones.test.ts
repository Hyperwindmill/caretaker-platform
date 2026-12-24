import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { auditLog } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

describe('milestones', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const oidc = createFakeOidc();
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const signIn = async (name: string) => {
    oidc.signInAs({ iss: 'https://idp.test', sub: name, email: `${name}@example.com`, emailVerified: true, name });
    const start = await app.request('/api/auth/login');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const pending = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('ct_login='))!;
    const back = await app.request(`/api/auth/callback?code=good&state=${state}`, { headers: { cookie: pending } });
    cookies[name] = back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
  };
  const as = async (who: string, method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { cookie: cookies[who], ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const call = (method: string, path: string, body?: unknown) => as('Ada', method, path, body);
  const progress = async (name: string) => {
    const all = (await call('GET', '/projects/web/milestones?closed=true')).json.milestones;
    const m = all.find((x: any) => x.name === name);
    return [m.done, m.total];
  };

  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    await signIn('Ada');
    await signIn('Bruno');
    await call('POST', '/projects', { slug: 'web', name: 'Web' });
    await call('POST', '/projects', { slug: 'secret', name: 'Secret', visibility: 'private' });
    for (const title of ['One', 'Two', 'Three']) await call('POST', '/projects/web/tasks', { title });
  });
  after(() => close());

  it('creates them with a date, listed by due date', async () => {
    const ga = await call('POST', '/projects/web/milestones', { name: 'GA', dueDate: '2027-03-31' });
    assert.equal(ga.status, 201);
    const beta = await call('POST', '/projects/web/milestones', { name: ' Beta ', dueDate: '2027-01-31', description: 'First users' });
    assert.equal(beta.json.milestone.name, 'Beta');
    assert.equal(beta.json.milestone.dueDate, '2027-01-31');
    [ids.ga, ids.beta] = [ga.json.milestone.id, beta.json.milestone.id];
    const { milestones } = (await call('GET', '/projects/web/milestones')).json;
    assert.deepEqual(milestones.map((m: any) => [m.name, m.done, m.total]), [['Beta', 0, 0], ['GA', 0, 0]]);
  });

  it('refuses a missing or impossible date, a blank name and a name taken', async () => {
    assert.equal((await call('POST', '/projects/web/milestones', { name: 'x' })).status, 400);
    assert.equal((await call('POST', '/projects/web/milestones', { name: 'x', dueDate: '2027-02-30' })).status, 400);
    assert.equal((await call('POST', '/projects/web/milestones', { name: ' ', dueDate: '2027-02-01' })).status, 400);
    assert.equal((await call('POST', '/projects/web/milestones', { name: 'beta', dueDate: '2027-02-01' })).status, 409);
    assert.equal((await call('PATCH', `/milestones/${ids.ga}`, { name: 'BETA' })).status, 409);
    assert.equal((await call('PATCH', `/milestones/${ids.beta}`, { name: 'BETA' })).status, 200, 'its own name, in another case');
    await call('PATCH', `/milestones/${ids.beta}`, { name: 'Beta' });
  });

  it('counts the tasks done; an archived task counts only if done', async () => {
    for (const key of ['web-1', 'web-2', 'web-3']) {
      const r = await call('PATCH', `/tasks/${key}`, { milestoneId: ids.beta });
      assert.equal(r.json.task.milestoneName, 'Beta');
    }
    assert.deepEqual(await progress('Beta'), [0, 3]);
    await call('PUT', '/tasks/web-1/status', { status: 'done' });
    assert.deepEqual(await progress('Beta'), [1, 3]);
    await call('PATCH', '/tasks/web-1', { archived: true });
    await call('PATCH', '/tasks/web-2', { archived: true });
    assert.deepEqual(await progress('Beta'), [1, 2]);
    await call('PATCH', '/tasks/web-1', { archived: false });
    await call('PATCH', '/tasks/web-2', { archived: false });
    const last = (await call('GET', '/tasks/web-3/messages')).json.messages.at(-1);
    assert.equal(last.content, 'Ada changed milestone.');
  });

  it('takes a task at creation and filters the list', async () => {
    const r = await call('POST', '/projects/web/tasks', { title: 'Four', milestoneId: ids.ga });
    assert.equal(r.json.task.milestoneName, 'GA');
    const list = await call('GET', `/projects/web/tasks?milestone=${ids.ga}`);
    assert.deepEqual(list.json.tasks.map((t: any) => t.key), ['web-4']);
    assert.equal((await call('GET', '/tasks?milestone=nope')).status, 404);
  });

  it('takes only tasks of its project, and none once closed', async () => {
    await call('POST', '/projects/secret/tasks', { title: 'Hidden' });
    assert.equal((await call('PATCH', '/tasks/secret-1', { milestoneId: ids.ga })).status, 400);
    assert.ok((await call('PATCH', `/milestones/${ids.beta}`, { closed: true })).json.milestone.closedAt);
    assert.equal((await call('PATCH', '/tasks/web-4', { milestoneId: ids.beta })).status, 400);
    // A task already in it can still be edited.
    assert.equal((await call('PATCH', '/tasks/web-3', { milestoneId: ids.beta, title: 'Tre' })).status, 200);
    assert.deepEqual((await call('GET', '/milestones')).json.milestones.map((m: any) => m.name), ['GA']);
    assert.equal((await call('GET', '/milestones?closed=true')).json.milestones.length, 2);
    assert.equal((await call('PATCH', `/milestones/${ids.beta}`, { closed: false })).json.milestone.closedAt, null);
  });

  it('hides those of a private project', async () => {
    const { milestone } = (await call('POST', '/projects/secret/milestones', { name: 'Plot', dueDate: '2027-01-01' })).json;
    assert.deepEqual((await as('Bruno', 'GET', '/milestones')).json.milestones.map((m: any) => m.name), ['Beta', 'GA']);
    assert.equal((await as('Bruno', 'GET', '/projects/secret/milestones')).status, 404);
    assert.equal((await as('Bruno', 'POST', '/projects/secret/milestones', { name: 'x', dueDate: '2027-01-01' })).status, 404);
    assert.equal((await as('Bruno', 'PATCH', `/milestones/${milestone.id}`, { name: 'x' })).status, 404);
    assert.equal((await as('Bruno', 'DELETE', `/milestones/${milestone.id}`)).status, 404);
    assert.equal((await as('Bruno', 'PATCH', '/tasks/web-4', { milestoneId: milestone.id })).status, 404);
  });

  it('keeps the tasks of a deleted one, and an audit trail', async () => {
    assert.equal((await call('DELETE', `/milestones/${ids.beta}`)).status, 200);
    assert.equal((await call('GET', '/tasks/web-1')).json.task.milestoneId, null);
    const rows = await db.select().from(auditLog).where(eq(auditLog.targetId, ids.beta));
    assert.ok(rows.some((r) => r.action === 'milestone.create') && rows.some((r) => r.action === 'milestone.update'));
    const gone = rows.find((r) => r.action === 'milestone.delete')!;
    assert.deepEqual((gone.before as any).tasks, ['web-1', 'web-2', 'web-3']);
  });
});
