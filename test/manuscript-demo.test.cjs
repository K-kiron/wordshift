const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');
const example = require('../web/manuscript-demo.js');

test('the grant opens as a 228-word manuscript with a 180-word budget', () => {
  const state = example.create(D);
  const counts = D.counts(state);
  assert.equal(state.budget, 180);
  assert.equal(counts.accepted, 228);
  assert.equal(counts.working, 228);
  assert.deepEqual(Object.values(counts.sections).map(section => section.working), [88, 82, 58]);
  assert.equal(D.pending(state).length, 0);

  const locations = D.unitCoverages(state);
  const packed = state.units.filter(card => locations[card.id].status === 'present');
  const shelf = state.units.filter(card => locations[card.id].status === 'inventory');
  assert.equal(packed.length, 8);
  assert.deepEqual(shelf.map(card => D.count(card.variants[card.level])), [20, 14]);
  for (const card of state.units) {
    const lengths = card.variants.map(D.count);
    assert.ok(lengths.every((length, i) => length > 0 && (!i || length > lengths[i - 1])),
      card.label + ' should have four progressively shorter choices when squeezed');
  }
});

test('a fresh example is independent of prior edits and its labels survive an export', () => {
  const state = example.create(D);
  const exported = D.serialize(state);
  assert.equal(D.validate(JSON.parse(exported)).units[0].label, '14-day stroke MRI delays');
  state.units[0].variants[0] = 'Edited after opening.';
  state.units[0].label = 'x'.repeat(121);
  assert.throws(() => D.validate(state), /card label/);
  assert.equal(D.serialize(example.create(D)), exported);
});
