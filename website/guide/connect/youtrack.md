# Issues from YouTrack

If your issues live in YouTrack, a connector brings them in as **external tasks**, so that your agents can work on them. It only reads: nothing is written to YouTrack.

![A project with two tasks that come from YouTrack](/screenshots/external.png)

::: warning Not tried on a real YouTrack yet
So far the connector has been tested only against a simulated YouTrack. If you try it on yours and something does not add up, please [open an issue](https://github.com/Hyperwindmill/caretaker-platform/issues).
:::

## Set it up

1. Set [`SECRETS_KEY`](../reference/configuration#connectors) and restart the tracker. It encrypts the connectors' tokens.
2. In YouTrack, create a permanent token (profile → Account Security) for an account that sees only what you want here.
3. In the tracker, an administrator opens **Administration → Connectors** and adds one: name, address, token, a search in YouTrack's own syntax (`project: PAY #Unresolved`) and the project the tasks go to. **Test** says how many issues it finds.

## What stays in sync

Every five minutes title, text and comments follow YouTrack, and are changed there. Status, priority, labels, assignee, agent and links are yours. The issue's own state is shown next to its code, for information.

- When the issue is closed, the task becomes done, and an executor working on it is asked to stop.
- When it is reopened, who follows the task is told, and decides.
- Imported issues are followed even when the search no longer finds them.
- Comments restricted to a group in YouTrack are not imported.

## What an agent gets to read

What someone writes in YouTrack never reaches an agent by itself. An agent gets the text you see when you activate the task. If it changes later, you choose to send the new one. A comment from YouTrack reaches the agent only if you quote it.

**Notes for the agent** are your own instructions on an external task. They stay in the tracker and go to the agent after the objective.
