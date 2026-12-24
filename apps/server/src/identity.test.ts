import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { isEmailVerified, type OidcClaims } from './auth/oidc.js';
import type { Db } from './db/client.js';
import { members, users } from './db/schema.js';
import { provisionUser, UnverifiedEmailError } from './services/auth.js';
import { createTestDb } from './test/db.js';

const claims = (sub: string, email?: string, emailVerified = true, iss = 'https://idp.test'): OidcClaims => ({ iss, sub, email, emailVerified, name: sub });

describe('who a sign-in belongs to', () => {
  let db: Db;
  let close: () => Promise<void>;
  let ada: string;
  const row = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
  const signIn = (c: OidcClaims, allow: string[] = []) => provisionUser(db, c, allow);

  before(async () => {
    ({ db, close } = await createTestDb());
    ada = await signIn(claims('ada', 'Ada@Example.com'));
  });
  after(() => close());

  it('finds the user by verified email under another subject or provider, whatever the case', async () => {
    assert.equal(await signIn(claims('ada-2', 'ada@example.com')), ada);
    assert.equal(await signIn(claims('x', 'ADA@example.com', true, 'https://other.test')), ada);
    const [m] = await db.select().from(members).where(eq(members.userId, ada));
    assert.equal(m.role, 'admin', 'the role is still theirs');
    assert.equal((await row(ada)).oidcIssuer, 'https://other.test');
  });

  it('never opens an account with an unverified email', async () => {
    await assert.rejects(signIn(claims('mallory', 'ada@example.com', false)), UnverifiedEmailError);
    assert.equal((await db.select().from(users)).length, 1);
  });

  it('follows a person whose email changes, by subject', async () => {
    const bob = await signIn(claims('bob', 'bob@example.com'));
    assert.equal(await signIn(claims('bob', 'robert@example.com')), bob);
    assert.equal(await signIn(claims('bob-2', 'robert@example.com')), bob);
    // The email of someone else is not taken over, and each stays who they were.
    assert.equal(await signIn(claims('bob-2', 'ada@example.com')), bob);
    assert.equal((await row(bob)).email, 'robert@example.com');
  });

  it('gives an email only claimed to who proves it, with a user of their own', async () => {
    const squatter = await signIn(claims('squatter', 'carla@example.com', false));
    const carla = await signIn(claims('carla', 'carla@example.com'));
    assert.notEqual(carla, squatter);
    assert.equal((await row(squatter)).email, null);
    assert.equal(await signIn(claims('squatter', 'carla@example.com', false)), squatter);
    assert.equal((await row(carla)).email, 'carla@example.com');
  });

  it('keeps people without an email apart', async () => {
    assert.notEqual(await signIn(claims('n1')), await signIn(claims('n2')));
  });

  it('does not let a deactivated person, or one not allowed, back in through the email', async () => {
    const dino = await signIn(claims('dino', 'dino@example.com'));
    await assert.rejects(signIn(claims('dino-2', 'dino@example.com'), ['@acme.com']), /not allowed/);
    await db.update(members).set({ deactivatedAt: new Date() }).where(eq(members.userId, dino));
    await assert.rejects(signIn(claims('dino-3', 'dino@example.com')), /deactivated/);
    assert.equal((await row(dino)).oidcSubject, 'dino');
  });

  it('reads email_verified as providers send it', () => {
    assert.deepEqual([true, 'true', false, 'false', undefined].map((v) => isEmailVerified(v, false)), [true, true, false, false, false]);
    assert.deepEqual([false, 'false', undefined].map((v) => isEmailVerified(v, true)), [false, false, true]);
  });
});
