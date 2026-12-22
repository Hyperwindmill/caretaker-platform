import type { Db } from '../db/client.js';
import type { Actor } from './projects.js';
import { addComment, getTask, updateTask, type TaskMessageView, type TaskPatch, type TaskView } from './tasks.js';
import { forwardToExecutor } from './orchestrator.js';

/**
 * What a person does to a task, from any client (web or MCP): the change
 * here, and its copy to the executor when the task lives on one.
 */
export async function editTask(db: Db, actor: Actor, key: string, patch: TaskPatch): Promise<TaskView> {
  const before = await getTask(db, actor.principal.workspaceId, key);
  const task = await updateTask(db, actor, key, patch);
  const details: { title?: string; objective?: string } = {};
  if (task.title !== before.title) details.title = task.title;
  if (task.objective !== before.objective) details.objective = task.objective;
  if (Object.keys(details).length) await forwardToExecutor(db, task, details);
  return task;
}

export async function commentOnTask(db: Db, actor: Actor, key: string, content: string, quote?: number): Promise<TaskMessageView> {
  const task = await getTask(db, actor.principal.workspaceId, key);
  const forwarded = !!task.executorTaskId;
  const { message, outgoing } = await addComment(db, actor, task.key, content, { forwarded, quote });
  if (forwarded) await forwardToExecutor(db, task, { comment: outgoing });
  return message;
}
