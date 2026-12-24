---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Connectors: an administrator connects a YouTrack (address, permanent token, a search in its own syntax) and the issues it finds become external tasks of a project, with title, text and comments kept up to date. The issue's state is shown for information; the task's status stays the tracker's and becomes done when the issue is closed. New **Notes for the agent** on external tasks. Text that changes after a task was sent reaches the executor only when a person sends it. Tokens are encrypted with the new `SECRETS_KEY`: without it connectors are off and nothing else changes. `CONNECTOR_PRIVATE_HOSTS` allows a YouTrack on a private network. MCP: tasks show their `source`, and `task_update` takes `notes_for_agent`.
