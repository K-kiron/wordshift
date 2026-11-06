'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createServer } = require('../server.cjs');

const doc = { budget: 100, instructions: '', sections: [
  { id: 'edit', title: 'Editable', text: 'Original source.', target: 4, locked: false },
  { id: 'keep', title: 'Locked', text: 'Protected source.', target: 96, locked: true }
] };

async function setup(t, options = {}, handler) {
  const upstream = http.createServer(handler || ((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"sections":[{"id":"edit","text":"A revised complete sentence."}]}' } }] }));
  }));
  const server = createServer(options);
  upstream.listen(0, '127.0.0.1');
  server.listen(0, '127.0.0.1');
  await Promise.all([once(upstream, 'listening'), once(server, 'listening')]);
  t.after(() => { server.closeAllConnections(); server.close(); upstream.closeAllConnections(); upstream.close(); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const session = await fetch(`${baseUrl}/api/session`).then(res => res.json());
  const headers = { 'Content-Type': 'application/json', 'X-WordShift-Token': session.csrfToken };
  const connection = { baseUrl: `http://127.0.0.1:${upstream.address().port}/v1`, model: 'test-model', apiKey: 'never-persist-this-key' };
  async function api(route, { method = 'POST', body, extraHeaders = {} } = {}) {
    const response = await fetch(`${baseUrl}${route}`, { method, headers: { ...headers, ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, headers: response.headers, data: await response.json() };
  }
  return { server, upstream, baseUrl, session, headers, connection, api };
}

test('session and connection settings keep keys out of responses and clear only in-memory settings', async t => {
  const { api, session, connection, baseUrl } = await setup(t);
  assert.equal(session.connection.configured, false);
  assert.match(session.csrfToken, /^[a-f0-9]{64}$/);
  const saved = await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.connection, { configured: true, baseUrl: connection.baseUrl, model: 'test-model', hasKey: true });
  assert.equal(JSON.stringify(saved.data).includes(connection.apiKey), false);
  const current = await fetch(`${baseUrl}/api/session`).then(res => res.json());
  assert.equal(JSON.stringify(current).includes(connection.apiKey), false);
  assert.equal((await api('/api/connection', { method: 'DELETE' })).data.connection.configured, false);
  assert.equal((await api('/api/rewrite', { body: doc })).status, 409);
});

test('mutations require the session token and actual same origin; hostile hosts cannot read session', async t => {
  const { api, baseUrl, connection, headers, server } = await setup(t);
  assert.equal((await api('/api/connection', { method: 'PUT', body: connection, extraHeaders: { 'X-WordShift-Token': '' } })).status, 403);
  for (const origin of ['https://attacker.example', 'null', 'http://localhost:1', `http://localhost:${server.address().port}`]) {
    const result = await api('/api/connection', { method: 'PUT', body: connection, extraHeaders: { Origin: origin } });
    assert.equal(result.status, 403);
  }
  assert.equal((await api('/api/connection', { method: 'PUT', body: connection, extraHeaders: { Origin: baseUrl } })).status, 200);
  assert.equal((await api('/api/connection', { method: 'PUT', body: connection, extraHeaders: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  const hostile = await new Promise((resolve, reject) => {
    http.get(`${baseUrl}/api/session`, { headers: { ...headers, Host: `attacker.example:${server.address().port}` } }, res => {
      res.resume(); res.on('end', () => resolve(res.statusCode));
    }).on('error', reject);
  });
  assert.equal(hostile, 403);
  assert.equal((await fetch(`${baseUrl}/api/session`)).headers.get('access-control-allow-origin'), null);
});

test('saving a model at the same endpoint preserves an omitted key without transferring it to another endpoint', async t => {
  let authorization;
  const { api, connection } = await setup(t, {}, (req, res) => {
    authorization = req.headers.authorization;
    res.end(JSON.stringify({ data: [{ id: 'changed-model' }] }));
  });
  await api('/api/connection', { method: 'PUT', body: connection });
  const same = await api('/api/connection', { method: 'PUT', body: { baseUrl: `${connection.baseUrl}/`, model: 'changed-model' } });
  assert.equal(same.data.connection.hasKey, true);
  await api('/api/connection/test');
  assert.equal(authorization, connection.apiKey && `Bearer ${connection.apiKey}`);
  const other = await api('/api/connection', { method: 'PUT', body: { baseUrl: connection.baseUrl.replace('/v1', '/other'), model: 'changed-model' } });
  assert.equal(other.data.connection.hasKey, false);
  await api('/api/connection/test');
  assert.equal(authorization, undefined);
  const cleared = await api('/api/connection', { method: 'PUT', body: { ...connection, apiKey: '' } });
  assert.equal(cleared.data.connection.hasKey, false);
});

test('invalid settings preserve the previous connection; invalid documents never reach the provider', async t => {
  let calls = 0;
  const { api, connection } = await setup(t, {}, (_req, res) => { calls++; res.end('{}'); });
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await api('/api/connection', { method: 'PUT', body: { ...connection, baseUrl: 'http://external.example' } })).status, 400);
  const invalid = await api('/api/rewrite', { body: { ...doc, budget: 99 } });
  assert.equal(invalid.status, 400);
  assert.equal(calls, 0);
});

test('real API returns all-or-nothing unlocked proposals and never changes document source', async t => {
  const { api, connection } = await setup(t);
  await api('/api/connection', { method: 'PUT', body: connection });
  const before = JSON.stringify(doc);
  const response = await api('/api/rewrite', { body: doc });
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { sections: [{ id: 'edit', text: 'A revised complete sentence.' }], lengths: [{ id: 'edit', target: 4, actual: 4, tolerance: 2, met: true }] });
  assert.equal(JSON.stringify(doc), before);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('provider error JSON and partial or locked responses do not escape the API', async t => {
  let mode = 'error';
  const { api, connection } = await setup(t, {}, (_req, res) => {
    if (mode === 'error') { res.writeHead(401); res.end('never-persist-this-key private provider prose'); return; }
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ sections: [{ id: 'edit', text: 'Partial.' }, { id: 'keep', text: 'Changed locked.' }] }) } }] }));
  });
  await api('/api/connection', { method: 'PUT', body: connection });
  const auth = await api('/api/rewrite', { body: doc });
  assert.equal(auth.status, 401);
  assert.equal(JSON.stringify(auth.data).includes(connection.apiKey), false);
  assert.equal(JSON.stringify(auth.data).includes('private provider prose'), false);
  mode = 'partial';
  const invalid = await api('/api/rewrite', { body: doc });
  assert.equal(invalid.status, 502);
  assert.equal(Object.hasOwn(invalid.data, 'sections'), false);
});

test('a token-limited provider response returns an actionable error without exposing a partial proposal', async t => {
  const { api, connection } = await setup(t, {}, (_req, res) => {
    res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"sections":[{"id":"edit","text":"A partial proposal."}]}' } }] }));
  });
  await api('/api/connection', { method: 'PUT', body: connection });
  const result = await api('/api/rewrite', { body: doc });
  assert.equal(result.status, 502);
  assert.equal(result.data.error.code, 'provider_output_truncated');
  assert.match(result.data.error.message, /No draft was changed/);
  assert.equal(Object.hasOwn(result.data, 'sections'), false);
  assert.equal(JSON.stringify(result.data).includes('A partial proposal.'), false);
  assert.equal(doc.sections[0].text, 'Original source.');
});

test('valid off-target prose is an explicitly measured preview, and zero targets need no upstream request', async t => {
  let calls = 0;
  const { api, connection } = await setup(t, {}, (_req, res) => {
    calls++;
    res.end(JSON.stringify({ choices: [{ message: { content: '{"sections":[{"id":"edit","text":"Brief."}]}' } }] }));
  });
  await api('/api/connection', { method: 'PUT', body: connection });
  const preview = await api('/api/rewrite', { body: doc });
  assert.equal(preview.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(preview.data.lengths, [{ id: 'edit', target: 4, actual: 1, tolerance: 2, met: false }]);
  assert.match(preview.data.warnings[0], /Target not reached/);
  assert.deepEqual(preview.data.sections, [{ id: 'edit', text: 'Brief.' }]);
  const zero = { ...doc, sections: doc.sections.map(section => ({ ...section, target: section.locked ? 100 : 0 })) };
  const removed = await api('/api/rewrite', { body: zero });
  assert.equal(removed.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(removed.data.sections, [{ id: 'edit', text: '' }]);
  assert.deepEqual(removed.data.lengths, [{ id: 'edit', target: 0, actual: 0, tolerance: 0, met: true }]);
  const allZero = { ...doc, budget: 0, sections: doc.sections.map(section => ({ ...section, locked: false, target: 0 })) };
  const empty = await api('/api/rewrite', { body: allZero });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.sections, [{ id: 'edit', text: '' }, { id: 'keep', text: '' }]);
  assert.equal(calls, 3);
  assert.equal(doc.sections[0].text, 'Original source.');
});

test('disconnecting a client cancels the upstream request', async t => {
  let notifyStarted;
  let notifyClosed;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const closed = new Promise(resolve => { notifyClosed = resolve; });
  const { api, connection, baseUrl, headers } = await setup(t, { providerTimeoutMs: 1000 }, (req, res) => {
    req.resume();
    res.on('close', notifyClosed);
    notifyStarted();
  });
  await api('/api/connection', { method: 'PUT', body: connection });
  const request = http.request(`${baseUrl}/api/rewrite`, { method: 'POST', headers });
  request.on('error', () => {});
  request.end(JSON.stringify(doc));
  await started;
  request.destroy();
  await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(new Error('Upstream did not cancel')), 500).unref())]);
});

test('API rejects malformed, oversized, and wrong-type bodies safely; timeouts are clear', async t => {
  const { api, baseUrl, headers, connection } = await setup(t, { providerTimeoutMs: 20 }, (req, _res) => req.resume());
  const malformed = await fetch(`${baseUrl}/api/connection`, { method: 'PUT', headers, body: '{' });
  assert.equal(malformed.status, 400);
  const wrongType = await fetch(`${baseUrl}/api/connection`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(wrongType.status, 415);
  const large = await fetch(`${baseUrl}/api/connection`, { method: 'PUT', headers, body: JSON.stringify({ apiKey: 'x'.repeat(2 * 1024 * 1024 + 1) }) });
  assert.equal(large.status, 413);
  await api('/api/connection', { method: 'PUT', body: connection });
  const timeout = await api('/api/rewrite', { body: doc });
  assert.equal(timeout.status, 504);
  assert.equal(timeout.data.error.code, 'provider_timeout');
});

test('static allowlist, redirect, security headers, and API no-store protect local files', async t => {
  const { baseUrl } = await setup(t);
  for (const route of ['/server.cjs', '/lib/provider.cjs', '/test/mock-provider.cjs', '/.git/config', '/../README.md', '/demo/../../README.md']) {
    assert.equal((await fetch(`${baseUrl}${route}`)).status, 404);
  }
  const redirect = await fetch(`${baseUrl}/WordShift.html`, { redirect: 'manual' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/');
  assert.match(redirect.headers.get('content-security-policy'), /script-src 'self'; style-src 'self'/);
  assert.equal(redirect.headers.get('x-frame-options'), 'DENY');
  const apiResponse = await fetch(`${baseUrl}/api/session`);
  assert.equal(apiResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(apiResponse.headers.get('cache-control'), 'no-store');
});

test('candidate checks are request-only and preserve the active credential', async t => {
  const authorizations = [];
  let fail = false;
  const { api, connection, baseUrl } = await setup(t, {}, (req, res) => {
    authorizations.push(req.headers.authorization);
    if (fail) { res.writeHead(401); res.end('Unavailable'); return; }
    res.end(JSON.stringify({ data: [{ id: 'candidate-model' }, { id: 'test-model' }] }));
  });
  const candidate = { ...connection, model: 'candidate-model', apiKey: 'candidate-test-key' };
  assert.equal((await api('/api/connection/test', { body: candidate })).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/session`).then(res => res.json())).connection.configured, false);
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await api('/api/connection/test', { body: candidate })).status, 200);
  assert.equal(authorizations.at(-1), 'Bearer candidate-test-key');
  fail = true;
  assert.equal((await api('/api/connection/test', { body: candidate })).status, 401);
  fail = false;
  assert.equal((await fetch(`${baseUrl}/api/session`).then(res => res.json())).connection.model, connection.model);
  assert.equal((await api('/api/connection/test')).status, 200);
  assert.equal(authorizations.at(-1), `Bearer ${connection.apiKey}`);
  assert.equal((await api('/api/connection/test', { body: { baseUrl: connection.baseUrl, model: 'candidate-model' } })).status, 200);
  assert.equal(authorizations.at(-1), `Bearer ${connection.apiKey}`);
  assert.equal((await api('/api/connection/test', { body: { ...candidate, baseUrl: 'http://external.example' } })).status, 400);
});
