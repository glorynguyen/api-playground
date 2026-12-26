import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
test('core controls exist', () => {
  for (const id of ['chat-form', 'prompt', 'send', 'api-key', 'endpoint', 'model']) {
    assert.match(html, new RegExp(`\\bid=["']${id}["']`));
  }
});
test('request uses HTTPS and supports cancellation', () => {
  assert.match(js, /url\.protocol !== "https:"/);
  assert.match(js, /new AbortController\(\)/);
});
