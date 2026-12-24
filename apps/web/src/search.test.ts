import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterName, filterValues, suggest, withFilter, markName, matchLink, matchPlace, searchLink } from './search';

describe('search', () => {
  const shown = (name: string, q: string) => markName(name, q)?.map((s) => (s.match ? `[${s.text}]` : s.text)).join('');

  it('marks the words of a name, whatever accents and case', () => {
    assert.equal(shown('Qualità e accessi', 'qualita'), '[Qualità] e accessi');
    assert.equal(shown('Web portal', 'por web'), '[Web] [por]tal');
    assert.equal(shown('Web portal', ''), 'Web portal');
    assert.equal(shown('Web portal', 'ortal'), undefined);
    assert.equal(shown('Web portal', 'web api'), undefined);
  });

  it('says and links where a match is', () => {
    const at = { text: [] };
    assert.equal(matchPlace({ ...at, where: 'objective' }), 'Objective');
    assert.equal(matchPlace({ ...at, where: 'message', n: 3, type: 'plan', author: 'opus' }), 'Plan');
    assert.equal(matchPlace({ ...at, where: 'message', n: 4, type: 'chat', author: 'Ada' }), 'Ada');
    assert.equal(matchLink('web-1', { ...at, where: 'message', n: 4, type: 'chat', author: null }), '/tasks/web-1#m-4');
    assert.equal(matchLink('web-1', { ...at, where: 'checklist' }), '/tasks/web-1');
    assert.equal(searchLink(' a&b "c" '), '/search?q=a%26b+%22c%22');
  });

  it('reads and writes filters among the words', () => {
    assert.deepEqual(filterValues('login Status:blocked,paused x', 'status'), ['blocked', 'paused']);
    assert.deepEqual(filterValues('-status:done "status:draft" https://a.b', 'status'), []);
    assert.deepEqual(filterValues('milestone:"v1, beta",v2', 'milestone'), ['v1, beta', 'v2']);
    assert.equal(withFilter('login', 'status', ['blocked']), 'login status:blocked');
    assert.equal(withFilter('status:blocked login -status:done', 'status', ['paused', 'draft']), 'status:paused,draft login -status:done');
    assert.equal(withFilter('a status:blocked "b  c"', 'status', []), 'a "b  c"');
    assert.equal(withFilter('status:a x status:b', 'status', ['c']), 'status:c x');
    assert.equal(filterName('milestone', 'v1, beta'), '"v1, beta"');
    assert.equal(filterName('assignee', 'None'), '"None"');
    assert.equal(filterName('project', 'web'), 'web');
  });

  it('suggests filters and what they take', () => {
    const options = {
      status: ['draft', 'done', 'blocked'].map((value) => ({ value })),
      assignee: [{ value: 'Ada Rossi' }, { value: 'Bruno' }],
      project: [{ value: 'web', name: 'Portal' }],
    };
    const texts = (q: string) => suggest(q, options).items.map((i) => i.text);
    assert.deepEqual(texts('login st'), ['login status:']);
    assert.deepEqual(texts('login -pri'), ['login -priority:']);
    assert.equal(suggest('', options).items.length, 11);
    assert.deepEqual(texts('login '), []);
    assert.deepEqual(texts('login'), []);
    assert.deepEqual(texts('x status:d'), ['x status:draft ', 'x status:done ']);
    assert.deepEqual(texts('status:draft,do'), ['status:draft,done ']);
    assert.deepEqual(texts('status:draft,dr'), []);
    assert.deepEqual(texts('assignee:ros'), ['assignee:"Ada Rossi" ']);
    assert.deepEqual(texts('assignee:"ada r'), ['assignee:"Ada Rossi" ']);
    assert.deepEqual(texts('assignee:m'), ['assignee:me ']);
    assert.deepEqual(texts('project:por'), ['project:web ']);
    // Finished, or not something known: the search goes as it is.
    for (const q of ['status:done', 'assignee:me', 'assignee:"Ada Rossi"', 'status:nope', 'status:d ']) {
      assert.equal(suggest(q, options).unfinished, false, q);
    }
    assert.equal(suggest('status:', options).unfinished, true);
  });
});
