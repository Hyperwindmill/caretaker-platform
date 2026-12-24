import type { OidcSettings } from './auth/oidc.js';

export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  /** Public base URL of the tracker, as the browser reaches it. */
  publicUrl: string;
  /** Directory of the built web app, served at `/`. Empty: API only. */
  webDir: string;
  oidc: OidcSettings;
  /** Emails or `@domains` allowed to sign in. Empty: anyone the provider authenticates. */
  allowedEmails: string[];
  /** Secure cookies: on unless the public URL is plain http. */
  secureCookies: boolean;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 9090);
  const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
  const issuer = required(env, 'OIDC_ISSUER');
  return {
    port,
    host: env.HOST ?? '0.0.0.0',
    databaseUrl: required(env, 'DATABASE_URL'),
    publicUrl,
    webDir: env.WEB_DIR ?? '',
    oidc: {
      issuer,
      discoveryUrl: env.OIDC_DISCOVERY_URL?.trim() || undefined,
      clientId: required(env, 'OIDC_CLIENT_ID'),
      clientSecret: env.OIDC_CLIENT_SECRET?.trim() || undefined,
      scopes: env.OIDC_SCOPES?.trim() || 'openid profile email',
      redirectUri: `${publicUrl}/api/auth/callback`,
      postLogoutRedirectUri: `${publicUrl}/`,
      trustEmail: env.OIDC_TRUST_EMAIL === 'true',
      allowHttp: env.OIDC_ALLOW_HTTP === 'true',
    },
    allowedEmails: (env.ALLOWED_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    secureCookies: publicUrl.startsWith('https://'),
  };
}
