import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { moveTo, stuck } from './board';
import type { TaskStatus } from './api';

const mine = (status: TaskStatus) => ({ status, executorId: null, executorTaskId: null, executorName: null });
const sent = (status: TaskStatus) => ({ status, executorId: 'e', executorTaskId: 't', executorName: 'box' });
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

  it('says why a card stays where it is', () => {
    assert.equal(stuck(sent('active'), columns), undefined);
    assert.equal(stuck(mine('draft'), columns), undefined);
    assert.equal(stuck(sent('done'), columns), 'Finished on box');
    assert.equal(stuck({ ...sent('draft'), executorTaskId: null }, columns), 'On its way to box');
    assert.match(stuck(sent('active'), columns.slice(0, 3))!, /box is on it/);
    assert.equal(stuck(mine('draft'), columns.slice(0, 1)), 'The board has no other column');
  });
});
