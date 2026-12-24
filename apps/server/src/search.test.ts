import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { createApp, SESSION_COOKIE } from './app.js';
import { inWorkspace, type Db } from './db/client.js';
import { members } from './db/schema.js';
import { parseQuery } from './services/text_query.js';
import { segments } from './services/search.js';
import { createTestDb } from './test/db.js';
import { createFakeOidc } from './test/fake_oidc.js';

describe('search', () => {
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const oidc = createFakeOidc();
  const cookies: Record<string, string> = {};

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
    const json = (await res.json()) as any;
    assert.ok(res.status < 300 || method === 'GET', JSON.stringify(json));
    return json;
  };
  const search = (who: string, q: string, more = '') => as(who, 'GET', `/search?q=${encodeURIComponent(q)}${more}`);
  const keys = async (q: string, who = 'Ada', more = '') => (await search(who, q, more)).results.map((r: any) => r.task.key).sort();

  // Ada administers; Bruno has a private project; Carla sees only what is open.
  before(async () => {
    ({ db, close } = await createTestDb());
    app = createApp({ db, publicUrl: 'http://tracker.test', oidc });
    for (const name of ['Ada', 'Bruno', 'Carla']) await signIn(name);
    await as('Ada', 'POST', '/projects', { slug: 'web', name: 'Web' });
    await as('Bruno', 'POST', '/projects', { slug: 'secret', name: 'Secret', visibility: 'private' });
    const task = (who: string, project: string, title: string, objective = '', labels: string[] = []) =>
      as(who, 'POST', `/projects/${project}/tasks`, { title, objective, labels });
    await task('Ada', 'web', 'Errori di salvataggio', 'Le **sessioni scadute** perdono la priorità.'); // web-1
    await task('Ada', 'web', 'Login loop on Safari', 'Users cannot save their projects', ['urgente']); // web-2
    await task('Ada', 'web', 'Pulizia', 'Spostare src/services/orchestrator.ts e inWorkspace'); // web-3
    await as('Ada', 'POST', '/tasks/web-2/messages', { content: 'Il cookie di sessione è già scaduto.' });
    await as('Ada', 'POST', '/tasks/web-2/messages', { content: 'Riprovato: ECONNREFUSED' });
    await task('Bruno', 'secret', 'Sessione segreta', 'ECONNREFUSED anche qui'); // secret-1
  });
  after(() => close());

  it('reads words, phrases and exclusions', () => {
    const short = (q: string) => parseQuery(q).map((w) => `${w.not ? '-' : ''}${w.phrase ? `"${w.text}"` : w.text}${w.prefix ? '*' : ''}`);
    assert.deepEqual(short('sessione scad'), ['sessione', 'scad*']);
    assert.deepEqual(short('sessione '), ['sessione']);
    assert.deepEqual(short('"a b" -c -"d e" web-1'), ['"a b"', '-c', '-"d e"', 'web-1*']);
    assert.deepEqual(short('- "" "open end'), ['-', '"open end"']);
  });

  it('finds other forms of a word, in Italian and English, whatever the accents', async () => {
    assert.deepEqual(await keys('errore salvataggio'), ['web-1']);
    assert.deepEqual(await keys('sessione scaduta '), ['web-1', 'web-2']);
    assert.deepEqual(await keys('PRIORITA '), ['web-1']);
    assert.deepEqual(await keys('user project '), ['web-2']);
    assert.deepEqual(await keys('la sessione '), ['secret-1', 'web-1', 'web-2']);
  });

  it('finds words begun, names in code, labels and the middle of a title', async () => {
    assert.deepEqual(await keys('econnref', 'Carla'), ['web-2']);
    assert.deepEqual(await keys('econnref '), []);
    assert.deepEqual(await keys('orchestrator '), ['web-3']);
    assert.deepEqual(await keys('workspace '), ['web-3']);
    assert.deepEqual(await keys('services/orch'), ['web-3']);
    assert.deepEqual(await keys('urgente '), ['web-2']);
    assert.deepEqual(await keys('vataggio'), ['web-1']);
  });

  it('takes words from different places, phrases whole, and leaves out', async () => {
    assert.deepEqual(await keys('safari econnrefused'), ['web-2']);
    assert.deepEqual(await keys('"cookie di sessione"'), ['web-2']);
    assert.deepEqual(await keys('"sessione cookie"'), []);
    assert.deepEqual(await keys('sessione -cookie'), ['secret-1', 'web-1']);
    assert.deepEqual(await keys('sessione -errore'), ['secret-1', 'web-2']);
    assert.deepEqual(await keys('!!!'), []);
    assert.deepEqual(await keys(''), []);
    assert.equal((await as('Ada', 'GET', `/search?q=${'x'.repeat(301)}`)).error, 'A search has at most 300 characters');
  });

  it('never says anything of a private project', async () => {
    for (const q of ['sessione', 'econnrefused', 'secret-1', 'segreta']) {
      const seen = await search('Carla', q);
      assert.ok(seen.results.every((r: any) => r.task.projectSlug === 'web'), q);
      assert.equal(seen.total, seen.results.length, q);
    }
    assert.equal((await search('Carla', 'sessione')).total, 2);
    assert.equal((await search('Bruno', 'sessione')).total, 3);
    assert.equal((await search('Carla', 'segreta')).total, 0);
  });

  it('stays in its workspace', async () => {
    const [{ workspaceId }] = await db.select().from(members).limit(1);
    const hits = (ws: string) =>
      inWorkspace(db, { workspaceId: ws, userId: null }, async (tx) =>
        ((await tx.execute(sql`SELECT * FROM search_hits(search_term('sessione', false))`)) as any).rows.length);
    assert.ok((await hits(workspaceId)) > 0);
    assert.equal(await hits('00000000-0000-4000-8000-000000000000'), 0);
  });

  it('puts the title first and says where it was found', async () => {
    const { results } = await search('Ada', 'sessione ');
    assert.equal(results[0].task.key, 'secret-1');
    const two = results.find((r: any) => r.task.key === 'web-2');
    assert.equal(two.messages, 1);
    assert.deepEqual(two.matches, [
      {
        where: 'message',
        n: 2,
        type: 'chat',
        author: 'Ada',
        text: [
          { text: 'cookie di ', match: false },
          { text: 'sessione', match: true },
          { text: ' è già scaduto', match: false },
        ],
      },
    ]);
    const one = results.find((r: any) => r.task.key === 'web-1');
    assert.equal(one.matches[0].where, 'objective');
    assert.ok(one.matches[0].text.some((s: any) => s.match && s.text === 'sessioni'));
    assert.deepEqual(segments('a \uE000b\uE001'), [{ text: 'a ', match: false }, { text: 'b', match: true }]);
  });

  it('leaves out the entries the tracker writes', async () => {
    // "Task created by Ada."
    assert.deepEqual(await keys('created '), []);
  });

  it('pages, orders by date, and follows edits', async () => {
    const all = await search('Ada', 'sessione', '&sort=updated');
    assert.equal(all.results[0].task.key, 'secret-1');
    const second = await search('Ada', 'sessione', '&sort=updated&limit=1&offset=1');
    assert.equal(second.total, 3);
    assert.deepEqual(second.results.map((r: any) => r.task.key), ['web-2']);
    await as('Ada', 'PATCH', '/tasks/web-3', { title: 'Riordino' });
    assert.deepEqual(await keys('pulizia'), []);
    assert.deepEqual(await keys('riordino'), ['web-3']);
  });

  it('finds an archived task by its key, or when asked', async () => {
    await as('Ada', 'PATCH', '/tasks/web-3', { archived: true });
    assert.deepEqual(await keys('orchestrator'), []);
    assert.deepEqual(await keys('orchestrator', 'Ada', '&archived=true'), ['web-3']);
    assert.deepEqual(await keys('WEB-3'), ['web-3']);
    assert.deepEqual(await keys('web'), []);
  });

  it('narrows lists and boards the same way, saying why', async () => {
    const list = (await as('Carla', 'GET', '/projects/web/tasks?q=scaduto')).tasks;
    assert.deepEqual(list.map((t: any) => t.key).sort(), ['web-1', 'web-2']);
    assert.equal(list.find((t: any) => t.key === 'web-2').found.n, 2);
    assert.equal((await as('Carla', 'GET', '/tasks?q=errori')).tasks[0].found, null);
    const { board } = await as('Carla', 'POST', '/boards', { name: 'Mine' });
    const cards = await as('Carla', 'GET', `/boards/${board.id}/cards?q=econnrefused`);
    assert.deepEqual(cards.columns.map((c: any) => c.total), [1, 0, 0, 0, 0]);
    assert.equal(cards.columns[0].tasks[0].found.n, 3);
  });

  it('saves the longest texts', async () => {
    const words = Array.from({ length: 60_000 }, (_, i) => String.fromCodePoint(20_000 + (i % 20_000))).join(' ');
    await as('Ada', 'POST', '/projects/web/tasks', { title: words, objective: words + ' fine' });
  });
});
