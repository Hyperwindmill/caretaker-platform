---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Users, groups and private projects. The Users page lists who signed in, and administrators change roles and deactivate people; the Groups page puts people together. A project can be private: only the people and groups given access see it and its tasks, in the portal and through MCP. The first person to sign in, until now called owner with no added powers, is an administrator; the role is the tracker's own, not the identity provider's. After the upgrade every project stays visible to the whole workspace, and an administrator chooses its managers. In the API the role `owner` is now `admin`.
