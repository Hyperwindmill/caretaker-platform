import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { apiTokens, auditLog, members, users } from '../db/schema.js';
import { newSecret, sha256 } from '../auth/crypto.js';
import type { Principal } from './auth.js';
import type { Actor } from './projects.js';
import { badRequest, notFound } from './errors.js';

/**
 * Personal tokens let a program act as the person who made one: today the
 * MCP server. A token carries the person's own access, no more.
 */
export type ApiToken = typeof apiTokens.$inferSelect;
export type ApiTokenView = Omit<ApiToken, 'tokenHash'>;

const view = ({ tokenHash: _omit, ...rest }: ApiToken): ApiTokenView => rest;

export async function listPersonalTokens(db: Db, principal: Principal): Promise<ApiTokenView[]> {
  const rows = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.workspaceId, principal.workspaceId), eq(apiTokens.userId, principal.userId)))
    .orderBy(asc(apiTokens.createdAt));
  return rows.map(view);
}

/**
 * Creates a token for the signed-in person. The clear token is returned once
 * and never stored. Only the web interface calls this: no token mints a token.
 */
export async function createPersonalToken(
  db: Db,
  actor: Actor,
  name: string,
): Promise<{ token: ApiTokenView; secret: string }> {
  if (!name.trim()) throw badRequest('name is required');
  const secret = newSecret('ctp_');
  const { workspaceId, userId } = actor.principal;
  const [row] = await db
    .insert(apiTokens)
    .values({ workspaceId, userId, name: name.trim(), tokenHash: sha256(secret), prefix: secret.slice(0, 10) })
    .returning();
  await db.insert(auditLog).values({
    workspaceId,
    actorKind: 'user',
    actorUserId: userId,
    client: actor.client,
    action: 'token.create',
    targetType: 'api_token',
    targetId: row.id,
    after: { name: row.name },
  });
  return { token: view(row), secret };
}

/** A person revokes only their own tokens. */
export async function revokePersonalToken(db: Db, actor: Actor, id: string): Promise<ApiTokenView> {
  const { workspaceId, userId } = actor.principal;
  const [row] = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiTokens.id, id),
        eq(apiTokens.workspaceId, workspaceId),
        eq(apiTokens.userId, userId),
        isNull(apiTokens.revokedAt),
      ),
    )
    .returning();
  if (!row) throw notFound('Token');
  await db.insert(auditLog).values({
    workspaceId,
    actorKind: 'user',
    actorUserId: userId,
    client: actor.client,
    action: 'token.revoke',
    targetType: 'api_token',
    targetId: id,
  });
  return view(row);
}

/**
 * The person behind a `Bearer ctp_…` header, with the token's name for the
 * audit trail. Runs as the owner role, like the session lookup: the
 * workspace is not known yet. A revoked token, or one whose owner left the
 * workspace or was deactivated, answers null.
 */
export async function principalForToken(
  db: Db,
  header: string | undefined,
): Promise<{ principal: Principal; tokenName: string } | null> {
  const secret = header?.match(/^Bearer\s+(ctp_\S+)$/i)?.[1];
  if (!secret) return null;
  const [row] = await db
    .select({
      tokenId: apiTokens.id,
      tokenName: apiTokens.name,
      userId: users.id,
      email: users.email,
      name: users.name,
      workspaceId: members.workspaceId,
      role: members.role,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .innerJoin(members, and(eq(members.userId, apiTokens.userId), eq(members.workspaceId, apiTokens.workspaceId)))
    .where(and(eq(apiTokens.tokenHash, sha256(secret)), isNull(apiTokens.revokedAt), isNull(members.deactivatedAt)));
  if (!row) return null;
  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.tokenId));
  const { tokenId: _id, tokenName, ...principal } = row;
  return { principal, tokenName };
}
