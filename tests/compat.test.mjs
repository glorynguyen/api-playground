import test from 'node:test';
import assert from 'node:assert/strict';
import '../sse-parser.js';
import '../compat.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const run = async (fetch) => {
  const rows = [];
  await globalThis.runCompatChecks({ endpoint: 'https://example.test', key: 'k', model: 'm', fetch }, (row) => rows.push(row));
  return Object.fromEntries(rows.map((row) => [row.name, row.status]));
};

test('reports supported, ignored and rejected features', async () => {
  const rows = await run(async (_url, { body }) => {
    const request = JSON.parse(body);
    if (request.stream) return new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    if (request.tools) return json({ error: { message: 'tools unsupported' } }, 400);
    if (request.top_k) return json({}, 429);
    const content = request.stop ? 'alpha STOPHERE omega' : 'OK';
    return json({ choices: [{ message: { content }, finish_reason: request.max_tokens === 5 ? 'length' : 'stop' }] });
  });
  assert.equal(rows['chat cơ bản'], 'ok');
  assert.equal(rows.stream, 'ok');
  assert.equal(rows.stop, 'fail');
  assert.equal(rows.max_tokens, 'ok');
  assert.equal(rows.top_k, 'unknown');
  assert.equal(rows['tool calling'], 'fail');
});

test('falls back to max_completion_tokens', async () => {
  const sent = [];
  const rows = await run(async (_url, { body }) => {
    const request = JSON.parse(body);
    sent.push(request);
    if ('max_tokens' in request) return json({ error: { message: 'use max_completion_tokens' } }, 400);
    return json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
  });
  assert.equal(rows['chat cơ bản'], 'ok');
  assert.ok(sent.slice(1).every((request) => 'max_completion_tokens' in request));
});

test('skips the other checks when basic chat fails', async () => {
  let calls = 0;
  const rows = await run(async () => { calls++; return json({ error: 'bad key' }, 401); });
  assert.equal(calls, 1);
  assert.equal(rows['chat cơ bản'], 'fail');
  assert.equal(rows.stream, 'skip');
});
