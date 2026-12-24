---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Saved searches, and a backlog for boards. A search, its filters included, is saved by name from the results page and stays in the sidebar; it is shared with people, groups or the whole workspace, as viewers or editors. Whoever opens it runs it as themselves: they find only the tasks they see, and `me` is them. A board can take its backlog from a saved search: the draft tasks it finds wait beside the columns, and dragging one into a column starts it. API: `/api/searches`, `backlogSearchId` on boards, `backlog` in a board's cards; MCP tools: `saved_search_list`, `saved_search_create`, `saved_search_update`, and `backlogSearchId` on `board_create` and `board_update`.
