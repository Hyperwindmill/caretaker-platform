import * as client from 'openid-client';

/** The claims the tracker reads from an ID token. */
export interface OidcClaims {
  iss: string;
  sub: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  preferredUsername?: string;
}

/** What a login round-trip has to remember between redirect and callback. */
export interface LoginChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

/**
 * The provider seen by the app. One implementation talks to a real OpenID
 * Provider through openid-client; tests pass a fake.
 */
export interface OidcProvider {
  /** Builds the provider's authorization URL and the checks to keep. */
  startLogin(): Promise<{ url: string; checks: LoginChecks }>;
  /** Exchanges the callback URL's code for verified claims. */
  finishLogin(callbackUrl: URL, checks: LoginChecks): Promise<{ claims: OidcClaims; idToken?: string }>;
  /** RP-initiated logout URL, when the provider has one. */
  logoutUrl(idToken: string | null): Promise<string | null>;
}

export interface OidcSettings {
  issuer: string;
  /** Where to read the metadata, when the tracker reaches the provider at another address than the browser. */
  discoveryUrl?: string;
  clientId: string;
  /** Empty: public client, PKCE only. */
  clientSecret?: string;
  scopes: string;
  redirectUri: string;
  postLogoutRedirectUri: string;
  /** Take an email as verified when the provider does not say (no `email_verified` claim). */
  trustEmail: boolean;
  /** Allow plain http to the provider: local development only. */
  allowHttp: boolean;
}

/** Some providers send the claim as a string, some not at all. An explicit "no" always holds. */
export function isEmailVerified(claim: unknown, trustEmail: boolean): boolean {
  if (claim === undefined || claim === null) return trustEmail;
  return claim === true || claim === 'true';
}

/** OpenID Connect through openid-client: authorization code with PKCE. */
export function createOidcProvider(settings: OidcSettings): OidcProvider {
  let configPromise: Promise<client.Configuration> | null = null;

  // Discovery is lazy and retried: the tracker must start even when the
  // provider is not up yet (Keycloak boots slower than the tracker).
  const config = () => {
    if (!configPromise) {
      const url = new URL(
        settings.discoveryUrl ||
          `${settings.issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`,
      );
      const auth = settings.clientSecret ? client.ClientSecretPost(settings.clientSecret) : client.None();
      configPromise = client
        .discovery(url, settings.clientId, undefined, auth, {
          execute: settings.allowHttp ? [client.allowInsecureRequests] : [],
        })
        .then((cfg) => {
          const issuer = cfg.serverMetadata().issuer.replace(/\/+$/, '');
          if (issuer !== settings.issuer.replace(/\/+$/, '')) {
            throw new Error(`OIDC issuer mismatch: provider says ${issuer}, OIDC_ISSUER is ${settings.issuer}`);
          }
          return cfg;
        })
        .catch((err) => {
          configPromise = null;
          throw err;
        });
    }
    return configPromise;
  };

  return {
    async startLogin() {
      const cfg = await config();
      const checks: LoginChecks = {
        state: client.randomState(),
        nonce: client.randomNonce(),
        codeVerifier: client.randomPKCECodeVerifier(),
      };
      const url = client.buildAuthorizationUrl(cfg, {
        redirect_uri: settings.redirectUri,
        scope: settings.scopes,
        state: checks.state,
        nonce: checks.nonce,
        code_challenge: await client.calculatePKCECodeChallenge(checks.codeVerifier),
        code_challenge_method: 'S256',
      });
      return { url: url.href, checks };
    },

    async finishLogin(callbackUrl, checks) {
      const cfg = await config();
      const tokens = await client.authorizationCodeGrant(cfg, callbackUrl, {
        pkceCodeVerifier: checks.codeVerifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const c = tokens.claims();
      if (!c) throw new Error('The provider returned no ID token');
      return {
        idToken: tokens.id_token,
        claims: {
          iss: c.iss,
          sub: c.sub,
          email: typeof c.email === 'string' ? c.email : undefined,
          emailVerified: isEmailVerified(c.email_verified, settings.trustEmail),
          name: typeof c.name === 'string' ? c.name : undefined,
          preferredUsername: typeof c.preferred_username === 'string' ? c.preferred_username : undefined,
        },
      };
    },

    async logoutUrl(idToken) {
      const cfg = await config();
      if (!cfg.serverMetadata().end_session_endpoint) return null;
      const params: Record<string, string> = {
        post_logout_redirect_uri: settings.postLogoutRedirectUri,
        client_id: settings.clientId,
      };
      if (idToken) params.id_token_hint = idToken;
      return client.buildEndSessionUrl(cfg, params).href;
    },
  };
}
