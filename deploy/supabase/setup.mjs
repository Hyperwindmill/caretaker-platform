// What docker-compose.supabase.yml prepares around Supabase Auth:
//   keys                  the signing keys, once
//   client                the tracker as an OAuth client, at every start
//   user <email> [name]   a user, or a new password for an existing one
import { createPrivateKey, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { chownSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const AUTH = process.env.AUTH_INTERNAL_URL ?? 'http://auth:9999';
const KEYS = '/keys/auth.env';
const CLIENT = '/client/oidc.env';
/** The user both the Supabase Auth and the tracker images run as. */
const UID = 1000;

function writeEnv(file, values) {
  const lines = Object.entries(values).map(([name, value]) => `${name}='${value}'\n`);
  writeFileSync(`${file}.new`, lines.join(''), { mode: 0o600 });
  chownSync(`${file}.new`, UID, UID);
  renameSync(`${file}.new`, file);
}

function readEnv(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    [...readFileSync(file, 'utf8').matchAll(/^(\w+)='(.*)'$/gm)].map((m) => [m[1], m[2]]),
  );
}

function makeKeys() {
  if (existsSync(KEYS)) return;
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  // Asymmetric: Supabase Auth signs no ID token with a shared secret.
  const jwk = {
    ...privateKey.export({ format: 'jwk' }),
    kid: randomUUID(),
    alg: 'ES256',
    use: 'sig',
    key_ops: ['sign', 'verify'],
  };
  writeEnv(KEYS, {
    GOTRUE_JWT_KEYS: JSON.stringify([jwk]),
    // Required by Supabase Auth, though nothing is signed with it here.
    GOTRUE_JWT_SECRET: randomBytes(32).toString('hex'),
  });
  console.log('Signing keys created.');
}

/** A short-lived token with the role Supabase Auth takes as administrator. */
function adminToken() {
  const [jwk] = JSON.parse(readEnv(KEYS).GOTRUE_JWT_KEYS);
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const data = `${encode({ alg: 'ES256', typ: 'JWT', kid: jwk.kid })}.${encode({
    role: 'service_role',
    aud: 'authenticated',
    iat: now,
    exp: now + 300,
  })}`;
  const key = createPrivateKey({ key: jwk, format: 'jwk' });
  return `${data}.${sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

async function admin(method, path, body) {
  const res = await fetch(`${AUTH}/admin${path}`, {
    method,
    headers: { authorization: `Bearer ${adminToken()}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(answer.msg ?? answer.message ?? `Supabase Auth answered ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return answer;
}

async function registerClient() {
  const publicUrl = process.env.PUBLIC_URL.replace(/\/+$/, '');
  const settings = {
    client_name: 'Caretaker Platform',
    client_uri: publicUrl,
    redirect_uris: [`${publicUrl}/api/auth/callback`],
  };
  const id = readEnv(CLIENT).OIDC_CLIENT_ID;
  if (id) {
    try {
      await admin('PUT', `/oauth/clients/${id}`, settings);
      return;
    } catch (err) {
      if (err.status !== 404) throw err;
      // The database was made anew: register again.
    }
  }
  const client = await admin('POST', '/oauth/clients', {
    ...settings,
    client_type: 'confidential',
    token_endpoint_auth_method: 'client_secret_post',
  });
  writeEnv(CLIENT, { OIDC_CLIENT_ID: client.client_id, OIDC_CLIENT_SECRET: client.client_secret });
  console.log('Tracker registered with Supabase Auth.');
}

function askPassword() {
  const silent = new Writable({ write: (chunk, encoding, done) => done() });
  const terminal = Boolean(process.stdin.isTTY);
  const input = createInterface({ input: process.stdin, output: silent, terminal });
  if (terminal) process.stdout.write('Password: ');
  return new Promise((resolve) => {
    let answer = '';
    input.once('line', (line) => {
      answer = line;
      input.close();
    });
    input.once('close', () => {
      if (terminal) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function saveUser(address, name) {
  if (!address?.includes('@')) throw new Error('Usage: user <email> [name]');
  // As Supabase Auth keeps it, and looks for it.
  const email = address.toLowerCase();
  const password = await askPassword();
  if (!password) throw new Error('No password given.');
  // The filter finds parts of an email too.
  const { users } = await admin('GET', `/users?per_page=1000&filter=${encodeURIComponent(email)}`);
  const existing = users.find((user) => user.email === email);
  // Whoever runs this vouches for the email.
  const values = { password, email_confirm: true, ...(name && { user_metadata: { name } }) };
  if (existing) await admin('PUT', `/users/${existing.id}`, values);
  else await admin('POST', '/users', { email, ...values });
  console.log(`${email} ${existing ? 'updated' : 'can sign in'}.`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'keys') makeKeys();
  else if (command === 'client') await registerClient();
  else if (command === 'user') await saveUser(...args);
  else throw new Error('Usage: setup.mjs keys | client | user <email> [name]');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
