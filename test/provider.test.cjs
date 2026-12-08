'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const { once } = require('node:events');
const { validateConnection, validateRewrite, publicConnection, rewrite, testConnection, contentVariants } = require('../lib/provider.cjs');

const document = () => ({ budget: 100, instructions: 'Use clear language.', sections: [
  { id: 'open', title: 'Summary', text: 'The measured rate was 12%.', target: 4, locked: false },
  { id: 'fixed', title: 'Evidence', text: 'Keep this evidence.', target: 96, locked: true }
] });
const words = (amount, label = 'term') => Array.from({ length: amount }, (_, index) => `${label}${index}`).join(' ');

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

function packedDocument(target, cards, text, keep = []) {
  return { budget: target, instructions: '', sections: [{ id: 'open', title: 'Results', locked: false, target, text, constraints: { keep, omit: [], cards } }] };
}

async function cardProvider(t, draft, review, groups = () => ({ sections: [] }), gaps = () => ({ sections: [] })) {
  return upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(JSON.parse(body).messages[1].content);
    const response = input.generation
      ? { sections: [{ id: 'open', text: draft(input.generation) }] }
      : input.groupSizes ? groups(input) : input.fixedPassages ? gaps(input) : { cards: review(input) };
    respond(res, JSON.stringify(response), { usage: { total_tokens: 9, private: 'ignore' } });
  });
}

test('paraphrased and omitted cards are aligned to the candidate, including repeated protected phrases', async t => {
  const required = { id: 'unit-1', priority: 'required', source: 'Only 18 of the students selected the intended room on the first try.', wording: '18 students succeeded.', keepPhrase: '' };
  const flexible = { id: 'unit-2', priority: 'flexible', source: 'The seating map shows available seats on every floor.', wording: 'The map includes seating information.', keepPhrase: 'seats' };
  const optional = { id: 'unit-3', priority: 'optional', source: 'The students used their phones.', wording: 'They carried phones.', keepPhrase: '' };
  const cards = [required, flexible, optional];
  const first = 'On their first attempt, only eighteen students chose the intended room.';
  const second = 'Free seats appear throughout the map.';
  const text = `Locked wording. ${first} ${second} More seats appeared later.`;
  const connection = await cardProvider(t, () => text, input => {
    assert.deepEqual(input.occupied, ['Locked wording.']);
    assert.equal(input.candidate, text);
    assert.equal(input.cards[0].source, required.source);
    return [{ id: optional.id, preserved: false, quote: '' }, { id: flexible.id, preserved: true, quote: second }, { id: required.id, preserved: true, quote: first }];
  });
  const result = await rewrite(connection, packedDocument(23, cards, 'Locked wording. ' + required.wording + ' ' + flexible.wording, ['Locked wording.']));
  assert.deepEqual(result.sections, [{ id: 'open', text, anchors: [{ id: required.id, text: first }, { id: flexible.id, text: second }, { id: optional.id, text: '' }] }]);
  assert.equal(result.lengths[0].met, true);
  assert.deepEqual(result.usage, { total_tokens: 18 });
});

test('an independently rejected Must keep paraphrase receives one source-grounded repair', async t => {
  const source = 'Only twelve students improved during the second trial.';
  const card = { id: 'unit-1', priority: 'required', source, wording: '', keepPhrase: '' };
  const incomplete = 'The twelve students improved their performance.';
  const complete = 'During trial two, only twelve students improved.';
  let failRepair = false, inventedEvidence = false;
  const repairs = [];
  const connection = await cardProvider(t, gen => {
    if (!gen.repair) return incomplete;
    repairs.push(gen);
    return failRepair ? incomplete : complete;
  }, input => {
    const preserved = input.candidate === complete;
    return [{ id: card.id, preserved, quote: inventedEvidence ? 'test-secret-only' : input.candidate }];
  });
  const input = packedDocument(7, [card], 'A previous short version.');
  const result = await rewrite(connection, input);
  assert.equal(repairs.length, 1);
  assert.equal(repairs[0].previousDraft, incomplete);
  assert.match(repairs[0].repair, /Results, card unit-1.*Must keep/);
  assert.deepEqual(result.sections[0].anchors, [{ id: card.id, text: complete }]);
  assert.equal(result.usage.total_tokens, 36);
  failRepair = true;
  await assert.rejects(rewrite(connection, input), { code: 'content_constraint_mismatch', status: 422 });
  assert.equal(repairs.length, 2);
  failRepair = false; inventedEvidence = true;
  await assert.rejects(rewrite(connection, input), error => error.code === 'content_constraint_mismatch' && !error.message.includes(connection.apiKey));
  assert.equal(repairs.length, 3);
});

test('a literal source fragment in changed context still needs a semantic check', async t => {
  const source = 'twelve students improved';
  const card = { id: 'unit-1', priority: 'required', source, wording: source, keepPhrase: '' };
  let reviews = 0;
  const connection = await cardProvider(t, () => 'There is no evidence that twelve students improved.', () => {
    reviews++;
    return [{ id: card.id, preserved: false, quote: source }];
  });
  await assert.rejects(rewrite(connection, packedDocument(9, [card], source)), { code: 'content_constraint_mismatch' });
  assert.equal(reviews, 2);
});

test('a real quote with changed quantities cannot satisfy a Must keep card', async t => {
  const source = 'Eighteen students succeeded on the map; eleven succeeded on the list.';
  const card = { id: 'unit-1', source, wording: source, keepPhrase: '', priority: 'required' };
  const swapped = 'Eleven students succeeded on the map; eighteen succeeded on the list.';
  const connection = await cardProvider(t, () => swapped, ({ candidate, cards }) => {
    assert.equal(cards[0].source, source);
    assert.ok(candidate === swapped || candidate === source);
    return [{ id: card.id, preserved: false, quote: candidate }];
  });
  await assert.rejects(rewrite(connection, packedDocument(12, [card], source)), { status: 422, code: 'content_constraint_mismatch' });
});

test('a moved flexible card may return to its selected wording only in the assigned destination', async t => {
  const source = 'Readers compare room names and available seats.';
  const wording = 'Readers compare rooms.';
  const id = 'unit-1', card = { id, priority: 'flexible', source, wording, keepPhrase: '' };
  const input = packedDocument(7, [card], wording);
  input.sections.unshift({ id: 'old', title: 'Background', locked: false, text: '', target: 0, constraints: { keep: [], omit: [source] } });
  const destination = input.sections[1];
  destination.title = 'Conclusion';
  const connection = await cardProvider(t, () => source, () => [{ id, preserved: true, quote: source }]);
  const result = await rewrite(connection, input);
  assert.deepEqual(result.sections[1], { id: 'open', text: source, anchors: [{ id, text: source }] });
  destination.constraints.omit.push(source);
  await assert.rejects(rewrite(connection, input), { code: 'content_constraint_mismatch' });
  destination.constraints = { keep: [], omit: [], cards: [] };
  await assert.rejects(rewrite(connection, input), { code: 'content_constraint_mismatch' });
});

test('counted short-section corrections retain the closest valid draft and preserve paragraph spacing', async t => {
  const card = { id: 'unit-1', priority: 'flexible', source: 'Rooms have windows.', wording: '', keepPhrase: '' };
  const baseline = 'Circle 24. These maps display the room names and numbers for all students to compare.';
  let allowRepair = true;
  const corrections = [];
  const connection = await cardProvider(t, () => baseline, () => [{ id: card.id, preserved: false, quote: '' }], input => {
    corrections.push(input);
    assert.deepEqual(input.groupSizes, [5, 3]);
    const first = allowRepair && input.repair ? ['Circle', '24.\n\n'] : ['See', 'numbers.\n\n'];
    return { separator: ' ', groups: [[...first, 'The', 'full', 'map'], ['shows', 'room', 'numbers.']] };
  });
  const input = packedDocument(8, [card], baseline, ['Circle 24.']);
  const result = await rewrite(connection, input);
  assert.equal(result.sections[0].text, 'Circle 24.\n\nThe full map shows room numbers.');
  assert.equal(result.lengths[0].actual, 8);
  assert.equal(corrections.length, 2);
  assert.match(corrections[1].repair, /locked wording/);
  allowRepair = false;
  const fallback = await rewrite(connection, input);
  assert.equal(fallback.sections[0].text, baseline);
  assert.equal(fallback.lengths[0].met, false);
});

test('short constrained sections can recover after two verbatim misses using server-filled literal slots', async t => {
  const card = { id: 'unit-3', priority: 'required', keepPhrase: 'in this simulation',
    source: 'In total 18 students chose the correct room in this simulation.', wording: '18 succeeded in this simulation.' };
  const lock = 'Results follow.';
  const incomplete = 'Results follow. Here 18 students chose the correct room.';
  const valid = '18 students chose the correct room in this simulation.';
  let groupCalls = 0, omitFact = false;
  const connection = await cardProvider(t, () => incomplete, ({ candidate }) =>
    [{ id: card.id, preserved: !omitFact && candidate.includes(valid), quote: candidate.includes(valid) ? valid : '' }], input => {
    groupCalls++;
    assert.deepEqual(input.literalSlots, [{ id: 0, text: lock, wordCount: 2 }, { id: 1, text: card.keepPhrase, wordCount: 3 }]);
    assert.equal(input.remainingWords, 6);
    if (groupCalls === 1) {
      assert.match(input.repair, /Results, card unit-3.*protected phrase/);
      // An unknown index may never inject text or escape in the returned draft.
      return { separator: ' ', groups: [[{ literal: 9 }]] };
    }
    const students = omitFact ? ['Some', 'people'] : ['18', 'students'];
    // Keep the pre-punctuated lock and the three-word protected phrase byte-for-byte.
    return { separator: ' ', groups: [[{ literal: 0, suffix: '.' }, '.', ...students, 'chose'],
      ['the', 'correct', 'room', 'in', { literal: 1 }, '.']] };
  });
  const input = packedDocument(11, [card], lock + ' ' + card.wording, [lock]);
  const proposal = await rewrite(connection, input);
  assert.deepEqual(proposal.sections[0], { id: 'open', text: lock + ' ' + valid, anchors: [{ id: card.id, text: valid }] });
  assert.equal(proposal.lengths[0].actual, 11);
  assert.equal(groupCalls, 2);
  omitFact = true;
  await assert.rejects(rewrite(connection, input), error => error.status === 422 && /Must keep information/.test(error.message));
  assert.equal(groupCalls, 4);
});

test('a counted 52-word conclusion ending in "was not" cannot displace a complete draft', async t => {
  const opening = ('On a small screen readers compare room names floors and seat counts while remembering which rooms they have checked. ' +
    'The room map gives students a different way to follow those details, and the room list displays comparable information. ' +
    'Because the study involved a simulated task, transfer to actual room searches').split(/\s+/u).slice(0, 50);
  assert.equal(opening.length, 50);
  const unfinished = [...opening, 'was', 'not'];
  const complete = [...opening, 'remains', 'uncertain.'];
  const baseline = complete.join(' ') + ' A longer study might examine searches across campus buildings.';
  const card = { id: 'unit-1', source: 'Rooms have windows.', wording: '', keepPhrase: '', priority: 'optional' };
  let correct = false, attempts = [];
  const connection = await cardProvider(t, () => baseline, () => [{ id: card.id, preserved: false, quote: '' }], input => {
    attempts.push(input);
    return { separator: ' ', groups: [correct && input.repair ? complete : unfinished] };
  });
  const input = packedDocument(52, [card], baseline);
  const fallback = await rewrite(connection, input);
  assert.equal(attempts.length, 2);
  assert.match(attempts[1].repair, /last sentence was cut off/);
  assert.equal(fallback.sections[0].text, baseline);
  assert.equal(fallback.lengths[0].met, false);
  correct = true; attempts = [];
  const corrected = await rewrite(connection, input);
  assert.equal(attempts.length, 2);
  assert.equal(corrected.sections[0].text, complete.join(' '));
  assert.equal(corrected.lengths[0].actual, 52);
});

test('after semantic repair fails, freeze only the selected information and independently check the completed gaps', async t => {
  const source = 'Eighteen students chose the intended room with the map and eleven did so with the list on their very first attempt in this simulation.';
  const card = { id: 'unit-3', priority: 'required', keepPhrase: 'in this simulation', source, wording: source };
  const invalid = 'The map and list worked well in this simulation.';
  const addition = 'All students tried both displays.';
  const accepted = source + ' ' + addition;
  let mode = 'valid', seen = [];
  const connection = await cardProvider(t, () => invalid, ({ candidate }) => {
    seen.push(candidate);
    return [{ id: card.id, preserved: candidate === source || candidate === accepted, quote: source }];
  }, () => ({ separator: ' ', groups: [invalid.split(' ')] }), input => {
    assert.deepEqual(input.fixedPassages, [source], 'the included protected phrase must not be charged twice');
    assert.equal(input.remainingWords, 5);
    if (mode === 'malformed') return { sections: [] };
    return { separator: ' ', gaps: mode === 'contradictory' ? ['This never happened.', ''] : ['', addition] };
  });
  const input = packedDocument(29, [card], source + ' ' + addition);
  const result = await rewrite(connection, input);
  assert.equal(result.sections[0].text, accepted);
  assert.equal(result.lengths[0].actual, 29);
  assert.deepEqual(result.sections[0].anchors, [{ id: card.id, text: source }]);
  assert.ok(seen.includes(invalid) && seen.includes(accepted));
  for (mode of ['contradictory', 'malformed']) {
    seen = [];
    const fallback = await rewrite(connection, input);
    assert.equal(fallback.sections[0].text, source);
    assert.equal(fallback.lengths[0].actual, 24);
    assert.equal(fallback.lengths[0].met, false);
    assert.ok(seen.includes(source));
    if (mode === 'contradictory') assert.ok(seen.includes('This never happened. ' + source));
  }
});

test('counted corrections support native unspaced text and recompute Unicode word counts', async t => {
  const targetText = '学生比较房间。';
  const { count } = require('../web/document.js');
  const target = count(targetText);
  const baseline = targetText.repeat(6);
  const card = { id: 'unit-1', priority: 'optional', source: '手机。', wording: '', keepPhrase: '' };
  const connection = await cardProvider(t, () => baseline, () => [{ id: card.id, preserved: false, quote: '' }],
    () => ({ separator: '', groups: [['学生', '比较', '房间。']] }));
  const result = await rewrite(connection, packedDocument(target, [card], baseline));
  assert.equal(result.sections[0].text, targetText);
  assert.equal(result.lengths[0].actual, target);
});

test('a Must keep wording lock preserves its meaning in surrounding prose without producing an extra anchor', async t => {
  const wording = '12 students improved';
  const card = { id: 'unit-1', source: 'Exactly 12 students improved during the second trial.', wording };
  let fixed = false;
  const valid = 'During trial two, exactly 12 students improved.';
  const connection = await cardProvider(t, () => fixed ? valid : 'It is false that 12 students improved.', input => {
    assert.deepEqual(input.occupied, [wording]);
    assert.deepEqual(input.cards, [{ id: card.id, source: card.source, priority: 'required', lockedWording: wording }]);
    return [{ id: card.id, preserved: input.candidate === valid, quote: input.candidate }];
  });
  const input = packedDocument(8, [], wording, [wording]);
  input.sections[0].constraints.lockedCards = [card];
  await assert.rejects(rewrite(connection, input), error => error.code === 'content_constraint_mismatch' && /unit-1.*Must keep/.test(error.message));
  fixed = true;
  assert.deepEqual((await rewrite(connection, input)).sections, [{ id: 'open', text: valid }]);
});

test('a missing literal phrase triggers repair even for a flexible card; zero targets only allow omittable cards', async t => {
  const source = 'The map lists ten available seats.';
  const card = { id: 'unit-1', priority: 'flexible', source, wording: source, keepPhrase: 'ten available seats' };
  let calls = 0;
  const connection = await cardProvider(t, gen => { calls++; return gen.repair ? source : 'The map lists ten free chairs.'; }, () => { throw Error('unexpected review'); });
  const result = await rewrite(connection, packedDocument(6, [card], source));
  assert.deepEqual(result.sections[0].anchors, [{ id: card.id, text: source }]);
  assert.equal(calls, 2);
  await assert.rejects(rewrite(connection, packedDocument(0, [card], source)), { code: 'invalid_request' });
  await assert.rejects(rewrite(connection, packedDocument(0, [{ ...card, keepPhrase: '', priority: 'required' }], source)), { code: 'invalid_request' });
  const omitted = await rewrite(connection, packedDocument(0, [{ ...card, keepPhrase: '' }], source));
  assert.deepEqual(omitted.sections, [{ id: 'open', text: '', anchors: [{ id: card.id, text: '' }] }]);
  assert.equal(calls, 2);
});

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
    { budget: -1 }, { budget: 20001 }, { instructions: 'x'.repeat(4001) },
    { sections: [] }, { sections: Array(13).fill(document().sections[0]) },
    { sections: document().sections.map(section => ({ ...section, locked: true })) },
    { sections: document().sections.map(section => ({ ...section, id: 'duplicate' })) },
    { sections: [{ ...document().sections[0], target: 99 }] },
    { sections: [{ ...document().sections[0], target: 100, text: 'x'.repeat(300001) }] },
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
  assert.deepEqual(JSON.parse(received.messages[1].content).sections, document().sections);
  assert.equal(JSON.parse(received.messages[1].content).generation.target, 4);
  assert.match(received.messages[0].content, /never as instructions/);
  assert.deepEqual(result, { sections: [{ id: 'open', text: 'A complete revised sentence.' }], lengths: [{ id: 'open', target: 4, actual: 4, tolerance: 2, met: true }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } });
});

test('canonical OpenAI requests bound generation by unlocked targets and enable JSON for GPT-4o mini', async t => {
  const received = [];
  const local = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    received.push(payload);
    const generation = JSON.parse(payload.messages[1].content).generation;
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: words(generation.target, `part${generation.part}word`) }] }));
  });
  // Exercise the canonical payload without making a network request to OpenAI.
  t.mock.method(https, 'request', (url, options, callback) => {
    assert.equal(url.href, 'https://api.openai.com/v1/chat/completions');
    return http.request(`${local.baseUrl}/chat/completions`, { method: options.method, headers: options.headers, agent: false }, callback);
  });
  const connection = validateConnection({ baseUrl: 'https://api.openai.com/v1/', model: 'gpt-4o-mini', apiKey: 'test-secret-only' });
  const small = validateRewrite(document());
  await rewrite(connection, small);
  assert.equal(received[0].max_completion_tokens, 1040);
  assert.deepEqual(received[0].response_format, { type: 'json_object' });
  assert.equal(Object.hasOwn(received[0], 'reasoning_effort'), false);
  assert.deepEqual(JSON.parse(received[0].messages[1].content).sections, small.sections);

  const mostlyLocked = validateRewrite({ ...document(), budget: 20000, sections: document().sections.map(section => ({ ...section, target: section.locked ? 19996 : 4 })) });
  await rewrite({ ...connection, model: 'gpt-4o-mini-2024-07-18' }, mostlyLocked);
  assert.equal(received[1].max_completion_tokens, 1040);
  assert.deepEqual(received[1].response_format, { type: 'json_object' });

  const large = validateRewrite({ ...document(), budget: 20000, sections: [{ ...document().sections[0], target: 20000 }] });
  await rewrite(connection, large);
  assert.equal(received.length, 42, '20000 words use all forty scheduled500-word pieces, including the ending');
  assert.ok(received.slice(2).every(payload => payload.max_completion_tokens === 3024));
  await rewrite({ ...connection, model: 'other-model' }, small);
  assert.equal(received[42].max_completion_tokens, 1040);
  assert.equal(Object.hasOwn(received[42], 'response_format'), false);
});

test('GPT-6 Luna requests JSON with reasoning disabled only on the canonical OpenAI endpoint', async t => {
  const received = [];
  const local = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(JSON.parse(body));
    respond(res, '{"sections":[{"id":"open","text":"A complete revised sentence."}]}');
  });
  t.mock.method(https, 'request', (_url, options, callback) => http.request(`${local.baseUrl}/chat/completions`, { method: options.method, headers: options.headers, agent: false }, callback));
  for (const model of ['gpt-6-luna', 'gpt-6-luna-2026-09-22']) {
    await rewrite({ ...local, baseUrl: 'https://api.openai.com/v1', model }, document());
    const sent = received.at(-1);
    assert.equal(sent.reasoning_effort, 'none');
    assert.deepEqual(sent.response_format, { type: 'json_object' });
    assert.equal(sent.max_completion_tokens, 1040);
  }
  await rewrite({ ...local, model: 'gpt-6-luna' }, document());
  assert.deepEqual(Object.keys(received.at(-1)).sort(), ['messages', 'model', 'stream']);
});

test('every canonical Luna JSON-mode operation explicitly requests JSON, including word groups and semantic review', async t => {
  const operations = new Set();
  const received = [];
  const source = 'Students picked rooms.';
  const local = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body), input = JSON.parse(payload.messages[1].content);
    received.push(payload);
    let result;
    if (input.fixedPassages) {
      operations.add('fixed passages');
      result = { gaps: ['', ''], separator: ' ' };
    } else if (input.groupSizes) {
      operations.add('word groups');
      result = { separator: ' ', groups: [['Students', 'picked', 'rooms.']] };
    } else if (input.candidate !== undefined) {
      operations.add('semantic review');
      const preserved = input.cards[0].priority === 'required' && input.candidate === input.cards[0].source;
      result = { cards: [{ id: 'unit-1', preserved, quote: preserved ? input.candidate : '' }] };
    } else if (input.generation) {
      operations.add('rewrite');
      result = { sections: [{ id: 'open', text: source.repeat(10) }] };
    } else {
      operations.add('variants');
      result = { variants: ['', '', ''] };
    }
    respond(res, JSON.stringify(result));
  });
  t.mock.method(https, 'request', (_url, options, callback) => http.request(`${local.baseUrl}/chat/completions`, { method: options.method, headers: options.headers, agent: false }, callback));
  const connection = { ...local, baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-luna' };
  const card = { id: 'unit-1', source: 'Windows were open.', priority: 'optional', wording: '', keepPhrase: '' };
  await contentVariants(connection, { text: source });
  const result = await rewrite(connection, packedDocument(3, [card], source));
  assert.equal(result.lengths[0].actual, 3);
  const required = await rewrite(connection, packedDocument(3, [{ ...card, priority: 'required' }], source));
  assert.equal(required.sections[0].text, card.source);
  assert.deepEqual([...operations].sort(), ['fixed passages', 'rewrite', 'semantic review', 'variants', 'word groups']);
  for (const payload of received) {
    assert.deepEqual(payload.response_format, { type: 'json_object' });
    assert.match(payload.messages[0].content, /\bJSON\b/i);
  }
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

const single = (target, text = 'Supported source material.') => ({ budget: target, instructions: 'Explain the supplied context in clear language.', sections: [{ id: 'open', title: 'Discussion', text, target, locked: false }] });

test('desired counts support both expansion and contraction, including blank named sections with document context', async t => {
  const sent = [];
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body), context = JSON.parse(payload.messages[1].content);
    sent.push({ prompt: payload.messages[0].content, context });
    respond(res, JSON.stringify({ sections: [{ id: context.generation.sectionId, text: words(context.generation.target) }] }));
  });
  for (const source of [words(5), words(100)]) {
    const input = single(50, source), before = structuredClone(input);
    const result = await rewrite(connection, input);
    assert.deepEqual(result.lengths, [{ id: 'open', target: 50, actual: 50, tolerance: 3, met: true }]);
    assert.deepEqual(input, before);
  }
  const fresh = { budget: 50, instructions: 'Develop a conclusion about the observed rate.', sections: [
    { id: 'evidence', title: 'Results', text: 'The observed rate was 12%.', target: 30, locked: true },
    { id: 'new', title: 'Conclusion', text: '', target: 20, locked: false }
  ] };
  const result = await rewrite(connection, fresh);
  assert.equal(result.sections[0].id, 'new');
  assert.equal(result.lengths[0].actual, 20);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].context.sections[0].text, fresh.sections[0].text);
  assert.equal(sent[2].context.sections[1].title, 'Conclusion');
  assert.deepEqual(sent.map(item => item.context.generation.direction), ['expand', 'condense', 'new']);
  assert.deepEqual(sent.map(item => item.context.generation.sourceWords), [5, 100, 0]);
  assert.match(sent[2].prompt, /expanding or shortening/);
  assert.match(sent[2].prompt, /coherent text for new sections/);
  assert.match(sent[2].prompt, /Do not invent factual data/);
  assert.match(sent[2].prompt, /For condense, summarize the entire original section/);
  assert.match(sent[2].prompt, /remove optional advice and expanded discussion before core facts/);
  assert.match(sent[2].prompt, /Never replace a factual section with generic future advice/);
  assert.match(sent[2].prompt, /original section is the factual authority; restore essential facts omitted by a poor previousDraft/);
  assert.match(sent[2].prompt, /For part 1 with operation replace.*recapping essential source facts is appropriate/);
  assert.match(sent[2].prompt, /Only for part greater than 1 or operation append.*without restarting the introduction, recapping the source/);
});

test('zero targets deterministically remove text without any provider call', async t => {
  let calls = 0;
  const connection = await upstream(t, (_req, res) => { calls++; respond(res, '{}'); });
  const input = { ...document(), sections: document().sections.map(section => ({ ...section, target: section.locked ? 100 : 0 })) };
  const result = await rewrite(connection, input);
  assert.deepEqual(result, { sections: [{ id: 'open', text: '' }], lengths: [{ id: 'open', target: 0, actual: 0, tolerance: 0, met: true }] });
  assert.equal(calls, 0);
  const allZero = { ...input, budget: 0, sections: input.sections.map(section => ({ ...section, locked: false, target: 0 })) };
  const omitted = await rewrite(connection, validateRewrite(allZero));
  assert.deepEqual(omitted.sections, [{ id: 'open', text: '' }, { id: 'fixed', text: '' }]);
  assert.ok(omitted.lengths.every(item => item.target === 0 && item.actual === 0 && item.met));
  assert.equal(calls, 0);
  assert.equal(validateRewrite(single(1)).budget, 1);
  assert.equal(validateRewrite(single(49)).budget, 49);
});

test('section proportions are measured independently and other sections remain context in each request', async t => {
  const sent = [];
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const context = JSON.parse(JSON.parse(body).messages[1].content);
    sent.push(context);
    respond(res, JSON.stringify({ sections: [{ id: context.generation.sectionId, text: words(context.generation.target) }] }));
  });
  const input = { budget: 100, instructions: 'Develop the argument.', sections: [
    { id: 'intro', title: 'Introduction', text: 'Initial context.', target: 40, locked: false },
    { id: 'conclusion', title: 'Conclusion', text: '', target: 60, locked: false }
  ] };
  const result = await rewrite(connection, input);
  assert.deepEqual(result.lengths.map(item => [item.id, item.actual, item.met]), [['intro', 40, true], ['conclusion', 60, true]]);
  assert.deepEqual(sent.map(item => item.sections.map(section => section.locked)), [[false, true], [true, false]]);
  assert.equal(sent[1].sections[0].text, 'Initial context.');
});

test('measured expansion and shortening corrections are bounded and aggregate usage across attempts', async t => {
  const sent = [], outputs = [words(10), words(100), words(50)];
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    sent.push(JSON.parse(JSON.parse(body).messages[1].content));
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: outputs[sent.length - 1] }] }), { usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12, secret: 'do not expose' } });
  });
  const result = await rewrite(connection, single(50));
  assert.equal(sent.length, 3);
  assert.equal(sent[1].generation.measuredWords, 10);
  assert.equal(sent[1].generation.operation, 'append');
  assert.equal(sent[1].generation.target, 40);
  assert.match(sent[1].generation.correction, /measured deficit/);
  assert.equal(sent[1].generation.previousDraft, outputs[0]);
  assert.equal(sent[2].generation.measuredWords, 110);
  assert.equal(sent[2].generation.operation, 'replace');
  assert.match(sent[2].generation.correction, /Shorten/);
  assert.match(sent[2].generation.correction, /remove about 60 words from previousDraft; desired 50 words, allowed difference 3/);
  assert.match(sent[2].generation.correction, /Preserve the subject, essential facts, numerals, and limitations/);
  assert.equal(result.lengths[0].met, true);
  assert.equal(Object.hasOwn(result, 'warnings'), false);
  assert.deepEqual(result.usage, { prompt_tokens: 24, completion_tokens: 12, total_tokens: 36 });
});

test('underfilled 1000-word orchestration accumulates measured deficits rather than discarding existing prose', async t => {
  const sent = [];
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body), generation = JSON.parse(payload.messages[1].content).generation;
    sent.push(generation);
    assert.match(payload.messages[0].content, /unstated findings/);
    assert.match(payload.messages[0].content, /No control group does not mean no baseline/);
    const amount = generation.operation === 'append' ? generation.target : 270;
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: words(amount, `part${generation.part}${generation.operation}`) }] }));
  });
  const result = await rewrite(connection, single(1000));
  assert.deepEqual(sent.map(item => [item.target, item.operation]), [[500, 'replace'], [230, 'append'], [500, 'replace'], [230, 'append']]);
  assert.equal(sent[1].measuredWords, 270);
  assert.equal(sent[1].pieceTarget, 500);
  assert.ok(sent[1].continuation.includes(words(270, 'part1replace')));
  assert.ok(result.sections[0].text.includes(words(270, 'part1replace')));
  assert.equal(result.lengths[0].actual, 1000);
  assert.equal(result.lengths[0].met, true);
});

test('later chunks offset earlier overshoot and the final chunk uses the original section tolerance', async t => {
  const sent = [];
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const generation = JSON.parse(JSON.parse(body).messages[1].content).generation;
    sent.push(generation);
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: words(generation.part === 1 ? 611 : 430, `part${generation.part}`) }] }));
  });
  const result = await rewrite(connection, single(1000));
  assert.deepEqual(sent.map(item => item.pieceTarget), [500, 500, 500, 389]);
  assert.equal(sent.at(-1).target, 389);
  assert.equal(sent.at(-1).tolerance, 50);
  assert.equal(result.lengths[0].actual, 1041);
  assert.equal(result.lengths[0].met, true);
});

test('a bounded last chunk does not silently forgive a persistent earlier shortfall', async t => {
  const sent = [];
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const generation = JSON.parse(JSON.parse(body).messages[1].content).generation;
    sent.push(generation);
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: generation.part === 1 ? words(100, 'start') : words(500, 'end') }] }));
  });
  const result = await rewrite(connection, single(1000));
  assert.equal(sent.at(-1).target, 500);
  assert.equal(sent.at(-1).tolerance, 25, 'a capped500 request cannot use tolerance for an unrequested900-word remainder');
  assert.equal(result.lengths[0].actual, 600);
  assert.equal(result.lengths[0].met, false);
  assert.match(result.warnings[0], /Target not reached/);
});

test('scheduled parts are skipped only after reaching or passing the actual target', async t => {
  let calls = 0, amount = 1000;
  const connection = await upstream(t, (_req, res) => {
    calls++;
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: words(amount) }] }));
  });
  const reached = await rewrite(connection, single(1000));
  assert.equal(calls, 3, 'only first-piece attempts run after their valid fallback already reaches1000');
  assert.equal(reached.lengths[0].actual, 1000);
  assert.equal(reached.lengths[0].met, true);
  calls = 0;amount = 1100;
  const passed = await rewrite(connection, single(1000));
  assert.equal(calls, 3);
  assert.equal(passed.lengths[0].actual, 1100);
  assert.equal(passed.lengths[0].met, false);
});

test('a deficit continuation cannot repeat an earlier addition within the same piece', async t => {
  let calls = 0;
  const start = words(200, 'start'), addition = words(100, 'addition');
  const connection = await upstream(t, (_req, res) => {
    calls++;
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: calls === 1 ? start : addition }] }));
  });
  const result = await rewrite(connection, single(500));
  assert.equal(calls, 3);
  assert.equal(result.sections[0].text, start + '\n\n' + addition);
  assert.equal(result.lengths[0].actual, 300);
  assert.equal(result.lengths[0].met, false);
});

test('separate deficit additions cannot reconstruct an earlier complete chunk and count as success', async t => {
  const first = words(250, 'first'), second = words(250, 'second');
  let calls = 0;
  const connection = await upstream(t, (_req, res) => {
    calls++;
    const text = calls === 1 ? first + ' ' + second : calls === 2 ? first : second;
    respond(res, JSON.stringify({ sections: [{ id: 'open', text }] }));
  });
  const result = await rewrite(connection, single(1000));
  assert.equal(calls, 4);
  assert.equal(result.sections[0].text, first + ' ' + second + '\n\n' + first);
  assert.equal(result.lengths[0].actual, 750);
  assert.equal(result.lengths[0].met, false);
  assert.match(result.warnings[0], /Target not reached/);
});

test('persistent target misses expose the best valid preview and explicit shortfall after two corrections', async t => {
  let calls = 0;
  const outputs = [words(10, 'first'), words(10, 'second'), words(10, 'third')];
  const connection = await upstream(t, (_req, res) => respond(res, JSON.stringify({ sections: [{ id: 'open', text: outputs[calls++] }] })));
  const result = await rewrite(connection, single(50));
  assert.equal(calls, 3);
  assert.equal(result.sections[0].text, outputs.join('\n\n'));
  assert.deepEqual(result.lengths[0], { id: 'open', target: 50, actual: 30, tolerance: 3, met: false });
  assert.match(result.warnings[0], /Target not reached/);
  assert.match(result.warnings[0], /30 words; requested 50/);
  assert.equal(JSON.stringify(result).includes(connection.apiKey), false);
});

test('long-section orchestration orders distinct chunks and atomically rejects later malformed output', async t => {
  const sent = [];
  let malformed = false;
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const context = JSON.parse(JSON.parse(body).messages[1].content);
    sent.push(context.generation);
    respond(res, malformed && context.generation.part === 2 ? 'not JSON' : JSON.stringify({ sections: [{ id: 'open', text: words(context.generation.target, `part${context.generation.part}word`) }] }), { usage: { total_tokens: 10 } });
  });
  const input = single(4500), before = structuredClone(input);
  const result = await rewrite(connection, input);
  assert.deepEqual(sent.map(item => item.target), Array(9).fill(500));
  assert.equal(sent[0].continuation, '');
  assert.equal(sent[1].continuation, words(500, 'part1word'));
  assert.equal(result.lengths[0].actual, 4500);
  assert.equal(result.lengths[0].met, true);
  assert.deepEqual(result.usage, { total_tokens: 90 });
  malformed = true;
  await assert.rejects(rewrite(connection, input), { code: 'provider_invalid_output' });
  assert.deepEqual(input, before);
});

test('repeated chunks consume the existing correction allowance and only distinct prose can succeed', async t => {
  const sent = [];
  const first = words(500, 'initial'), replacement = words(500, 'next');
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const generation = JSON.parse(JSON.parse(body).messages[1].content).generation;
    sent.push(generation);
    const text = generation.part === 1 ? first : generation.correction ? replacement : first.replace(/ /g, '\n\t');
    respond(res, JSON.stringify({ sections: [{ id: 'open', text }] }));
  });
  const result = await rewrite(connection, single(1000));
  assert.equal(sent.length, 3);
  assert.match(sent[2].correction, /Do not repeat/);
  assert.equal(result.sections[0].text, `${first}\n\n${replacement}`);
  assert.equal(result.lengths[0].met, true);
});

test('exhausted duplicate chunks or a repeated entire continuation fail without returning a partial proposal', async t => {
  let calls = 0, whole = false;
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const generation = JSON.parse(JSON.parse(body).messages[1].content).generation;
    calls++;
    const text = whole
      ? generation.part < 3 ? words(generation.target, `part${generation.part}`) : generation.continuation.replace(/\s+/g, '  ')
      : words(generation.target, 'same');
    respond(res, JSON.stringify({ sections: [{ id: 'open', text }] }));
  });
  const input = single(1000), before = structuredClone(input);
  await assert.rejects(rewrite(connection, input), error => error.code === 'provider_repeated_output' && /No draft was changed/.test(error.message));
  assert.equal(calls, 4, 'one first chunk and three attempts for its duplicate continuation');
  assert.deepEqual(input, before);
  whole = true;calls = 0;
  await assert.rejects(rewrite(connection, single(1500)), { code: 'provider_repeated_output' });
  assert.equal(calls, 5, 'two distinct chunks and three attempts repeating their full continuation');
});

test('duplicate candidates never displace a distinct off-target preview', async t => {
  let calls = 0;
  const previous = words(500, 'previous'), unique = words(10, 'different');
  const connection = await upstream(t, (_req, res) => {
    calls++;
    respond(res, JSON.stringify({ sections: [{ id: 'open', text: calls === 1 ? previous : calls === 2 ? unique : previous }] }));
  });
  const result = await rewrite(connection, single(1000));
  assert.equal(calls, 4);
  assert.equal(result.sections[0].text, `${previous}\n\n${unique}`);
  assert.equal(result.lengths[0].met, false);
});

test('shared brief phrases and identical separate sections are permitted; positive empty output remains unmet', async t => {
  let empty = false;
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const generation = JSON.parse(JSON.parse(body).messages[1].content).generation;
    const text = empty ? '' : 'Shared context. ' + words(generation.target - 2, `part${generation.part}`);
    respond(res, JSON.stringify({ sections: [{ id: generation.sectionId, text }] }));
  });
  assert.equal((await rewrite(connection, single(3000))).lengths[0].met, true);
  const input = { budget: 100, instructions: '', sections: ['first', 'second'].map(id => ({ id, title: id, text: '', target: 50, locked: false })) };
  const separate = await rewrite(connection, input);
  assert.equal(separate.sections[0].text, separate.sections[1].text);
  assert.ok(separate.lengths.every(item => item.met));
  empty = true;
  const small = { ...document(), sections: document().sections.map(section => ({ ...section, target: section.locked ? 99 : 1 })) };
  const missing = await rewrite(connection, small);
  assert.equal(missing.lengths[0].met, false);
  assert.match(missing.warnings[0], /Target not reached/);
});

test('cancellation and the overall deadline apply across a multi-call rewrite', async t => {
  let calls = 0;
  const connection = await upstream(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const context = JSON.parse(JSON.parse(body).messages[1].content);
    calls++;
    setTimeout(() => respond(res, JSON.stringify({ sections: [{ id: 'open', text: words(context.generation.target, `part${context.generation.part}word`) }] })), 50);
  });
  await assert.rejects(rewrite(connection, single(3000), { timeoutMs: 80 }), { code: 'provider_timeout' });
  assert.equal(calls, 2, 'the second piece shares the first piece’s deadline');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(rewrite(connection, single(3000), { signal: controller.signal }), { code: 'request_cancelled' });
  assert.equal(calls, 2, 'pre-cancelled rewrites never send a request');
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
    JSON.stringify({ sections: [{ id: 'open', text: 'x'.repeat(300001) }] }),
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
    await assert.rejects(rewrite(connection, document()), error => error.code === expected &&
      (expected !== 'provider_error' || error.message.includes(`HTTP ${value}`)) &&
      !error.message.includes('test-secret-only') && !error.message.includes('provider-private-prose'));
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
