---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

An executor belongs to the person who connected it. Everyone sees, links, revokes and starts tasks on their own executors; administrators on all of them, and only they add an executor to a project that has one already. Pausing a task and commenting on it stay open to whoever sees it. Existing executors get their owner from the audit log; one whose owner is unknown is left to the administrators. In the API and MCP, `GET /api/executors` and `executor_list` answer only the executors one manages, a project's `executors` say their name and state, and tasks have `managesExecutor`.
