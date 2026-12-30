# Configuration

The tracker reads its settings from the environment. With Docker Compose they go in `.env`; start from `.env.example`.

## Address and ports

| Variable | |
| --- | --- |
| `PUBLIC_URL` | The address browsers use. With `https://` session cookies are `Secure`. |
| `TRACKER_PORT` | The tracker's port on the host. Default `9090`. |
| `KEYCLOAK_PORT` | The development Keycloak's port on the host. Default `9091`. |
| `AUTH_PORT`, `AUTH_URL` | Only with [the Supabase compose file](../administration/supabase): the sign-in page's port on the host (default `9091`) and its address. |

## Database

| Variable | |
| --- | --- |
| `POSTGRES_PASSWORD` | The password of the bundled Postgres, set at its first start. |
| `DATABASE_URL` | Postgres connection string. The compose file sets it for the bundled database. |

Search needs the `unaccent` extension, which comes with Postgres and is created by the tracker. Its database user must own the database or be allowed to create extensions there. The first start after an upgrade that adds search indexes what is already there: seconds for most, about two minutes in a test with 330,000 messages.

## Sign-in

See [Sign-in](../administration/sign-in).

| Variable | |
| --- | --- |
| `OIDC_ISSUER` | The provider's issuer URL. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The client. Without a secret the tracker acts as a public client (PKCE only). |
| `OIDC_DISCOVERY_URL` | Only when the tracker reaches the provider at another address than browsers do. |
| `OIDC_SCOPES` | Default `openid profile email`. |
| `OIDC_TRUST_EMAIL` | `true` takes emails as verified when the provider sends no `email_verified` claim. Only for a provider where people cannot choose their own email. |
| `OIDC_ALLOW_HTTP` | `true` allows a plain-http provider. Development only. |
| `ALLOWED_EMAILS` | Emails or `@domains` allowed in, comma separated (`ada@example.com,@example.org`). Matched against verified emails only. Empty: anyone the provider lets in. |

## Connectors

| Variable | |
| --- | --- |
| `SECRETS_KEY` | Encrypts the connectors' tokens. Create it with `openssl rand -base64 32`. Without it connectors are off. |
| `SECRETS_KEY_PREVIOUS` | The old key while you change it: at startup its tokens move to `SECRETS_KEY`. |
| `CONNECTOR_PRIVATE_HOSTS` | Private hosts, addresses or ranges connectors may call, comma separated (`youtrack.lan,10.1.0.0/16`). By default only public `https` addresses. |

Keep `SECRETS_KEY` with your backups, apart from the database. If you lose it, the tokens must be written again.
