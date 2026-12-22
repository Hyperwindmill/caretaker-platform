import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findMentions } from './people.js';
import { excerpt } from './text.js';

const people = [
  { id: '1', name: 'Ada Lovelace' },
  { id: '2', name: 'Ada' },
  { id: '3', name: 'Bruno De Luca' },
  { id: '4', name: 'Marta Rossi' },
  { id: '5', name: 'Marta Bianchi' },
  { id: '6', name: 'dev_user' },
];
const ids = (text: string) => findMentions(text, people).map((m) => m.userId).sort();

describe('mentions', () => {
  it('finds people by full name, or by first name when it is one person', () => {
    assert.deepEqual(ids('ask @Ada Lovelace'), ['1']);
    assert.deepEqual(ids('ask @ada, and @Ada Lovelace'), ['1', '2']);
    assert.deepEqual(ids('@bruno: ok?'), ['3']);
    assert.deepEqual(ids('@Marta?'), [], 'two people are called Marta');
    assert.deepEqual(ids('@Marta Rossi, @Marta Rossi'), ['4']);
    assert.deepEqual(ids('**@dev\\_user**'), ['6'], 'escaped by the editor');
  });
  it('leaves alone emails, longer words and code', () => {
    assert.deepEqual(ids('mail x@ada and @Adam'), []);
    assert.deepEqual(ids('`@Ada` and\n```\n@Bruno\n```\n'), []);
    assert.deepEqual(ids('```\n@Bruno\n```\nthen @Ada'), ['2']);
    assert.deepEqual(ids('```\n@Bruno never closed'), []);
  });
});

describe('excerpt', () => {
  it('is one plain line', () => {
    assert.equal(excerpt('## Plan\n\n- **Add** [a page](http://x)\n- `code`'), 'Plan Add a page code');
    assert.equal(excerpt('x'.repeat(20), 5), 'xxxxx…');
  });
});
