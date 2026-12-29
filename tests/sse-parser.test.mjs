import test from 'node:test';
import assert from 'node:assert/strict';
import '../sse-parser.js';
const { consumeSse } = globalThis;
const streamOf = (...chunks) => new ReadableStream({
  start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close(); }
});
test('parses split UTF-8 and CRLF boundaries', async () => {
  const seen = [];
  const result = await consumeSse(streamOf('data: {"a":1}\r', '\n\r\ndata: café\n\n', 'data: [DONE]\n\n'), data => seen.push(data));
  assert.deepEqual(seen, ['{"a":1}', 'café']);
  assert.deepEqual(result, { count: 2, done: true });
});
test('joins multiline data and ignores comments and metadata', async () => {
  const seen = [];
  await consumeSse(streamOf(': heartbeat\nevent: message\ndata: first\ndata: second\n\n'), data => seen.push(data));
  assert.deepEqual(seen, ['first\nsecond']);
});
test('flushes final event without blank line', async () => {
  const seen = [];
  const result = await consumeSse(streamOf('data: tail'), data => seen.push(data));
  assert.deepEqual(seen, ['tail']);
  assert.equal(result.done, false);
});
test('rejects an already aborted signal', async () => {
  const abort = new AbortController(); abort.abort();
  await assert.rejects(consumeSse(streamOf('data: hi\n\n'), () => {}, { signal: abort.signal }), { name: 'AbortError' });
});
