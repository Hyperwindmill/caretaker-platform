import { createHash, randomBytes } from 'node:crypto';

/**
 * A random secret with a readable prefix (`cts_` session, `ctp_` personal
 * token, `cte_` executor token). Only its SHA-256 is ever stored: the input is
 * random, so a plain hash is enough.
 */
export function newSecret(prefix: string): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
