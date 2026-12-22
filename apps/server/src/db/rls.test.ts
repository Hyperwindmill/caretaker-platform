import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { inWorkspace, type Db } from './client.js';
import { executors, inboxItems, members, projectExecutors, projects, sessions, taskMessages, taskLinks, tasks, users, workspaces } from './schema.js';
import { createTestDb } from '../test/db.js';

/** Drizzle wraps the driver error: match on the Postgres message underneath. */
const pgError = (re: RegExp) => (err: any) => re.test(`${err?.message} ${err?.cause?.message ?? ''}`);

describe('row-level security', () => {
  let db: Db;
  let close: () => Promise<void>;
  let wsA: string;
  let wsB: string;

  before(async () => {
    ({ db, close } = await createTestDb());
    [{ id: wsA }] = await db.insert(workspaces).values({ name: 'A', slug: 'a' }).returning();
    [{ id: wsB }] = await db.insert(workspaces).values({ name: 'B', slug: 'b' }).returning();
    const [ua] = await db.insert(users).values({ oidcIssuer: 'i', oidcSubject: 'a', name: 'Alice' }).returning();
    const [ub] = await db.insert(users).values({ oidcIssuer: 'i', oidcSubject: 'b', name: 'Bruno' }).returning();
    await db.insert(members).values([
      { workspaceId: wsA, userId: ua.id, role: 'owner' },
      { workspaceId: wsB, userId: ub.id, role: 'owner' },
    ]);
    await db.insert(projects).values([
      { workspaceId: wsA, slug: 'alpha', name: 'Alpha' },
      { workspaceId: wsB, slug: 'beta', name: 'Beta' },
    ]);
  });
  after(() => close());

  it('shows only the current workspace, even without a filter', async () => {
    const seen = await inWorkspace(db, wsA, (tx) => tx.select().from(projects));
    assert.deepEqual(seen.map((p) => p.slug), ['alpha']);
    const ws = await inWorkspace(db, wsB, (tx) => tx.select().from(workspaces));
    assert.deepEqual(ws.map((w) => w.slug), ['b']);
  });

  it('shows only the people of the current workspace', async () => {
    const people = await inWorkspace(db, wsA, (tx) => tx.select().from(users));
    assert.deepEqual(people.map((u) => u.name), ['Alice']);
  });

  it('refuses writes into another workspace', async () => {
    await assert.rejects(
      inWorkspace(db, wsA, (tx) => tx.insert(projects).values({ workspaceId: wsB, slug: 'sneaky', name: 'x' })),
      pgError(/row-level security/),
    );
  });

  it('cannot touch rows of another workspace', async () => {
    await inWorkspace(db, wsA, (tx) => tx.update(projects).set({ name: 'Hacked' }));
    await inWorkspace(db, wsA, (tx) => tx.delete(projects).where(sql`true`));
    const [beta] = await db.select().from(projects).where(sql`slug = 'beta'`);
    assert.equal(beta.name, 'Beta');
  });

  it('never sees sessions, and cannot write people', async () => {
    await assert.rejects(inWorkspace(db, wsA, (tx) => tx.select().from(sessions)), pgError(/permission denied/));
    await assert.rejects(
      inWorkspace(db, wsA, (tx) => tx.insert(users).values({ oidcIssuer: 'i', oidcSubject: 'x', name: 'X' })),
      pgError(/permission denied/),
    );
  });

  it('keeps project executor links inside their workspace', async () => {
    const [beta] = await db.select().from(projects).where(sql`slug = 'beta'`);
    const [ex, ex2] = await db
      .insert(executors)
      .values([
        { workspaceId: wsB, name: 'B box', tokenHash: 'rls-test-1', prefix: 'cte_' },
        { workspaceId: wsB, name: 'B box 2', tokenHash: 'rls-test-2', prefix: 'cte_' },
      ])
      .returning();
    await db.insert(projectExecutors).values({ workspaceId: wsB, projectId: beta.id, executorId: ex.id, executorProjectId: 'b' });
    assert.equal((await inWorkspace(db, wsA, (tx) => tx.select().from(projectExecutors))).length, 0);
    assert.equal((await inWorkspace(db, wsB, (tx) => tx.select().from(projectExecutors))).length, 1);
    await assert.rejects(
      inWorkspace(db, wsA, (tx) =>
        tx.insert(projectExecutors).values({ workspaceId: wsB, projectId: beta.id, executorId: ex2.id, executorProjectId: 'x' }),
      ),
      pgError(/row-level security/),
    );
  });

  it('keeps task links inside their workspace', async () => {
    const [beta] = await db.select().from(projects).where(sql`slug = 'beta'`);
    const [one, two, three] = await db
      .insert(tasks)
      .values([1, 2, 3].map((seq) => ({ workspaceId: wsB, projectId: beta.id, key: `beta-${seq}`, seq, title: 'x' })))
      .returning();
    await db.insert(taskLinks).values({ workspaceId: wsB, taskId: one.id, linkedTaskId: two.id, type: 'depends_on' });
    assert.equal((await inWorkspace(db, wsA, (tx) => tx.select().from(taskLinks))).length, 0);
    assert.equal((await inWorkspace(db, wsB, (tx) => tx.select().from(taskLinks))).length, 1);
    await assert.rejects(
      inWorkspace(db, wsA, (tx) =>
        tx.insert(taskLinks).values({ workspaceId: wsB, taskId: one.id, linkedTaskId: three.id, type: 'relates_to' }),
      ),
      pgError(/row-level security/),
    );
  });

  it('keeps inboxes inside their workspace', async () => {
    const [beta] = await db.select().from(projects).where(sql`slug = 'beta'`);
    const [bruno] = await db.select().from(users).where(sql`name = 'Bruno'`);
    const [task] = await db.insert(tasks).values({ workspaceId: wsB, projectId: beta.id, key: 'beta-90', seq: 90, title: 'x' }).returning();
    const messages = await db
      .insert(taskMessages)
      .values([1, 2].map((n) => ({ workspaceId: wsB, taskId: task.id, n, type: 'chat' as const, authorKind: 'user' as const, content: 'x' })))
      .returning();
    const item = (messageId: string) => ({ workspaceId: wsB, userId: bruno.id, taskId: task.id, messageId, kind: 'mention' as const });
    await db.insert(inboxItems).values(item(messages[0].id));
    assert.equal((await inWorkspace(db, wsA, (tx) => tx.select().from(inboxItems))).length, 0);
    assert.equal((await inWorkspace(db, wsB, (tx) => tx.select().from(inboxItems))).length, 1);
    await assert.rejects(
      inWorkspace(db, wsA, (tx) => tx.insert(inboxItems).values(item(messages[1].id))),
      pgError(/row-level security/),
    );
  });

  it('sees nothing when no workspace is set', async () => {
    const rows = await db.transaction(async (tx) => {
      await tx.execute(sql`set local role caretaker_app`);
      return tx.select().from(tasks);
    });
    assert.equal(rows.length, 0);
    const none = await db.transaction(async (tx) => {
      await tx.execute(sql`set local role caretaker_app`);
      return tx.select().from(projects);
    });
    assert.equal(none.length, 0);
  });
});
