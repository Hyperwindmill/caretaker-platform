import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import { TICKET_TTL_MS, Tickets, type LocalSettings } from './auth/local.js';
import { loadConfig } from './config.js';
import type { Db } from './db/client.js';
import { apiTokens, executors, members, projects, sessions, users, workspaces } from './db/schema.js';
import { ensureLocalOwner } from './services/local.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

const SECRET = 's'.repeat(40);
const settings: LocalSettings = { secret: SECRET, personalToken: `ctp_${'a'.repeat(40)}`, executorToken: `cte_${'b'.repeat(40)}` };
const HOST = 'localhost:28417';

describe('local access settings', () => {
  const env = {
    DATABASE_URL: 'postgres://x',
    PUBLIC_URL: 'http://127.0.0.1:28417',
    LOCAL_ACCESS_SECRET: SECRET,
    LOCAL_ACCESS_TOKEN: settings.personalToken,
    LOCAL_EXECUTOR_TOKEN: settings.executorToken,
  };

  it('needs no identity provider', () => {
    // Compose files pass the variables left out as empty ones.
    const config = loadConfig({ ...env, OIDC_ISSUER: '' });
    assert.equal(config.oidc, null);
    assert.deepEqual(config.local, settings);
    assert.equal(loadConfig({ ...env, PUBLIC_URL: 'http://localhost:1' }).local?.secret, SECRET);
  });

  it('stays off without its secret, and then the provider is required', () => {
    assert.throws(() => loadConfig({ ...env, LOCAL_ACCESS_SECRET: '' }), /OIDC_ISSUER is required/);
    const config = loadConfig({ DATABASE_URL: 'postgres://x', OIDC_ISSUER: 'https://idp.test', OIDC_CLIENT_ID: 'x' });
    assert.equal(config.local, null);
    assert.equal(config.oidc?.issuer, 'https://idp.test');
  });

  it('stops when a provider is configured too', () => {
    assert.throws(() => loadConfig({ ...env, OIDC_ISSUER: 'https://idp.test' }), /remove OIDC_ISSUER/);
  });

  it('stops when the address is not on this computer', () => {
    for (const url of ['https://tracker.example.com', 'http://192.168.1.4:9090', 'http://localhost.evil.test', 'localhost:9090']) {
      assert.throws(() => loadConfig({ ...env, PUBLIC_URL: url }), /PUBLIC_URL must be on localhost/, url);
    }
  });

  it('stops on a missing or weak secret', () => {
    assert.throws(() => loadConfig({ ...env, LOCAL_ACCESS_SECRET: 'short' }), /at least 32/);
    assert.throws(() => loadConfig({ ...env, LOCAL_ACCESS_TOKEN: '' }), /LOCAL_ACCESS_TOKEN is required/);
    assert.throws(() => loadConfig({ ...env, LOCAL_EXECUTOR_TOKEN: settings.personalToken }), /LOCAL_EXECUTOR_TOKEN must be cte_/);
  });
});

describe('local access at startup', () => {
  let db: Db;
  let close: () => Promise<void>;
  before(async () => void ({ db, close } = await createTestDb()));
  after(() => close());

  it('creates the owner, their token and the executor once, however many starts', async () => {
    const first = await ensureLocalOwner(db, settings);
    assert.deepEqual(await ensureLocalOwner(db, settings), first);
    const [people, teams, roles, tokens, exs] = await Promise.all([
      db.select().from(users),
      db.select().from(workspaces),
      db.select().from(members),
      db.select().from(apiTokens),
      db.select().from(executors),
    ]);
    assert.deepEqual([people.length, teams.length, roles.length, tokens.length, exs.length], [1, 1, 1, 1, 1]);
    assert.equal(roles[0].role, 'admin');
    assert.equal(exs[0].name, 'Caretaker');
    assert.equal(exs[0].createdByUserId, first.userId);
    assert.ok(!JSON.stringify([tokens, exs]).includes('aaaaaaaaaa'), 'only hashes are stored');
    assert.ok(!JSON.stringify([tokens, exs]).includes('bbbbbbbbbb'), 'only hashes are stored');
  });

  it('keeps a revoked token so, until another takes its place', async () => {
    const [before] = await db.select().from(executors);
    await db.update(executors).set({ revokedAt: new Date() });
    await ensureLocalOwner(db, settings);
    assert.ok((await db.select().from(executors))[0].revokedAt);
    await ensureLocalOwner(db, { ...settings, executorToken: `cte_${'c'.repeat(40)}`, personalToken: `ctp_${'d'.repeat(40)}` });
    const [now, ...others] = await db.select().from(executors);
    assert.equal(others.length, 0);
    assert.equal(now.id, before.id);
    assert.equal(now.revokedAt, null);
    assert.notEqual(now.tokenHash, before.tokenHash);
    assert.equal((await db.select().from(apiTokens)).length, 1);
  });
});

describe('local access', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let clock = Date.now();
  let cookie = '';

  const request = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
    app.request(path, {
      method,
      headers: { host: HOST, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const ticket = async () => {
    const res = await request('POST', '/api/local/ticket', { authorization: `Bearer ${SECRET}` });
    assert.equal(res.status, 200);
    return ((await res.json()) as { ticket: string }).ticket;
  };
  const enter = (t: string, more = '') => request('GET', `/api/local/enter?ticket=${t}${more}`);
  const web = async (method: string, path: string, body?: unknown) => {
    const res = await request(method, path, { cookie }, body);
    return { status: res.status, json: (await res.json()) as any };
  };

  before(async () => {
    ({ db, close } = await createTestDb());
    const owner = await ensureLocalOwner(db, settings);
    app = createApp({
      db,
      publicUrl: `http://${HOST}`,
      local: { ...owner, tickets: new Tickets(SECRET, () => clock) },
    });
  });
  after(() => close());

  it('gives tickets only for the secret', async () => {
    for (const authorization of ['', 'Bearer nope', `Bearer ${settings.personalToken}`]) {
      assert.equal((await request('POST', '/api/local/ticket', { authorization })).status, 401);
    }
  });

  it('opens a session with a ticket, once', async () => {
    const t = await ticket();
    const res = await enter(t);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/');
    cookie = res.headers.getSetCookie()[0].split(';')[0];
    assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=cts_`));
    const me = await web('GET', '/api/auth/me');
    assert.equal(me.json.user.role, 'admin');

    const again = await enter(t);
    assert.equal(again.headers.get('location'), '/login?error=ticket');
    assert.deepEqual(again.headers.getSetCookie(), []);
  });

  it('opens none with a ticket expired or made up', async () => {
    const before = (await db.select().from(sessions)).length;
    const t = await ticket();
    clock += TICKET_TTL_MS;
    for (const bad of [t, 'ctt_invented', '']) {
      const res = await enter(bad);
      assert.equal(res.headers.get('location'), '/login?error=ticket');
      assert.deepEqual(res.headers.getSetCookie(), []);
    }
    assert.equal((await db.select().from(sessions)).length, before);
  });

  it('hands the theme to the page, and nothing else', async () => {
    assert.equal((await enter(await ticket(), '&theme=light')).headers.get('location'), '/?theme=light');
    assert.equal((await enter(await ticket(), '&theme=//evil.test')).headers.get('location'), '/');
  });

  it('answers only to the names of this computer', async () => {
    for (const host of ['localhost', 'LOCALHOST:80', '127.0.0.1:9090', '[::1]:9090']) {
      assert.equal((await request('GET', '/api/health', { host })).status, 200, host);
    }
    for (const host of ['evil.test', 'localhost.evil.test', 'evil.test:9090', '127.0.0.1.evil.test', '192.168.1.4:9090', '']) {
      for (const path of ['/api/health', '/mcp', '/orchestrator/v1/health', '/']) {
        assert.equal((await request('GET', path, { host })).status, 403, `${host} ${path}`);
      }
    }
  });

  it('lets only pages of this computer show it in a frame, whatever it answers', async () => {
    for (const path of ['/api/health', '/api/auth/me', '/nowhere', '/mcp']) {
      const res = await request('GET', path);
      assert.equal(res.headers.get('content-security-policy'), 'frame-ancestors http://localhost:* http://127.0.0.1:*', path);
    }
  });

  it('refuses to be written from a page on another port', async () => {
    const create = (origin: string, slug: string) =>
      request('POST', '/api/projects', { cookie, origin, 'content-type': 'text/plain' }, { slug, name: slug });
    assert.equal((await create('http://localhost:3000', 'theirs')).status, 403);
    assert.equal((await create('https://evil.test', 'theirs')).status, 403);
    assert.equal((await create(`http://${HOST}`, 'ours')).status, 201);
  });

  it('has no provider to go to', async () => {
    assert.equal((await request('GET', '/api/auth/login')).status, 404);
    assert.equal((await request('GET', '/api/auth/callback?code=x&state=y')).status, 404);
    assert.deepEqual((await web('GET', '/api/auth/method')).json, { method: 'local' });
  });

  it('knows the token it was given for the MCP server', async () => {
    const res = await request(
      'POST',
      '/mcp',
      { authorization: `Bearer ${settings.personalToken}`, accept: 'application/json, text/event-stream' },
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'project_list', arguments: {} } },
    );
    assert.equal(res.status, 200);
    assert.match(await res.text(), /ours/);
  });

  describe("caretaker's projects", () => {
    const INSTANCE = '3ff5e5ff-4423-44fe-b73a-9b3ba88ddbb9';
    const exec = async (call: string, body: unknown) => {
      const res = await request('POST', `/orchestrator/v1/${call}`, { authorization: `Bearer ${settings.executorToken}` }, body);
      assert.equal(res.status, 200);
      return (await res.json()) as any;
    };
    /** Registers, as caretaker does when it starts, and answers with its projects. */
    const list = async (projectsThere: unknown[]) => {
      await exec('register', { protocol: 1, instanceId: INSTANCE, name: 'Mac', version: '0.48.0' });
      const { messages } = await exec('poll', { instanceId: INSTANCE });
      const asked = messages.filter((m: any) => m.path === '/api/projects');
      assert.ok(asked.length);
      await exec('poll', { instanceId: INSTANCE, results: asked.map((m: any) => ({ id: m.id, status: 200, body: projectsThere })) });
    };
    const slugs = async () => (await web('GET', '/api/projects?archived=true')).json.projects.map((p: any) => p.slug).sort();

    it('are created and linked, once', async () => {
      const there = [
        { id: 'web', name: 'Website' },
        { id: 'ours', name: 'Same key as one that is here' },
        { id: '3d-models' },
        { id: '../etc', name: 'Not an id' },
      ];
      await list(there);
      await list(there);
      assert.deepEqual(await slugs(), ['ours', 'ours-2', 'p-3d-models', 'web']);
      const { project } = (await web('GET', '/api/projects/web')).json;
      assert.equal(project.name, 'Website');
      assert.deepEqual(project.executors.map((e: any) => [e.name, e.executorProjectId, e.canManage]), [['Caretaker', 'web', true]]);
      assert.equal(project.defaultExecutorId, project.executors[0].executorId);
    });

    it('come later too, and a task starts on them', async () => {
      await list([{ id: 'web' }, { id: 'api', name: 'API' }]);
      assert.ok((await slugs()).includes('api'));
      assert.equal((await web('POST', '/api/projects/api/tasks', { title: 'Add CSV export' })).status, 201);
      assert.equal((await web('POST', '/api/tasks/api-1/activate')).status, 200);
      const { messages } = await exec('poll', { instanceId: INSTANCE });
      assert.ok(messages.some((m: any) => m.method === 'POST' && m.path === '/api/projects/api/tasks'));
    });

    it('do not come back once unlinked or deleted', async () => {
      const { project } = (await web('GET', '/api/projects/web')).json;
      assert.equal((await web('DELETE', `/api/projects/web/executors/${project.executors[0].executorId}`)).status, 200);
      await db.delete(projects).where(eq(projects.slug, 'ours-2'));
      await ensureLocalOwner(db, settings);
      await list([{ id: 'web', name: 'Website' }, { id: 'ours' }, { id: '3d-models' }, { id: 'api' }]);
      assert.deepEqual(await slugs(), ['api', 'ours', 'p-3d-models', 'web']);
      assert.deepEqual((await web('GET', '/api/projects/web')).json.project.executors, []);
    });
  });
});

describe('with an identity provider', () => {
  it('has none of this', async () => {
    const { db, close } = await createTestDb();
    try {
      const owner = await ensureLocalOwner(db, settings);
      const app = createApp({ db, publicUrl: 'https://tracker.test', oidc: createFakeOidc() });
      const host = 'tracker.test';
      const made = await app.request('/api/local/ticket', { method: 'POST', headers: { host, authorization: `Bearer ${SECRET}` } });
      assert.equal(made.status, 404);
      assert.equal((await app.request('/api/local/enter?ticket=x', { headers: { host } })).status, 404);
      const health = await app.request('/api/health', { headers: { host } });
      assert.equal(health.status, 200);
      assert.equal(health.headers.get('content-security-policy'), null);
      assert.deepEqual(await (await app.request('/api/auth/method')).json(), { method: 'oidc' });
      assert.throws(() => createApp({ db, publicUrl: '', oidc: createFakeOidc(), local: { ...owner, tickets: new Tickets(SECRET) } }));

      // The same executor: its projects are for people to link.
      const exec = async (call: string, body: unknown) => {
        const headers = { authorization: `Bearer ${settings.executorToken}` };
        const res = await app.request(`/orchestrator/v1/${call}`, { method: 'POST', headers, body: JSON.stringify(body) });
        return (await res.json()) as any;
      };
      await exec('register', { protocol: 1, instanceId: 'i', name: 'Mac', version: '1' });
      const { messages } = await exec('poll', { instanceId: 'i' });
      await exec('poll', { instanceId: 'i', results: messages.map((m: any) => ({ id: m.id, status: 200, body: [{ id: 'web' }] })) });
      assert.deepEqual((await db.select().from(executors))[0].remoteProjects, [{ id: 'web', name: 'web' }]);
      assert.equal((await db.select().from(projects)).length, 0);
    } finally {
      await close();
    }
  });
});
