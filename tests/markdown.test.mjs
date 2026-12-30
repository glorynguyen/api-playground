import test from 'node:test';
import assert from 'node:assert/strict';
import '../markdown.js';
const { parseMarkdown } = globalThis;

test('parses headings, lists, quotes and rules', () => {
  const blocks = parseMarkdown('# Title\n\n> quoted\n\n- a\n- b\n\n1. one\n\n---\ntail');
  assert.deepEqual(blocks.map((block) => block.type), ['heading', 'quote', 'list', 'list', 'hr', 'para']);
  assert.equal(blocks[0].level, 1);
  assert.equal(blocks[2].ordered, false);
  assert.deepEqual(blocks[2].items.map((item) => item[0].v), ['a', 'b']);
  assert.equal(blocks[3].ordered, true);
});

test('parses inline emphasis, code and links', () => {
  const [block] = parseMarkdown('**bold** *em* `code` [x](https://a.dev) end');
  assert.deepEqual(block.inl, [
    { t: 'strong', v: 'bold' },
    { t: 'text', v: ' ' },
    { t: 'em', v: 'em' },
    { t: 'text', v: ' ' },
    { t: 'code', v: 'code' },
    { t: 'text', v: ' ' },
    { t: 'link', v: 'x', href: 'https://a.dev' },
    { t: 'text', v: ' end' },
  ]);
});

test('keeps fenced code as plain text', () => {
  const [block] = parseMarkdown('```html\n<script>alert(1)</script>\n```');
  assert.equal(block.type, 'code');
  assert.equal(block.lang, 'html');
  assert.equal(block.text, '<script>alert(1)</script>');
});

test('tolerates an unclosed fence while streaming', () => {
  const [block] = parseMarkdown('```js\nconst a = 1;');
  assert.equal(block.type, 'code');
  assert.equal(block.text, 'const a = 1;');
});

test('does not link unsafe schemes', () => {
  const [block] = parseMarkdown('[x](javascript:alert(1))');
  assert.deepEqual(block.inl, [{ t: 'text', v: '[x](javascript:alert(1))' }]);
});

test('keeps line breaks and indentation', () => {
  const [block] = globalThis.parseMarkdown('if (a) {\n  b();\n}');
  assert.equal(block.inl[0].v, 'if (a) {\n  b();\n}');
});

test('leaves arithmetic asterisks alone', () => {
  for (const text of ['2*3*4 = 24', '2**10 + 2**8', 'a * b * c']) {
    assert.deepEqual(globalThis.parseMarkdown(text)[0].inl, [{ t: 'text', v: text }]);
  }
  assert.deepEqual(globalThis.parseMarkdown('*nghiêng* và **đậm**.')[0].inl.map((part) => part.t), ['em', 'text', 'strong', 'text']);
});

test('continues numbering after a code block', () => {
  const blocks = globalThis.parseMarkdown('1. A\n```\nx\n```\n2. B');
  assert.equal(blocks[0].start, undefined);
  assert.equal(blocks[2].start, 2);
});
