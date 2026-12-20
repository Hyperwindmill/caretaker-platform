---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

A project can have several executors, each with the project id it uses there, and one of them is the default. A task chooses its executor when it is activated (the default unless another is picked) and stays on it, as protocol v1 requires. Web: the project header manages the executors and the default; the task page offers the choice next to Activate. API: `PUT`/`DELETE /api/projects/:slug/executors/:executorId`, `PUT /api/projects/:slug/default-executor`, and an optional `executorId` on `POST /api/tasks/:key/activate`; `PUT /api/projects/:slug/executor` is gone, and projects show `executors` and `defaultExecutorId` instead of `executorId` and `executorProjectId`. MCP: `project_link_executor` adds a link (with `default`), new `project_unlink_executor` and `project_set_default_executor`, and an `executor` argument on `task_activate` and `task_create`. Existing links migrate to the new table and become the default.
