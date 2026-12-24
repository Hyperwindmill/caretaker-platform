import type { BoardCards, Task, TaskStatus } from './api';
import { isActiveLike } from './format';

/** What dropping a card in a column does, or why it cannot be done. */
export type Move = { to: 'status'; status: TaskStatus } | { to: 'pause' } | { to: 'resume' } | { to: null; why: string };

type Card = Pick<Task, 'status' | 'executorId' | 'executorTaskId' | 'executorName' | 'managesExecutor'>;

/**
 * The rule of the task page, for a drop. A task no executor works on takes
 * the column's first status. Once it was sent to one, its status is the
 * executor's: a person only asks it to pause, or, if they manage the
 * executor, to go on.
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
  if (!task.managesExecutor) return { to: null, why: `Only who connected ${executor}, or an administrator, can resume it` };
  if (statuses.includes('active') || statuses.includes('planning')) return { to: 'resume' };
  return { to: null, why: `${executor} sets its status: you can only resume it` };
}

/** A place for cards on a board: a column, or the backlog before them. */
export type Lane = BoardCards['columns'][number] & { backlog?: { error?: string } };

/** The backlog, when the board has one, and then the columns. */
export const lanesOf = ({ backlog, columns }: BoardCards): Lane[] =>
  backlog ? [{ name: 'Backlog', statuses: ['draft'], total: backlog.total, tasks: backlog.tasks, backlog: { error: backlog.error } }, ...columns] : columns;

/** The cards with one put on top of its new lane, until the server answers. */
export function place(cards: BoardCards, task: Task, lane: number): BoardCards {
  const lanes = lanesOf(cards).map((l, i) => {
    const rest = l.tasks.filter((t) => t.id !== task.id);
    const here = i === lane;
    return { ...l, tasks: here ? [task, ...rest] : rest, total: l.total - (l.tasks.length - rest.length) + (here ? 1 : 0) };
  });
  if (!cards.backlog) return { ...cards, columns: lanes };
  const [first, ...columns] = lanes;
  return { ...cards, backlog: { ...cards.backlog, tasks: first!.tasks, total: first!.total }, columns };
}

/** What dropping a card in a lane does. Between the backlog and a column of drafts the search decides, not the drop. */
export function moveToLane(task: Task, lane: Lane): Move {
  if (task.status === 'draft' && lane.statuses.includes('draft') && !lane.tasks.some((t) => t.id === task.id)) {
    return { to: null, why: lane.backlog ? 'Only what its search finds is here' : 'In the backlog while its search finds it' };
  }
  return moveTo(task, lane.statuses);
}

/** Why a card cannot leave its place on this board; undefined when it can. */
export function stuck(task: Card, columns: { statuses: TaskStatus[] }[]): string | undefined {
  const others = columns.map((c) => c.statuses).filter((s) => !s.includes(task.status)).map((s) => moveTo(task, s));
  if (others.some((m) => m.to !== null)) return undefined;
  const no = others[0];
  return no && no.to === null ? no.why : 'The board has no other column';
}
