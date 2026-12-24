import { drizzle as drizzlePg } from 'drizzle-orm/postgres-js';
import { migrate as migratePg } from 'drizzle-orm/postgres-js/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';

/**
 * The database handle the whole server uses. Typed on the common Postgres
 * base so tests can pass a PGlite-backed instance with the same schema.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../drizzle',
);

export async function connectPostgres(url: string): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = postgres(url, { max: 10, onnotice: () => {} });
  const db = drizzlePg(client, { schema });
  await migratePg(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db: db as unknown as Db, close: () => client.end() };
}

/** The handle inside a transaction. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Who a transaction works for: a person, or with `userId` null the tracker itself (an executor's poll). */
export interface Scope {
  workspaceId: string;
  userId: string | null;
  /** Without a person, where the changes come from: an executor, another tracker, or (default) the tracker. */
  origin?: 'executor' | 'external';
}

/**
 * Runs `fn` in a transaction confined by Postgres row-level security to one
 * workspace, and to what the person sees in it (drizzle/0001 and 0012): the
 * transaction switches to the caretaker_app role and sets app.workspace_id
 * and app.user_id, so even a query without a filter sees and writes only
 * that workspace, without the private projects the person has no access to.
 * The same settings sign what it writes (drizzle/0028).
 * Every request made on behalf of a person goes through here.
 */
export async function inWorkspace<T>(db: Db, scope: Scope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role caretaker_app`);
    await tx.execute(
      sql`select set_config('app.workspace_id', ${scope.workspaceId}, true), set_config('app.user_id', ${scope.userId ?? 'tracker'}, true), set_config('app.origin', ${scope.origin ?? ''}, true)`,
    );
    return fn(tx);
  });
}
