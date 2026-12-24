import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** 32 bytes, as base64 (`openssl rand -base64 32`) or hex. */
function parseKey(value: string, name: string): Buffer {
  const text = value.trim();
  const key = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  if (key.length !== 32) throw new Error(`${name} must be 32 random bytes: create it with "openssl rand -base64 32"`);
  return key;
}

const keyId = (key: Buffer) => createHash('sha256').update('caretaker-key-id').update(key).digest('hex').slice(0, 8);

/**
 * Encrypts what must be read again, such as a connector's token (what only
 * has to be recognized is hashed instead: auth/crypto.ts). AES-256-GCM. The
 * key comes from the environment and is never in the database. `context`
 * says whose secret it is: moved to another row, it does not open.
 */
export class SecretBox {
  private readonly keys = new Map<string, Buffer>();
  private readonly current: string;

  /** `previous` still opens what it closed; new secrets use `current`. */
  constructor(current: string, previous?: string) {
    const key = parseKey(current, 'SECRETS_KEY');
    this.current = keyId(key);
    if (previous?.trim()) {
      const old = parseKey(previous, 'SECRETS_KEY_PREVIOUS');
      this.keys.set(keyId(old), old);
    }
    this.keys.set(this.current, key);
  }

  seal(plain: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys.get(this.current)!, iv);
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', this.current, ...[iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'))].join('.');
  }

  /** Null when it was closed with a key this server does not have, or for something else. */
  open(sealed: string, context: string): string | null {
    const [version, id, iv, tag, data] = sealed.split('.');
    const key = this.keys.get(id);
    if (version !== 'v1' || !key || data === undefined) return null;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  /** Whether it was closed with the current key. */
  isCurrent(sealed: string): boolean {
    return sealed.split('.')[1] === this.current;
  }
}
