---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Users and groups for large workspaces. The Users and Groups pages are searched, filtered and paged; each group has its own page, with who is in it, who invited them and what the group gives access to. People are invited to a group, several at a time, and are in it at once; a group can have managers, who invite and remove people without being administrators. Giving access to a project, a board or a saved search finds people and groups by writing. In the API `GET /api/members` and `GET /api/groups` answer a page and a total, a group's `members` is a count (the people are at `/api/groups/:id/members`), and people join with `POST /api/groups/:id/invites`.
