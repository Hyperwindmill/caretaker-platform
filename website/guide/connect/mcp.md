# Connect an MCP client

The tracker is an MCP server at `<your tracker>/mcp` (Streamable HTTP). From Claude Code, or any other MCP client that can send a header, you can write tasks, search, comment and read your inbox without opening the portal.

In Claude Code and caretaker, [the plugin](./plugin) sets this up for you. For any other client, or to do it by hand:

1. In the tracker, open **Access tokens** and create one. It is shown once.
2. Add the server to your client. For Claude Code:

   ```bash
   claude mcp add --transport http caretaker http://localhost:9090/mcp \
     --header "Authorization: Bearer ctp_…"
   ```

The token acts as you and sees what you see. Every change it makes is recorded under its name, so the history tells your own edits from your client's.

## Configure agents

Agents are configured only through MCP: ask your client to create one with `agent_create`. An agent in the tracker names one on the executor (`executor_agent`), which has the model, the tools and the keys.

## Tools

| Area | Tools |
| --- | --- |
| Tasks | `task_list`, `task_search`, `task_get`, `task_messages`, `task_create`, `task_update`, `task_comment`, `task_activate`, `task_pause`, `task_set_status`, `task_set_checklist`, `task_link`, `task_unlink` |
| Projects | `project_list`, `project_get`, `project_create`, `project_update`, `project_link_executor`, `project_unlink_executor`, `project_set_default_executor` |
| Milestones | `milestone_list`, `milestone_create`, `milestone_update`, `milestone_delete` |
| Boards and searches | `board_list`, `board_get`, `board_create`, `board_update`, `saved_search_list`, `saved_search_create`, `saved_search_update` |
| Inbox and people | `inbox_list`, `inbox_mark_read`, `people_list` |
| Agents and executors | `agent_list`, `agent_create`, `agent_update`, `agent_delete`, `executor_list` |

Tokens, users, groups and access are managed in the portal only.
