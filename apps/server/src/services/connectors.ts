import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { SecretBox } from '../auth/secret_box.js';
import { CONNECTORS } from '../connectors/index.js';
import { ConnectorError, type ConnectorType, type Http, type SearchPreview } from '../connectors/types.js';
import { inWorkspace, type Db } from '../db/client.js';
import { connectors, connectorSecrets, connectorType, projects, taskSources } from '../db/schema.js';
import { requireAdmin } from './access.js';
import { audit } from './audit.js';
import type { Principal } from './auth.js';
import { badRequest, conflict, notFound } from './errors.js';
import { getProject, type Actor } from './projects.js';

/**
 * Connectors as administrators configure them (connector_sync.ts reads what
 * they point at). The functions that call the other side take the database
 * handle, not a transaction: none stays open while the network answers.
 */
export type Connector = typeof connectors.$inferSelect;
export const CONNECTOR_TYPES = connectorType.enumValues;

/** What reading another tracker takes. */
export interface ConnectorRuntime {
  /** Null when SECRETS_KEY is not set: then connectors are off. */
  box: SecretBox | null;
  http: Http;
}

/** What people see of a connector: enough to tell and filter its tasks. */
export interface ConnectorRef {
  id: string;
  type: ConnectorType;
  name: string;
  projectSlug: string;
  projectName: string;
}

/** What administrators see too. The token is never given back. */
export interface ConnectorView extends ConnectorRef {
  baseUrl: string;
  query: string;
  tasks: number;
  syncedAt: Date | null;
  syncing: boolean;
  lastError: string | null;
  createdAt: Date;
}

export interface ConnectorInput {
  type: ConnectorType;
  name: string;
  projectSlug: string;
  baseUrl: string;
  query: string;
  token: string;
}
export type ConnectorPatch = Partial<Omit<ConnectorInput, 'type' | 'projectSlug'>>;

/** Whose secret it is: ciphertext moved to another connector does not open. */
export const secretContext = (c: { workspaceId: string; id: string }) => `${c.workspaceId}:${c.id}`;

export function requireBox(rt: ConnectorRuntime): SecretBox {
  if (!rt.box) throw conflict('Connectors are off: whoever runs this tracker turns them on by setting SECRETS_KEY');
  return rt.box;
}

/** Errors of the other side, and of what was typed, as the person who set the connector up reads them. */
async function told<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConnectorError) throw badRequest(err.message);
    throw err;
  }
}

function cleanName(name: string): string {
  const text = name.trim();
  if (!text) throw badRequest('name is required');
  if (text.length > 60) throw badRequest('name can be at most 60 characters');
  return text;
}

function cleanQuery(query: string): string {
  if (!query.trim()) throw badRequest('Write a search: without one every issue would be imported');
  return query.trim();
}

function cleanToken(token: string): string {
  if (!/^[\x21-\x7e]+$/.test(token.trim())) throw badRequest('The token is missing or holds characters a token cannot have');
  return token.trim();
}

const refColumns = {
  id: connectors.id,
  type: connectors.type,
  name: connectors.name,
  projectSlug: projects.slug,
  projectName: projects.name,
};

export async function listConnectors(db: Db, principal: Principal): Promise<(ConnectorRef | ConnectorView)[]> {
  if (principal.role === 'admin') return views(db, principal.workspaceId);
  return db
    .select(refColumns)
    .from(connectors)
    .innerJoin(projects, eq(projects.id, connectors.projectId))
    .where(eq(connectors.workspaceId, principal.workspaceId))
    .orderBy(asc(connectors.name));
}

async function views(db: Db, workspaceId: string, id?: string): Promise<ConnectorView[]> {
  const rows = await db
    .select({
      ...refColumns,
      config: connectors.config,
      tasks: sql<number>`(select count(*)::int from ${taskSources} where ${taskSources.connectorId} = ${connectors.id})`,
      syncedAt: connectors.syncedAt,
      leasedUntil: connectors.leasedUntil,
      lastError: connectors.lastError,
      createdAt: connectors.createdAt,
    })
    .from(connectors)
    .innerJoin(projects, eq(projects.id, connectors.projectId))
    .where(and(eq(connectors.workspaceId, workspaceId), id ? eq(connectors.id, id) : undefined))
    .orderBy(asc(connectors.name));
  return rows.map(({ config, leasedUntil, ...r }) => ({
    ...r,
    ...config,
    syncing: !!leasedUntil && leasedUntil.getTime() > Date.now(),
  }));
}

export async function getConnector(db: Db, actor: Actor, id: string): Promise<ConnectorView> {
  requireAdmin(actor);
  const [view] = await views(db, actor.principal.workspaceId, id);
  if (!view) throw notFound('Connector');
  return view;
}

export async function createConnector(db: Db, rt: ConnectorRuntime, actor: Actor, input: ConnectorInput): Promise<ConnectorView> {
  requireAdmin(actor);
  const box = requireBox(rt);
  const { workspaceId } = actor.principal;
  const name = cleanName(input.name);
  const config = {
    baseUrl: await told(() => CONNECTORS[input.type].normalizeUrl(input.baseUrl)),
    query: cleanQuery(input.query),
  };
  const token = cleanToken(input.token);
  return inWorkspace(db, actor.principal, async (tx) => {
    const project = await getProject(tx, workspaceId, input.projectSlug);
    if (project.archived) throw badRequest(`Project ${project.slug} is archived`);
    const [row] = await tx.insert(connectors).values({ workspaceId, projectId: project.id, type: input.type, name, config }).returning();
    await tx.insert(connectorSecrets).values({ connectorId: row.id, workspaceId, secret: box.seal(token, secretContext(row)) });
    await audit(tx, actor, 'connector.create', { type: 'connector', id: row.id }, null, {
      type: row.type,
      name,
      project: project.slug,
      ...config,
    });
    return getConnector(tx, actor, row.id);
  });
}

export async function updateConnector(
  db: Db,
  rt: ConnectorRuntime,
  actor: Actor,
  id: string,
  patch: ConnectorPatch,
): Promise<ConnectorView> {
  requireAdmin(actor);
  const box = requireBox(rt);
  const before = await inWorkspace(db, actor.principal, (tx) => getConnector(tx, actor, id));
  const kind = CONNECTORS[before.type];
  const name = patch.name === undefined ? before.name : cleanName(patch.name);
  const config = {
    baseUrl: patch.baseUrl === undefined ? before.baseUrl : await told(() => kind.normalizeUrl(patch.baseUrl!)),
    query: patch.query === undefined ? before.query : cleanQuery(patch.query),
  };
  const token = patch.token ? cleanToken(patch.token) : null;
  if (config.baseUrl !== before.baseUrl) {
    // The stored token goes only where it was given for.
    if (!token) throw badRequest('Write the token again: the address changed');
    await sameTracker(db, rt, actor, id, before, config, token);
  }
  return inWorkspace(db, actor.principal, async (tx) => {
    const [row] = await tx
      .update(connectors)
      // Without its lease a reading in progress stops, and a new one starts from what was saved.
      .set({ name, config, leasedUntil: null, nextSyncAt: new Date(), failures: 0, ...(token ? { updatedAt: new Date() } : {}) })
      .where(eq(connectors.id, id))
      .returning();
    if (!row) throw notFound('Connector');
    if (token) {
      const secret = box.seal(token, secretContext(row));
      await tx.update(connectorSecrets).set({ secret }).where(eq(connectorSecrets.connectorId, id));
    }
    const was = { name: before.name, baseUrl: before.baseUrl, query: before.query };
    const now = { name, ...config, ...(token ? { token: 'replaced' } : {}) };
    if (JSON.stringify(was) !== JSON.stringify(now)) {
      await audit(tx, actor, 'connector.update', { type: 'connector', id }, was, now);
    }
    return getConnector(tx, actor, id);
  });
}

/**
 * The ids of issues mean something in one tracker only. When a connector
 * that has tasks moves to a new address, that must be the same tracker, or
 * its tasks would take the text of other issues.
 */
async function sameTracker(
  db: Db,
  rt: ConnectorRuntime,
  actor: Actor,
  id: string,
  { type }: ConnectorView,
  config: { baseUrl: string; query: string },
  token: string,
) {
  const known = await inWorkspace(db, actor.principal, (tx) =>
    tx
      .select({ id: taskSources.externalId, key: taskSources.externalKey })
      .from(taskSources)
      .where(and(eq(taskSources.connectorId, id), isNull(taskSources.missingAt)))
      .orderBy(desc(taskSources.externalUpdatedAt))
      .limit(3),
  );
  if (known.length === 0) return;
  const client = CONNECTORS[type].connect(rt.http, config, token);
  for (const k of known) if ((await told(() => client.read(k.id)))?.key === k.key) return;
  throw conflict('The issues already imported are not at this address: add another connector for it');
}

/** Its tasks stay, with the link to the original, and become ours to edit. */
export async function deleteConnector(db: Db, actor: Actor, id: string): Promise<void> {
  requireAdmin(actor);
  const before = await getConnector(db, actor, id);
  await db.update(taskSources).set({ connectorName: before.name }).where(eq(taskSources.connectorId, id));
  await db.delete(connectors).where(eq(connectors.id, id));
  await audit(db, actor, 'connector.delete', { type: 'connector', id }, {
    type: before.type,
    name: before.name,
    project: before.projectSlug,
    baseUrl: before.baseUrl,
    query: before.query,
  });
}

/** Tries a search before or after saving. Without a token it uses the stored one, at its own address only. */
export async function previewConnector(
  db: Db,
  rt: ConnectorRuntime,
  actor: Actor,
  input: { type: ConnectorType; baseUrl: string; query: string; token?: string; connectorId?: string },
): Promise<SearchPreview> {
  requireAdmin(actor);
  requireBox(rt);
  const kind = CONNECTORS[input.type];
  const config = { baseUrl: await told(() => kind.normalizeUrl(input.baseUrl)), query: cleanQuery(input.query) };
  let token = input.token?.trim() ? cleanToken(input.token) : null;
  if (!token && input.connectorId) {
    const id = input.connectorId;
    const saved = await inWorkspace(db, actor.principal, (tx) => getConnector(tx, actor, id));
    if (saved.baseUrl !== config.baseUrl) throw badRequest('Write the token again: the address changed');
    token = await told(() => storedToken(db, rt, { id, workspaceId: actor.principal.workspaceId }));
  }
  if (!token) throw badRequest('Write the token');
  const client = kind.connect(rt.http, config, token);
  return told(() => client.preview());
}

/** Reads a connector's token, as the owner role: the one that serves people cannot. */
export async function storedToken(db: Db, rt: ConnectorRuntime, c: { id: string; workspaceId: string }): Promise<string> {
  const [row] = await db
    .select({ secret: connectorSecrets.secret })
    .from(connectorSecrets)
    .where(and(eq(connectorSecrets.connectorId, c.id), eq(connectorSecrets.workspaceId, c.workspaceId)));
  const token = row && rt.box?.open(row.secret, secretContext(c));
  if (!token) throw new ConnectorError('The stored token cannot be read any more: write it again');
  return token;
}

/** At startup: what was encrypted with SECRETS_KEY_PREVIOUS moves to SECRETS_KEY. Answers how many still cannot be read. */
export async function reencryptSecrets(db: Db, box: SecretBox): Promise<{ moved: number; unreadable: number }> {
  const count = { moved: 0, unreadable: 0 };
  for (const row of await db.select().from(connectorSecrets)) {
    const context = secretContext({ id: row.connectorId, workspaceId: row.workspaceId });
    const token = box.open(row.secret, context);
    if (token === null) count.unreadable++;
    else if (!box.isCurrent(row.secret)) {
      // Only if nobody wrote another one meanwhile.
      await db
        .update(connectorSecrets)
        .set({ secret: box.seal(token, context) })
        .where(and(eq(connectorSecrets.connectorId, row.connectorId), eq(connectorSecrets.secret, row.secret)));
      count.moved++;
    }
  }
  return count;
}
