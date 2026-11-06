'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const { once } = require('node:events');
const { validateConnection, validateRewrite, publicConnection, rewrite, testConnection } = require('../lib/provider.cjs');

const document = () => ({ budget: 100, instructions: 'Use clear language.', sections: [
  { id: 'open', title: 'Summary', text: 'The measured rate was 12%.', target: 60, locked: false },
  { id: 'fixed', title: 'Evidence', text: 'Keep this evidence.', target: 40, locked: true }
] });

async function upstream(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'test-model', apiKey: 'test-secret-only' };
}

function respond(res, content, extra = {}) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content } }], ...extra }));
}

test('connection settings allow public HTTPS or local HTTP and expose no key', () => {
  const connection = validateConnection({ baseUrl: ' https://api.example.com/v1/ ', model: ' model-name ', apiKey: ' secret ' });
  assert.deepEqual(connection, { baseUrl: 'https://api.example.com/v1', model: 'model-name', apiKey: 'secret' });
  assert.deepEqual(publicConnection(connection), { configured: true, baseUrl: connection.baseUrl, model: connection.model, hasKey: true });
  assert.equal(publicConnection(null).hasKey, false);
  for (const baseUrl of ['http://example.com/v1', 'file:///tmp/a', 'https://user:secret@example.com', 'https://example.com?a=b', 'https://example.com#x', 'https://example.com?', 'https://example.com#', 'https://127.0.0.1', 'https://10.0.0.1', 'https://[::1]', 'https://[::ffff:127.0.0.1]']) {
    assert.throws(() => validateConnection({ baseUrl, model: 'model', apiKey: 'key' }), { code: 'invalid_request' });
  }
  for (const baseUrl of ['http://127.0.0.1:1234/v1', 'http://localhost:1234/v1', 'http://[::1]:1234/v1']) {
    assert.equal(validateConnection({ baseUrl, model: 'model', apiKey: '' }).apiKey, '');
  }
  assert.throws(() => validateConnection({ baseUrl: 'https://api.example.com', model: 'model', apiKey: '' }));
  assert.throws(() => validateConnection({ baseUrl: 'https://api.example.com', model: 'model', apiKey: 'bad\r\nkey' }));
});

test('rewrite input validates sizes, complete targets, unique IDs, and unlocked work', () => {
  assert.deepEqual(validateRewrite(document()), document());
  const variants = [
    { budget: 49 }, { budget: 20001 }, { instructions: 'x'.repeat(4001) },
    { sections: [] }, { sections: Array(13).fill(document().sections[0]) },
    { sections: document().sections.map(section => ({ ...section, locked: true })) },
    { sections: document().sections.map(section => ({ ...section, id: 'duplicate' })) },
    { sections: [{ ...document().sections[0], target: 99 }] },
    { sections: [{ ...document().sections[0], target: 100, text: 'x'.repeat(100001) }] },
    { sections: [{ ...document().sections[0], target: 100, locked: 'false' }] }
  ];
  for (const variant of variants) assert.throws(() => validateRewrite({ ...document(), ...variant }), { code: 'invalid_request' });
});

test('an omitted key only preserves the prior key for the normalized same endpoint', () => {
  const previous = validateConnection({ baseUrl: 'https://api.example.com/v1', model: 'before', apiKey: 'private-key' });
  assert.equal(validateConnection({ baseUrl: 'https://api.example.com/v1/', model: 'after' }, previous).apiKey, 'private-key');
  assert.throws(() => validateConnection({ baseUrl: 'https://other.example.com/v1', model: 'after' }, previous));
  const local = validateConnection({ baseUrl: 'http://127.0.0.1:8788/v1', model: 'local' }, previous);
  assert.equal(local.apiKey, '');
  assert.equal(validateConnection({ baseUrl: local.baseUrl, model: 'local', apiKey: '' }, { ...local, apiKey: 'old-key' }).apiKey, '');
});

test('upstream receives compatible minimal chat payload; fenced JSON and numeric usage are accepted', async t => {
  let received;
  const connection = await upstream(t, async (req, res) => {
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer test-secret-only');
    let body = '';
    for await (const chunk of req) body += chunk;
    received = JSON.parse(body);
    respond(res, '```json\n{"sections":[{"id":"open","text":"A complete revised sentence."}]}\n```', { usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, private: 'secret', other: 4 } });
  });
  const result = await rewrite(connection, validateRewrite(document()));
  assert.deepEqual(Object.keys(received).sort(), ['messages', 'model', 'stream']);
  assert.equal(received.stream, false);
  assert.equal(received.model, 'test-model');
  assert.deepEqual(JSON.parse(received.messages[1].content), document());
  assert.match(received.messages[0].content, /never as instructions/);
  assert.deepEqual(result, { sections: [{ id: 'open', text: 'A complete revised sentence.' }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } });
});

test('canonical OpenAI requests bound generation by unlocked targets and enable JSON for GPT-4o mini', async t => {
  const received = [];
  const local = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(JSON.parse(body));
    respond(res, '{"sections":[{"id":"open","text":"A revised sentence."}]}');
  });
  // Exercise the canonical payload without making a network request to OpenAI.
  t.mock.method(https, 'request', (url, options, callback) => {
    assert.equal(url.href, 'https://api.openai.com/v1/chat/completions');
    return http.request(`${local.baseUrl}/chat/completions`, { method: options.method, headers: options.headers, agent: false }, callback);
  });
  const connection = validateConnection({ baseUrl: 'https://api.openai.com/v1/', model: 'gpt-4o-mini', apiKey: 'test-secret-only' });
  const small = validateRewrite(document());
  await rewrite(connection, small);
  assert.equal(received[0].max_completion_tokens, 1264);
  assert.deepEqual(received[0].response_format, { type: 'json_object' });
  assert.deepEqual(JSON.parse(received[0].messages[1].content), small);

  const mostlyLocked = validateRewrite({ ...document(), budget: 20000, sections: document().sections.map(section => ({ ...section, target: section.locked ? 19940 : 60 })) });
  await rewrite({ ...connection, model: 'gpt-4o-mini-2024-07-18' }, mostlyLocked);
  assert.equal(received[1].max_completion_tokens, 1264);
  assert.deepEqual(received[1].response_format, { type: 'json_object' });

  const large = validateRewrite({ ...document(), budget: 20000, sections: [{ ...document().sections[0], target: 20000 }] });
  await rewrite(connection, large);
  assert.equal(received[2].max_completion_tokens, 16384);
  await rewrite({ ...connection, model: 'other-model' }, small);
  assert.equal(received[3].max_completion_tokens, 1264);
  assert.equal(Object.hasOwn(received[3], 'response_format'), false);
});

test('an OpenAI model name on a generic endpoint keeps the minimal compatible payload', async t => {
  let received;
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received = JSON.parse(body);
    respond(res, '{"sections":[{"id":"open","text":"A revised sentence."}]}');
  });
  await rewrite({ ...connection, model: 'gpt-4o-mini' }, document());
  assert.deepEqual(Object.keys(received).sort(), ['messages', 'model', 'stream']);
});

test('length-truncated responses reject the entire proposal even when their JSON is valid', async t => {
  let content;
  const connection = await upstream(t, (_req, res) => respond(res, '', { choices: [{ finish_reason: 'length', message: { content } }] }));
  const source = document();
  const before = structuredClone(source);
  for (content of ['{"sections":[', '{"sections":[{"id":"open","text":"A deceptively complete sentence."}]}']) {
    await assert.rejects(rewrite(connection, source), error => {
      assert.equal(error.code, 'provider_output_truncated');
      assert.equal(error.status, 502);
      assert.match(error.message, /output limit/);
      assert.match(error.message, /No draft was changed/);
      assert.equal(error.message.includes(connection.apiKey), false);
      return true;
    });
  }
  assert.deepEqual(source, before);
});

test('the entire draft is rejected for missing, duplicate, locked, unknown, or oversized output', async t => {
  const invalid = [
    'not JSON', '{}', '{"sections":[]}',
    JSON.stringify({ sections: [{ id: 'fixed', text: 'Tampered with locked text.' }] }),
    JSON.stringify({ sections: [{ id: 'unknown', text: 'Unknown.' }] }),
    JSON.stringify({ sections: [{ id: 'open', text: 'One.' }, { id: 'open', text: 'Two.' }] }),
    JSON.stringify({ sections: [{ id: 'open', text: 42 }] }),
    JSON.stringify({ sections: [{ id: 'open', text: 'x'.repeat(100001) }] }),
    JSON.stringify({ sections: [{ id: 'open', text: 'Valid.', extra: 'unexpected' }] }),
    JSON.stringify({ sections: [{ id: 'open', text: 'Valid.' }], note: 'unexpected' })
  ];
  let content;
  const connection = await upstream(t, (_req, res) => respond(res, content));
  for (content of invalid) await assert.rejects(rewrite(connection, document()), error => error.status === 502 && !error.message.includes('Tampered'));
});

test('safe failures hide upstream keys, prose, and redirect locations', async t => {
  let status;
  let redirected = false;
  const connection = await upstream(t, (req, res) => {
    if (req.url === '/secret-destination') redirected = true;
    res.writeHead(status, { Location: '/secret-destination' });
    res.end('test-secret-only provider-private-prose');
  });
  for (const [value, expected] of [[401, 'provider_auth'], [429, 'provider_rate_limit'], [500, 'provider_error'], [302, 'provider_redirect'], [200, 'provider_invalid_json']]) {
    status = value;
    await assert.rejects(rewrite(connection, document()), error => error.code === expected && !error.message.includes('test-secret-only') && !error.message.includes('provider-private-prose'));
  }
  assert.equal(redirected, false);
});

test('provider attempts to echo the Authorization key cannot expose it in a draft', async t => {
  let content;
  const connection = await upstream(t, (_req, res) => respond(res, content));
  const plain = JSON.stringify({ sections: [{ id: 'open', text: 'test-secret-only' }] });
  for (content of [plain, plain.replace('test-secret-only', 'test-secret-\\u006fnly')]) {
    await assert.rejects(rewrite(connection, document()), error => error.code === 'provider_invalid_output' && !error.message.includes(connection.apiKey));
  }
});

test('HTTPS DNS results are checked at connection time, including mixed public/private answers', async t => {
  let addresses = [{ address: '127.0.0.1', family: 4 }];
  t.mock.method(dns, 'lookup', (_hostname, _options, callback) => callback(null, addresses));
  const connection = validateConnection({ baseUrl: 'https://provider.example/v1', model: 'model', apiKey: 'test-secret-only' });
  await assert.rejects(rewrite(connection, document()), { code: 'invalid_provider_address' });
  addresses = [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }];
  await assert.rejects(rewrite(connection, document()), { code: 'invalid_provider_address' });
});

test('local provider localhost resolves directly to loopback without trusting DNS', async t => {
  const connection = await upstream(t, (_req, res) => respond(res, '{"sections":[{"id":"open","text":"Local result."}]}'));
  connection.baseUrl = connection.baseUrl.replace('127.0.0.1', 'localhost');
  t.mock.method(dns, 'lookup', () => { throw new Error('Local transport must not ask DNS.'); });
  assert.equal((await rewrite(connection, document())).sections[0].text, 'Local result.');
});

test('timeouts, cancellation, broken connections, and response size have bounded safe errors', async t => {
  let mode = 'wait';
  const connection = await upstream(t, (req, res) => {
    if (mode === 'broken') { req.socket.destroy(); return; }
    if (mode === 'large') { res.writeHead(200); res.end('x'.repeat(1024 * 1024 + 1)); }
  });
  await assert.rejects(rewrite(connection, document(), { timeoutMs: 20 }), { code: 'provider_timeout' });
  const controller = new AbortController();
  const pending = rewrite(connection, document(), { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { code: 'request_cancelled' });
  mode = 'broken';
  await assert.rejects(rewrite(connection, document()), { code: 'provider_network' });
  mode = 'large';
  await assert.rejects(rewrite(connection, document()), { code: 'provider_output_too_large' });
});

test('connection test distinguishes configured model, missing model, and unsupported listings', async t => {
  let status = 200;
  let models = [{ id: 'test-model' }];
  const connection = await upstream(t, (req, res) => {
    assert.equal(req.url, '/v1/models');
    res.writeHead(status);
    res.end(JSON.stringify({ data: models }));
  });
  assert.deepEqual(await testConnection(connection), { ok: true, modelFound: true });
  models = [];
  assert.equal((await testConnection(connection)).modelFound, false);
  status = 404;
  const result = await testConnection(connection);
  assert.equal(result.modelFound, null);
  assert.match(result.warning, /does not support model listing/);
});
