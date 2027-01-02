import { timingSafeEqual } from 'node:crypto';
import { newSecret, sha256 } from './crypto.js';

/**
 * Local access: the tracker of one person, which caretaker starts on their
 * own computer. There is no identity provider; whoever knows the secret (only
 * caretaker does) asks for a ticket and sends the browser in with it.
 */
export interface LocalSettings {
  /** Opens tickets. */
  secret: string;
  /** The owner's personal token (`ctp_…`), for the MCP server. */
  personalToken: string;
  /** The token (`cte_…`) caretaker polls with. */
  executorToken: string;
}

export const TICKET_TTL_MS = 60_000;

/** Tickets to get in, each good once and for a minute. They live in memory: a restart voids them. */
export class Tickets {
  /** When each expires, by SHA-256. */
  private readonly open = new Map<string, number>();

  constructor(
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** A new ticket for who shows the secret in `Authorization: Bearer …`, otherwise null. */
  issue(authorization: string | undefined): string | null {
    const given = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1];
    if (!given || !timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(this.secret)))) return null;
    for (const [key, expiresAt] of this.open) if (expiresAt <= this.now()) this.open.delete(key);
    const ticket = newSecret('ctt_');
    this.open.set(sha256(ticket), this.now() + TICKET_TTL_MS);
    return ticket;
  }

  /** Whether the ticket lets in. It never does twice. */
  redeem(ticket: string): boolean {
    const key = sha256(ticket);
    const expiresAt = this.open.get(key);
    this.open.delete(key);
    return expiresAt !== undefined && expiresAt > this.now();
  }
}

/**
 * Any site open in the browser can send requests to this computer, also under
 * a name of its own that points here: only these names are ours.
 */
export function isLocalHost(host: string | undefined): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host ?? '');
}

/** Only a page on this computer may show the tracker in a frame. */
export const LOCAL_CSP = 'frame-ancestors http://localhost:* http://127.0.0.1:*';
