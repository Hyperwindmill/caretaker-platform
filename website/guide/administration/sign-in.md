# Sign-in

The tracker signs people in with **OpenID Connect** and stores no passwords. It is meant to work with any provider: Keycloak, Authentik, Zitadel, Entra ID, Google and others.

## Connect your provider

1. In your provider, register a confidential client with
   - redirect URI `<PUBLIC_URL>/api/auth/callback`
   - post-logout redirect URI `<PUBLIC_URL>/`
2. In `.env`, set:

   ```ini
   PUBLIC_URL=https://tracker.example.com
   OIDC_ISSUER=https://id.example.com/realms/team
   OIDC_CLIENT_ID=caretaker-platform
   OIDC_CLIENT_SECRET=…
   OIDC_DISCOVERY_URL=
   OIDC_ALLOW_HTTP=false
   ALLOWED_EMAILS=@example.com
   ```

3. Start it without the `keycloak` profile:

   ```bash
   docker compose up -d --build
   ```

Set a `POSTGRES_PASSWORD` of your own before the first start. Put the tracker behind a reverse proxy with HTTPS: with an `https://` address its session cookies are marked secure.

::: tip Who can sign in
With `ALLOWED_EMAILS` empty, anyone your provider lets in can enter the workspace. With a provider open to everyone, such as Google, always set it. The first person to sign in becomes the administrator.
:::

To have Supabase as both the database and the provider, see [On Supabase](./supabase).

## How people are recognised

A person is recognised by their **verified email**. If your provider gives them another id, or you change provider, they find their user, role and tasks again. An email the provider does not vouch for never opens an existing account.

If you upgrade a tracker that already has users, have them sign in once before you change provider: that is when their email is recorded as verified.

Some providers, Entra ID for one, do not say whether an email is verified. `OIDC_TRUST_EMAIL=true` takes their emails as verified: use it only where people cannot choose their own email.
