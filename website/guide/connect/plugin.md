# The plugin

The plugin gives your agents the tracker's tools: they find tasks, write them, comment and read your inbox. You give it an address and a token, once. The same plugin works in Claude Code and in caretaker.

Before you install it, open **Access tokens** in the tracker and create one. It is shown once.

## Claude Code

Run these in a session:

```
/plugin marketplace add Hyperwindmill/caretaker-platform
/plugin install caretaker-platform@caretaker-platform
```

It asks for two values:

- **Platform address**: the one you open in the browser, without a final slash, such as `https://tasks.example.com`.
- **Access token**: the one you created. It starts with `ctp_`. Claude Code keeps it with its credentials, not in its settings file.

`/mcp` then lists the server as connected.

## caretaker

Open **Settings → Plugins**, add the repository `https://github.com/Hyperwindmill/caretaker-platform`, install the plugin and fill in the same two values.

::: warning You need a caretaker that reads plugin settings
Support for `userConfig`, the part of a plugin that asks for the address and the token, is still being built. With an older version the MCP server appears but does not connect.
:::

The plugin gives tools to your agents. It does not make caretaker an executor, which takes the tracker's tasks and works on them: that is a separate step, in **Settings → Orchestration**. See [Connect caretaker](./caretaker).

## Who the agents are

Agents act with the name of whoever created the token, and see what that person sees, private projects included. Every change is recorded under the token's name, so the history tells your own edits from theirs. To cut an agent off, revoke its token in **Access tokens**.

## Which tools to allow

The server has 39 tools, about 28 KB of descriptions that go to the model. Where you can choose them one by one, as for an agent in caretaker, these are enough to start:

| Tool | What it does |
| --- | --- |
| `project_list` | Lists the projects |
| `task_search` | Finds tasks by their text and timeline |
| `task_get` | Reads a task |
| `task_messages` | Reads a task's timeline |
| `task_create` | Writes a task |
| `task_comment` | Comments on a task |
| `inbox_list` | Reads your inbox |

The full list is in [MCP clients](./mcp#tools).

::: warning Keep the tools that change things on ask
Let an agent read freely, and have it ask you before it creates, edits, comments or activates. This matters most with [YouTrack](./youtrack) connected: the text of an issue is written by other people and reaches your agent when it reads the task, so it could carry instructions you never gave.
:::

## If it does not connect

- **401, "A personal token is required"**: the token is wrong or was revoked. Create another one and enter it again.
- **404**: check the address. It has no final slash, and no `/mcp`: the plugin adds it.
