import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, sql } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { envelopes, taskMessages, tasks } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

describe('task links', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let cookie = '';

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const link = (key: string, relation: string, other: string) =>
    call('POST', `/api/tasks/${key}/links`, { relation, key: other });
  const links = async (key: string) =>
    (await call('GET', `/api/tasks/${key}/links`)).json.links.map((l: any) => `${l.relation} ${l.key}`);
  const entries = async (key: string) =>
    (await call('GET', `/api/tasks/${key}/messages`)).json.messages
      .filter((m: any) => m.meta.event === 'link')
      .map((m: any) => m.content);

  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc: createFakeOidc() });
    const start = await app.request('/api/auth/login');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const pending = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('ct_login='))!;
    const back = await app.request(`/api/auth/callback?code=good&state=${state}`, { headers: { cookie: pending } });
    cookie = back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    for (const slug of ['web', 'api']) await call('POST', '/api/projects', { slug, name: slug });
    for (const title of ['One', 'Two', 'Three']) await call('POST', '/api/projects/web/tasks', { title });
    await call('POST', '/api/projects/api/tasks', { title: 'Endpoint' });
  });
  after(() => close());

  it('shows a dependency from both sides, across projects, with a trace on both', async () => {
    const r = await link('web-1', 'depends_on', 'api-1');
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.links, [
      { relation: 'depends_on', key: 'api-1', title: 'Endpoint', status: 'draft', archived: false },
    ]);
    assert.deepEqual(await links('api-1'), ['required_by web-1']);
    assert.match((await entries('web-1'))[0], /added a link: depends on api-1\.$/);
    assert.match((await entries('api-1'))[0], /added a link: is required by web-1\.$/);
  });

  it('adds a dependency from the required side, and groups links by relation', async () => {
    assert.equal((await link('web-1', 'relates_to', 'web-3')).status, 201);
    assert.equal((await link('web-2', 'required_by', 'web-1')).status, 201);
    assert.deepEqual(await links('web-1'), ['depends_on api-1', 'depends_on web-2', 'relates_to web-3']);
    assert.deepEqual(await links('web-3'), ['relates_to web-1']);
  });

  it('keeps one link per pair and refuses loops, unknown tasks and itself', async () => {
    assert.equal((await link('web-1', 'relates_to', 'api-1')).status, 409);
    assert.equal((await link('api-1', 'depends_on', 'web-1')).status, 409);
    // web-1 → web-2 → web-3: a longer loop, found through another task.
    assert.equal((await call('DELETE', '/api/tasks/web-1/links/web-3')).status, 200);
    assert.equal((await link('web-2', 'depends_on', 'web-3')).status, 201);
    const loop = await link('web-3', 'depends_on', 'web-1');
    assert.equal(loop.status, 409);
    assert.match(loop.json.error, /loop/);
    assert.equal((await link('web-1', 'required_by', 'web-3')).status, 409);
    // A plain relation has no direction, so it closes no loop.
    assert.equal((await link('web-3', 'relates_to', 'web-1')).status, 201);
    assert.equal((await link('web-1', 'depends_on', 'web-1')).status, 400);
    assert.equal((await link('web-1', 'depends_on', 'web-99')).status, 404);
    assert.equal((await link('web-1', 'blocks', 'web-2')).status, 400);
  });

  it('removes a link from either side; a quick undo leaves no entry, a later one does', async () => {
    await db.update(taskMessages).set({ createdAt: new Date(Date.now() - 3_600_000) }).where(sql`true`);
    const removed = await call('DELETE', '/api/tasks/api-1/links/web-1');
    assert.deepEqual(removed.json.links, []);
    assert.match((await entries('web-1')).at(-1), /removed a link: depends on api-1\.$/);
    assert.match((await entries('api-1')).at(-1), /removed a link: is required by web-1\.$/);
    assert.equal((await call('DELETE', '/api/tasks/api-1/links/web-1')).status, 404);

    const before = await entries('api-1');
    await link('api-1', 'relates_to', 'web-2');
    assert.equal((await entries('api-1')).length, before.length + 1);
    await call('DELETE', '/api/tasks/api-1/links/web-2');
    assert.deepEqual(await entries('api-1'), before);
  });

  it('starts nothing when a dependency is done', async () => {
    await link('web-1', 'depends_on', 'api-1');
    await call('PUT', '/api/tasks/api-1/status', { status: 'done' });
    const [dependent] = await db.select().from(tasks).where(eq(tasks.key, 'web-1'));
    assert.equal(dependent.status, 'draft');
    assert.equal(dependent.executorId, null);
    assert.equal((await db.select().from(envelopes)).length, 0);
    const [first] = (await call('GET', '/api/tasks/web-1/links')).json.links.filter((l: any) => l.key === 'api-1');
    assert.equal(first.status, 'done');
  });
});
