# The plugin

The plugin gives your agents the tracker's tools: they find tasks, write them, comment and read your inbox. You give it an address and a token, once. The same plugin works in Claude Code and in caretaker.

In caretaker it can also [create a tracker for you](#a-tracker-of-your-own-in-docker), on your computer.

To use a tracker you already have, open **Access tokens** there before you install the plugin, and create one. It is shown once.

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
It comes in the first version after 0.69.0. With an older one the MCP server appears but does not connect, and there is no **Create** button.
:::

The plugin gives tools to your agents. With a tracker you already have, it does not make caretaker an executor, which takes the tracker's tasks and works on them: that is a separate step, in **Settings → Orchestration**. See [Connect caretaker](./caretaker).

## A tracker of your own, in Docker

If you have no tracker yet and Docker is on this computer, caretaker can make one:

1. Install the plugin as above, leave its two values empty and turn on its extensions.
2. Under the plugin, press **Create**. The first time it builds the tracker, which takes about a minute.
3. Open **Platform** in caretaker's menu. You are already signed in.

caretaker then does the rest. It fills in the address and the token, connects itself as an executor, and your caretaker projects appear in the tracker, already linked. If caretaker already takes its work from another tracker, that one stays and the box says so.

::: warning Tasks start without asking
caretaker takes work from this tracker without a confirmation for each task: activating one has an agent work on your computer. You can change it in **Settings → Orchestration**.
:::

The tracker runs until you press **Stop**, and starts again with caretaker. Its data stays when you stop it, update it or remove the plugin; **Delete** erases it.

It is [for one person on their own computer](../administration/access#one-person-on-their-own-computer). For a team, [install the tracker](../introduction/getting-started) with its own sign-in.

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
