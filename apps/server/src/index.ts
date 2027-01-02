import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { Tickets } from './auth/local.js';
import { createOidcProvider } from './auth/oidc.js';
import { loadConfig } from './config.js';
import { SecretBox } from './auth/secret_box.js';
import { guardedHttp, NetworkRules } from './connectors/http.js';
import { connectPostgres } from './db/client.js';
import { startConnectorSync } from './services/connector_sync.js';
import { ensureLocalOwner } from './services/local.js';
import { reencryptSecrets, type ConnectorRuntime } from './services/connectors.js';

const config = loadConfig();
const connectors: ConnectorRuntime = {
  box: config.secretsKey ? new SecretBox(config.secretsKey, config.secretsKeyPrevious) : null,
  http: guardedHttp(new NetworkRules(config.connectorPrivateHosts)),
};
const { db, close } = await connectPostgres(config.databaseUrl);

const app = createApp({
  db,
  publicUrl: config.publicUrl,
  secureCookies: config.secureCookies,
  webDir: config.webDir,
  oidc: config.oidc ? createOidcProvider(config.oidc) : undefined,
  local: config.local ? { ...(await ensureLocalOwner(db, config.local)), tickets: new Tickets(config.local.secret) } : undefined,
  allowedEmails: config.allowedEmails,
  connectors,
});

let stopSync = () => {};
if (connectors.box) {
  const { moved, unreadable } = await reencryptSecrets(db, connectors.box);
  if (moved) console.log(`${moved} connector tokens encrypted again with SECRETS_KEY`);
  if (unreadable) console.warn(`${unreadable} connector tokens cannot be read with SECRETS_KEY: they must be written again`);
  stopSync = startConnectorSync(db, connectors);
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`caretaker-platform listening on http://${info.address}:${info.port}`);
  console.log(`public URL ${config.publicUrl}, ${config.oidc ? `OIDC issuer ${config.oidc.issuer}` : 'local access'}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopSync();
    server.close();
    void close().finally(() => process.exit(0));
  });
}
