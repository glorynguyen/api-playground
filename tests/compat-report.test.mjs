import test from 'node:test';
import assert from 'node:assert/strict';
import '../sse-parser.js';
import '../compat.js';

test('keeps evidence per check without leaking the key', async () => {
  const key = 'sk-secret';
  const rows = [];
  await globalThis.runCompatChecks({ endpoint: 'https://example.test/v1', key, model: 'm', fetch: async (_url, { body }) =>
    JSON.parse(body).stream
      ? new Response(`bad key ${key}`, { status: 400 })
      : new Response(JSON.stringify({ choices: [{ message: { content: `echo ${key}` }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } }),
  }, (row) => rows.push(row));
  const [basic, stream] = rows;
  assert.equal(basic.evidence.http, 200);
  assert.equal(basic.evidence.finish, 'stop');
  assert.equal(basic.evidence.answer, 'echo ***');
  assert.equal(stream.evidence.http, 400);
  assert.ok(!JSON.stringify(rows).includes(key));
});

test('builds a Markdown report without the query string', () => {
  const report = globalThis.buildCompatReport({
    model: 'm', endpoint: 'https://example.test/v1?key=abc', date: '2026-12-30',
    rows: [{ name: 'stop', status: 'fail', note: 'a | b\nc', evidence: { http: 200, finish: 'stop', ms: 12 } }],
  });
  assert.ok(!report.includes('abc'));
  assert.ok(report.includes('| stop | ✗ Lỗi | a \\| b c | 200 | stop | 12 |'));
});
