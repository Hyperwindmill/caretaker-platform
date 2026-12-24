---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Everything people, agents, executors and connectors create or change now records who created it, who changed it last and when, whichever way the change came in. The task page says who made the last update, and so does the API (`updatedBy`) and MCP. Existing rows take their author from the audit log and the timelines; where those don't tell, it stays unknown. The first start fills them in: with hundreds of thousands of messages it can take a few minutes.
