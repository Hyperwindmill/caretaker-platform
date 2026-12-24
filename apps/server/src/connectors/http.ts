import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net, { BlockList } from 'node:net';
import { ConnectorError, type Http } from './types.js';

/**
 * The address of a connector is written by a person and called by the
 * server, so it must not be a way into the server's own network. The check
 * is on the address the socket connects to, not on the name, so a name that
 * changes its answer gains nothing. Redirects are not followed.
 */

const list = (...ranges: string[]) => {
  const l = new BlockList();
  for (const r of ranges) addRange(l, r);
  return l;
};

function addRange(l: BlockList, range: string) {
  const [address, bits] = range.split('/');
  const type = net.isIPv6(address) ? 'ipv6' : 'ipv4';
  if (!net.isIP(address)) throw new Error(`Not an address: ${range}`);
  const prefix = bits === undefined ? (type === 'ipv6' ? 128 : 32) : Number(bits);
  l.addSubnet(address, prefix, type);
}

/** This machine, link-local (cloud metadata) and what is not one host. Never allowed. */
const FORBIDDEN = list(
  '0.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '100.100.100.200/32', '224.0.0.0/4', '240.0.0.0/4',
  '::/127', 'fe80::/10', 'ff00::/8', 'fd00:ec2::/32',
);
/** Allowed only where whoever runs the tracker says so. */
const PRIVATE = list(
  '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '192.0.0.0/24', '198.18.0.0/15',
  'fc00::/7', 'fec0::/10', '2002::/16', '2001::/32',
);

/** An IPv4 address written as an IPv6 one (mapped or NAT64) is judged as IPv4. */
function unwrap(address: string): string {
  if (!net.isIPv6(address)) return address;
  // The URL parser gives every spelling of an address the same form.
  const canonical = new URL(`http://[${address.split('%')[0]}]`).hostname.slice(1, -1);
  const m = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!m) return canonical;
  const [hi, lo] = [parseInt(m[1], 16), parseInt(m[2], 16)];
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

export class NetworkRules {
  private readonly hosts = new Set<string>();
  private readonly ranges = new BlockList();

  /** `allowed`: CONNECTOR_PRIVATE_HOSTS, host names, addresses and ranges, comma separated. */
  constructor(allowed = '') {
    for (const entry of allowed.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      if (net.isIP(entry.split('/')[0])) addRange(this.ranges, entry);
      else this.hosts.add(entry);
    }
  }

  /** Throws unless a connector for `host` may connect to `address`. */
  check(host: string, address: string, secure: boolean) {
    const ip = unwrap(address);
    const type = net.isIPv6(ip) ? 'ipv6' : 'ipv4';
    if (FORBIDDEN.check(ip, type)) throw new ConnectorError(`${host} is an address of the tracker's own machine or a reserved one`);
    if (this.hosts.has(host.toLowerCase()) || this.ranges.check(ip, type)) return;
    if (PRIVATE.check(ip, type)) {
      throw new ConnectorError(
        `${host} is on a private network. Whoever runs this tracker can allow it with CONNECTOR_PRIVATE_HOSTS.`,
      );
    }
    if (!secure) throw new ConnectorError('The address must start with https://');
  }
}

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 10 * 1024 * 1024;

export function guardedHttp(rules: NetworkRules): Http {
  return (request) =>
    new Promise((resolve, reject) => {
      const url = new URL(request.url);
      const secure = url.protocol === 'https:';
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const fail = (err: unknown) => reject(err instanceof ConnectorError ? err : new ConnectorError(describe(host, err)));
      // A literal address is not looked up: check it here.
      if (net.isIP(host)) {
        try {
          rules.check(host, host, secure);
        } catch (err) {
          return fail(err);
        }
      }
      const lookup: net.LookupFunction = (name, options, callback) => {
        dns.lookup(name, { ...options, all: true }, (err, found) => {
          if (err) return callback(err, '');
          try {
            for (const a of found) rules.check(name, a.address, secure);
          } catch (refused) {
            return callback(refused as NodeJS.ErrnoException, '');
          }
          if (options.all) callback(null, found);
          else callback(null, found[0].address, found[0].family);
        });
      };
      const req = (secure ? https : http).request(
        url,
        { method: request.method, headers: request.headers, lookup, agent: false, signal: AbortSignal.timeout(TIMEOUT_MS) },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BYTES) return void res.destroy(new ConnectorError(`${host} sent too much data`));
            chunks.push(chunk);
          });
          res.on('error', fail);
          res.on('end', () => {
            const status = res.statusCode ?? 0;
            if (status >= 300 && status < 400) {
              return fail(new ConnectorError(`${host} answers with a redirect: write the address it leads to`));
            }
            resolve({ status, body: Buffer.concat(chunks).toString('utf8') });
          });
        },
      );
      req.on('error', fail);
      req.end(request.body);
    });
}

function describe(host: string, err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.code === 'ETIMEDOUT') return `${host} did not answer in time`;
  if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_AGAIN') return `${host} was not found`;
  if (e?.code?.startsWith('ERR_TLS') || /certificate/i.test(e?.message ?? '')) return `The certificate of ${host} is not valid: ${e.message}`;
  return `Could not connect to ${host}`;
}
