# Connect caretaker

An **executor** is a [caretaker](https://hyperwindmill.github.io/caretaker-cli/) instance that does the work on its own machine with its own keys. It asks the tracker for work; the tracker never connects to it.

![Two executors connected to the tracker](/screenshots/executors.png)

## Set it up

1. In the tracker, open **Executors** and press **Connect an executor**. Copy the endpoint (`<your tracker>/orchestrator/v1`) and the token. The token is shown once.
2. In caretaker's web or desktop app, open **Settings → Orchestration**, paste both and enable it.
3. Back in the tracker, open a project and **Link an executor**: choose the executor and the caretaker project its tasks go to.
4. **Activate** a task.

caretaker plans, develops and reviews it with its own agents. See [projects & tasks](../work/tasks#give-it-to-an-agent) for what comes back.

caretaker accepts a plain `http://` endpoint only on the same machine, so a tracker that others use needs HTTPS.

## Who approves what

caretaker decides how much it trusts the tracker, in the same settings:

- **Ask me before applying changes** holds every change until you approve it in caretaker. This is the default.
- **Apply automatically** starts the work as it arrives.

::: warning
With automatic approval, whoever can start a task on your executor can have an agent work on your machine. caretaker's own limits, such as the tools an agent may use and [Docker isolation](https://hyperwindmill.github.io/caretaker-cli/guide/autonomous/docker), still apply.
:::

## Who can use an executor

An executor belongs to who connected it. They and the administrators can see it in the list, link it, start tasks on it and revoke it.

Who is not an administrator can link their own executor to a project that has none yet; administrators can link any executor to any project. A project can have several, with a default.

Anyone who sees a task can pause it and comment on it, whoever the executor belongs to.

## The task board for Claude

The [caretaker-tasks board](https://hyperwindmill.github.io/caretaker-cli/guide/integrations/tasks-board) for the Claude desktop app connects the same way, from its **Remote** screen.
