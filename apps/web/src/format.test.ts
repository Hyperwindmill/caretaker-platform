import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checklistProgress, isActiveLike, relativeTime, slugify } from './format';

describe('format', () => {
  it('relativeTime', () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    assert.equal(relativeTime(new Date(2026, 11, 20, 11, 59, 40).toISOString(), now), 'just now');
    assert.equal(relativeTime(new Date(2026, 11, 20, 11, 30).toISOString(), now), '30 min ago');
    assert.equal(relativeTime(new Date(2026, 11, 20, 8, 0).toISOString(), now), '4 h ago');
    assert.equal(relativeTime(new Date(2026, 11, 19, 23, 0).toISOString(), now), 'yesterday');
    assert.equal(relativeTime(new Date(2026, 10, 2).toISOString(), now), 'Nov 2');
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
