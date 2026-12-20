# Changesets

Every pull request that changes the tracker adds a changeset:

```bash
pnpm changeset
```

Pick the packages it touches (server and web are versioned together) and
the bump: `patch` for fixes, `minor` for features, `major` for a breaking
change to the API, the database or the deployment. The summary is one line in
the changelog, written for the people who run the tracker.

To release: `pnpm version-packages`, commit the result, tag `v<version>`.
