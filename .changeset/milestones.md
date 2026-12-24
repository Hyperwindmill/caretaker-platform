---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Milestones. A project can have milestones, each with a due date, and a task can belong to one of them. The project page shows them above the tasks with the percentage of tasks done and a colour for how close the date is: green, yellow from 14 days before, orange from 3 days before, red when late, blue once every task is done. Choosing one shows only its tasks. The task page, the task list and the project cards show it too. Agents manage them through MCP with `milestone_list`, `milestone_create`, `milestone_update` and `milestone_delete`, and the `milestone` field of the task tools.
