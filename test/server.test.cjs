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

test('fluid edits use the saved model, shared token, and private connection without exposing credentials', async t => {
  const requests = [];
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    requests.push(request);
    const input = JSON.parse(request.messages[1].content);
    const reply = input.wordings
      ? { checks: [], wordings: input.wordings.map(row => ({ id: row.id, valid: true })) }
      : { sentences: [{ id: 's1', text: 'Rooms have seats.' }] };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  });
  const body = { scope: 'sentence', targetWords: 3, sentences: [{ id: 's1', text: 'These rooms always have several seats.' }] };
  const disconnected = await api('/api/fluid-rewrite', { body });
  assert.equal(disconnected.status, 409);
  assert.deepEqual(disconnected.data.error.details, { targetWords: 3, closestWords: null, reason: 'connection_required' });
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await api('/api/fluid-rewrite', { body, extraHeaders: { 'X-WordShift-Token': '' } })).status, 403);
  assert.equal((await api('/api/fluid-rewrite', { body: { ...body, targetWords: 0 } })).status, 400);
  assert.equal(requests.length, 0);
  const result = await api('/api/fluid-rewrite', { body });
  assert.equal(result.status, 200);
  assert.equal(result.data.model, connection.model);
  assert.equal(result.data.actualWords, 3);
  assert.equal(requests[0].model, connection.model);
  assert.equal(JSON.stringify(result.data).includes(connection.apiKey), false);
  const sameLength = await api('/api/fluid-rewrite', { body: {
    ...body, targetWords: 6, sentences: [{ id: 's1', text: 'Rooms have seats.' }]
  } });
  assert.equal(sameLength.status, 422);
  assert.deepEqual(sameLength.data.error.details, { targetWords: 6, closestWords: 3, reason: 'resize_direction' });
  assert.match(sameLength.data.error.message, /stayed at the current length/);
  assert.doesNotMatch(sameLength.data.error.message, /protect/i);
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

test('first-drag wordings are batched, matched by ID and checked against actual source lengths', async t => {
  const requests = [];
  let result = [
    {id:'s2', shorter:['The pilot succeeded.', 'A test worked.'], longer:['The pilot succeeded.', 'Our pilot was a successful test of the method.']},
    {id:'s1', shorter:['We compare methods.', 'We will compare both tuning methods.'], longer:['We compare methods.','We will compare each of the two tuning methods.']}
  ];
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(JSON.parse(body).messages[1].content));
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({wordings:result})}}]}));
  });
  const body = {sentences:[
    {id:'s1',text:'We will compare both tuning methods.'},
    {id:'s2',text:'Our small pilot successfully tested the method.'},
    {id:'s3',text:'We kept identical splits.'}
  ]};
  const path = '/api/preview-wordings';
  assert.equal((await api(path,{body})).status,409);
  await api('/api/connection',{method:'PUT',body:connection});
  assert.equal((await api(path,{body:{sentences:[body.sentences[0],body.sentences[0]]}})).status,400);
  assert.equal((await api(path,{body:{sentences:[{id:'s4',text:'a'.repeat(2001)}]}})).status,400);
  assert.equal(requests.length,0);
  const response = await api(path,{body});
  assert.equal(response.status,200);
  assert.deepEqual(requests[0].sentences.map(s=>s.id),['s1','s2','s3']);
  assert.deepEqual(response.data.wordings,[
    {id:'s1',shorter:['We compare methods.'],longer:['We will compare each of the two tuning methods.']},
    {id:'s2',shorter:['The pilot succeeded.'],longer:['Our pilot was a successful test of the method.']},
    {id:'s3',shorter:[],longer:[]}
  ]);
  result = [result[0], result[0]];
  assert.equal((await api(path,{body})).data.error.code,'provider_invalid_output');
});

test('preview repair asks only for missing lengths and preserves the first pass on provider failure', async t => {
  const first = {id:'s1',shorter:['We compare methods.'],longer:[]};
  const second = {id:'s2',shorter:['Trials ended.'],longer:['Both of our trials have now ended.']};
  const expansion = 'We will compare each of the two tuning methods.';
  let failRepair = false;
  const batches = [];
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const {sentences} = JSON.parse(JSON.parse(body).messages[1].content);
    batches.push(sentences.map(row=>({id:row.id,missing:row.missing})));
    const repair = !!sentences[0].missing;
    if (repair && failRepair) { res.writeHead(503); res.end('{}'); return; }
    const wordings = repair ? [{id:'s1',shorter:['Methods differ.'],longer:[expansion]}] : [first,second];
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({wordings})}}]}));
  });
  await api('/api/connection',{method:'PUT',body:connection});
  const body = {sentences:[{id:'s1',text:'We will compare both tuning methods.'},{id:'s2',text:'Both of our trials ended.'}]};
  const path = '/api/preview-wordings';
  assert.deepEqual((await api(path,{body})).data.wordings,[{...first,longer:[expansion]},second]);
  assert.deepEqual(batches[1],[{id:'s1',missing:['longer']}]);
  failRepair = true;
  assert.deepEqual((await api(path,{body})).data.wordings,[first,second]);
  assert.equal(batches.length,4);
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

test('a valid rewrite can carry a large escaped document, locked passages, card sources and protected phrases', async t => {
  const {api, connection} = await setup(t);
  await api('/api/connection', {method:'PUT', body:connection});
  const passages = Array.from({length:25}, (_, n) => n + '\u0001'.repeat(11000));
  const cards = passages.slice(5).map((source, index) => ({ id: `unit-${index + 1}`, source, wording: source, keepPhrase: source, priority: 'flexible' }));
  const body = {budget:10, instructions:'', sections:[
    {id:'packed', title:'Packed', target:10, locked:true, text:passages.join(' '), constraints:{keep:passages.slice(0, 5), omit:[], cards}},
    {id:'empty', title:'Empty', target:0, locked:false, text:''}
  ]};
  assert.ok(Buffer.byteLength(JSON.stringify(body)) > 4 * 1024 * 1024);
  const result = await api('/api/rewrite', {body});
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.sections, [{id:'empty', text:''}]);
});

test('detail suggestions send only the selected passage, preserve full wording and skip unavailable levels', async t => {
  const requests = [];
  let variants = ['One claim.', 'One specific claim.', 'One specific claim with details.'];
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ variants }) } }] }));
  });
  const text = '  One specific claim with details and qualifications.\n';
  const suggest = (body, extraHeaders) => api('/api/content-variants', { body, extraHeaders });
  assert.equal((await suggest({ text })).status, 409);
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await suggest({ text }, { 'X-WordShift-Token': '' })).status, 403);
  for (const input of [null, { text: ' ' }, { text: 'x'.repeat(12001) }, { text, keepPhrase: 'absent' }]) {
    assert.equal((await suggest(input)).status, 400);
  }
  assert.equal(requests.length, 0);

  const response = await suggest({ text, extra: 'This separate document should not be sent.' });
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { variants: [...variants, text] });
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(requests[0].messages[1].content), { text });
  assert.match(requests[0].messages[0].content, /Do not introduce facts/);
  variants = ['Same size.', '', text];
  assert.deepEqual((await suggest({ text })).data.variants, ['Same size.', '', '', text]);
  variants = ['', connection.apiKey, ''];
  const invalid = await suggest({ text });
  assert.equal(invalid.status, 502);
  assert.equal(JSON.stringify(invalid.data).includes(connection.apiKey), false);
  variants = ['One claim.', 'claim with details', 'specific claim with details and qualifications'];
  const protectedLevels = await suggest({ text, keepPhrase: 'with details' });
  assert.deepEqual(protectedLevels.data.variants, ['', variants[1], variants[2], text]);
  assert.deepEqual(JSON.parse(requests[3].messages[1].content), { text, keepPhrase: 'with details' });
  assert.equal(requests.length, 4);
});

test('idea drafting uses bounded manuscript context and requires a shorter complete version', async t => {
  const requests = [];
  const sentence = 'The results support a larger evaluation of the tool.';
  const shorter = ['Further evaluation is warranted.', 'The tool warrants further evaluation.', 'The results support further evaluation of the tool.'];
  let result = { sentence, variants: shorter };
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  const input = {
    idea: '  a conclusion sentence  ',
    title: 'Tool evaluation',
    sections: [{ title: 'Results', text: 'Context starts here. ' + 'x'.repeat(4000) + ' Final context.' }]
  };
  const draft = (body = input, extraHeaders) => api('/api/idea-sentence', { body, extraHeaders });
  assert.equal((await draft()).status, 409);
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await draft(input, { 'X-WordShift-Token': '' })).status, 403);
  assert.equal((await draft({ ...input, idea: 'x'.repeat(401) })).status, 400);
  assert.equal(requests.length, 0);

  const response = await draft();
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { sentence, variants: [...shorter, sentence] });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, connection.model);
  assert.match(requests[0].messages[0].content, /do not invent findings/i);
  const context = JSON.parse(requests[0].messages[1].content);
  assert.equal(context.idea, 'a conclusion sentence');
  assert.equal(context.title, input.title);
  assert.equal(context.sections[0].title, 'Results');
  assert.equal(context.sections[0].text.length, 3000);
  assert.match(context.sections[0].text, /^Context starts here\..* Final context\.$/);

  result = { sentence, variants: [shorter[0], `The key is ${connection.apiKey}.`, sentence] };
  assert.deepEqual((await draft()).data, { sentence, variants: [shorter[0], '', '', sentence] });

  for (const invalid of [
    { sentence: 'a conclusion sentence', variants: shorter },
    { sentence: 'First sentence. Another sentence.', variants: shorter },
    { sentence: `The key is ${connection.apiKey}.`, variants: shorter },
    { sentence, variants: ['', 'First sentence. Another sentence.', sentence] }
  ]) {
    result = invalid;
    const failure = await draft();
    assert.equal(failure.status, 502);
    assert.equal(failure.data.error.code, 'provider_invalid_output');
    assert.equal(JSON.stringify(failure.data).includes(connection.apiKey), false);
  }
});

test('section naming sends only the dropped passage and validates the generated title', async t => {
  const calls = [];
  let result = { title: ' Rural MRI Triage ' };
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ authorization: req.headers.authorization, payload: JSON.parse(body) });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  const text = 'The tool may improve rural MRI triage.';
  const nameSection = (body = { text }, extraHeaders) => api('/api/section-title', { body, extraHeaders });
  assert.equal((await nameSection()).status, 409);
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await nameSection({ text }, { 'X-WordShift-Token': '' })).status, 403);
  assert.equal((await nameSection({ text: ' ' })).status, 400);
  assert.equal((await nameSection({ text: 'x'.repeat(12001) })).status, 400);
  assert.equal(calls.length, 0);

  const named = await nameSection({ text: ` ${text} `, manuscript: 'Unrelated document text.' });
  assert.equal(named.status, 200);
  assert.deepEqual(named.data, { title: 'Rural MRI Triage' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].authorization, `Bearer ${connection.apiKey}`);
  assert.equal(calls[0].payload.model, connection.model);
  assert.deepEqual(JSON.parse(calls[0].payload.messages[1].content), { text });

  for (const title of ['First line\nSecond line', 'One two three four five six seven eight nine', 'x'.repeat(73), connection.apiKey]) {
    result = { title };
    const failed = await nameSection();
    assert.equal(failed.status, 502);
    assert.equal(failed.data.error.code, 'provider_invalid_output');
    assert.equal(JSON.stringify(failed.data).includes(connection.apiKey), false);
  }
});

test('import names only requested passages in one call and matches titles by ID', async t => {
  const calls = [];
  const rows = [
    { id: 'section-1', text: 'The library lists rooms by name.' },
    { id: 'section-3', text: 'Les étudiants ont essayé les deux interfaces.' }
  ];
  const titles = [
    { id: rows[0].id, title: 'Room listings' },
    { id: rows[1].id, title: 'Comparaison des interfaces' }
  ];
  let output = { titles: [...titles].reverse() };
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push(JSON.parse(JSON.parse(body).messages[1].content));
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
  });
  const name = (sections = rows, extraHeaders) => api('/api/section-titles', { body: { sections }, extraHeaders });
  assert.equal((await name()).status, 409);
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await name(rows, { 'X-WordShift-Token': '' })).status, 403);
  for (const invalid of [[], [rows[0], rows[0]], [{ ...rows[0], title: 'My heading' }],
    [{ ...rows[0], text: ' ' }], [{ ...rows[0], text: 'x'.repeat(300001) }]]) {
    assert.equal((await name(invalid)).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual((await name()).data, { titles });
  assert.deepEqual(calls, [{ sections: rows }]);
  output = { titles: [titles[0]] };
  const long = 'Start. ' + 'more '.repeat(1000) + 'End.';
  assert.equal((await name([{ ...rows[0], text: long }])).status, 200);
  assert.equal(calls[1].sections[0].text, long.slice(0, 1999) + '…' + long.slice(-1000));
  for (const entries of [[], [titles[0]], [titles[0], titles[0]], [titles[0], { id: 'foreign', title: 'Other' }],
    [titles[0], { ...titles[1], title: '\u003cscript\u003e' }], [titles[0], { ...titles[1], title: connection.apiKey }]]) {
    output = { titles: entries };
    const failed = await name();
    assert.equal(failed.status, 502);
    assert.equal(failed.data.error.code, 'provider_invalid_output');
    assert.equal(JSON.stringify(failed.data).includes(connection.apiKey), false);
  }
});

test('rewrites preserve packed passages in order and enforce omissions at each destination', async t => {
  const kept = ['East plot', 'west plot'];
  const constraints = { keep: kept, omit: ['soil sample'] };
  const input = { budget: 8, instructions: '', sections: [
    { id: 'edit', title: 'Locations', target: 4, locked: false, text: 'East plot, west plot.', constraints },
    { id: 'other', title: 'Samples', target: 2, locked: false, text: 'soil sample', constraints: { keep: ['soil sample'], omit: [] } },
    { id: 'notes', title: 'Notes', target: 2, locked: false, text: 'Notes follow.' }
  ] };
  const requests = [];
  let result = 'East plot, west plot.';
  let notes = 'Soil sampler.';
  const { api, connection } = await setup(t, {}, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const document = JSON.parse(JSON.parse(body).messages[1].content);
    requests.push(document);
    const id = document.generation.sectionId;
    const text = { edit: result, other: 'soil sample', notes }[id];
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ sections: [{ id, text }] }) } }] }));
  });
  await api('/api/connection', { method: 'PUT', body: connection });
  assert.equal((await api('/api/rewrite', { body: input })).status, 200);
  assert.deepEqual(requests[0].sections[0].constraints, constraints);
  for (result of ['Only the west plot.', 'west plot, East plot.', 'East plot, west plot, soil sample.', 'East plot East plot west plot']) {
    const failure = await api('/api/rewrite', { body: input });
    assert.equal(failure.status, 422);
    assert.equal(failure.data.error.code, 'content_constraint_mismatch');
    assert.equal(Object.hasOwn(failure.data, 'sections'), false);
  }
  result = 'East plot, west plot.';
  notes = 'soil sample';
  assert.equal((await api('/api/rewrite', { body: input })).data.error.code, 'content_constraint_mismatch');
  notes = 'soil sampler';
  assert.equal((await api('/api/rewrite', { body: input })).status, 200);
  input.sections[2].text = 'A second soil sample.';
  notes = 'soil sample';
  assert.equal((await api('/api/rewrite', { body: input })).status, 200);
  const calls = requests.length;
  input.sections[0].target = 0;
  input.budget = 4;
  assert.equal((await api('/api/rewrite', { body: input })).status, 400);
  assert.equal(requests.length, calls);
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

for (const [route, input] of [
  ['/api/rewrite', doc],
  ['/api/section-titles', { sections: [{ id: 'section-1', text: 'Several rooms were available.' }] }],
  ['/api/preview-wordings', { sentences: [{ id: 's1', text: 'Several rooms were available.' }] }],
  ['/api/fluid-rewrite', { scope: 'sentence', targetWords: 3, sentences: [{ id: 's1', text: 'These rooms have several seats.' }] }]
]) test(`disconnecting a client cancels the upstream request for ${route}`, async t => {
  let notifyStarted;
  let notifyClosed;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const closed = new Promise(resolve => { notifyClosed = resolve; });
  let calls = 0;
  const { api, connection, baseUrl, headers } = await setup(t, { providerTimeoutMs: 1000 }, (req, res) => {
    req.resume();
    if (++calls === 1 && route === '/api/preview-wordings') {
      res.end(JSON.stringify({choices:[{message:{content:'{"wordings":[]}'}}]}));
      return;
    }
    res.on('close', notifyClosed);
    notifyStarted();
  });
  await api('/api/connection', { method: 'PUT', body: connection });
  const request = http.request(baseUrl + route, { method: 'POST', headers });
  request.on('error', () => {});
  request.end(JSON.stringify(input));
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
  assert.match(await (await fetch(baseUrl + '/')).text(), /src="\/fluid\.js"/);
  for (const route of ['/workspace', '/workspace/']) {
    assert.match(await (await fetch(baseUrl + route)).text(), /src="\/app\.js"/);
  }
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
