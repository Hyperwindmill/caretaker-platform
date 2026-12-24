---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Kanban boards. Anyone creates a board over all projects or some, optionally by label, with columns that group the task statuses, and shares it with people, groups or the whole workspace, as viewers or editors. A shared board opens no private project: each person finds only the tasks they see anyway. Dragging a card changes the status of a task no executor works on; a task on an executor can only be paused or resumed, and the board says why. API: `/api/boards`; MCP tools: `board_list`, `board_get`, `board_create`, `board_update`.
