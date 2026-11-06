const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');

function proposal() {
  return D.stage(D.importText('# Background\nKeep this. Remove this example.\n\n# Methods\nWe reviewed twelve records.'), [
    { id: 'section-1', text: 'Keep this.' },
    { id: 'section-2', text: 'We reviewed twelve records. No new facts.' }
  ]);
}

test('accepted omissions and rejected additions persist on the shelf without changing other decisions', () => {
  let state = proposal();
  const deletion = D.pending(state).find(change => change.type === 'delete');
  state = D.decide(state, deletion.sectionId, deletion.index, 'accept');
  assert.equal(state.shelf.length, 1);
  assert.match(state.shelf[0].text, /Remove this example/);
  assert.equal(state.shelf[0].sectionTitle, 'Background');
  const addition = D.pending(state).find(change => change.type === 'insert');
  state = D.decide(state, addition.sectionId, addition.index, 'reject');
  assert.equal(state.shelf.length, 2);
  assert.equal(state.sections[1].text, 'We reviewed twelve records.');
  assert.deepEqual(D.validate(JSON.parse(D.serialize(state))), state);
  const legacy = D.create();
  delete legacy.shelf;
  assert.deepEqual(D.validate(legacy).shelf, [], 'existing version-1 projects remain readable');
});

test('restore stages reviewable content, permits an above-target preview and preserves other accepted wording', () => {
  let state = D.acceptAll(proposal());
  const item = state.shelf[0], accepted = structuredClone(state.sections);
  state = D.setBudget(state, 50);
  state = D.setText(state, 'section-1', 'word '.repeat(50));
  state = D.restore(state, item.id);
  assert.deepEqual(state.sections[1], { ...accepted[1], target: state.sections[1].target });
  assert.equal(state.sections[0].text, 'word '.repeat(50));
  assert.match(D.workingText(state, 'section-1'), /Remove this example/);
  assert.ok(D.counts(state).working > state.budget);
  assert.ok(D.counts(D.acceptAll(state)).accepted > state.budget, 'target deviation does not prevent an explicit editorial acceptance');
  assert.equal(state.shelf.length, 0);
  assert.equal(state.sections[0].kept, false, 'restoring shelved wording does not implicitly keep the destination section');
  const restored = D.pending(state).find(change => change.sectionId === 'section-1' && change.type === 'insert');
  state = D.decide(state, restored.sectionId, restored.index, 'reject');
  assert.equal(state.shelf.length, 1, 'declining restoration keeps its wording available again');
  assert.equal(state.sections[0].text, 'word '.repeat(50));
  const revised = D.stage(state, [
    { id: 'section-1', text: 'Rewrite the restored section.' },
    { id: 'section-2', text: state.sections[1].text }
  ]);
  assert.equal(revised.sections[0].text, 'word '.repeat(50), 'restored and rejected wording remains only a proposal until accepted');
  assert.equal(D.workingText(revised, 'section-1'), 'Rewrite the restored section.');
});

test('restoration can target an existing section after the original is removed; locks and stale IDs fail atomically', () => {
  let state = D.acceptAll(proposal());
  const item = state.shelf[0];
  state = D.removeSection(state, 'section-1');
  const added = D.addSection(state, 'Unrelated notes');
  assert.notEqual(added.sections[1].id, item.sectionId, 'a new section must not impersonate the shelved source');
  assert.throws(() => D.restore(state, item.id), /Unknown section/);
  const locked = D.updateSection(state, 'section-2', { locked: true });
  assert.throws(() => D.restore(locked, item.id, 'section-2'), /Unlock/);
  assert.deepEqual(locked.shelf, state.shelf);
  assert.match(D.workingText(D.restore(state, item.id, 'section-2'), 'section-2'), /Remove this example/);
  assert.throws(() => D.restore(state, 'shelf-999', 'section-2'), /no longer available/);
  assert.equal(D.removeShelf(state, item.id).shelf.length, 0);
  assert.equal(state.shelf.length, 1);
});

test('bulk decisions collect only omitted content and bound shelf imports without retaining unknown metadata', () => {
  const accepted = D.acceptAll(proposal()), rejected = D.rejectAll(proposal());
  assert.equal(accepted.shelf.length, 1);
  assert.match(accepted.shelf[0].text, /Remove this example/);
  assert.equal(rejected.shelf.length, 1);
  assert.match(rejected.shelf[0].text, /No new facts/);
  const item = accepted.shelf[0];
  const contaminated = { ...accepted, shelf: [{ ...item, apiKey: 'must-be-stripped' }] };
  assert.equal(D.serialize(contaminated).includes('must-be-stripped'), false);
  for (const shelf of [null, [item, item], [{ ...item, id: '__proto__' }], [{ ...item, text: 'x'.repeat(300001) }]]) {
    assert.throws(() => D.validate({ ...accepted, shelf }));
  }
  const full = { ...accepted, shelf: Array.from({ length: 200 }, (_, i) => ({ ...item, id: `shelf-${i + 1}`, text: `Item ${i}` })) };
  const staging = D.stage(full, [{ id: 'section-1', text: '' }, { id: 'section-2', text: full.sections[1].text }]);
  const before = D.serialize(staging);
  assert.throws(() => D.acceptAll(staging), /at most 200/);
  assert.equal(D.serialize(staging), before, 'a full shelf cannot partially apply a review decision');
});
