import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { SecretBox } from '../auth/secret_box.js';
import { guardedHttp, NetworkRules } from './http.js';
import { ConnectorError } from './types.js';

describe('network rules', () => {
  const allowed = (rules: NetworkRules, host: string, address = host, secure = true) => {
    try {
      rules.check(host, address, secure);
      return true;
    } catch (err) {
      assert.ok(err instanceof ConnectorError);
      return false;
    }
  };

  it('lets connectors reach public addresses over https only', () => {
    const rules = new NetworkRules();
    assert.ok(allowed(rules, 'example.com', '93.184.216.34'));
    assert.ok(allowed(rules, 'example.com', '2606:2800:220:1::1'));
    assert.ok(!allowed(rules, 'example.com', '93.184.216.34', false));
    for (const ip of ['10.0.0.1', '172.20.1.1', '192.168.1.1', '100.64.0.1', 'fd12::1', '127.0.0.1', '0.0.0.0', '169.254.169.254', '::1', '::', 'fe80::1', '224.0.0.1']) {
      assert.ok(!allowed(rules, 'sneaky.example.com', ip), ip);
    }
  });

  it('sees through IPv4 addresses written as IPv6', () => {
    const rules = new NetworkRules();
    for (const ip of ['::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:10.0.0.1', '64:ff9b::a9fe:a9fe', '::ffff:c0a8:101']) {
      assert.ok(!allowed(rules, 'x.example.com', ip), ip);
    }
    assert.ok(allowed(rules, 'x.example.com', '::ffff:93.184.216.34'));
  });

  it('allows private hosts named by whoever runs the tracker, never the machine itself', () => {
    const rules = new NetworkRules('youtrack.lan, 10.1.0.0/16, 127.0.0.1, localhost');
    assert.ok(allowed(rules, 'youtrack.lan', '192.168.1.5', false));
    assert.ok(allowed(rules, '10.1.2.3'));
    assert.ok(!allowed(rules, '10.2.2.3'));
    assert.ok(!allowed(rules, 'other.lan', '192.168.1.5'));
    assert.ok(!allowed(rules, '127.0.0.1'));
    assert.ok(!allowed(rules, 'localhost', '127.0.0.1'));
  });
});

describe('guarded http', () => {
  let server: http.Server;
  let port: number;
  let hits = 0;
  // Only the test may call its own machine.
  class Open extends NetworkRules {
    override check() {}
  }
  before(async () => {
    server = http.createServer((req, res) => {
      hits++;
      if (req.url === '/redirect') return void res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
      if (req.url === '/big') return void res.end(Buffer.alloc(11 * 1024 * 1024));
      res.end(`${req.method} ok`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  after(() => server.close());
  const get = (rules: NetworkRules, host: string, path = '/') =>
    guardedHttp(rules)({ method: 'GET', url: `http://${host}:${port}${path}`, headers: {} });

  it('checks the address it connects to, literal or looked up', async () => {
    for (const host of ['127.0.0.1', 'localhost', '[::ffff:127.0.0.1]', '2130706433', '0x7f.1']) {
      await assert.rejects(get(new NetworkRules(), host), /own machine/, host);
    }
    assert.equal(hits, 0);
    assert.deepEqual(await get(new Open(), 'localhost'), { status: 200, body: 'GET ok' });
  });

  it('follows no redirect and stops at too much data', async () => {
    await assert.rejects(get(new Open(), '127.0.0.1', '/redirect'), /redirect/);
    await assert.rejects(get(new Open(), '127.0.0.1', '/big'), /too much data/);
  });

  it('says what went wrong in words', async () => {
    const closed = net.createServer().listen(0, '127.0.0.1');
    await new Promise((r) => closed.once('listening', r));
    const { port: free } = closed.address() as AddressInfo;
    await new Promise((r) => closed.close(r));
    const call = guardedHttp(new Open())({ method: 'GET', url: `http://127.0.0.1:${free}/`, headers: {} });
    await assert.rejects(call, (e: unknown) => e instanceof ConnectorError && e.message === 'Could not connect to 127.0.0.1');
  });
});

describe('secret box', () => {
  const [a, b] = [randomBytes(32).toString('base64'), randomBytes(32).toString('hex')];

  it('opens what it closed, for whom it closed it', () => {
    const box = new SecretBox(a);
    const sealed = box.seal('perm-token', 'ws:1');
    assert.ok(!sealed.includes('perm-token'));
    assert.notEqual(sealed, box.seal('perm-token', 'ws:1'), 'a new nonce every time');
    assert.equal(box.open(sealed, 'ws:1'), 'perm-token');
    assert.equal(box.open(sealed, 'ws:2'), null);
    const parts = sealed.split('.');
    parts[4] = Buffer.from('tampered').toString('base64url');
    assert.equal(box.open(parts.join('.'), 'ws:1'), null);
    assert.equal(box.open('garbage', 'ws:1'), null);
  });

  it('changes key keeping what the previous one closed', () => {
    const sealed = new SecretBox(a).seal('x', 'c');
    assert.equal(new SecretBox(b).open(sealed, 'c'), null);
    const box = new SecretBox(b, a);
    assert.equal(box.open(sealed, 'c'), 'x');
    assert.equal(box.isCurrent(sealed), false);
    assert.equal(box.isCurrent(box.seal('x', 'c')), true);
    assert.throws(() => new SecretBox('short'), /SECRETS_KEY must be 32 random bytes/);
  });
});
