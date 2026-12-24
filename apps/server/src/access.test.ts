import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, SESSION_COOKIE } from './app.js';
import type { Db } from './db/client.js';
import { auditLog } from './db/schema.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

describe('users, groups and project access', () => {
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
    const session = back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    if (session) cookies[name] = session;
    return back.headers.get('location');
  };
  const as = async (who: string, method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { cookie: cookies[who], ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const slugs = async (who: string) => (await as(who, 'GET', '/projects')).json.projects.map((p: any) => p.slug);
  const names = (list: any[]) => list.map((p) => p.name);

  // Ada administers the workspace; Bruno creates the private project; Carla and Dino are members.
  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    for (const name of ['Ada', 'Bruno', 'Carla', 'Dino']) await signIn(name);
    for (const m of (await as('Ada', 'GET', '/members')).json.members) ids[m.name] = m.id;
    await as('Ada', 'POST', '/projects', { slug: 'open', name: 'Open' });
    await as('Ada', 'POST', '/projects/open/tasks', { title: 'Public task' });
    const r = await as('Bruno', 'POST', '/projects', { slug: 'secret', name: 'Secret', visibility: 'private' });
    assert.equal(r.status, 201);
    assert.equal(r.json.project.visibility, 'private');
    await as('Bruno', 'POST', '/projects/secret/tasks', { title: 'Hidden task' });
  });
  after(() => close());

  it('lists who signed in, with emails for administrators only', async () => {
    const all = (await as('Ada', 'GET', '/members')).json.members;
    assert.deepEqual(all.map((m: any) => [m.name, m.role, m.active, m.email]), [
      ['Ada', 'admin', true, 'Ada@example.com'],
      ['Bruno', 'member', true, 'Bruno@example.com'],
      ['Carla', 'member', true, 'Carla@example.com'],
      ['Dino', 'member', true, 'Dino@example.com'],
    ]);
    assert.ok((await as('Bruno', 'GET', '/members')).json.members.every((m: any) => m.email === null));
  });

  it('lets only administrators manage people and groups', async () => {
    assert.equal((await as('Bruno', 'PATCH', `/members/${ids.Bruno}`, { role: 'admin' })).status, 403);
    assert.equal((await as('Bruno', 'POST', '/groups', { name: 'Mine' })).status, 403);
    const { group } = (await as('Ada', 'POST', '/groups', { name: 'Tmp' })).json;
    assert.equal((await as('Bruno', 'PATCH', `/groups/${group.id}`, { name: 'x' })).status, 403);
    assert.equal((await as('Bruno', 'PUT', `/groups/${group.id}/members/${ids.Bruno}`)).status, 403);
    assert.equal((await as('Bruno', 'DELETE', `/groups/${group.id}/members/${ids.Bruno}`)).status, 403);
    assert.equal((await as('Bruno', 'DELETE', `/groups/${group.id}`)).status, 403);
    assert.equal((await as('Ada', 'POST', '/groups', { name: 'tmp' })).status, 409);
    assert.equal((await as('Ada', 'DELETE', `/groups/${group.id}`)).status, 200);
  });

  it('keeps a private project, and all it holds, from who has no access', async () => {
    assert.deepEqual(await slugs('Ada'), ['open', 'secret'], 'administrators see everything');
    assert.deepEqual(await slugs('Bruno'), ['open', 'secret']);
    assert.deepEqual(await slugs('Carla'), ['open']);
    for (const [method, path, body] of [
      ['GET', '/projects/secret'],
      ['GET', '/projects/secret/tasks'],
      ['GET', '/projects/secret/access'],
      ['POST', '/projects/secret/tasks', { title: 'x' }],
      ['PATCH', '/projects/secret', { name: 'x' }],
      ['GET', '/tasks/secret-1'],
      ['GET', '/tasks/secret-1/messages'],
      ['GET', '/tasks/secret-1/links'],
      ['POST', '/tasks/secret-1/messages', { content: 'x' }],
      ['POST', '/tasks/open-1/links', { relation: 'relates_to', key: 'secret-1' }],
      ['GET', '/people?project=secret'],
      ['GET', '/people?task=secret-1'],
    ] as const) {
      assert.equal((await as('Carla', method, path, body)).status, 404, `${method} ${path}`);
    }
    assert.deepEqual((await as('Carla', 'GET', '/tasks')).json.tasks.map((t: any) => t.key), ['open-1']);
    assert.deepEqual((await as('Carla', 'GET', '/tasks?q=secret')).json.tasks, []);
    assert.equal((await as('Carla', 'POST', '/projects', { slug: 'secret', name: 'x' })).status, 409, 'the slug is taken');
  });

  it('assigns and mentions only who sees the project', async () => {
    assert.deepEqual(names((await as('Bruno', 'GET', '/people?project=secret')).json.people), ['Ada', 'Bruno']);
    assert.deepEqual(names((await as('Bruno', 'GET', '/people?task=open-1')).json.people), ['Ada', 'Bruno', 'Carla', 'Dino']);
    assert.equal((await as('Bruno', 'PATCH', '/tasks/secret-1', { assigneeUserId: ids.Carla })).status, 400);
    const said = await as('Bruno', 'POST', '/tasks/secret-1/messages', { content: '@Carla @Ada look' });
    assert.deepEqual(said.json.message.meta.mentions.map((m: any) => m.userId), [ids.Ada]);
    assert.equal((await as('Carla', 'GET', '/inbox/count')).json.count, 0);
  });

  it('gives access to a person or a group, and takes it back', async () => {
    const grant = (who: string, kind: string, id: string, role = 'member') =>
      as(who, 'PUT', `/projects/secret/access/${kind}/${id}`, { role });
    assert.equal((await as('Carla', 'PUT', `/projects/open/access/user/${ids.Carla}`, { role: 'manager' })).status, 403);
    const r = await grant('Bruno', 'user', ids.Carla);
    assert.deepEqual(r.json.access.entries.map((e: any) => [e.name, e.role]), [['Bruno', 'manager'], ['Carla', 'member']]);
    assert.deepEqual(await slugs('Carla'), ['open', 'secret']);
    assert.equal((await as('Carla', 'GET', '/projects/secret/access')).json.access.canManage, false);
    assert.equal((await grant('Carla', 'user', ids.Dino)).status, 403, 'a member does not decide who sees it');
    assert.equal((await as('Carla', 'PUT', '/projects/secret/visibility', { visibility: 'workspace' })).status, 403);

    // Assigned, then out: nothing of it is left in the inbox, and the task still can be edited.
    await as('Bruno', 'PATCH', '/tasks/secret-1', { assigneeUserId: ids.Carla });
    assert.equal((await as('Carla', 'GET', '/inbox/count')).json.count, 1);
    await as('Bruno', 'DELETE', `/projects/secret/access/user/${ids.Carla}`);
    const box = (await as('Carla', 'GET', '/inbox?read=true')).json;
    assert.deepEqual([box.count, box.items, box.blocked], [0, [], []]);
    assert.equal((await as('Bruno', 'PATCH', '/tasks/secret-1', { title: 'Still hidden', assigneeUserId: ids.Carla })).status, 200);

    const { group } = (await as('Ada', 'POST', '/groups', { name: 'Design' })).json;
    await as('Ada', 'PUT', `/groups/${group.id}/members/${ids.Dino}`);
    await grant('Bruno', 'group', group.id);
    assert.deepEqual(await slugs('Dino'), ['open', 'secret']);
    assert.deepEqual(names((await as('Bruno', 'GET', '/people?project=secret')).json.people), ['Ada', 'Bruno', 'Dino']);
    await as('Ada', 'DELETE', `/groups/${group.id}/members/${ids.Dino}`);
    assert.deepEqual(await slugs('Dino'), ['open']);
    await as('Ada', 'PUT', `/groups/${group.id}/members/${ids.Dino}`);
    await as('Ada', 'DELETE', `/groups/${group.id}`);
    assert.deepEqual(await slugs('Dino'), ['open']);
  });

  it('does not let a manager lock themselves out', async () => {
    assert.equal((await as('Bruno', 'DELETE', `/projects/secret/access/user/${ids.Bruno}`)).status, 409);
    assert.equal((await as('Bruno', 'PUT', `/projects/secret/access/user/${ids.Bruno}`, { role: 'member' })).status, 409);
    assert.deepEqual(await slugs('Bruno'), ['open', 'secret'], 'nothing was changed');
  });

  it('names no hidden task through links, and still refuses a loop through one', async () => {
    await as('Ada', 'POST', '/projects/open/tasks', { title: 'Second' });
    // open-1 -> secret-1 -> open-2
    await as('Ada', 'POST', '/tasks/open-1/links', { relation: 'depends_on', key: 'secret-1' });
    await as('Ada', 'POST', '/tasks/secret-1/links', { relation: 'depends_on', key: 'open-2' });
    assert.equal((await as('Bruno', 'GET', '/tasks/open-1/links')).json.links.length, 1);
    assert.deepEqual((await as('Carla', 'GET', '/tasks/open-1/links')).json.links, []);
    const timeline = JSON.stringify((await as('Carla', 'GET', '/tasks/open-1/messages')).json);
    assert.ok(!timeline.includes('secret'));
    assert.ok(JSON.stringify((await as('Bruno', 'GET', '/tasks/open-1/messages')).json).includes('secret-1'));
    const loop = await as('Carla', 'POST', '/tasks/open-2/links', { relation: 'depends_on', key: 'open-1' });
    assert.equal(loop.status, 409);
    assert.ok(!loop.json.error.includes('secret'));
  });

  it('gives a personal token the sight of its owner', async () => {
    const { secret } = (await as('Carla', 'POST', '/tokens', { name: 'agent' })).json;
    const call = async (name: string, args: unknown = {}) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      return { status: res.status, text: await res.text() };
    };
    const list = await call('project_list');
    assert.ok(list.text.includes('open') && !list.text.includes('secret'));
    assert.match((await call('task_get', { key: 'secret-1' })).text, /not found/);

    // Deactivated: the session, the token and a new sign-in all stop; back when reactivated.
    assert.equal((await as('Ada', 'PATCH', `/members/${ids.Carla}`, { active: false })).status, 200);
    assert.equal((await as('Carla', 'GET', '/projects')).status, 401);
    assert.equal((await call('project_list')).status, 401);
    assert.equal(await signIn('Carla'), '/login?error=denied');
    assert.deepEqual(names((await as('Ada', 'GET', '/people')).json.people), ['Ada', 'Bruno', 'Dino']);
    await as('Ada', 'PATCH', `/members/${ids.Carla}`, { active: true });
    assert.equal((await call('project_list')).status, 200);
  });

  it('always keeps an active administrator', async () => {
    assert.equal((await as('Ada', 'PATCH', `/members/${ids.Ada}`, { role: 'member' })).status, 409);
    assert.equal((await as('Ada', 'PATCH', `/members/${ids.Ada}`, { active: false })).status, 409);
    assert.equal((await as('Ada', 'PATCH', `/members/${ids.Dino}`, { role: 'admin' })).json.member.role, 'admin');
    assert.deepEqual(await slugs('Dino'), ['open', 'secret']);
    assert.equal((await as('Dino', 'PATCH', `/members/${ids.Ada}`, { role: 'member' })).status, 200);
    assert.deepEqual(await slugs('Ada'), ['open']);
    assert.equal((await as('Ada', 'POST', '/groups', { name: 'x' })).status, 403);
    await as('Dino', 'PATCH', `/members/${ids.Ada}`, { role: 'admin' });
  });

  it('opens a project to everyone, and audits it all', async () => {
    await as('Bruno', 'PUT', '/projects/secret/visibility', { visibility: 'workspace' });
    assert.deepEqual(await slugs('Carla'), ['open', 'secret']);
    const actions = new Set((await db.select().from(auditLog)).map((r) => r.action));
    for (const a of ['member.update', 'group.create', 'group.add-member', 'group.remove-member', 'group.delete', 'project.grant', 'project.revoke', 'project.visibility']) {
      assert.ok(actions.has(a), a);
    }
  });
});
