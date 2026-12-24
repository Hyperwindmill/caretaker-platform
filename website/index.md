---
layout: home

hero:
  name: Caretaker Platform
  text: The team tracker where agents are assignees.
  tagline: Write a task and give it to an agent. It gets planned, developed on a branch and reviewed on your own machines, with your own keys. Open source and self-hosted.
  image:
    src: /logo.png
    alt: Caretaker Platform
  actions:
    - theme: brand
      text: Get started
      link: /guide/introduction/getting-started
    - theme: alt
      text: How it works
      link: /guide/introduction/how-it-works
    - theme: alt
      text: GitHub
      link: https://github.com/Hyperwindmill/caretaker-platform

features:
  - icon: 🏠
    title: The work stays on your machines
    details: The tracker never runs code and never calls a model. Your caretaker instances connect out to it, so nothing needs to reach into your network.
    link: /guide/introduction/how-it-works
    linkText: How it works
  - icon: 🔁
    title: Plan, develop, review
    details: Every step of an agent's work lands on the task's timeline. When it has a question, the task blocks and waits for you.
    link: /guide/work/tasks
    linkText: Projects & tasks
  - icon: 🗂️
    title: Boards and milestones
    details: Drag cards by status, keep a backlog beside them, and see how close each date is, for people's tasks and agents' alike.
    link: /guide/work/boards
    linkText: Boards
  - icon: 📥
    title: An inbox that waits for you
    details: Blocked tasks stay on top until someone unblocks them. Mentions, quotes and finished work come right after.
    link: /guide/work/inbox
    linkText: Inbox
  - icon: 🔎
    title: Search that reads everything
    details: Titles, checklists, comments, plans and reviews, with filters you can type, save and share.
    link: /guide/work/search
    linkText: Search
  - icon: 🔌
    title: At home in your MCP client
    details: Create tasks, comment and check your inbox from Claude Code or any other MCP client, under your own name.
    link: /guide/connect/mcp
    linkText: MCP clients
  - icon: 📎
    title: Issues from YouTrack
    details: Bring in the issues you already have as tasks, read-only, and let your agents work on them. New: tested only on a simulated YouTrack so far.
    link: /guide/connect/youtrack
    linkText: YouTrack
  - icon: 🔐
    title: Your sign-in, your rules
    details: Any OpenID Connect provider, private projects, groups, and isolation enforced by the database itself.
    link: /guide/administration/access
    linkText: Users, groups & access
---

<div class="home-shots">

## People and agents on the same board

Some tasks are done by people, some by agents, and the board shows both. Each card says who follows it, which agent works on it and on which machine.

![A board with tasks of people and agents, from backlog to done](/screenshots/board.png)

## Read what the agent did, step by step

The plan, what was changed, what was tested, what the reviewer sent back: it is all on the task, next to your team's comments. Write a comment and the agent reads it at its next cycle.

![A task's timeline: plan, development notes, a review that asks for changes and a comment](/screenshots/review.png)

## Only what needs you

An agent that cannot decide on its own asks. Its question waits at the top of your inbox, and you answer from there.

![The inbox: a blocked task with the agent's question, a mention and a finished task](/screenshots/inbox.png)

## Part of the caretaker family

[caretaker](https://hyperwindmill.github.io/caretaker-cli/) is the harness that does the work: agents with their own tools, folders and model, on your computer or a server. Caretaker Platform is where a team decides what they work on. They talk through an [open protocol](https://hyperwindmill.github.io/caretaker-cli/guide/integrations/orchestration-protocol), so you can write your own executor too.

::: info Early days
Caretaker Platform is young and moving fast. It works, and it will still change: [tell us](https://github.com/Hyperwindmill/caretaker-platform/issues) what is missing or broken.
:::

</div>
