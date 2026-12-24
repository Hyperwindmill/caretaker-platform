# Getting started

Caretaker Platform is a web portal you host yourself: one container for the tracker, one for Postgres. This page gets it running on your computer with a sign-in made for trying it out, then connects a machine that does the work.

::: info Early development
There is no packaged release yet: you run it from the repository, and Docker builds the image.
:::

## Run it

You need Git and Docker.

```bash
git clone https://github.com/Hyperwindmill/caretaker-platform.git
cd caretaker-platform
cp .env.example .env
docker compose --profile keycloak up -d --build
```

Open <http://localhost:9090> and sign in as `dev` / `dev`. The `keycloak` profile starts a small identity provider with that user already in it; its admin console is at <http://localhost:9091> (`admin` / `admin`).

The first person to sign in is the workspace's administrator.

::: warning Only for trying it
The bundled Keycloak has known passwords and runs without HTTPS. Before your team uses the tracker, connect [your own identity provider](../administration/sign-in).
:::

Ports taken? Set `TRACKER_PORT` and `KEYCLOAK_PORT` in `.env`, with `PUBLIC_URL` and `OIDC_ISSUER` to match. The bundled Keycloak only accepts the tracker at `localhost:9090`, so another tracker port needs its redirect address changed there too.

## First task

1. Create a **project** with the **+** beside Projects in the sidebar.
2. Press **New task** and write a title and an objective that says what done looks like.
3. Work on it yourself: set its status, tick its checklist, comment.

That is already a tracker. To have an agent do the work, connect an executor.

## Let an agent do it

1. Install [caretaker](https://hyperwindmill.github.io/caretaker-cli/guide/introduction/getting-started) on the machine that has your code, and set up a [project](https://hyperwindmill.github.io/caretaker-cli/guide/autonomous/projects-and-tasks) in it.
2. [Connect it to the tracker](../connect/caretaker) and link it to your project.
3. Press **Activate** on the task.

Plan, checklist, branch and reviews appear on the task as the work goes on.
