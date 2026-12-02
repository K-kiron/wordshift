'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { rewritePassage, validatePassageRewrite } = require('../lib/provider.cjs');
const { count } = require('../web/document.js');

async function provider(t, responses) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw);
    const scope = JSON.parse(payload.messages[1].content);
    calls.push({ path: req.url, payload, scope });
    const reply = typeof responses === 'function' ? await responses(scope, calls.length, req, res) : responses[Math.min(calls.length - 1, responses.length - 1)];
    if (reply === undefined || res.destroyed) return;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(reply.choices ? reply : { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { calls, connection: { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'test-scoped', apiKey: '' } };
}

const source = 'An extended historical example repeats background already established earlier.';
const input = { kind: 'compensation', instruction: 'Keep the central point briefly.', passage: source, maxWords: 4 };

test('a compensation sends only its selected passage and read-only context, then returns a measured candidate', async t => {
  const { calls, connection } = await provider(t, [{ text: 'Background was established.' }]);
  const request = { ...input, context: 'Read-only context about a study.' };
  const before = JSON.stringify(request);
  const result = await rewritePassage(connection, request);
  assert.deepEqual(result, { text: 'Background was established.', originalWords: count(source), words: 3, delta: 3 - count(source), warnings: [] });
  assert.equal(JSON.stringify(request), before);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/v1/chat/completions');
  assert.equal(calls[0].scope.passage, source);
  assert.equal(calls[0].scope.context, request.context);
  assert.equal('sections' in calls[0].scope, false);
  assert.equal('approvedBenefit' in calls[0].scope, false);
  assert.match(calls[0].payload.messages[0].content, /context field is read-only/);
  assert.equal('sections' in result, false);
});

test('a benefit insertion may have an empty source; Unicode counts are measured consistently', async t => {
  const text = 'Chaque participant teste les deux interfaces.';
  const { connection } = await provider(t, [{ text }]);
  const result = await rewritePassage(connection, { kind: 'benefit', instruction: 'Explain the paired design from my notes.', passage: '', maxWords: 12 });
  assert.equal(result.originalWords, 0);
  assert.equal(result.words, count(text));
  assert.equal(result.delta, result.words);
});

test('a measured correction retries only the compensation and never pads toward the maximum', async t => {
  const { connection, calls } = await provider(t, [{ text: 'These five words are excessive.' }, { text: 'Historical context.' }]);
  const result = await rewritePassage(connection, input);
  assert.equal(result.words, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].scope.passage, input.passage);
  assert.equal(calls[1].scope.previousCandidate, 'These five words are excessive.');
  assert.match(calls[1].scope.correction, /hard maximum is 4/);
  assert.equal('sections' in calls[1].scope, false);
});

test('an impossible cap yields no usable candidate after three bounded attempts', async t => {
  const { connection, calls } = await provider(t, [{ text: source }]);
  await assert.rejects(rewritePassage(connection, input), error => error.code === 'passage_constraints_unmet' && error.status === 422);
  assert.equal(calls.length, 3);
});

test('exact protections are enforced by the application, including repeated occurrences', async t => {
  const passage = 'Study A has 24 participants. Study B has 24 participants.';
  const { connection, calls } = await provider(t, [{ text: 'Study A has 24 participants.' }, { text: 'Study A: 24 participants. Study B: 24 participants.' }]);
  const result = await rewritePassage(connection, { kind: 'compensation', instruction: 'Shorten the descriptions.', passage, protectedTexts: ['24 participants'], maxWords: count(passage) });
  assert.equal(result.text, 'Study A: 24 participants. Study B: 24 participants.');
  assert.equal(calls.length, 2);
  assert.match(calls[1].scope.correction, /original number of occurrences/);
});

test('explicit zero-word compensation is a local deletion and never calls a provider', async () => {
  const result = await rewritePassage(null, { ...input, maxWords: 0 });
  assert.deepEqual(result, { text: '', originalWords: count(source), words: 0, delta: -count(source), warnings: [] });
  assert.throws(() => validatePassageRewrite({ ...input, maxWords: 0, protectedTexts: ['historical'] }), /cannot be removed/);
});

test('invalid scope and limits fail before upstream calls', async t => {
  const { connection, calls } = await provider(t, [{ text: 'Unused.' }]);
  const variants = [
    { ...input, sections: [] },
    { ...input, passage: '' },
    { ...input, maxWords: count(source) + 1 },
    { ...input, maxWords: -1 },
    { ...input, maxWords: 1.5 },
    { ...input, instruction: '' },
    { ...input, context: 'x'.repeat(20001) },
    { ...input, passage: 'x'.repeat(20001) },
    { ...input, protectedTexts: ['absent source span'] },
    { ...input, protectedTexts: [null] },
    { ...input, kind: 'document' },
    { kind: 'benefit', instruction: 'Add a result.', passage: '', maxWords: 0 }
  ];
  for (const value of variants) await assert.rejects(rewritePassage(connection, value), error => error.code === 'invalid_request');
  assert.equal(calls.length, 0);
});

test('full-document and extra-key provider responses are rejected instead of partially accepted', async t => {
  const { connection } = await provider(t, [
    { text: 'A small change.', sections: [{ id: 'approved-benefit', text: 'Modified approved content.' }] },
    { sections: [{ id: 'anything', text: 'Modified.' }] },
    { text: 'A small change.', maxWords: 4 },
    { text: 'x'.repeat(20001) }
  ]);
  for (let i = 0; i < 4; i++) await assert.rejects(rewritePassage(connection, input), error => ['provider_invalid_output', 'provider_output_too_large'].includes(error.code));
});

test('refused, truncated, malformed and non-text output never become candidates', async t => {
  const { connection } = await provider(t, [
    { choices: [{ message: { refusal: 'Cannot do it.', content: '{"text":"No."}' } }] },
    { choices: [{ finish_reason: 'length', message: { content: '{"text":"Partial."}' } }] },
    { choices: [{ message: { content: 'not JSON' } }] },
    { choices: [{ message: { content: [{ text: 'Not a string.' }] } }] }
  ]);
  for (const code of ['provider_refusal', 'provider_output_truncated', 'provider_invalid_output', 'provider_invalid_output']) await assert.rejects(rewritePassage(connection, input), error => error.code === code);
});

test('empty output is never silently treated as permission to delete', async t => {
  const { connection, calls } = await provider(t, [{ text: '' }]);
  await assert.rejects(rewritePassage(connection, input), error => error.code === 'passage_constraints_unmet');
  assert.equal(calls.length, 3);
});

test('sensitive connection data is filtered from the candidate', async t => {
  const { connection } = await provider(t, [{ text: 'secret-provider-key' }]);
  await assert.rejects(rewritePassage({ ...connection, apiKey: 'secret-provider-key' }, input), error => error.code === 'provider_invalid_output');
});

test('pre-cancelled requests make no upstream call', async t => {
  const { connection, calls } = await provider(t, [{ text: 'Unused.' }]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(rewritePassage(connection, input, { signal: controller.signal }), error => error.code === 'request_cancelled');
  assert.equal(calls.length, 0);
});

test('cancellation during a scoped call aborts the upstream response', async t => {
  let started, closed;
  const began = new Promise(resolve => { started = resolve; });
  const ended = new Promise(resolve => { closed = resolve; });
  const { connection } = await provider(t, async (_scope, _number, _req, res) => {
    res.on('close', closed);
    started();
  });
  const controller = new AbortController();
  const result = rewritePassage(connection, input, { signal: controller.signal });
  await began;
  controller.abort();
  await assert.rejects(result, error => error.code === 'request_cancelled');
  await Promise.race([ended, new Promise((_, reject) => setTimeout(() => reject(new Error('Cancellation did not reach upstream')), 500))]);
});
