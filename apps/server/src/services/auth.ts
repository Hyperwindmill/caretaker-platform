import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { members, sessions, users, workspaces } from '../db/schema.js';
import { newSecret, sha256 } from '../auth/crypto.js';
import type { OidcClaims } from '../auth/oidc.js';
import { ServiceError } from './errors.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface Principal {
  userId: string;
  email: string | null;
  name: string;
  workspaceId: string;
  role: 'admin' | 'member' | 'viewer';
}

/**
 * Who may sign in: empty list = anyone the provider authenticates. Entries
 * are full addresses (`ada@example.com`) or domains (`@example.com`), and
 * match only a verified email.
 */
export function isAllowed(claims: OidcClaims, allowList: string[]): boolean {
  if (allowList.length === 0) return true;
  const email = claims.email?.toLowerCase();
  if (!email || !claims.emailVerified) return false;
  return allowList.some((entry) => {
    const e = entry.trim().toLowerCase();
    return e.startsWith('@') ? email.endsWith(e) : email === e;
  });
}

function displayName(claims: OidcClaims): string {
  return claims.name?.trim() || claims.preferredUsername?.trim() || claims.email?.trim() || claims.sub;
}

/** Sign-in refused because the email belongs to someone and the provider does not vouch for it. */
export class UnverifiedEmailError extends ServiceError {
  constructor() {
    super(403, 'This email belongs to a user of this tracker and the identity provider does not say it is verified');
  }
}

/**
 * Finds or creates the user behind verified OIDC claims. Issuer + subject
 * finds who signed in before, also when their email changed; otherwise a
 * verified email finds the user it belongs to, who takes the new issuer and
 * subject. An unverified email never opens someone's account: anyone could
 * have typed it at the provider. The very first person to sign in creates
 * the default workspace and administers it; everyone after joins it as a
 * member (single workspace in the MVP interface).
 */
export async function provisionUser(db: Db, claims: OidcClaims, allowList: string[]): Promise<string> {
  const email = claims.email?.trim() || null;
  const verified = !!email && !!claims.emailVerified;
  return db.transaction(async (tx) => {
    // One sign-in at a time: two cannot both become the first administrator, or take the same email.
    await tx.execute(sql`select pg_advisory_xact_lock(4242)`);
    const [known] = await tx
      .select()
      .from(users)
      .where(and(eq(users.oidcIssuer, claims.iss), eq(users.oidcSubject, claims.sub)));
    if (!known && !isAllowed(claims, allowList)) {
      throw new ServiceError(403, 'This account is not allowed to sign in to this tracker');
    }
    const sameEmail = email
      ? (await tx.select().from(users).where(sql`lower(${users.email}) = lower(${email})`)).filter((u) => u.id !== known?.id)
      : [];
    const holder = sameEmail.find((u) => u.emailVerified);
    if (!known && sameEmail.length && !verified) throw new UnverifiedEmailError();

    const user = known ?? holder;
    const profile = { name: displayName(claims), lastLoginAt: new Date() };
    // Whoever only claimed this email loses it to the person it is proven to belong to.
    if (verified && !holder) {
      for (const u of sameEmail) await tx.update(users).set({ email: null }).where(eq(users.id, u.id));
    }
    if (user) {
      await tx
        .update(users)
        .set({
          ...profile,
          oidcIssuer: claims.iss,
          oidcSubject: claims.sub,
          // Known by subject with the email of another user: each keeps their own.
          ...(email && !(known && holder) ? { email, emailVerified: verified } : {}),
        })
        .where(eq(users.id, user.id));
      const [active] = await tx
        .select({ workspaceId: members.workspaceId })
        .from(members)
        .where(and(eq(members.userId, user.id), isNull(members.deactivatedAt)))
        .limit(1);
      if (!active) throw new ServiceError(403, 'This account was deactivated');
      return user.id;
    }

    const [created] = await tx
      .insert(users)
      .values({ ...profile, oidcIssuer: claims.iss, oidcSubject: claims.sub, email, emailVerified: verified })
      .returning();
    let [ws] = await tx.select().from(workspaces).orderBy(asc(workspaces.createdAt)).limit(1);
    let role: 'admin' | 'member' = 'member';
    if (!ws) {
      [ws] = await tx.insert(workspaces).values({ name: 'Default', slug: 'default' }).returning();
      role = 'admin';
    }
    await tx.insert(members).values({ workspaceId: ws.id, userId: created.id, role });
    return created.id;
  });
}

/** Opens a session for a user. Returns the clear cookie value. */
export async function openSession(db: Db, userId: string, idToken?: string): Promise<string> {
  const token = newSecret('cts_');
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    idToken: idToken ?? null,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return token;
}

/** Ends a session. Returns the ID token kept for the provider's logout, if any. */
export async function closeSession(db: Db, token: string): Promise<string | null> {
  const [row] = await db
    .delete(sessions)
    .where(eq(sessions.tokenHash, sha256(token)))
    .returning({ idToken: sessions.idToken });
  return row?.idToken ?? null;
}

/**
 * The person behind a session cookie, with their workspace. In the MVP a
 * user belongs to one workspace; the oldest membership wins if there are more.
 * A deactivated person has none, so an open session stops at once.
 */
export async function principalForSession(db: Db, token: string): Promise<Principal | null> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      workspaceId: members.workspaceId,
      role: members.role,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(members, eq(members.userId, users.id))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date()), isNull(members.deactivatedAt)))
    .orderBy(members.createdAt)
    .limit(1);
  return rows[0] ?? null;
}
