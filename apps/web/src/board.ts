import type { Task, TaskStatus } from './api';
import { isActiveLike } from './format';

/** What dropping a card in a column does, or why it cannot be done. */
export type Move = { to: 'status'; status: TaskStatus } | { to: 'pause' } | { to: 'resume' } | { to: null; why: string };

type Card = Pick<Task, 'status' | 'executorId' | 'executorTaskId' | 'executorName'>;

/**
 * The rule of the task page, for a drop. A task no executor works on takes
 * the column's first status. Once it was sent to one, its status is the
 * executor's: a person only asks it to pause, or to go on.
 */
export function moveTo(task: Card, statuses: TaskStatus[]): Move {
  if (statuses.includes(task.status)) return { to: null, why: 'Already here' };
  if (!task.executorId) return { to: 'status', status: statuses[0]! };
  const executor = task.executorName ?? 'its executor';
  if (!task.executorTaskId) return { to: null, why: `On its way to ${executor}` };
  if (task.status === 'done') return { to: null, why: `Finished on ${executor}` };
  if (isActiveLike(task.status)) {
    if (statuses.includes('paused')) return { to: 'pause' };
    return { to: null, why: `${executor} is on it: you can only pause it` };
  }
  if (statuses.includes('active') || statuses.includes('planning')) return { to: 'resume' };
  return { to: null, why: `${executor} sets its status: you can only resume it` };
}

/** Why a card cannot leave its place on this board; undefined when it can. */
export function stuck(task: Card, columns: { statuses: TaskStatus[] }[]): string | undefined {
  const others = columns.map((c) => c.statuses).filter((s) => !s.includes(task.status)).map((s) => moveTo(task, s));
  if (others.some((m) => m.to !== null)) return undefined;
  const no = others[0];
  return no && no.to === null ? no.why : 'The board has no other column';
}
