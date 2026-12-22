import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('renders gfm', () => {
    assert.match(renderMarkdown('**bold** and `code`'), /<strong>bold<\/strong> and <code>code<\/code>/);
  });
  it('shows raw html as text', () => {
    const out = renderMarkdown('<script>alert(1)</script>\n\nhi <img src=x onerror=alert(1)>');
    assert.ok(!out.includes('<script'));
    assert.ok(!out.includes('<img'));
  });
  it('highlights the people called, outside code only', () => {
    const out = renderMarkdown('**@Ada Lovelace** and @Ada, not @Adam or `@Ada`', ['@Ada', '@Ada Lovelace']);
    assert.equal(out.match(/class="mention"/g)?.length, 2);
    assert.match(out, /<strong><span class="mention">@Ada Lovelace<\/span><\/strong>/);
    assert.match(out, /<code>@Ada<\/code>/);
    assert.ok(!renderMarkdown('@Ada').includes('mention'));
  });
  it('drops unsafe links but keeps their label', () => {
    const out = renderMarkdown('[click](javascript:alert(1)) [ok](https://example.com)');
    assert.ok(!out.includes('javascript:'));
    assert.match(out, /click/);
    assert.match(out, /href="https:\/\/example.com"/);
  });
});
