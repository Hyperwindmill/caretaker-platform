---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

People write the checklist of a task no executor works on: add, tick, reword and remove items on the task page, with `PUT /api/tasks/:key/checklist` or the MCP tool `task_set_checklist`. Each change leaves a timeline entry, and quick edits by the same person are merged into one, as with status moves. When the task is activated its checklist goes to the executor with it, and from then on the checklist is the executor's.
