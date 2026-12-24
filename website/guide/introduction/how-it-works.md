# How it works

The tracker holds the tasks, the people and the history. The work happens somewhere else: on **executors**, the machines where [caretaker](https://hyperwindmill.github.io/caretaker-cli/) runs with your code and your keys.

## Every connection starts at the executor

An executor asks the tracker for work every few seconds over HTTPS, does it, and sends back what happened. The tracker never opens a connection to a machine or a repository. This means:

- executors work behind a firewall or a home router, with no port to open;
- the tracker never sees your model keys or your repository credentials;
- the tracker runs no code and calls no model, so it has no model bill of its own.

The only outside systems the tracker calls are your identity provider and the other trackers an administrator [connects](../connect/youtrack), read-only.

## Who decides what

| The tracker owns | The executor owns |
| --- | --- |
| Title and objective | Status |
| Priority, labels, milestone | Checklist |
| Assignee and agent | Branch |
| Links between tasks | Plans, notes and reviews |

As long as a task has not been sent to an executor, its status and checklist are yours to change. From then on they show what the executor reports. You can still comment, edit the title and objective, and pause or resume it.

## The life of a task

| Status | Meaning |
| --- | --- |
| `draft` | Written, not started. |
| `planning` | A planner reads the code and writes the plan. |
| `active` | Being worked on, by a person or by an agent. |
| `reviewing` | A reviewer checks the work before it can finish. |
| `paused` | Stopped by someone. |
| `blocked` | Waiting for an answer; the reason is on the task. |
| `done` | Finished. |

The statuses are the same everywhere and cannot be configured. Boards let you group them in the columns you like.

Planning and review follow the caretaker project's own settings: see [projects and tasks](https://hyperwindmill.github.io/caretaker-cli/guide/autonomous/projects-and-tasks) on caretaker's site.

## An open protocol

Executors speak caretaker's [orchestration protocol](https://hyperwindmill.github.io/caretaker-cli/guide/integrations/orchestration-protocol), version 1. Besides caretaker itself, the [task board for the Claude desktop app](https://hyperwindmill.github.io/caretaker-cli/guide/integrations/tasks-board) speaks it, and you can write another.
