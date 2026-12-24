import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { taskSources } from '../db/schema.js';
import type { Actor } from './projects.js';
import { addComment, appendMessage, getTask, updateTask, type TaskMessageView, type TaskPatch, type TaskView } from './tasks.js';
import { forwardToExecutor, withNotes } from './orchestrator.js';
import { conflict } from './errors.js';

/**
 * What a person does to a task, from any client (web or MCP): the change
 * here, and its copy to the executor when the task lives on one.
 */
export async function editTask(db: Db, actor: Actor, key: string, patch: TaskPatch): Promise<TaskView> {
  const before = await getTask(db, actor.principal.workspaceId, key);
  const task = await updateTask(db, actor, key, patch);
  // The text the executor has: on an external task a newer one waits for a person to send it.
  const has = before.source?.outdated ?? { title: before.title, objective: before.objective };
  const sent = {
    title: task.title !== before.title ? task.title : has.title,
    objective: task.objective !== before.objective ? task.objective : has.objective,
  };
  const details: { title?: string; objective?: string } = {};
  if (task.title !== before.title) details.title = task.title;
  if (task.objective !== before.objective || task.agentNotes !== before.agentNotes) {
    details.objective = withNotes(sent.objective, task.agentNotes);
  }
  if (Object.keys(details).length === 0) return task;
  if ((await forwardToExecutor(db, task, details)) && task.source) {
    await db.update(taskSources).set({ sent }).where(eq(taskSources.taskId, task.id));
    return getTask(db, actor.principal.workspaceId, key);
  }
  return task;
}

/**
 * Sends the executor the title and text that changed in the external
 * tracker after the task left. Nothing written there reaches an agent
 * unless a person decides it: this is that decision, so no agent makes it
 * (it is not offered through MCP).
 */
export async function sendNewText(db: Db, actor: Actor, key: string): Promise<TaskView> {
  const { workspaceId, userId, name } = actor.principal;
  const task = await getTask(db, workspaceId, key);
  if (!task.source?.outdated) throw conflict('The executor already has this text');
  const sent = { title: task.title, objective: task.objective };
  if (!(await forwardToExecutor(db, task, { title: task.title, objective: withNotes(task.objective, task.agentNotes) }))) {
    throw conflict(`${task.executorName ?? 'The executor'} was revoked`);
  }
  await db.update(taskSources).set({ sent }).where(eq(taskSources.taskId, task.id));
  await db.transaction((tx) =>
    appendMessage(tx, task, {
      type: 'system',
      authorKind: 'user',
      authorUserId: userId,
      content: `${name} sent the new text to ${task.executorName}.`,
      meta: { event: 'send-text', client: actor.client },
    }),
  );
  return getTask(db, workspaceId, key);
}

export async function commentOnTask(db: Db, actor: Actor, key: string, content: string, quote?: number): Promise<TaskMessageView> {
  const task = await getTask(db, actor.principal.workspaceId, key);
  const forwarded = !!task.executorTaskId;
  const { message, outgoing } = await addComment(db, actor, task.key, content, { forwarded, quote });
  if (forwarded) await forwardToExecutor(db, task, { comment: outgoing });
  return message;
}
