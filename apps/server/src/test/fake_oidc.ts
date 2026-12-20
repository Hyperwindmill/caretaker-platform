import type { LoginChecks, OidcClaims, OidcProvider } from '../auth/oidc.js';

/**
 * Stands in for an OpenID Provider. `startLogin` returns a URL whose query
 * already carries the code the callback will use; `nextClaims` decides who
 * signs in.
 */
export function createFakeOidc() {
  let nextClaims: OidcClaims = { iss: 'https://idp.test', sub: 'ada', email: 'ada@example.com', emailVerified: true, name: 'Ada' };
  const issued = new Map<string, LoginChecks>();
  const provider: OidcProvider & { signInAs(claims: OidcClaims): void } = {
    signInAs(claims) {
      nextClaims = claims;
    },
    async startLogin() {
      const checks = { state: `s${issued.size}`, nonce: `n${issued.size}`, codeVerifier: `v${issued.size}` };
      issued.set(checks.state, checks);
      return { url: `https://idp.test/auth?state=${checks.state}`, checks };
    },
    async finishLogin(url, checks) {
      if (url.searchParams.get('state') !== checks.state) throw new Error('state mismatch');
      if (url.searchParams.get('code') !== 'good') throw new Error('bad code');
      return { claims: nextClaims, idToken: `id-token-for-${nextClaims.sub}` };
    },
    async logoutUrl(idToken) {
      return `https://idp.test/logout?id_token_hint=${idToken ?? ''}`;
    },
  };
  return provider;
}
