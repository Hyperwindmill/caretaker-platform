import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { markName, matchLink, matchPlace, searchLink } from './search';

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
});
