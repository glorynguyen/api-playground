import test from 'node:test';
import assert from 'node:assert/strict';
import '../compat.js';

const run = (endpoint, response) => {
  const calls = [];
  const promise = globalThis.fetchModels({ endpoint, key: 'sk-secret', fetch: async (url) => { calls.push(url); return response; } });
  return { calls, promise };
};

test('lists model ids from the /models sibling of the chat endpoint', async () => {
  const { calls, promise } = run('https://example.test/v1/chat/completions', new Response('{"data":[{"id":"b"},{"id":"a"},{"id":"a"},{}]}'));
  assert.deepEqual(await promise, ['a', 'b']);
  assert.deepEqual(calls, ['https://example.test/v1/models']);
});

test('does not send the key to an endpoint it cannot map', async () => {
  for (const endpoint of ['https://example.test/v1/generate', 'http://example.test/v1/chat/completions']) {
    const { calls, promise } = run(endpoint, new Response('{}'));
    await assert.rejects(promise, /chat\/completions/);
    assert.equal(calls.length, 0);
  }
});

test('hides an echoed key in errors', async () => {
  const { promise } = run('https://example.test/v1/chat/completions', new Response('bad sk-secret', { status: 401 }));
  await assert.rejects(promise, { message: 'HTTP 401: bad ***' });
});
