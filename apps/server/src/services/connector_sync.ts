/**
 * Reads what connectors point at and keeps their tasks up to date. One way
 * only: nothing is written to the other tracker, and what comes from there
 * never goes to an executor by itself (see sendNewText).
 *
 * A round asks the search for a light list, then reads whole only the
 * issues that changed. Issues already imported are followed by id, since a
 * closed one leaves most searches. No transaction is open during a call:
 * each issue is applied in its own, inside the workspace.
 */
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { CONNECTORS } from '../connectors/index.js';
import { ConnectorError, type ExternalIssue, type ExternalRef } from '../connectors/types.js';
import { inWorkspace, type Db, type Scope, type Tx } from '../db/client.js';
import { connectors, projects, taskMessages, tasks, taskSources } from '../db/schema.js';
import { storedToken, type Connector, type ConnectorRuntime } from './connectors.js';
import { notifyFollowers } from './notify.js';
import { finishTask } from './orchestrator.js';
import { appendMessage, truncate, type Task } from './tasks.js';

export const SYNC_EVERY_MS = 5 * 60_000;
/** The longest wait after failures. */
export const MAX_BACKOFF_MS = 60 * 60_000;
/** Most issues one connector imports from its search. */
export const MAX_ISSUES = 1000;
/** Read whole again after this, whatever the light list says: an edited comment may not show there. */
const FULL_READ_MS = 6 * 60 * 60_000;
/** How often closed and missing issues are looked at, when the search does not find them. */
const SETTLED_CHECK_MS = 24 * 60 * 60_000;
/** Renewed at every issue: a round whose process died is taken over after this. */
const LEASE_MS = 5 * 60_000;
/** Issues that cannot be read before the round gives up. */
const MAX_ISSUE_ERRORS = 5;

type Source = typeof taskSources.$inferSelect;

/** Thrown when the connector was changed, removed or taken over: the round stops without a trace. */
class LeaseLost extends Error {}

/** One round for one connector, unless another is running. `all`: look at every issue, as when a person asks. */
export async function syncConnector(db: Db, rt: ConnectorRuntime, id: string, opts: { all?: boolean } = {}): Promise<void> {
  const now = new Date();
  let lease = new Date(now.getTime() + LEASE_MS);
  const [connector] = await db
    .update(connectors)
    .set({ leasedUntil: lease })
    .where(and(eq(connectors.id, id), or(isNull(connectors.leasedUntil), lt(connectors.leasedUntil, now))))
    .returning();
  if (!connector) return;
  const mine = () => and(eq(connectors.id, id), eq(connectors.leasedUntil, lease));
  const renew = async () => {
    const next = new Date(Math.max(Date.now() + LEASE_MS, lease.getTime() + 1));
    const kept = await db.update(connectors).set({ leasedUntil: next }).where(mine()).returning({ id: connectors.id });
    if (kept.length === 0) throw new LeaseLost();
    lease = next;
  };
  try {
    const warning = await round(db, rt, connector, opts.all ?? false, renew);
    await db
      .update(connectors)
      .set({
        leasedUntil: null,
        syncedAt: new Date(),
        nextSyncAt: new Date(Date.now() + SYNC_EVERY_MS),
        failures: 0,
        lastError: warning,
      })
      .where(mine());
  } catch (err) {
    if (err instanceof LeaseLost) return;
    if (!(err instanceof ConnectorError)) console.error(`Connector ${id}:`, err);
    const wait = Math.min(SYNC_EVERY_MS * 2 ** Math.min(connector.failures, 10), MAX_BACKOFF_MS);
    await db
      .update(connectors)
      .set({
        leasedUntil: null,
        nextSyncAt: new Date(Date.now() + wait),
        failures: connector.failures + 1,
        lastError: err instanceof ConnectorError ? err.message : 'Internal error: see the log of the tracker',
      })
      .where(mine());
  }
}

/** Answers what an administrator should know even though it worked. */
async function round(
  db: Db,
  rt: ConnectorRuntime,
  connector: Connector,
  all: boolean,
  renew: () => Promise<void>,
): Promise<string | null> {
  const scope: Scope = { workspaceId: connector.workspaceId, userId: null, origin: 'external' };
  const [project] = await db.select({ archived: projects.archived }).from(projects).where(eq(projects.id, connector.projectId));
  if (!project || project.archived) throw new ConnectorError('The project is archived');
  const client = CONNECTORS[connector.type].connect(rt.http, connector.config, await storedToken(db, rt, connector));
  const found = await client.search(MAX_ISSUES + 1);
  const tracked = await inWorkspace(db, scope, (tx) =>
    tx
      .select({ source: taskSources, archived: tasks.archived })
      .from(taskSources)
      .innerJoin(tasks, eq(tasks.id, taskSources.taskId))
      .where(eq(taskSources.connectorId, connector.id)),
  );
  const known = new Map(tracked.map((t) => [t.source.externalId, t]));
  const now = Date.now();

  let errors = 0;
  let firstError = '';
  const each = async (what: string, run: () => Promise<void>) => {
    await renew();
    try {
      await run();
    } catch (err) {
      if (err instanceof LeaseLost) throw err;
      if (!(err instanceof ConnectorError)) console.error(`Connector ${connector.id}, issue ${what}:`, err);
      firstError ||= err instanceof ConnectorError ? err.message : `Issue ${what} could not be stored`;
      // One bad issue does not hold the others back; many mean that the other side is in trouble.
      if (++errors >= MAX_ISSUE_ERRORS) throw err;
    }
  };

  const unchanged: string[] = [];
  // Least recently updated first: the newest ones end up on top of the list.
  for (const ref of found.slice(0, MAX_ISSUES).reverse()) {
    const task = known.get(ref.id);
    if (task?.archived) continue;
    if (task && !needsReading(task.source, ref, now)) {
      unchanged.push(task.source.taskId);
      continue;
    }
    await each(task?.source.externalKey ?? ref.id, async () => {
      const issue = await client.read(ref.id);
      if (issue) await inWorkspace(db, scope, (tx) => apply(tx, connector, issue));
    });
  }

  const listed = new Set(found.map((r) => r.id));
  for (const { source, archived } of tracked) {
    if (archived || listed.has(source.externalId)) continue;
    const settled = !!source.closedAt || !!source.missingAt;
    if (settled && !all && now - source.checkedAt.getTime() < SETTLED_CHECK_MS) continue;
    await each(source.externalKey, async () => {
      const ref = await client.look(source.externalId);
      if (ref && !needsReading(source, ref, now)) return void unchanged.push(source.taskId);
      const issue = ref && (await client.read(source.externalId));
      await inWorkspace(db, scope, (tx) => (issue ? apply(tx, connector, issue) : markMissing(tx, connector, source)));
    });
  }

  if (unchanged.length) {
    await inWorkspace(db, scope, (tx) =>
      tx.update(taskSources).set({ checkedAt: new Date() }).where(inArray(taskSources.taskId, unchanged)),
    );
  }
  if (firstError) return firstError;
  return found.length > MAX_ISSUES
    ? `The search finds more than ${MAX_ISSUES} issues: only the first ${MAX_ISSUES} are read. Narrow it down.`
    : null;
}

function needsReading(source: Source, ref: ExternalRef, now: number): boolean {
  return (
    !!source.missingAt ||
    source.externalUpdatedAt?.getTime() !== ref.updatedAt.getTime() ||
    source.commentsCount !== ref.commentsCount ||
    now - source.readAt.getTime() > FULL_READ_MS
  );
}

/** What the source row says of an issue just read. */
function seen(issue: ExternalIssue) {
  const now = new Date();
  return {
    externalKey: issue.key,
    url: issue.url,
    state: issue.state,
    reporter: issue.reporter,
    closedAt: issue.closedAt,
    missingAt: null,
    externalUpdatedAt: issue.updatedAt,
    commentsCount: issue.commentsCount,
    checkedAt: now,
    readAt: now,
  };
}

async function apply(tx: Tx, connector: Connector, issue: ExternalIssue) {
  const [row] = await tx
    .select({ task: tasks, source: taskSources })
    .from(taskSources)
    .innerJoin(tasks, eq(tasks.id, taskSources.taskId))
    .where(and(eq(taskSources.connectorId, connector.id), eq(taskSources.externalId, issue.id)))
    .for('update');
  if (row) await refresh(tx, connector, row.task, row.source, issue);
  else await importIssue(tx, connector, issue);
}

/** A new draft, or a finished task if the issue is closed already. Nobody is told: an import can bring hundreds. */
async function importIssue(tx: Tx, connector: Connector, issue: ExternalIssue) {
  const [project] = await tx
    .update(projects)
    .set({ nextTaskSeq: sql`${projects.nextTaskSeq} + 1` })
    .where(eq(projects.id, connector.projectId))
    .returning();
  const seq = project.nextTaskSeq - 1;
  const [task] = await tx
    .insert(tasks)
    .values({
      workspaceId: connector.workspaceId,
      projectId: project.id,
      key: `${project.slug}-${seq}`,
      seq,
      title: issue.title,
      objective: issue.text,
      status: issue.closedAt ? 'done' : 'draft',
      assigneeAgentId: project.defaultAgentId,
    })
    .returning();
  await tx.insert(taskSources).values({
    taskId: task.id,
    workspaceId: connector.workspaceId,
    connectorId: connector.id,
    type: connector.type,
    connectorName: connector.name,
    externalId: issue.id,
    ...seen(issue),
  });
  for (const c of issue.comments) await addExternalComment(tx, task, c);
  await tell(tx, connector, task, `Imported ${issue.key} from ${connector.name}.`, { event: 'imported', key: issue.key });
}

function addExternalComment(tx: Tx, task: Task, c: ExternalIssue['comments'][number]) {
  return appendMessage(tx, task, {
    type: 'chat',
    authorKind: 'external',
    authorLabel: c.author,
    content: c.text,
    externalMessageId: c.id,
    createdAt: c.createdAt,
  });
}

/** An entry on the timeline about the issue, signed by the connector. */
function tell(tx: Tx, connector: Connector, task: Task, content: string, meta: Record<string, unknown>) {
  return appendMessage(tx, task, { type: 'system', authorKind: 'external', authorLabel: connector.name, content, meta });
}

async function refresh(tx: Tx, connector: Connector, task: Task, source: Source, issue: ExternalIssue) {
  await tx.update(taskSources).set(seen(issue)).where(eq(taskSources.taskId, task.id));

  const after: Partial<Pick<Task, 'title' | 'objective'>> = {};
  if (issue.title !== task.title) after.title = issue.title;
  if (issue.text !== task.objective) after.objective = issue.text;
  const fields = Object.keys(after) as (keyof typeof after)[];
  if (fields.length) {
    await tx.update(tasks).set(after).where(eq(tasks.id, task.id));
    const before = Object.fromEntries(fields.map((f) => [f, task[f]]));
    await tell(tx, connector, task, `Changed in ${connector.name}: ${fields.join(', ')}.`, { event: 'updated', before, after });
  }

  if (source.missingAt) {
    await tell(tx, connector, task, `${issue.key} is found again in ${connector.name}.`, { event: 'external-found' });
  }
  await refreshComments(tx, connector, task, issue);

  if (issue.closedAt && !source.closedAt) {
    await tell(tx, connector, task, `${issue.key} was closed in ${connector.name} (${issue.state}).`, { event: 'external-closed' });
    const executor = await finishTask(tx, { ...task, ...after });
    if (executor) {
      await tell(tx, connector, task, `${executor.name} was asked to finish the task.`, { event: 'finish' });
    }
  } else if (!issue.closedAt && source.closedAt) {
    // Our status is ours: a person decides whether the work starts again.
    await tx.update(taskSources).set({ closeOnCreate: false }).where(eq(taskSources.taskId, task.id));
    const message = await tell(tx, connector, task, `${issue.key} was reopened in ${connector.name} (${issue.state}).`, {
      event: 'external-reopened',
    });
    await notifyFollowers(tx, task, message.id, 'reopened');
  }
}

async function refreshComments(tx: Tx, connector: Connector, task: Task, issue: ExternalIssue) {
  const stored = await tx
    .select()
    .from(taskMessages)
    .where(and(eq(taskMessages.taskId, task.id), isNotNull(taskMessages.externalMessageId)))
    .orderBy(asc(taskMessages.n));
  const byId = new Map(stored.map((m) => [m.externalMessageId!, m]));
  for (const c of issue.comments) {
    const old = byId.get(c.id);
    byId.delete(c.id);
    if (!old) {
      const message = await addExternalComment(tx, task, c);
      await notifyFollowers(tx, task, message.id, 'comment');
    } else if (old.content !== truncate(c.text)) {
      await tx
        .update(taskMessages)
        .set({ content: truncate(c.text), meta: old.meta.removed ? {} : { edited: true } })
        .where(eq(taskMessages.id, old.id));
    }
  }
  // What is left was deleted there, or restricted to some people: its text goes from here too.
  for (const m of byId.values()) {
    if (m.meta.removed) continue;
    await tx
      .update(taskMessages)
      .set({ content: `This comment is no longer available in ${connector.name}.`, meta: { removed: true } })
      .where(eq(taskMessages.id, m.id));
  }
}

/** Deleted there, or no longer visible to the token: the task stays as it is, and says so. */
async function markMissing(tx: Tx, connector: Connector, source: Source) {
  const now = new Date();
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, source.taskId)).for('update');
  if (!task) return;
  await tx
    .update(taskSources)
    .set({ checkedAt: now, missingAt: source.missingAt ?? now })
    .where(eq(taskSources.taskId, task.id));
  if (source.missingAt) return;
  await tell(tx, connector, task, `${source.externalKey} is no longer found in ${connector.name}: deleted, or not visible with this token.`, {
    event: 'external-missing',
  });
}

/** Connectors whose time has come, longest wait first. Runs as the owner role, across workspaces. */
export async function dueConnectors(db: Db, limit: number): Promise<string[]> {
  const now = new Date();
  const rows = await db
    .select({ id: connectors.id })
    .from(connectors)
    .innerJoin(projects, eq(projects.id, connectors.projectId))
    .where(
      and(
        lte(connectors.nextSyncAt, now),
        or(isNull(connectors.leasedUntil), lt(connectors.leasedUntil, now)),
        eq(projects.archived, false),
      ),
    )
    .orderBy(asc(connectors.nextSyncAt))
    .limit(limit);
  return rows.map((r) => r.id);
}

/** Connectors read at the same time by one process. */
const PARALLEL = 4;

/** Looks for due connectors now and then, until stopped. */
export function startConnectorSync(db: Db, rt: ConnectorRuntime, everyMs = 30_000): () => void {
  const running = new Set<string>();
  const tick = async () => {
    try {
      for (const id of await dueConnectors(db, PARALLEL - running.size)) {
        running.add(id);
        void syncConnector(db, rt, id)
          .catch((err) => console.error(`Connector ${id}:`, err))
          .finally(() => running.delete(id));
      }
    } catch (err) {
      console.error('Connectors:', err);
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  return () => clearInterval(timer);
}
