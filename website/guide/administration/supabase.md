# On Supabase

The repository has a second compose file, `docker-compose.supabase.yml`, that runs the tracker on [Supabase](https://supabase.com): its Postgres as the database and its Auth as the sign-in provider, in place of plain Postgres and Keycloak. It is an optional reference. The tracker itself is the same, and any other [OpenID Connect provider](./sign-in) keeps working.

::: warning Supabase Auth as a provider is in beta
Supabase marks its [OAuth 2.1 server](https://supabase.com/docs/guides/auth/oauth-server) as beta. The compose file pins the versions it was tested with.
:::

## Run it

```bash
docker compose -f docker-compose.supabase.yml up -d --build
docker compose -f docker-compose.supabase.yml run --rm user ada@example.com "Ada Lovelace"
```

The second command asks for a password and creates the user. Then open <http://localhost:9090>: the first person to sign in is the workspace's administrator.

There are no users to begin with and nobody can sign up alone. The same command adds the others, and gives a new password to someone who already has a user. There is no password reset by email.

It has its own data: nothing moves here from the default compose file. Set your own `POSTGRES_PASSWORD` (letters and digits) in `.env` before the first start.

## What runs

| Service | |
| --- | --- |
| `db` | Supabase's Postgres. The tracker has a database and a role of its own in it, `caretaker`. |
| `auth` | Supabase Auth, with its OpenID Connect server on. |
| `login` | The sign-in and consent page, since Supabase Auth has none, with Auth behind it at `/auth/v1`. |
| `tracker` | The tracker. |

`keys` and `client` run and stop: they create the signing keys and register the tracker with Supabase Auth. The rest of Supabase (Studio, Data API, Storage, Realtime) is left out because the tracker does not use it.

## With your team

Put a reverse proxy with HTTPS in front of both ports, then set in `.env`:

```ini
PUBLIC_URL=https://tracker.example.com
AUTH_URL=https://id.example.com
OIDC_ALLOW_HTTP=false
```

`TRACKER_PORT` and `AUTH_PORT` change the ports on the host (`9090` and `9091`). The tracker calls Supabase Auth at `AUTH_URL`, so its container must reach that address too.

::: danger Before you open sign-up
The tracker trusts the emails Supabase Auth calls verified. With `GOTRUE_MAILER_AUTOCONFIRM` on, Auth calls every email verified without checking it, and anyone could sign up as one of your colleagues. If you turn sign-up on, configure SMTP, leave autoconfirm off and set `ALLOWED_EMAILS`.
:::

## If you already have a Supabase

This has not been tried on a full Supabase or on the hosted one. What we learned building this file should carry over:

- **Give the tracker its own database**, as `deploy/supabase/database.sql` does. In the `postgres` database, Supabase's default permissions can open the tracker's tables to its Data API. The `sessions` table has no row-level security, so whoever holds the public key could write themselves a session.
- Connect directly or through the session pooler, not the transaction pooler.
- Supabase Auth needs an asymmetric signing key, the OAuth server turned on, and a page for sign-in and consent. The one in `deploy/supabase/login` calls Auth without an API key, which a full Supabase asks for.
- Register the tracker as a confidential client with `client_secret_post`, and set `OIDC_ISSUER` to `https://<your-supabase>/auth/v1`.
