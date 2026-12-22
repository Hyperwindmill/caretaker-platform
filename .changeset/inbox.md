---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

An inbox for each person, where the portal now opens: the blocked tasks you follow, with reply and resume in place, and what is new on your tasks (comments, assignments, finished tasks, problems). A comment can quote a message and mention people with `@`; both reach the person on any task, and every message has its own address. A task now has an assignee, the person who follows it, next to its agent. In the MCP server `assignee` now means the person and the new `agent` the agent: clients that passed an agent as `assignee` must pass it as `agent`. New MCP tools: `people_list`, `inbox_list`, `inbox_mark_read`; `task_comment` takes `quote`.
