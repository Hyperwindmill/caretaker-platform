# Users, groups & access

## Users

People appear under **Administration → Users** the first time they sign in. Roles live in the tracker, whatever your identity provider says:

- **Administrators** manage users, create groups, set up connectors and see every project. There can be several, and there is always at least one.
- **Members** are everyone else.

A person who leaves is deactivated: they are signed out, their access tokens stop working, and what they wrote stays.

## Private projects

A project is open to the whole workspace, or **private**. A private project, its tasks and anything about them are seen only by the people and groups given access and by administrators, in the portal and through MCP. To the others it does not exist: not in searches, not in counts, not on a shared board.

Whoever creates a project is its **manager**. Managers edit it, name other managers and decide who sees it, from the button in the project's header.

## Groups

A group gives several people access at once. Administrators create groups. A group's **managers** invite people to it, remove them and name other managers. Who is invited is in at once, and the invite says which private projects and boards that opens to them.

![A group with a manager and a member](/screenshots/group.png)

## One person on their own computer

A tracker that [caretaker creates for you](../connect/plugin#a-tracker-of-your-own-in-docker) has no sign-in: caretaker lets you in as its only user and administrator. **Local access is for one person on their own computer.** For a team, [install the tracker](../introduction/getting-started) with [its own sign-in](./sign-in).

## Enforced by the database

Which workspace and which projects a person can see is checked by Postgres itself, with row-level security on every table that holds team data. Every request runs as a role that cannot read past those rules, so a mistake in a query does not show someone else's tasks.

## Kept on record

Each project, task and group keeps who created it, who changed it last, and when. Personal and executor tokens are stored only as hashes, and connectors' tokens are encrypted.
