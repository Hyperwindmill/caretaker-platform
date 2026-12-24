---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Filters written in the search: `status:blocked,paused`, `assignee:me`, `project:`, `label:`, `priority:`, `milestone:`, `agent:`, `reporter:`, `source:`, `updated:last-7d`, `created:last-4w`, and a minus in front to leave out. They work in Ctrl+K, the results page, lists, boards and the MCP tools, with suggestions while writing. The menus of a list or a board write the same filters, and the page's address keeps them. A filter that does not exist, or a name nobody has, is an error instead of an empty result; text with a colon, like `error:foo`, goes in quotes. API: `GET /api/search/filters`.
