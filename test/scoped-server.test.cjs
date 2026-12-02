'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createServer } = require('../server.cjs');

async function setup(t, handler, options = {}) {
  const requests = [];
  const upstream = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw));
    if (handler) return handler(req, res, requests);
    res.end(JSON.stringify({ choices: [{ message: { content: '{"text":"A concise conclusion."}' } }] }));
  });
  const server = createServer(options);
  upstream.listen(0, '127.0.0.1'); server.listen(0, '127.0.0.1');
  await Promise.all([once(upstream, 'listening'), once(server, 'listening')]);
  t.after(() => { server.closeAllConnections(); server.close(); upstream.closeAllConnections(); upstream.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const session = await fetch(`${base}/api/session`).then(r => r.json());
  const headers = { 'Content-Type': 'application/json', 'X-WordShift-Token': session.csrfToken };
  const connection = { baseUrl: `http://127.0.0.1:${upstream.address().port}/v1`, model: 'test-scoped', apiKey: '' };
  const api = async (path, body, method = 'POST', overrides = {}) => {
    const response = await fetch(base + path, { method, headers: { ...headers, ...overrides }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  return { base, headers, connection, api, requests };
}

const body = { kind: 'compensation', passage: 'The original conclusion explains a great deal at considerable length.', instruction: 'Condense this conclusion only.', maxWords: 5 };

test('scoped endpoint requires a connection, valid token, and same origin', async t => {
  const { api, connection, requests } = await setup(t);
  assert.equal((await api('/api/rewrite-passage', body)).status, 409);
  await api('/api/connection', connection, 'PUT');
  assert.equal((await api('/api/rewrite-passage', body, 'POST', { 'X-WordShift-Token': '' })).status, 403);
  assert.equal((await api('/api/rewrite-passage', body, 'POST', { Origin: 'https://elsewhere.example' })).status, 403);
  assert.equal(requests.length, 0);
});

test('scoped endpoint returns a candidate only and cannot request writable sections', async t => {
  const { api, connection, requests } = await setup(t);
  await api('/api/connection', connection, 'PUT');
  const result = await api('/api/rewrite-passage', body);
  assert.equal(result.status, 200);
  assert.equal(result.data.text, 'A concise conclusion.');
  assert.equal(result.data.words, 3);
  assert.deepEqual(result.data.warnings, []);
  assert.equal('sections' in result.data, false);
  const upstream = JSON.parse(requests[0].messages[1].content);
  assert.equal(upstream.passage, body.passage);
  assert.equal('sections' in upstream, false);
  assert.equal((await api('/api/rewrite-passage', { ...body, sections: [] })).status, 400);
  assert.equal(requests.length, 1);
});

test('scoped provider errors return no partial candidate', async t => {
  const { api, connection } = await setup(t, (_req, res) => {
    res.end(JSON.stringify({ choices: [{ message: { content: '{"text":"Short.","sections":[{"id":"benefit","text":"Overwritten."}]}' } }] }));
  });
  await api('/api/connection', connection, 'PUT');
  const result = await api('/api/rewrite-passage', body);
  assert.equal(result.status, 502);
  assert.equal(result.data.error.code, 'provider_invalid_output');
  assert.equal('text' in result.data, false);
  assert.equal(JSON.stringify(result).includes('Overwritten'), false);
});

test('scoped no-fit failures are explicit and atomic', async t => {
  const { api, connection, requests } = await setup(t, (_req, res) => {
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ text: body.passage }) } }] }));
  });
  await api('/api/connection', connection, 'PUT');
  const result = await api('/api/rewrite-passage', body);
  assert.equal(result.status, 422);
  assert.equal(result.data.error.code, 'passage_constraints_unmet');
  assert.equal(requests.length, 3);
  assert.equal('text' in result.data, false);
});

test('a scoped request times out without returning an incomplete candidate', async t => {
  const { api, connection } = await setup(t, (_req, _res) => {}, { providerTimeoutMs: 20 });
  await api('/api/connection', connection, 'PUT');
  const result = await api('/api/rewrite-passage', body);
  assert.equal(result.status, 504);
  assert.equal(result.data.error.code, 'provider_timeout');
  assert.equal('text' in result.data, false);
});

test('disconnecting the scoped client cancels its upstream request', async t => {
  let started, closed;
  const began = new Promise(resolve => { started = resolve; });
  const ended = new Promise(resolve => { closed = resolve; });
  const { api, connection, base, headers } = await setup(t, (_req, res) => { res.on('close', closed); started(); });
  await api('/api/connection', connection, 'PUT');
  const req = http.request(base + '/api/rewrite-passage', { method: 'POST', headers });
  req.on('error', () => {});
  req.end(JSON.stringify(body));
  await began;
  req.destroy();
  await Promise.race([ended, new Promise((_, reject) => setTimeout(() => reject(new Error('Scoped request was not cancelled')), 500))]);
});
