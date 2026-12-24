import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, sql } from 'drizzle-orm';
import { inWorkspace, type Db } from './client.js';
import { connectors, executors, groups, members, projects, taskMessages, tasks, users, workspaces } from './schema.js';
import { createTestDb } from '../test/db.js';

/** Tables without who and when of their own, and why. */
const WITHOUT: Record<string, string> = {
  audit_log: 'a log: says who and when itself',
  envelopes: 'the queue to the executors',
  inbox_items: 'notices, written by the tracker',
  sessions: 'sign-ins, of their person',
  board_projects: 'part of the board',
  connector_secrets: 'part of the connector',
  task_sources: 'what the last reading found, part of the task',
};

describe('who and when', () => {
  let db: Db;
  let close: () => Promise<void>;
  let workspaceId: string;
  let ada: string;
  let bruno: string;
  let projectId: string;

  before(async () => {
    ({ db, close } = await createTestDb());
    [{ id: workspaceId }] = await db.insert(workspaces).values({ name: 'A', slug: 'a' }).returning();
    const people = ['Ada', 'Bruno'].map((name) => ({ oidcIssuer: 'i', oidcSubject: name, name }));
    [{ id: ada }, { id: bruno }] = await db.insert(users).values(people).returning();
    await db.insert(members).values([ada, bruno].map((userId) => ({ workspaceId, userId, role: 'admin' as const })));
    const [p] = await as(ada, (tx) => tx.insert(projects).values({ workspaceId, slug: 'web', name: 'Web' }).returning());
    projectId = p.id;
  });
  after(() => close());

  const as = <T>(userId: string, fn: Parameters<typeof inWorkspace<T>>[2]) => inWorkspace(db, { workspaceId, userId }, fn);
  const by = (r: { createdByKind: unknown; createdByUserId: unknown; updatedByKind: unknown; updatedByUserId: unknown }) => [
    r.createdByKind,
    r.createdByUserId,
    r.updatedByKind,
    r.updatedByUserId,
  ];
  const project = async () => (await db.select().from(projects).where(eq(projects.id, projectId)))[0];

  it('is on every table, or the table is listed here with the reason', async () => {
    const { rows } = (await db.execute(sql`
      select c.relname as name,
        (select count(*)::int from pg_attribute a where a.attrelid = c.oid and not a.attisdropped and a.attname in
          ('created_at', 'created_by_kind', 'created_by_user_id', 'updated_at', 'updated_by_kind', 'updated_by_user_id')) as columns,
        (select count(*)::int from pg_trigger t where t.tgrelid = c.oid and t.tgname in ('stamp_created', 'stamp_updated')) as triggers
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname = 'public' order by 1`)) as unknown as {
      rows: { name: string; columns: number; triggers: number }[];
    };
    assert.ok(rows.length > 20);
    for (const { name, columns, triggers } of rows) {
      if (name in WITHOUT) assert.equal(triggers, 0, name);
      // A message has its author already: only who changed it last is added.
      else if (name === 'task_messages') assert.deepEqual([columns, triggers], [4, 1], name);
      else assert.deepEqual([columns, triggers], [6, 2], name);
    }
  });

  it('names who created a row and who changed it last', async () => {
    const made = await project();
    assert.deepEqual(by(made), ['user', ada, 'user', ada]);
    assert.deepEqual(made.updatedAt, made.createdAt);
    await as(bruno, (tx) => tx.update(projects).set({ name: 'Website' }).where(eq(projects.id, projectId)));
    const changed = await project();
    assert.deepEqual(by(changed), ['user', ada, 'user', bruno]);
    assert.ok(changed.updatedAt > made.updatedAt);
    assert.deepEqual(changed.createdAt, made.createdAt);
  });

  it('does not take for a change what the tracker keeps for itself, or the same values again', async () => {
    const before = await project();
    await as(ada, (tx) => tx.update(projects).set({ nextTaskSeq: 9, name: before.name }).where(eq(projects.id, projectId)));
    const after = await project();
    assert.equal(after.nextTaskSeq, 9);
    assert.deepEqual([after.updatedAt, by(after)], [before.updatedAt, by(before)]);

    const [ex] = await as(ada, (tx) =>
      tx.insert(executors).values({ workspaceId, name: 'Mac', tokenHash: 'h', prefix: 'p' }).returning(),
    );
    const [polled] = await inWorkspace(db, { workspaceId, userId: null, origin: 'executor' }, (tx) =>
      tx.update(executors).set({ lastSeenAt: new Date(), instanceId: 'i', version: '1' }).where(eq(executors.id, ex.id)).returning(),
    );
    assert.deepEqual([polled.updatedAt, by(polled)], [ex.updatedAt, ['user', ada, 'user', ada]]);
  });

  it('says when no person made the change', async () => {
    const values = { workspaceId, projectId, title: 'x' };
    const [task] = await inWorkspace(db, { workspaceId, userId: null, origin: 'external' }, (tx) =>
      tx.insert(tasks).values({ ...values, key: 'web-1', seq: 1 }).returning(),
    );
    assert.deepEqual(by(task), ['external', null, 'external', null]);
    const [run] = await inWorkspace(db, { workspaceId, userId: null, origin: 'executor' }, (tx) =>
      tx.update(tasks).set({ status: 'active' }).where(eq(tasks.id, task.id)).returning(),
    );
    assert.deepEqual(by(run), ['external', null, 'executor', null]);
    const [linked] = await as(ada, (tx) =>
      tx.update(tasks).set({ executorTaskId: 'r', executorCursor: '4' }).where(eq(tasks.id, task.id)).returning(),
    );
    assert.deepEqual(by(linked), by(run));
    // Outside a workspace, as at sign-in: the tracker. And nothing is left over from the transactions before.
    const [group] = await db.insert(groups).values({ workspaceId, name: 'G' }).returning();
    assert.deepEqual(by(group), ['system', null, 'system', null]);
  });

  it('dates a message from when it was written, until someone changes it', async () => {
    const [task] = await as(ada, (tx) => tx.insert(tasks).values({ workspaceId, projectId, title: 'y', key: 'web-2', seq: 2 }).returning());
    const old = new Date('2026-01-02T03:04:05Z');
    const [m] = await as(ada, (tx) =>
      tx
        .insert(taskMessages)
        .values({ workspaceId, taskId: task.id, n: 1, type: 'chat', authorKind: 'external', content: 'a', createdAt: old })
        .returning(),
    );
    assert.deepEqual(m.updatedAt, old);
    const [same] = await as(bruno, (tx) => tx.update(taskMessages).set({ executorMessageId: '7' }).where(eq(taskMessages.id, m.id)).returning());
    assert.deepEqual([same.updatedAt, same.updatedByUserId], [old, ada]);
    const [edited] = await as(bruno, (tx) => tx.update(taskMessages).set({ content: 'b' }).where(eq(taskMessages.id, m.id)).returning());
    assert.ok(edited.updatedAt > old);
    assert.equal(edited.updatedByUserId, bruno);
  });

  it('keeps a change made elsewhere when a service says so', async () => {
    const [c] = await as(ada, (tx) =>
      tx
        .insert(connectors)
        .values({ workspaceId, projectId, type: 'youtrack', name: 'YT', config: { baseUrl: 'https://yt.test', query: '' } })
        .returning(),
    );
    const [read] = await db.update(connectors).set({ syncedAt: new Date(), failures: 1, lastError: 'x' }).where(eq(connectors.id, c.id)).returning();
    assert.deepEqual([read.updatedAt, by(read)], [c.updatedAt, by(c)]);
    const at = new Date(Date.now() + 1000);
    const [touched] = await as(bruno, (tx) => tx.update(connectors).set({ updatedAt: at }).where(eq(connectors.id, c.id)).returning());
    assert.deepEqual([touched.updatedAt, touched.updatedByUserId], [at, bruno]);
  });
});
