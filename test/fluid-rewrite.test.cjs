'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { propose } = require('../lib/fluid-rewrite.cjs');

const phrase = { text: 'the map', count: 1 };
const editable = { id: 'comparison', text: 'Eighteen students chose the intended room with the map.', meaning: ['18 students chose the intended room with the map'], phrases: [phrase] };
const fixed = { id: 'timing', text: 'Timing was not measured.', exact: 'Timing was not measured.' };
const selection = { scope: 'section', sectionTitle: 'Results', targetWords: 11, sentences: [editable, fixed] };
const proposal = (id, text) => ({ sentences: [{ id, text }] });

test('rewrite sends only editable rows for generation, reinserts locked sentences and separately checks meaning', async () => {
  const wording = 'With the map, eighteen chose correctly.';
  const output = await propose(selection, async (_, data) => {
    if (data.checks) {
      assert.deepEqual(data.checks.map(c => [c.meaning, c.candidate]), [[editable.meaning[0], wording]]);
      return { checks: [{ index: 0, entailed: true }], wordings: [{ id: editable.id, valid: true }] };
    }
    assert.deepEqual(data.editable.map(row => row.id), [editable.id]);
    assert.deepEqual(data.frozenContext, [{ id: fixed.id, text: fixed.text }]);
    assert.equal(data.editableTargetWords, 7);
    return proposal(editable.id, wording);
  });
  assert.deepEqual(output.sentences, [{ id: editable.id, text: wording }, { id: fixed.id, text: fixed.text }]);
  assert.equal(output.actualWords, 10);
  assert.equal(output.verifiedMeanings, 1);
  assert.equal(output.approximate, false);
});

test('exact phrase count, positions and independent meaning checks reject an invalid rewrite', async () => {
  await assert.rejects(propose(selection, () => proposal(editable.id, 'Eighteen students chose correctly.')), /protected wording/);
  await assert.rejects(propose(selection, (_, data) => data.checks ?
    { checks: [{ index: 0, entailed: false }], wordings: [] } : proposal(editable.id, 'With the map, eighteen chose correctly.')), /protected meaning/);
  const twice = { id: 'same', text: 'map and map revisited.', phrases: [{ text: 'map', count: 2 }] };
  await assert.rejects(propose({ scope: 'sentence', targetWords: 2, sentences: [twice] }, () => proposal('same', 'map revisited.')), /protected wording/);
  const left = { id: 'location', text: 'Room near the classroom.', phrases: [{ text: 'Room', count: 1, edge: 'start' }] };
  await assert.rejects(propose({ scope: 'sentence', targetWords: 2, sentences: [left] }, () => proposal(left.id, 'Nearby Room.')), /protected wording/);
  await assert.rejects(propose({ ...selection, targetWords: 1 }, assert.fail), /few words/);
  await assert.rejects(propose({ ...selection, sentences: [fixed] }, assert.fail), /locked/);
  assert.equal((await propose({ ...selection, sentences: [fixed], targetWords: 4 }, assert.fail)).modelCalled, false);
});

test('protected comparison retains the explicit simulated setting even if a reviewer would otherwise accept it', async () => {
  const comparison = 'With the map, 18 students chose the intended room on their first attempt, versus 12 with the list.';
  const fact = 'In the simulation, 18 students chose the intended room on their first attempt with the map versus 12 with the list.';
  const input = { scope: 'sentence', targetWords: 19, sentences: [{ id: 'result', text: fact, meaning: [fact] }] };
  await assert.rejects(propose(input, (_, data) => {
    assert.equal(data.checks, undefined);
    return proposal('result', comparison);
  }), /simulated setting/);
  const equivalent = 'In the mock trial, 18 students chose the intended room on their first try with the map versus 12 with the list.';
  const accepted = await propose({ ...input, targetWords: 22, sentences: [{ ...input.sentences[0], text: fact + ' The list performed less well.' }] },
    (_, data) => data.checks ? { checks: [{ index: 0, entailed: true }], wordings: [{ id: 'result', valid: true }] } : proposal('result', equivalent));
  assert.equal(accepted.verifiedMeanings, 1);
});

test('protecting frequent action retains its qualifier on that action and permits paraphrases', async () => {
  const text = 'Campus libraries often list study rooms by name, even when students care more about finding a room near their next class.';
  const meaning = 'Campus libraries often list study rooms';
  const proposeLine = (candidate, protectedMeaning = meaning) => propose({
    scope: 'sentence', targetWords: candidate.split(/\s+/).length,
    sentences: [{ id: 'background', text, meaning: [protectedMeaning] }]
  }, (_, data) => data.checks ? {
    checks: [{ index: 0, entailed: true }], wordings: [{ id: 'background', valid: true }]
  } : proposal('background', candidate));

  const dropped = 'Campus libraries list study rooms by name, though students may prioritize rooms near their next class.';
  await assert.rejects(proposeLine(dropped), /frequency/);
  await assert.rejects(proposeLine('Campus libraries list study rooms by name, though students frequently prefer nearby rooms.'), /frequency/);
  await assert.rejects(proposeLine('Campus libraries rarely list study rooms by name.'), /frequency/);
  for (const candidate of [
    'Campus libraries commonly list study rooms by name.',
    'Listing rooms by name is common practice in campus libraries.',
    'In many cases campus libraries organize their study-room listings by name.',
    'Name-based room listings are a frequent feature of campus library catalogs.'
  ]) {
    assert.equal((await proposeLine(candidate)).sentences[0].text, candidate);
  }
  assert.equal((await proposeLine(dropped, 'Students may prefer a room near their next class')).sentences[0].text, dropped);
});

test('expansion can restore an identified source wording but cannot turn a required task into a study result', async () => {
  const source = 'In each task, the student had to find a room with four seats near a specified classroom, then explain the choice aloud.';
  const input = { scope: 'sentence', targetWords: 23, sentences: [{ id: 'method', text: 'Find a room with four seats.', source, phrases: [{ text: 'four seats', count: 1 }] }] };
  const result = await propose(input, (_, data) => {
    assert.equal(data.copyCandidate[0].text, source);
    return { useCopyCandidate: true };
  });
  assert.equal(result.sentences[0].text, source);
  assert.deepEqual(result.sourceRestoredIds, ['method']);
  await assert.rejects(propose({ ...input, targetWords: 13 }, () => proposal('method', 'Students found a nearby room with four seats and explained their choice aloud.')), /task as a requirement/);
});

test('measured alternatives and approximate results move in the requested direction, with an explicit outcome and a quality check', async () => {
  const input = { scope: 'sentence', targetWords: 4, sentences: [{ id: 'r', text: 'The room near the classroom accommodated four students.' }] };
  const hit = await propose(input, () => ({ ...proposal('r', 'The nearby room had enough seats for all four students.'), alternatives: [proposal('r', 'Rooms seated four students.')] }));
  assert.equal(hit.actualWords, 4);
  assert.equal(hit.approximate, false);
  const near = { scope: 'sentence', targetWords: 5, sentences: [{ id: 'r', text: 'There were four blue seats near the end of the hall.' }] };
  const longer = proposal('r', 'Four blue seats stood near the hallway entrance.');
  const accepted = await propose(near, (_, data) => data.wordings ? { checks: [], wordings: [{ id: 'r', valid: true }] } : longer);
  assert.equal(accepted.actualWords, 8);
  assert.equal(accepted.approximate, true);
  await assert.rejects(propose(near, (_, data) => data.wordings ? { checks: [], wordings: [{ id: 'r', valid: false }] } : longer), /grammatical/);
  await assert.rejects(propose(input, () => proposal('r', input.sentences[0].text)), { code: 'fluid_wording_mismatch' });
});
