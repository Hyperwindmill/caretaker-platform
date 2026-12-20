---
"@caretaker-platform/server": minor
"@caretaker-platform/web": minor
---

People set the status of a task that no executor works on: a status picker on the task page, `PUT /api/tasks/:key/status` and the MCP tool `task_set_status`. Once a task is sent to an executor its status comes from there, as before.
