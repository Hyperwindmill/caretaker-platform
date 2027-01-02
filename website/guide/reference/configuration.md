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

## Local access

For a tracker that caretaker starts for you in Docker, on your own computer. It takes the place of sign-in: with `LOCAL_ACCESS_SECRET` no `OIDC_*` variable is needed, and the tracker stops at startup if there is one. See [who it is for](../administration/access#one-person-on-their-own-computer).

| Variable | |
| --- | --- |
| `LOCAL_ACCESS_SECRET` | Turns local access on. A random secret of at least 32 characters that only caretaker knows: it opens the tickets that let the browser in. |
| `LOCAL_ACCESS_TOKEN` | The owner's [access token](../connect/mcp): `ctp_` and a random secret, at least 32 characters in all. |
| `LOCAL_EXECUTOR_TOKEN` | The token caretaker connects with [as an executor](../connect/caretaker): `cte_` and a random secret, at least 32 characters in all. |

`PUBLIC_URL` must be on `localhost` or `127.0.0.1`. The tracker answers only to requests for `localhost`, `127.0.0.1` or `[::1]`, on any port, and only pages on this computer can show it in a frame. Publish its port on `127.0.0.1` only.

At startup the tracker creates, if they are missing, the owner, their token and an executor named Caretaker. A changed token replaces the one before. One you revoke in the tracker stays revoked until it is changed. Each project caretaker has gets one in the tracker, already linked; if you unlink it, it is not linked again.

To let the browser in, whoever knows the secret asks for a ticket, good once and for 60 seconds, and opens the page with it:

```bash
curl -X POST -H "Authorization: Bearer $LOCAL_ACCESS_SECRET" http://127.0.0.1:9090/api/local/ticket
# {"ticket":"ctt_…"}
# then, in the browser: http://127.0.0.1:9090/api/local/enter?ticket=ctt_…
```

With `&theme=light` or `&theme=dark` the page takes that theme for as long as its tab or frame stays open.

## Connectors

| Variable | |
| --- | --- |
| `SECRETS_KEY` | Encrypts the connectors' tokens. Create it with `openssl rand -base64 32`. Without it connectors are off. |
| `SECRETS_KEY_PREVIOUS` | The old key while you change it: at startup its tokens move to `SECRETS_KEY`. |
| `CONNECTOR_PRIVATE_HOSTS` | Private hosts, addresses or ranges connectors may call, comma separated (`youtrack.lan,10.1.0.0/16`). By default only public `https` addresses. |

Keep `SECRETS_KEY` with your backups, apart from the database. If you lose it, the tokens must be written again.
