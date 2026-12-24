import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checklistProgress, daysUntil, isActiveLike, milestonePercent, milestoneState, milestoneTiming, relativeTime, slugify } from './format';

describe('format', () => {
  it('relativeTime', () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    assert.equal(relativeTime(new Date(2026, 11, 20, 11, 59, 40).toISOString(), now), 'just now');
    assert.equal(relativeTime(new Date(2026, 11, 20, 11, 30).toISOString(), now), '30 min ago');
    assert.equal(relativeTime(new Date(2026, 11, 20, 8, 0).toISOString(), now), '4 h ago');
    assert.equal(relativeTime(new Date(2026, 11, 19, 23, 0).toISOString(), now), 'yesterday');
    assert.equal(relativeTime(new Date(2026, 10, 2).toISOString(), now), 'Nov 2');
  });

  it('daysUntil counts calendar days, whatever the hour', () => {
    assert.equal(daysUntil('2026-12-24', new Date(2026, 11, 24, 23, 59)), 0);
    assert.equal(daysUntil('2026-12-25', new Date(2026, 11, 24, 23, 59)), 1);
    assert.equal(daysUntil('2026-12-23', new Date(2026, 11, 24, 0, 1)), -1);
    assert.equal(daysUntil('2027-04-01', new Date(2027, 2, 1)), 31);
  });

  it('a milestone changes state as its date comes closer, unless all is done', () => {
    const now = new Date(2026, 11, 24, 9);
    const m = (dueDate: string, done = 1, total = 3, closedAt: string | null = null) => ({ dueDate, done, total, closedAt });
    const both = (x: ReturnType<typeof m>) => [milestoneState(x, now), milestoneTiming(x, now)];
    assert.deepEqual(both(m('2027-01-08')), ['ahead', '15 days left']);
    assert.deepEqual(both(m('2027-01-07')), ['near', '14 days left']);
    assert.deepEqual(both(m('2026-12-27')), ['soon', '3 days left']);
    assert.deepEqual(both(m('2026-12-24')), ['soon', 'Due today']);
    assert.deepEqual(both(m('2026-12-23')), ['overdue', '1 day late']);
    assert.deepEqual(both(m('2026-12-01', 3)), ['complete', 'Completed']);
    assert.deepEqual(both(m('2026-12-01', 0, 0)), ['overdue', '23 days late']);
    assert.deepEqual(both(m('2026-12-01', 1, 3, '2026-12-02')), ['closed', 'Closed']);
  });

  it('milestonePercent says 100 only when all is done', () => {
    assert.equal(milestonePercent({ done: 0, total: 0 }), 0);
    assert.equal(milestonePercent({ done: 299, total: 300 }), 99);
    assert.equal(milestonePercent({ done: 3, total: 3 }), 100);
  });

  it('isActiveLike', () => {
    assert.ok(isActiveLike('reviewing'));
    assert.ok(!isActiveLike('paused'));
  });

  it('checklistProgress counts skipped as done', () => {
    assert.deepEqual(checklistProgress([{ status: 'done' }, { status: 'skipped' }, { status: 'pending' }]), {
      done: 2,
      total: 3,
    });
  });

  it('slugify gives a valid project slug', () => {
    assert.equal(slugify('My API v2'), 'my-api-v2');
    assert.equal(slugify('  Città Ünica  '), 'citta-unica');
    assert.equal(slugify('42 things'), 'things');
    assert.equal(slugify('!!!'), '');
  });
});
