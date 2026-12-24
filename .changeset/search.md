---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Search. Ctrl+K finds tasks from any page by their title, text, checklist, comments, plans and reviews, in Italian and English, whatever the accents; the results page shows where each was found and opens the task there. The boxes on lists and boards search the same way. `"a phrase"` and `-word` work everywhere. API: `GET /api/search`; MCP tool: `task_search`. The database needs the `unaccent` extension, which comes with Postgres and is created at the first start: that start also indexes the existing tasks, about two minutes for 330,000 messages.
