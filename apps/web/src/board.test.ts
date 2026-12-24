import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lanesOf, moveTo, moveToLane, place, stuck } from './board';
import type { BoardCards, Task, TaskStatus } from './api';

const mine = (status: TaskStatus) => ({ status, executorId: null, executorTaskId: null, executorName: null, managesExecutor: false });
const sent = (status: TaskStatus) => ({ status, executorId: 'e', executorTaskId: 't', executorName: 'box', managesExecutor: true });
const columns = (['draft', 'active,planning', 'reviewing', 'paused,blocked', 'done'] as const).map((s) => ({
  statuses: s.split(',') as TaskStatus[],
}));

describe('moving cards', () => {
  it('gives a task without an executor the first status of the column', () => {
    assert.deepEqual(moveTo(mine('draft'), ['active', 'planning']), { to: 'status', status: 'active' });
    assert.deepEqual(moveTo(mine('done'), ['draft']), { to: 'status', status: 'draft' });
    assert.equal(moveTo(mine('planning'), ['active', 'planning']).to, null);
  });

  it('only pauses or resumes a task on an executor', () => {
    const all = (s: TaskStatus) => columns.map((c) => moveTo(sent(s), c.statuses).to);
    assert.deepEqual(all('active'), [null, null, null, 'pause', null]);
    assert.deepEqual(all('reviewing'), [null, null, null, 'pause', null]);
    assert.deepEqual(all('blocked'), [null, 'resume', null, null, null]);
    assert.deepEqual(all('done'), [null, null, null, null, null]);
  });

  it('resumes only on an executor one manages, and still pauses', () => {
    const theirs = (s: TaskStatus) => ({ ...sent(s), managesExecutor: false });
    assert.match(stuck(theirs('blocked'), columns) ?? '', /administrator/);
    assert.equal(stuck(theirs('active'), columns), undefined);
  });

  it('says why a card stays where it is', () => {
    assert.equal(stuck(sent('active'), columns), undefined);
    assert.equal(stuck(mine('draft'), columns), undefined);
    assert.equal(stuck(sent('done'), columns), 'Finished on box');
    assert.equal(stuck({ ...sent('draft'), executorTaskId: null }, columns), 'On its way to box');
    assert.match(stuck(sent('active'), columns.slice(0, 3))!, /box is on it/);
    assert.equal(stuck(mine('draft'), columns.slice(0, 1)), 'The board has no other column');
  });

  it('takes cards out of the backlog and back', () => {
    const card = (id: string, status: TaskStatus) => ({ id, ...mine(status) }) as Task;
    const [a, b, c] = [card('a', 'draft'), card('b', 'draft'), card('c', 'active')];
    const cards: BoardCards = {
      backlog: { total: 1, tasks: [a] },
      columns: [
        { name: 'Next', statuses: ['draft'], total: 1, tasks: [b] },
        { name: 'Doing', statuses: ['active'], total: 1, tasks: [c] },
      ],
      elsewhere: 0,
    };
    const lanes = lanesOf(cards);
    const does = (t: Task) => lanes.map((l) => moveToLane(t, l)).map((m) => (m.to === 'status' ? m.status : m.to === null ? m.why : m.to));
    assert.deepEqual(does(a), ['Already here', 'In the backlog while its search finds it', 'active']);
    assert.deepEqual(does(b), ['Only what its search finds is here', 'Already here', 'active']);
    assert.deepEqual(does(c), ['draft', 'draft', 'Already here']);
    const moved = place(cards, { ...a, status: 'active' }, 2);
    assert.deepEqual(lanesOf(moved).map((l) => [l.name, l.total, l.tasks.map((t) => t.id)]), [['Backlog', 0, []], ['Next', 1, ['b']], ['Doing', 2, ['a', 'c']]]);
    assert.equal(lanesOf(place({ ...cards, backlog: null }, { ...b, status: 'active' }, 1)).length, 2);
  });
});
