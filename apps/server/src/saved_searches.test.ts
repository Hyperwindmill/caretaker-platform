import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { auditLog } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

describe('saved searches', () => {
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
  const save = async (who: string, input: unknown) => {
    const r = await as(who, 'POST', '/searches', input);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.search;
  };
  const names = async (who: string) => (await as(who, 'GET', '/searches')).json.searches.map((s: any) => s.name);

  // Ada administers. Bruno has a private project; Carla and Dino do not see it.
  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    for (const name of ['Ada', 'Bruno', 'Carla', 'Dino']) await signIn(name);
    for (const m of (await as('Ada', 'GET', '/members')).json.members) ids[m.name] = m.id;
    await as('Bruno', 'POST', '/projects', { slug: 'open', name: 'Open' });
    await as('Bruno', 'POST', '/projects', { slug: 'secret', name: 'Secret', visibility: 'private' });
    await as('Bruno', 'POST', '/projects/open/tasks', { title: 'One', labels: ['ui'], assigneeUserId: ids.Bruno });
    await as('Bruno', 'POST', '/projects/open/tasks', { title: 'Two', labels: ['ui'], assigneeUserId: ids.Carla });
    await as('Bruno', 'POST', '/projects/secret/tasks', { title: 'Hidden', labels: ['ui'] });
  });
  after(() => close());

  it('keeps a search for who saved it', async () => {
    const mine = await save('Bruno', { name: ' Mine ', query: ' label:ui ', sort: 'updated' });
    assert.deepEqual(
      [mine.name, mine.query, mine.sort, mine.includeArchived, mine.visibility, mine.canEdit, mine.shared, mine.createdBy],
      ['Mine', 'label:ui', 'updated', false, 'private', true, true, 'Bruno'],
    );
    assert.deepEqual(await names('Carla'), []);
    for (const [method, path, body] of [
      ['GET', ''],
      ['GET', '/access'],
      ['PATCH', '', { name: 'x' }],
      ['DELETE', ''],
      ['PUT', '/visibility', { visibility: 'workspace' }],
      ['PUT', `/access/user/${ids.Carla}`, { role: 'editor' }],
    ] as const) {
      assert.equal((await as('Carla', method, `/searches/${mine.id}${path}`, body)).status, 404, `${method} ${path}`);
    }
    const seen = (await as('Ada', 'GET', `/searches/${mine.id}`)).json.search;
    assert.deepEqual([seen.canEdit, seen.shared], [true, false], 'an administrator sees it, as an administrator');
    const changed = await as('Bruno', 'PATCH', `/searches/${mine.id}`, { query: 'status:draft', includeArchived: true });
    assert.deepEqual([changed.json.search.name, changed.json.search.query, changed.json.search.includeArchived], ['Mine', 'status:draft', true]);
    assert.equal((await as('Bruno', 'DELETE', `/searches/${mine.id}`)).status, 200);
    assert.deepEqual(await names('Bruno'), []);
  });

  it('keeps none that does not work, and lets one that stopped working be changed', async () => {
    for (const input of [{ name: 'x', query: ' ' }, { name: ' ', query: 'x' }, { name: 'x', query: 'status:nope' }, { name: 'x', query: 'x', sort: 'odd' }]) {
      assert.equal((await as('Bruno', 'POST', '/searches', input)).status, 400, JSON.stringify(input));
    }
    const { milestone } = (await as('Bruno', 'POST', '/projects/open/milestones', { name: 'v1', dueDate: '2030-01-01' })).json;
    const s = await save('Bruno', { name: 'Release', query: 'milestone:v1' });
    await as('Bruno', 'PATCH', `/milestones/${milestone.id}`, { name: 'v2' });
    assert.equal((await as('Bruno', 'GET', '/search?q=milestone%3Av1')).status, 400);
    assert.equal((await as('Bruno', 'PATCH', `/searches/${s.id}`, { name: 'Next', query: 'milestone:v1' })).status, 200);
    assert.equal((await as('Bruno', 'PATCH', `/searches/${s.id}`, { query: 'milestone:v3' })).status, 400);
    assert.equal((await as('Bruno', 'DELETE', `/searches/${s.id}`)).status, 200);
  });

  it('shares with people and groups: each runs it as themselves', async () => {
    const s = await save('Bruno', { name: 'Ours', query: 'label:ui' });
    const share = (who: string, kind: string, id: string, role = 'viewer') => as(who, 'PUT', `/searches/${s.id}/access/${kind}/${id}`, { role });
    assert.equal((await share('Bruno', 'user', ids.Carla)).status, 200);
    const seen = (await as('Carla', 'GET', `/searches/${s.id}`)).json.search;
    assert.equal(seen.canEdit, false);
    const found = async (who: string, q: string) =>
      (await as(who, 'GET', `/search?q=${encodeURIComponent(q)}`)).json.results.map((r: any) => r.task.key).sort();
    assert.deepEqual(await found('Carla', seen.query), ['open-1', 'open-2']);
    assert.deepEqual(await found('Bruno', seen.query), ['open-1', 'open-2', 'secret-1']);
    assert.deepEqual(await found('Carla', 'assignee:me'), ['open-2']);
    for (const r of [
      await as('Carla', 'PATCH', `/searches/${s.id}`, { name: 'x' }),
      await as('Carla', 'DELETE', `/searches/${s.id}`),
      await as('Carla', 'PUT', `/searches/${s.id}/visibility`, { visibility: 'workspace' }),
      await share('Carla', 'user', ids.Dino),
      await as('Carla', 'DELETE', `/searches/${s.id}/access/user/${ids.Bruno}`),
    ]) assert.equal(r.status, 403);

    const { group } = (await as('Ada', 'POST', '/groups', { name: 'Design' })).json;
    await as('Ada', 'POST', `/groups/${group.id}/invites`, { userIds: [ids.Dino] });
    assert.equal((await share('Bruno', 'group', group.id, 'editor')).json.access.entries[0].name, 'Design');
    assert.deepEqual(await names('Dino'), ['Ours']);
    assert.equal((await as('Dino', 'PATCH', `/searches/${s.id}`, { name: 'Interface' })).status, 200);
    await as('Ada', 'DELETE', `/groups/${group.id}`);
    assert.deepEqual(await names('Dino'), []);

    assert.equal((await as('Bruno', 'DELETE', `/searches/${s.id}/access/user/${ids.Carla}`)).status, 200);
    assert.deepEqual(await names('Carla'), []);
    assert.equal((await as('Bruno', 'PUT', `/searches/${s.id}/visibility`, { visibility: 'workspace' })).status, 200);
    assert.deepEqual(await names('Carla'), ['Interface']);
    assert.equal((await as('Carla', 'PATCH', `/searches/${s.id}`, { name: 'x' })).status, 403, 'everyone sees it, editors change it');
  });

  it('does not let the last way in be closed from inside', async () => {
    const s = await save('Bruno', { name: 'Locked', query: 'x' });
    assert.equal((await as('Bruno', 'DELETE', `/searches/${s.id}/access/user/${ids.Bruno}`)).status, 409);
    assert.equal((await as('Bruno', 'PUT', `/searches/${s.id}/access/user/${ids.Bruno}`, { role: 'viewer' })).status, 409);
    assert.equal((await as('Bruno', 'GET', `/searches/${s.id}`)).json.search.canEdit, true, 'nothing was changed');
  });

  it('is there for agents too, with the sight of their person', async () => {
    const { secret } = (await as('Carla', 'POST', '/tokens', { name: 'agent' })).json;
    const call = async (name: string, args: unknown = {}) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      const { result } = (await res.json()) as any;
      assert.ok(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    const made = await call('saved_search_create', { name: 'From an agent', query: 'assignee:me' });
    const { query } = await call('saved_search_update', { search: made.id, sort: 'updated' });
    assert.deepEqual((await call('task_search', { query })).tasks.map((t: any) => t.key), ['open-2']);
    assert.deepEqual((await call('saved_search_list')).map((s: any) => s.name), ['From an agent', 'Interface']);
  });

  it('audits what changes', async () => {
    const actions = new Set((await db.select().from(auditLog)).map((r) => r.action));
    for (const a of ['create', 'update', 'delete', 'share', 'unshare', 'visibility']) assert.ok(actions.has(`saved_search.${a}`), a);
  });
});
