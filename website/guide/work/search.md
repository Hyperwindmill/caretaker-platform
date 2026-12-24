# Search

**Ctrl+K** searches from any page: tasks as you type, and the projects and boards to go to. It reads titles, objectives, checklists, comments, plans and reviews. Type a task's key to open it, or press Ctrl+Enter for every result and where it was found. The box on a list or a board searches the same way inside that page.

![Searching for "round" finds a title and a checklist](/screenshots/search.png)

- Word forms are matched in English and Italian: `round` finds "rounding". Other languages are found word by word.
- Accents and capitals do not count.
- `"in quotes"` finds a phrase, `-word` leaves out the tasks that have it.

Nobody finds, or sees counted, what is in a project they cannot see.

## Filters

Filters go among the words, or alone. The box suggests them as you write, and the menus of a list or a board write them too. They are in the page's address, so you can bookmark a search or send it.

| Filter | Takes |
| --- | --- |
| `status:blocked,paused` | one of these statuses |
| `assignee:me` | `me`, `none` or a person's name, in full or in part (`assignee:ada`) |
| `reporter:` | the same, for who created the task |
| `agent:`, `source:` | an agent, a connector, or `none` |
| `project:web` | a project's id or name |
| `label:bug`, `priority:high` | a label (or `none`), a priority |
| `milestone:"First release"` | a milestone's name, or `none` |
| `updated:last-7d`, `created:last-4w` | the last hours (`h`), days (`d`) or weeks (`w`) |

A comma means either; two filters mean both; `-status:done` leaves out. Names with spaces go in quotes, and so does text with a colon in it (`"error:foo"`). A filter that does not exist is reported, not ignored.

## Save a search

Save a search by name from the results page. It is yours until you share it with people, groups or everyone. It is kept as written and runs as whoever opens it: `assignee:me` is them, and they find only the tasks they can see. If something it names is renamed, it says so until you correct it.

A saved search can also be the [backlog of a board](./boards#backlog).
