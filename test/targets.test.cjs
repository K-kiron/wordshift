const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');

test('target matching is symmetric, exact at zero, and never treats an empty positive section as filled', () => {
  assert.equal(D.targetStatus(200, 190).met, true);
  assert.equal(D.targetStatus(200, 210).met, true);
  assert.equal(D.targetStatus(200, 189).met, false);
  assert.equal(D.targetStatus(200, 211).met, false);
  assert.equal(D.targetStatus(0, 0).met, true);
  assert.equal(D.targetStatus(0, 1).met, false);
  assert.equal(D.targetStatus(1, 0).met, false);
});

test('imports start at their existing text proportions and new sections receive a positive share', () => {
  const state = D.importText('# Background\n' + 'background '.repeat(80) + '\n# Methods\n' + 'method '.repeat(20));
  assert.equal(state.budget, 100);
  assert.deepEqual(state.sections.map(s => s.target), [80, 20]);
  const added = D.addSection(state, 'Conclusion');
  assert.equal(added.budget, 100);
  assert.equal(added.sections.at(-1).title, 'Conclusion');
  assert.ok(added.sections.at(-1).target > 0);
  assert.equal(added.sections.reduce((sum, s) => sum + s.target, 0), 100);
  assert.equal(added.sections.at(-1).text, '');
  assert.deepEqual(state.sections.map(s => s.target), [80, 20], 'allocation changes do not mutate the source state');
});

test('new section allocation respects locks, free growth and the maximum total', () => {
  let state = D.importText('# Existing\n' + 'word '.repeat(100));
  state = D.updateSection(state, 'section-1', { locked: true });
  assert.throws(() => D.addSection(state, 'Conclusion'), /Unlock|Free growth/);
  const free = D.addSection(D.setMode(state, 'free'), 'Conclusion');
  assert.equal(free.sections[0].target, 100);
  assert.equal(free.sections[0].locked, true);
  assert.equal(free.budget, 150);
  const max = D.setBudget(D.setMode(D.create(), 'free'), 20000);
  assert.throws(() => D.addSection(max), /Reduce the total target/);
  const fixed = D.addSection(D.setMode(max, 'fixed'), 'Conclusion');
  assert.equal(fixed.budget, 20000);
  assert.deepEqual(fixed.sections.map(s => s.target), [10000, 10000]);
});

test('above-target and below-target previews can both be accepted as editorial decisions', () => {
  for (const words of [80, 120]) {
    const state = D.stage(D.setBudget(D.create(), 100), [{ id: 'section-1', text: 'word '.repeat(words) }]);
    const accepted = D.acceptAll(state);
    assert.equal(D.counts(accepted).accepted, words);
    assert.equal(accepted.draft, null);
    assert.equal(accepted.budget, 100);
  }
});

test('short imports retain their actual target and zero targets can omit every section', () => {
  const source = D.importText('# Background\nOnly three words.\n# Conclusion\nTwo words.');
  assert.equal(source.budget, 5);
  const zero = D.setBudget(source, 0);
  assert.deepEqual(zero.sections.map(section => section.target), [0, 0]);
  const omitted = D.stage(zero, zero.sections.map(section => ({ id: section.id, text: '' })));
  assert.equal(D.counts(omitted).working, 0);
  const accepted = D.acceptAll(omitted);
  assert.equal(D.counts(accepted).accepted, 0);
  assert.equal(accepted.shelf.length, 2);
  const grown = D.allocate(D.setMode(accepted, 'free'), 'section-1', 8);
  assert.equal(grown.budget, 8);
  assert.deepEqual(grown.sections.map(section => section.target), [8, 0]);
});

test('large supported contractions can be accepted without losing omitted wording', () => {
  const original = 'longword '.repeat(15000);
  const state = D.stage(D.setBudget(D.importText(original), 50), [{ id: 'section-1', text: 'short '.repeat(50) }]);
  const accepted = D.acceptAll(state);
  assert.equal(D.counts(accepted).accepted, 50);
  assert.ok(accepted.shelf.some(item => item.text.includes('longword')));
  assert.ok(accepted.shelf.reduce((total, item) => total + item.text.length, 0) > 100000);
  assert.deepEqual(D.validate(JSON.parse(D.serialize(accepted))), accepted);
});
