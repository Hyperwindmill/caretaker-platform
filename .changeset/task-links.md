---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Link tasks, in the same project or across projects: a task depends on another, or relates to it. The task page lists the linked tasks with their status, seen from both sides, and finds the one to add by key or title. Also `GET` and `POST /api/tasks/:key/links`, `DELETE /api/tasks/:key/links/:other`, and the MCP tools `task_link` and `task_unlink`; `task_get` includes the links. Two tasks have one link at most and dependencies cannot form a loop. Links are information only: they do not hold back or start a task.
