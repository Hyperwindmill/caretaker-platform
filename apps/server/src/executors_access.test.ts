import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import { inWorkspace, MIGRATIONS_DIR, type Db } from './db/client.js';
import { executors, projectExecutors, projects, tasks, workspaces } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

const refused = (err: any) => /row-level security/.test(`${err?.message} ${err?.cause?.message ?? ''}`);

describe('who sees and uses an executor', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const oidc = createFakeOidc();
  const cookies: Record<string, string> = {};
  const box: Record<string, string> = {};

  const signIn = async (name: string) => {
    oidc.signInAs({ iss: 'https://idp.test', sub: name, email: `${name}@example.com`, emailVerified: true, name });
    const start = await app.request('/api/auth/login');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const pending = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('ct_login='))!;
    const back = await app.request(`/api/auth/callback?code=good&state=${state}`, { headers: { cookie: pending } });
    cookies[name] = back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
  };
  const as = async (who: string, method: string, url: string, body?: unknown) => {
    const res = await app.request(`/api${url}`, {
      method,
      headers: { cookie: cookies[who], ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const seen = async (who: string) => (await as(who, 'GET', '/executors')).json.executors.map((e: any) => [e.name, e.createdByName]);
  const link = (who: string, slug: string, name: string, executorProjectId = 'acme') =>
    as(who, 'PUT', `/projects/${slug}/executors/${box[name]}`, { executorProjectId });

  // Ada administers the workspace; Bruno and Carla are members. Each has a box, Bruno two.
  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    for (const name of ['Ada', 'Bruno', 'Carla']) await signIn(name);
    for (const [who, name] of [['Ada', 'ada-box'], ['Bruno', 'bruno-box'], ['Bruno', 'bruno-two'], ['Carla', 'carla-box']] as const) {
      box[name] = (await as(who, 'POST', '/executors', { name })).json.executor.id;
    }
    for (const slug of ['web', 'api']) {
      await as('Ada', 'POST', '/projects', { slug, name: slug });
      for (const title of ['One', 'Two']) await as('Ada', 'POST', `/projects/${slug}/tasks`, { title });
    }
  });
  after(() => close());

  it('shows everyone their own, and an administrator all of them', async () => {
    assert.deepEqual(await seen('Bruno'), [['bruno-box', 'Bruno'], ['bruno-two', 'Bruno']]);
    assert.deepEqual(await seen('Carla'), [['carla-box', 'Carla']]);
    assert.equal((await seen('Ada')).length, 4);
  });

  it('links one of your own to a project that has none', async () => {
    assert.equal((await link('Bruno', 'web', 'carla-box')).status, 400, 'someone else’s is not even there');
    const { project } = (await link('Bruno', 'web', 'bruno-box')).json;
    assert.deepEqual(project.executors, [
      { executorId: box['bruno-box'], executorProjectId: 'acme', name: 'bruno-box', online: false, revoked: false, canManage: true },
    ]);
    assert.equal((await link('Bruno', 'web', 'bruno-box', 'other')).status, 200, 'its project there can change');
    assert.equal((await link('Bruno', 'web', 'bruno-two')).status, 403, 'no longer empty');
  });

  it('leaves alone an executor that is someone else’s', async () => {
    const { project } = (await as('Carla', 'GET', '/projects/web')).json;
    assert.deepEqual([project.executors[0].name, project.executors[0].canManage], ['bruno-box', false]);
    assert.deepEqual(await seen('Carla'), [['carla-box', 'Carla']], 'the project names it, the list does not');
    assert.equal((await link('Carla', 'web', 'carla-box')).status, 403);
    assert.equal((await link('Carla', 'web', 'bruno-box', 'mine')).status, 403);
    assert.equal((await link('Carla', 'api', 'bruno-box')).status, 403);
    assert.equal((await as('Carla', 'DELETE', `/projects/web/executors/${box['bruno-box']}`)).status, 403);
    assert.equal((await as('Carla', 'PUT', '/projects/web/default-executor', { executorId: null })).status, 403);
    assert.equal((await as('Carla', 'POST', `/executors/${box['bruno-box']}/revoke`)).status, 404);
  });

  it('starts and resumes tasks only on your own', async () => {
    assert.equal((await as('Carla', 'POST', '/tasks/web-1/activate')).status, 403);
    // The administrator adds Carla's: she starts there by naming it, and nowhere else.
    assert.equal((await link('Ada', 'web', 'carla-box')).status, 200);
    assert.equal((await as('Carla', 'PUT', '/projects/web/default-executor', { executorId: box['carla-box'] })).status, 403);
    assert.equal((await as('Carla', 'POST', '/tasks/web-1/activate')).status, 403);
    assert.equal((await as('Carla', 'POST', '/tasks/web-1/activate', { executorId: box['bruno-box'] })).status, 403);
    const started = await as('Carla', 'POST', '/tasks/web-1/activate', { executorId: box['carla-box'] });
    assert.deepEqual([started.status, started.json.task.executorName, started.json.task.managesExecutor], [200, 'carla-box', true]);

    // As if the executor had created it and paused it.
    await db.update(tasks).set({ executorTaskId: 't1', status: 'paused' }).where(eq(tasks.key, 'web-1'));
    await db.execute(sql`update envelopes set state = 'done'`);
    const forBruno = (await as('Bruno', 'GET', '/tasks/web-1')).json.task;
    assert.deepEqual([forBruno.executorName, forBruno.managesExecutor], ['carla-box', false]);
    assert.equal((await as('Bruno', 'POST', '/tasks/web-1/activate')).status, 403);
    assert.equal((await as('Bruno', 'POST', '/tasks/web-1/messages', { content: 'Look here' })).status, 201);
    assert.equal((await as('Bruno', 'POST', '/tasks/web-1/pause')).status, 200);
    assert.equal((await as('Carla', 'POST', '/tasks/web-1/activate')).status, 200);
    assert.equal((await as('Ada', 'POST', '/tasks/web-1/activate')).status, 200);
  });

  it('keeps the choice of a task that someone else’s executor refused', async () => {
    // Sent to Bruno's, which did not create it.
    await db.update(tasks).set({ executorId: box['bruno-box'], executorProjectId: 'other' }).where(eq(tasks.key, 'web-2'));
    assert.equal((await as('Carla', 'POST', '/tasks/web-2/activate', { executorId: box['carla-box'] })).status, 403);
    assert.equal((await as('Ada', 'POST', '/tasks/web-2/activate', { executorId: box['carla-box'] })).status, 200);
  });

  it('is enforced by the database too', async () => {
    const [ws] = await db.select().from(workspaces);
    const [api] = await db.select().from(projects).where(eq(projects.slug, 'api'));
    const [mine] = await db.select().from(executors).where(eq(executors.id, box['carla-box']));
    const carla = <T>(fn: Parameters<typeof inWorkspace<T>>[2]) => inWorkspace(db, { workspaceId: ws.id, userId: mine.createdByUserId }, fn);
    const rows = await carla((tx) => tx.select().from(executors));
    assert.deepEqual(rows.map((e) => e.name).sort(), ['bruno-box', 'carla-box'], 'hers, and the one at work on what she sees');
    const renamed = await carla((tx) => tx.update(executors).set({ name: 'x' }).where(eq(executors.id, box['bruno-box'])).returning());
    assert.equal(renamed.length, 0);
    await assert.rejects(
      carla((tx) => tx.insert(projectExecutors).values({ workspaceId: ws.id, projectId: api.id, executorId: box['bruno-box'], executorProjectId: 'x' })),
      refused,
    );
  });

  it('finds in the audit log who connected the executors of before', async () => {
    await db.update(executors).set({ createdByUserId: null });
    assert.deepEqual(await seen('Bruno'), []);
    assert.equal((await seen('Ada')).length, 4, 'without a creator, the administrators manage it');
    const migration = readFileSync(path.join(MIGRATIONS_DIR, '0026_executor_creator_rls.sql'), 'utf8');
    await db.execute(sql.raw(migration.split('--> statement-breakpoint')[0]));
    assert.deepEqual(await seen('Bruno'), [['bruno-box', 'Bruno'], ['bruno-two', 'Bruno']]);
  });
});
