import type { LocalSettings } from './auth/local.js';
import type { OidcSettings } from './auth/oidc.js';

export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  /** Public base URL of the tracker, as the browser reaches it. */
  publicUrl: string;
  /** Directory of the built web app, served at `/`. Empty: API only. */
  webDir: string;
  /** How people sign in: an identity provider, or local access for one person. Exactly one of the two. */
  oidc: OidcSettings | null;
  local: LocalSettings | null;
  /** Emails or `@domains` allowed to sign in. Empty: anyone the provider authenticates. */
  allowedEmails: string[];
  /** Secure cookies: on unless the public URL is plain http. */
  secureCookies: boolean;
  /** Encrypts the connectors' tokens. Without it connectors are off. */
  secretsKey: string;
  /** The key before this one: its secrets are encrypted again at startup. */
  secretsKeyPrevious: string;
  /** Private hosts, addresses and ranges connectors may call. */
  connectorPrivateHosts: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

/** The tracker of one person, started by caretaker on their own computer: no identity provider. */
function localSettings(env: NodeJS.ProcessEnv, publicUrl: string): LocalSettings | null {
  const secret = env.LOCAL_ACCESS_SECRET?.trim();
  if (!secret) return null;
  const oidc = Object.keys(env).filter((name) => name.startsWith('OIDC_') && env[name]?.trim());
  if (oidc.length) {
    throw new Error(`LOCAL_ACCESS_SECRET turns on local access, which has no identity provider: remove ${oidc.join(', ')}, or LOCAL_ACCESS_SECRET`);
  }
  const host = URL.canParse(publicUrl) ? new URL(publicUrl).hostname : '';
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(`Local access is for one person on their own computer: PUBLIC_URL must be on localhost or 127.0.0.1, not ${publicUrl}`);
  }
  if (secret.length < 32) throw new Error('LOCAL_ACCESS_SECRET must be a random secret of at least 32 characters');
  const token = (name: string, prefix: string) => {
    const value = required(env, name);
    if (!value.startsWith(prefix) || !/^\S{32,}$/.test(value)) {
      throw new Error(`${name} must be ${prefix} followed by a random secret, at least 32 characters in all`);
    }
    return value;
  };
  return { secret, personalToken: token('LOCAL_ACCESS_TOKEN', 'ctp_'), executorToken: token('LOCAL_EXECUTOR_TOKEN', 'cte_') };
}

function oidcSettings(env: NodeJS.ProcessEnv, publicUrl: string): OidcSettings {
  return {
    issuer: required(env, 'OIDC_ISSUER'),
    discoveryUrl: env.OIDC_DISCOVERY_URL?.trim() || undefined,
    clientId: required(env, 'OIDC_CLIENT_ID'),
    clientSecret: env.OIDC_CLIENT_SECRET?.trim() || undefined,
    scopes: env.OIDC_SCOPES?.trim() || 'openid profile email',
    redirectUri: `${publicUrl}/api/auth/callback`,
    postLogoutRedirectUri: `${publicUrl}/`,
    trustEmail: env.OIDC_TRUST_EMAIL === 'true',
    allowHttp: env.OIDC_ALLOW_HTTP === 'true',
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 9090);
  const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
  const local = localSettings(env, publicUrl);
  return {
    port,
    host: env.HOST ?? '0.0.0.0',
    databaseUrl: required(env, 'DATABASE_URL'),
    publicUrl,
    webDir: env.WEB_DIR ?? '',
    oidc: local ? null : oidcSettings(env, publicUrl),
    local,
    allowedEmails: (env.ALLOWED_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    secureCookies: publicUrl.startsWith('https://'),
    secretsKey: env.SECRETS_KEY?.trim() ?? '',
    secretsKeyPrevious: env.SECRETS_KEY_PREVIOUS?.trim() ?? '',
    connectorPrivateHosts: env.CONNECTOR_PRIVATE_HOSTS ?? '',
  };
}
