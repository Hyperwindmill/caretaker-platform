import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { auditLog } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

describe('boards', () => {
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
  const create = async (who: string, input: unknown) => {
    const r = await as(who, 'POST', '/boards', input);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.board;
  };
  /** The board's columns as `name: keys`, for one person. */
  const cards = async (who: string, id: string, query = '') => {
    const r = await as(who, 'GET', `/boards/${id}/cards${query}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return Object.fromEntries(r.json.columns.map((c: any) => [c.name, c.tasks.map((t: any) => t.key)]));
  };
  const boardNames = async (who: string) => (await as(who, 'GET', '/boards')).json.boards.map((b: any) => b.name);

  // Ada administers. Bruno has a private project; Carla and Dino do not see it.
  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    for (const name of ['Ada', 'Bruno', 'Carla', 'Dino']) await signIn(name);
    for (const m of (await as('Ada', 'GET', '/members')).json.members) ids[m.name] = m.id;
    await as('Bruno', 'POST', '/projects', { slug: 'open', name: 'Open' });
    await as('Bruno', 'POST', '/projects', { slug: 'other', name: 'Other' });
    await as('Bruno', 'POST', '/projects', { slug: 'secret', name: 'Secret', visibility: 'private' });
    await as('Bruno', 'POST', '/projects/open/tasks', { title: 'One', labels: ['ui'] });
    await as('Bruno', 'POST', '/projects/open/tasks', { title: 'Two', priority: 'urgent', assigneeUserId: ids.Carla });
    await as('Bruno', 'POST', '/projects/open/tasks', { title: 'Three' });
    await as('Bruno', 'PUT', '/tasks/open-3/status', { status: 'blocked' });
    await as('Bruno', 'POST', '/projects/other/tasks', { title: 'Elsewhere', labels: ['api'] });
    await as('Bruno', 'POST', '/projects/secret/tasks', { title: 'Hidden', labels: ['ui'] });
  });
  after(() => close());

  it('starts with columns over all the statuses, private to who creates it', async () => {
    const board = await create('Bruno', { name: 'Mine' });
    assert.deepEqual(board.columns.map((c: any) => c.name), ['To do', 'In progress', 'Review', 'Waiting', 'Done']);
    assert.deepEqual([board.visibility, board.canEdit, board.shared, board.createdBy], ['private', true, true, 'Bruno']);
    assert.deepEqual(await cards('Bruno', board.id), {
      'To do': ['open-2', 'open-1', 'other-1', 'secret-1'],
      'In progress': [],
      Review: [],
      Waiting: ['open-3'],
      Done: [],
    });
    assert.deepEqual(await boardNames('Carla'), []);
    for (const [method, path, body] of [
      ['GET', ''],
      ['GET', '/cards'],
      ['GET', '/access'],
      ['PATCH', '', { name: 'x' }],
      ['DELETE', ''],
      ['PUT', '/visibility', { visibility: 'workspace' }],
      ['PUT', `/access/user/${ids.Carla}`, { role: 'editor' }],
    ] as const) {
      assert.equal((await as('Carla', method, `/boards/${board.id}${path}`, body)).status, 404, `${method} ${path}`);
    }
    const seen = (await as('Ada', 'GET', `/boards/${board.id}`)).json.board;
    assert.deepEqual([seen.canEdit, seen.shared], [true, false], 'an administrator sees it, as an administrator');
    assert.equal((await as('Bruno', 'DELETE', `/boards/${board.id}`)).status, 200);
    assert.equal((await as('Bruno', 'GET', '/tasks')).json.tasks.length, 5, 'the tasks stay');
  });

  it('narrows by project, label, assignee and text', async () => {
    const board = await create('Bruno', { name: 'Narrow', projects: ['open'] });
    assert.deepEqual((await cards('Bruno', board.id))['To do'], ['open-2', 'open-1']);
    assert.deepEqual((await cards('Bruno', board.id, `?user=${ids.Carla}`))['To do'], ['open-2']);
    assert.deepEqual((await cards('Bruno', board.id, '?q=one'))['To do'], ['open-1']);
    const r = await as('Bruno', 'PATCH', `/boards/${board.id}`, { projects: null, labels: ['ui', ' api ', 'ui'] });
    assert.deepEqual([r.json.board.allProjects, r.json.board.labels], [true, ['ui', 'api']]);
    assert.deepEqual((await cards('Bruno', board.id))['To do'], ['open-1', 'other-1', 'secret-1']);
    assert.equal((await as('Bruno', 'PATCH', `/boards/${board.id}`, { projects: [] })).status, 400);
    assert.equal((await as('Bruno', 'PATCH', `/boards/${board.id}`, { projects: ['nope'] })).status, 404);

    await as('Bruno', 'PATCH', '/projects/other', { archived: true });
    assert.deepEqual((await cards('Bruno', board.id))['To do'], ['open-1', 'secret-1'], 'archived projects are left out');
    await as('Bruno', 'PATCH', '/projects/other', { archived: false });
  });

  it('checks the columns, and says what they leave out', async () => {
    const columns = (list: unknown) => as('Bruno', 'POST', '/boards', { name: 'x', columns: list });
    assert.equal((await columns([])).status, 400);
    assert.equal((await columns([{ name: ' ', statuses: ['draft'] }])).status, 400);
    assert.equal((await columns([{ name: 'A', statuses: [] }])).status, 400);
    assert.equal((await columns([{ name: 'A', statuses: ['nope'] }])).status, 400);
    assert.equal((await columns([{ name: 'A', statuses: ['draft'] }, { name: 'B', statuses: ['done', 'draft'] }])).status, 400);
    const board = await create('Bruno', { name: 'Short', projects: ['open'], columns: [{ name: 'Stuck', statuses: ['blocked', 'paused'] }] });
    const { json } = await as('Bruno', 'GET', `/boards/${board.id}/cards`);
    assert.deepEqual([json.columns.length, json.columns[0].total, json.elsewhere], [1, 1, 2]);
  });

  it('shares with people and groups, without opening private projects', async () => {
    const board = await create('Bruno', { name: 'Shared', projects: ['open', 'secret'] });
    const share = (who: string, kind: string, id: string, role = 'viewer') =>
      as(who, 'PUT', `/boards/${board.id}/access/${kind}/${id}`, { role });
    assert.equal((await share('Bruno', 'user', ids.Carla)).status, 200);
    const seen = await as('Carla', 'GET', `/boards/${board.id}`);
    assert.deepEqual(seen.json.board.projects.map((p: any) => p.slug), ['open']);
    assert.equal(seen.json.board.canEdit, false);
    const answer = JSON.stringify((await as('Carla', 'GET', `/boards/${board.id}/cards`)).json);
    assert.ok(answer.includes('open-1') && !/secret|Hidden/.test(answer));
    for (const r of [
      await as('Carla', 'PATCH', `/boards/${board.id}`, { name: 'x' }),
      await as('Carla', 'DELETE', `/boards/${board.id}`),
      await as('Carla', 'PUT', `/boards/${board.id}/visibility`, { visibility: 'workspace' }),
      await share('Carla', 'user', ids.Dino),
      await as('Carla', 'DELETE', `/boards/${board.id}/access/user/${ids.Bruno}`),
    ]) assert.equal(r.status, 403);

    const { group } = (await as('Ada', 'POST', '/groups', { name: 'Design' })).json;
    await as('Ada', 'POST', `/groups/${group.id}/invites`, { userIds: [ids.Dino] });
    assert.equal((await share('Bruno', 'group', group.id, 'editor')).json.access.entries[0].name, 'Design');
    assert.deepEqual(await boardNames('Dino'), ['Shared']);

    // An editor who does not see a project of the board leaves it there for who does.
    const edited = await as('Dino', 'PATCH', `/boards/${board.id}`, { name: 'Ours', projects: ['open', 'other'] });
    assert.deepEqual(edited.json.board.projects.map((p: any) => p.slug), ['open', 'other']);
    assert.ok((await cards('Bruno', board.id))['To do'].includes('secret-1'));
    assert.equal((await as('Dino', 'PATCH', `/boards/${board.id}`, { projects: ['open', 'secret'] })).status, 404);

    await as('Ada', 'DELETE', `/groups/${group.id}`);
    assert.deepEqual(await boardNames('Dino'), []);
    assert.equal((await as('Bruno', 'DELETE', `/boards/${board.id}/access/user/${ids.Carla}`)).status, 200);
    assert.deepEqual(await boardNames('Carla'), []);
    assert.equal((await as('Bruno', 'PUT', `/boards/${board.id}/visibility`, { visibility: 'workspace' })).status, 200);
    assert.deepEqual(await boardNames('Carla'), ['Ours']);
    assert.equal((await as('Carla', 'PATCH', `/boards/${board.id}`, { name: 'x' })).status, 403, 'everyone sees it, editors change it');
  });

  it('keeps in its backlog the drafts a saved search finds', async () => {
    const save = async (who: string, name: string, query: string) => {
      const r = await as(who, 'POST', '/searches', { name, query });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      return r.json.search.id as string;
    };
    const backlog = async (who: string, id: string, query = '') => {
      const { json } = await as(who, 'GET', `/boards/${id}/cards${query}`);
      return [json.backlog.tasks.map((t: any) => t.key), json.columns.map((c: any) => c.tasks.map((t: any) => t.key)), json.elsewhere];
    };
    const search = await save('Bruno', 'Not planned', '-priority:urgent');
    const columns = [{ name: 'Next', statuses: ['draft', 'active'] }, { name: 'Stuck', statuses: ['blocked'] }];
    const board = await create('Bruno', { name: 'Sprint', projects: ['open', 'secret'], columns, backlogSearchId: search });
    assert.deepEqual(board.backlog, { id: search, name: 'Not planned', query: '-priority:urgent' });
    // open-3 is found too, but it was begun: it stays in its column.
    assert.deepEqual(await backlog('Bruno', board.id), [['open-1', 'secret-1'], [['open-2'], ['open-3']], 0]);
    assert.deepEqual(await backlog('Bruno', board.id, '?q=one'), [['open-1'], [[], []], 0]);
    await as('Bruno', 'PUT', '/tasks/open-1/status', { status: 'active' });
    assert.deepEqual(await backlog('Bruno', board.id), [['secret-1'], [['open-2', 'open-1'], ['open-3']], 0]);
    await as('Bruno', 'PUT', '/tasks/open-1/status', { status: 'draft' });

    // Who sees the board finds the same backlog, in the projects they see, though the search is not shared with them.
    assert.deepEqual((await as('Carla', 'GET', '/searches')).json.searches.filter((s: any) => s.id === search), []);
    await as('Bruno', 'PUT', `/boards/${board.id}/access/user/${ids.Carla}`, { role: 'editor' });
    assert.deepEqual(await backlog('Carla', board.id), [['open-1'], [['open-2'], ['open-3']], 0]);
    const lent = (await as('Carla', 'GET', `/searches/${search}`)).json.search;
    assert.deepEqual([lent.shared, lent.canEdit], [false, false]);
    assert.equal((await as('Carla', 'PATCH', `/searches/${search}`, { name: 'x' })).status, 403);
    assert.equal((await as('Carla', 'POST', '/boards', { name: 'x', backlogSearchId: search })).status, 403, 'not theirs to lend');
    assert.equal((await as('Dino', 'POST', '/boards', { name: 'x', backlogSearchId: search })).status, 404);
    // Changing the rest of the board does not ask for the search again.
    assert.equal((await as('Carla', 'PATCH', `/boards/${board.id}`, { name: 'Sprint 1', backlogSearchId: search })).status, 200);

    // A search that no longer works holds nothing back, and says so.
    const { milestone } = (await as('Bruno', 'POST', '/projects/open/milestones', { name: 'v1', dueDate: '2030-01-01' })).json;
    const byName = await save('Bruno', 'By name', '-milestone:v1');
    await as('Bruno', 'PATCH', `/boards/${board.id}`, { backlogSearchId: byName });
    await as('Bruno', 'PATCH', `/milestones/${milestone.id}`, { name: 'v2' });
    const broken = (await as('Bruno', 'GET', `/boards/${board.id}/cards`)).json;
    assert.deepEqual([broken.backlog.total, broken.backlog.error], [0, 'milestone: there is no "v1"']);
    assert.equal(broken.columns[0].total, 3);

    assert.equal((await as('Bruno', 'DELETE', `/searches/${byName}`)).status, 200);
    assert.equal((await as('Bruno', 'GET', `/boards/${board.id}`)).json.board.backlog, null);
    assert.equal((await as('Bruno', 'GET', `/boards/${board.id}/cards`)).json.backlog, null);
    await as('Bruno', 'DELETE', `/boards/${board.id}`);
  });

  it('does not let the last way in be closed from inside', async () => {
    const board = await create('Bruno', { name: 'Locked' });
    assert.equal((await as('Bruno', 'DELETE', `/boards/${board.id}/access/user/${ids.Bruno}`)).status, 409);
    assert.equal((await as('Bruno', 'PUT', `/boards/${board.id}/access/user/${ids.Bruno}`, { role: 'viewer' })).status, 409);
    assert.equal((await as('Bruno', 'GET', `/boards/${board.id}`)).json.board.canEdit, true, 'nothing was changed');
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
    const made = await call('board_create', { name: 'From an agent' });
    await call('board_update', { board: made.id, labels: ['ui'] });
    const got = await call('board_get', { board: made.id });
    assert.deepEqual(got.columns[0].tasks.map((t: any) => t.key), ['open-1']);
    assert.ok((await call('board_list')).some((b: any) => b.name === 'From an agent'));
  });

  it('audits what changes', async () => {
    const actions = new Set((await db.select().from(auditLog)).map((r) => r.action));
    for (const a of ['create', 'update', 'delete', 'share', 'unshare', 'visibility']) assert.ok(actions.has(`board.${a}`), a);
  });
});
