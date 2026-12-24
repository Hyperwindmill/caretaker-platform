import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { inWorkspace, type Db } from './client.js';
import { boardAccess, boardProjects, boards, connectors, connectorSecrets, executors, groupMembers, groups, inboxItems, members, milestones, projectAccess, projectExecutors, projects, savedSearchAccess, savedSearches, sessions, taskLinks, taskMessages, tasks, taskSources, users, workspaces } from './schema.js';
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
      { workspaceId: wsA, userId: ua.id, role: 'admin' },
      { workspaceId: wsB, userId: ub.id, role: 'admin' },
    ]);
    await db.insert(projects).values([
      { workspaceId: wsA, slug: 'alpha', name: 'Alpha' },
      { workspaceId: wsB, slug: 'beta', name: 'Beta' },
    ]);
  });
  after(() => close());

  it('shows only the current workspace, even without a filter', async () => {
    const seen = await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(projects));
    assert.deepEqual(seen.map((p) => p.slug), ['alpha']);
    const ws = await inWorkspace(db, { workspaceId: wsB, userId: null }, (tx) => tx.select().from(workspaces));
    assert.deepEqual(ws.map((w) => w.slug), ['b']);
  });

  it('shows only the people of the current workspace', async () => {
    const people = await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(users));
    assert.deepEqual(people.map((u) => u.name), ['Alice']);
  });

  it('refuses writes into another workspace', async () => {
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(projects).values({ workspaceId: wsB, slug: 'sneaky', name: 'x' })),
      pgError(/row-level security/),
    );
  });

  it('cannot touch rows of another workspace', async () => {
    await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.update(projects).set({ name: 'Hacked' }));
    await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.delete(projects).where(sql`true`));
    const [beta] = await db.select().from(projects).where(sql`slug = 'beta'`);
    assert.equal(beta.name, 'Beta');
  });

  it('never sees sessions, and cannot write people', async () => {
    await assert.rejects(inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(sessions)), pgError(/permission denied/));
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(users).values({ oidcIssuer: 'i', oidcSubject: 'x', name: 'X' })),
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
    assert.equal((await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(projectExecutors))).length, 0);
    assert.equal((await inWorkspace(db, { workspaceId: wsB, userId: null }, (tx) => tx.select().from(projectExecutors))).length, 1);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) =>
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
    assert.equal((await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(taskLinks))).length, 0);
    assert.equal((await inWorkspace(db, { workspaceId: wsB, userId: null }, (tx) => tx.select().from(taskLinks))).length, 1);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) =>
        tx.insert(taskLinks).values({ workspaceId: wsB, taskId: one.id, linkedTaskId: three.id, type: 'relates_to' }),
      ),
      pgError(/row-level security/),
    );
  });

  it('keeps milestones inside their workspace', async () => {
    const [beta] = await db.select().from(projects).where(sql`slug = 'beta'`);
    const milestone = (name: string) => ({ workspaceId: wsB, projectId: beta.id, name, dueDate: '2027-01-31' });
    await db.insert(milestones).values(milestone('Launch'));
    assert.equal((await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(milestones))).length, 0);
    assert.equal((await inWorkspace(db, { workspaceId: wsB, userId: null }, (tx) => tx.select().from(milestones))).length, 1);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(milestones).values(milestone('Sneaky'))),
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
    assert.equal((await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(inboxItems))).length, 0);
    assert.equal((await inWorkspace(db, { workspaceId: wsB, userId: null }, (tx) => tx.select().from(inboxItems))).length, 1);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(inboxItems).values(item(messages[1].id))),
      pgError(/row-level security/),
    );
  });

  it('hides a private project and what it holds, whoever forgets to filter', async () => {
    const [zed] = await db.insert(users).values({ oidcIssuer: 'i', oidcSubject: 'z', name: 'Zed' }).returning();
    await db.insert(members).values({ workspaceId: wsB, userId: zed.id });
    const [hidden] = await db.insert(projects).values({ workspaceId: wsB, slug: 'hidden', name: 'Hidden', visibility: 'private' }).returning();
    const [task] = await db.insert(tasks).values({ workspaceId: wsB, projectId: hidden.id, key: 'hidden-1', seq: 1, title: 'x' }).returning();
    await db.insert(taskMessages).values({ workspaceId: wsB, taskId: task.id, n: 1, type: 'chat', authorKind: 'user', content: 'x' });
    await db.insert(milestones).values({ workspaceId: wsB, projectId: hidden.id, name: 'Beta', dueDate: '2027-01-31' });
    const seen = (userId: string | null) =>
      inWorkspace(db, { workspaceId: wsB, userId }, async (tx) => [
        (await tx.select().from(projects)).filter((p) => p.id === hidden.id).length,
        (await tx.select().from(tasks)).filter((t) => t.id === task.id).length,
        (await tx.select().from(taskMessages)).filter((m) => m.taskId === task.id).length,
        (await tx.select().from(milestones)).filter((m) => m.projectId === hidden.id).length,
      ]);
    assert.deepEqual(await seen(zed.id), [0, 0, 0, 0]);
    assert.deepEqual(await seen(null), [1, 1, 1, 1], 'the tracker itself');
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsB, userId: zed.id }, (tx) =>
        tx.insert(tasks).values({ workspaceId: wsB, projectId: hidden.id, key: 'hidden-2', seq: 2, title: 'x' }),
      ),
      pgError(/row-level security/),
    );
    await db.insert(projectAccess).values({ workspaceId: wsB, projectId: hidden.id, userId: zed.id });
    assert.deepEqual(await seen(zed.id), [1, 1, 1, 1]);
    // Without a person set, a private project stays hidden.
    const unset = await db.transaction(async (tx) => {
      await tx.execute(sql`set local role caretaker_app`);
      await tx.execute(sql`select set_config('app.workspace_id', ${wsB}, true)`);
      return tx.select().from(projects);
    });
    assert.deepEqual(unset.map((p) => p.slug), ['beta']);
  });

  it('keeps groups and access inside their workspace', async () => {
    const [group] = await db.insert(groups).values({ workspaceId: wsB, name: 'Design' }).returning();
    const [bruno] = await db.select().from(users).where(sql`name = 'Bruno'`);
    const [beta] = await db.select().from(projects).where(sql`slug = 'beta'`);
    await db.insert(groupMembers).values({ workspaceId: wsB, groupId: group.id, userId: bruno.id });
    await db.insert(projectAccess).values({ workspaceId: wsB, projectId: beta.id, groupId: group.id });
    const rows = await inWorkspace(db, { workspaceId: wsA, userId: null }, async (tx) => [
      ...(await tx.select().from(groups)),
      ...(await tx.select().from(groupMembers)),
      ...(await tx.select().from(projectAccess)),
    ]);
    assert.equal(rows.length, 0);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(groups).values({ workspaceId: wsB, name: 'x' })),
      pgError(/row-level security/),
    );
  });

  it('lets only administrators change groups, and managers who is in theirs', async () => {
    const [group, other] = await db.insert(groups).values([{ workspaceId: wsB, name: 'G1' }, { workspaceId: wsB, name: 'G2' }]).returning();
    const [mara, nico] = await db
      .insert(users)
      .values(['Mara', 'Nico'].map((name) => ({ oidcIssuer: 'i', oidcSubject: name, name })))
      .returning();
    await db.insert(members).values([mara!, nico!].map((u) => ({ workspaceId: wsB, userId: u.id })));
    await db.insert(groupMembers).values({ workspaceId: wsB, groupId: group!.id, userId: mara!.id, role: 'manager' });
    const as = <T>(userId: string, fn: (tx: Db) => Promise<T>) => inWorkspace(db, { workspaceId: wsB, userId }, fn);
    const join = (groupId: string, userId: string) => (tx: Db) => tx.insert(groupMembers).values({ workspaceId: wsB, groupId, userId });

    await assert.rejects(as(nico!.id, join(group!.id, nico!.id)), pgError(/row-level security/));
    await assert.rejects(as(mara!.id, join(other!.id, mara!.id)), pgError(/row-level security/));
    await as(mara!.id, join(group!.id, nico!.id));
    const promoted = await as(nico!.id, (tx) => tx.update(groupMembers).set({ role: 'manager' }).returning());
    assert.equal(promoted.length, 0);
    assert.equal((await as(nico!.id, (tx) => tx.select().from(groupMembers).where(sql`group_id = ${group!.id}`))).length, 2, 'everyone reads');
    await assert.rejects(as(mara!.id, (tx) => tx.insert(groups).values({ workspaceId: wsB, name: 'x' })), pgError(/row-level security/));
    assert.equal((await as(mara!.id, (tx) => tx.delete(groups).returning())).length, 0);
    assert.equal((await as(mara!.id, (tx) => tx.delete(groupMembers).where(sql`user_id = ${nico!.id}`).returning())).length, 1);
  });

  it('shows connectors and external tasks with their project, and never a token', async () => {
    const [zed] = await db.insert(users).values({ oidcIssuer: 'i', oidcSubject: 'zoe', name: 'Zoe' }).returning();
    await db.insert(members).values({ workspaceId: wsB, userId: zed.id });
    const [vault] = await db.insert(projects).values({ workspaceId: wsB, slug: 'vault', name: 'Vault', visibility: 'private' }).returning();
    const [task] = await db.insert(tasks).values({ workspaceId: wsB, projectId: vault.id, key: 'vault-1', seq: 1, title: 'x' }).returning();
    const connector = { workspaceId: wsB, projectId: vault.id, type: 'youtrack' as const, name: 'YT', config: { baseUrl: 'https://x', query: 'q' } };
    const [c] = await db.insert(connectors).values(connector).returning();
    await db.insert(connectorSecrets).values({ workspaceId: wsB, connectorId: c.id, secret: 'sealed' });
    const source = { type: 'youtrack' as const, connectorName: 'YT', externalId: '2-1', externalKey: 'P-1', url: 'https://x', state: 'Open' };
    await db.insert(taskSources).values({ workspaceId: wsB, taskId: task.id, connectorId: c.id, ...source });
    const seen = (workspaceId: string, userId: string | null) =>
      inWorkspace(db, { workspaceId, userId }, async (tx) => [
        (await tx.select().from(connectors)).length,
        (await tx.select({ id: connectorSecrets.connectorId }).from(connectorSecrets)).length,
        (await tx.select().from(taskSources)).length,
      ]);
    assert.deepEqual(await seen(wsB, null), [1, 1, 1]);
    assert.deepEqual(await seen(wsB, zed.id), [0, 0, 0]);
    assert.deepEqual(await seen(wsA, null), [0, 0, 0]);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsB, userId: null }, (tx) => tx.select().from(connectorSecrets)),
      pgError(/permission denied/),
    );
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(connectors).values(connector)),
      pgError(/row-level security/),
    );
  });

  it('hides a private board, and the private projects on a shared one', async () => {
    const [zed] = await db.select().from(users).where(sql`name = 'Zed'`);
    const [secret] = await db.insert(projects).values({ workspaceId: wsB, slug: 'secret', name: 'Secret', visibility: 'private' }).returning();
    const [board] = await db.insert(boards).values({ workspaceId: wsB, name: 'Board', columns: [], allProjects: false }).returning();
    await db.insert(boardProjects).values({ workspaceId: wsB, boardId: board.id, projectId: secret.id });
    const seen = (workspaceId: string, userId: string | null) =>
      inWorkspace(db, { workspaceId, userId }, async (tx) => [
        (await tx.select().from(boards)).length,
        (await tx.select().from(boardProjects)).length,
        (await tx.select().from(boardAccess)).length,
      ]);
    assert.deepEqual(await seen(wsB, zed.id), [0, 0, 0]);
    await db.insert(boardAccess).values({ workspaceId: wsB, boardId: board.id, userId: zed.id });
    assert.deepEqual(await seen(wsB, zed.id), [1, 0, 1]);
    assert.deepEqual(await seen(wsB, null), [1, 1, 1]);
    assert.deepEqual(await seen(wsA, null), [0, 0, 0]);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(boards).values({ workspaceId: wsB, name: 'x', columns: [] })),
      pgError(/row-level security/),
    );
  });

  it('hides a private saved search', async () => {
    const [zed] = await db.select().from(users).where(sql`name = 'Zed'`);
    const [search] = await db.insert(savedSearches).values({ workspaceId: wsB, name: 'Mine', query: 'x' }).returning();
    const seen = (workspaceId: string, userId: string | null) =>
      inWorkspace(db, { workspaceId, userId }, async (tx) => (await tx.select().from(savedSearches)).length);
    assert.equal(await seen(wsB, zed.id), 0);
    await db.insert(savedSearchAccess).values({ workspaceId: wsB, searchId: search.id, userId: zed.id });
    assert.equal(await seen(wsB, zed.id), 1);
    assert.equal(await seen(wsA, null), 0);
    assert.equal((await inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.select().from(savedSearchAccess))).length, 0);
    await assert.rejects(
      inWorkspace(db, { workspaceId: wsA, userId: null }, (tx) => tx.insert(savedSearches).values({ workspaceId: wsB, name: 'x', query: 'x' })),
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
