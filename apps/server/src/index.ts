import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createOidcProvider } from './auth/oidc.js';
import { loadConfig } from './config.js';
import { connectPostgres } from './db/client.js';

const config = loadConfig();
const { db, close } = await connectPostgres(config.databaseUrl);

const app = createApp({
  db,
  publicUrl: config.publicUrl,
  secureCookies: config.secureCookies,
  webDir: config.webDir,
  oidc: createOidcProvider(config.oidc),
  allowedEmails: config.allowedEmails,
});

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`caretaker-platform listening on http://${info.address}:${info.port}`);
  console.log(`public URL ${config.publicUrl}, OIDC issuer ${config.oidc.issuer}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    void close().finally(() => process.exit(0));
  });
}
