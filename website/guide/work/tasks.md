# Projects & tasks

A **project** groups the tasks of one product or repository. Each task gets a short key from it, such as `shop-12`, that names it everywhere.

![A project with its milestones and its tasks](/screenshots/project.png)

## Write a task

**New task** opens a page like the task's own. Only the title is needed. The objective is what an agent works from, so say what done looks like. Text is written in a visual editor and stored as Markdown; the editor's **Markdown** button shows the source.

A task has:

- an **assignee**, the person who follows it;
- an **agent**, which does the work on an executor;
- a **priority**, **labels** and at most one [milestone](./milestones);
- a **checklist**. Write it yourself, or leave it to the planner. What you write before starting goes to the executor with the task.

![A task with its objective, checklist, linked tasks and details](/screenshots/task.png)

## Do it yourself

Set the status from the task's side panel or by dragging its card on a [board](./boards), and tick the checklist as you go.

## Give it to an agent

**Activate** sends the task to an executor linked to the project. If there is more than one you choose which, and the task stays there. From then on status, checklist and branch come from the executor, and every cycle appears in **Activity**: the plan, the developer's notes, the reviews.

- **Comments** go to the executor too, where agents read them as instructions.
- **Edits** to title and objective are forwarded.
- **Pause** stops the work there; you resume it from the same place.

When an agent needs an answer the task becomes `blocked`, with the question on it and in the [inbox](./inbox) of who follows it. Reply, then resume.

## Talk on a task

Type `@` to mention someone, or **Quote** a message to answer it. Every message has its own link. Changes to the task stay in the timeline with who made them and when.

## Link tasks

A task can **depend on** another or **relate to** it. Links are information for people: they do not start or stop anything.
