import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lineDiff } from './diff';

describe('line diff', () => {
  const marks = (a: string, b: string) => lineDiff(a, b).map((l) => ({ same: ' ', added: '+', removed: '-' })[l.kind] + l.text);

  it('shows what was removed, then what was added in its place', () => {
    assert.deepEqual(marks('a\nb\nc', 'a\nB\nc\nd'), [' a', '-b', '+B', ' c', '+d']);
    assert.deepEqual(marks('x', 'x'), [' x']);
    assert.deepEqual(marks('', 'new'), ['-', '+new']);
  });
});
