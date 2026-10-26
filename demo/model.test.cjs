const assert = require('node:assert/strict');
const model = require('./dist/model.js');
const total = state => Object.values(state.targets).reduce((a, b) => a + b, 0);
const valid = state => {
  assert.equal(total(state), state.budget);
  assert.ok(Object.values(state.targets).every(value => Number.isInteger(value) && value >= 0));
};

assert.equal(model.count(' One word, -- … 24. '), 3);
let state = model.initial();
valid(state);
assert.equal(model.counts(state).total, 240);
state.edits['background-context'] = '';
assert.equal(model.text(state, 'background-context'), '');
assert.equal(model.count(model.text(state, 'background-context')), 0);
state.edits['background-context'] = 'An edited sentence survives shelving.';
state.versions['background-context'] = 'off';
assert.equal(model.text(state, 'background-context'), '');
assert.equal(state.edits['background-context'], 'An edited sentence survives shelving.');
state.versions['background-context'] = 'full';
assert.equal(model.text(state, 'background-context'), 'An edited sentence survives shelving.');
state = model.initial();
state.locks.methods = true;
model.allocate(state, 'background', 250);
assert.equal(state.targets.methods, 95);
assert.equal(state.targets.background, 205);
valid(state);
model.setBudget(state, 20);
assert.equal(state.budget, 95);
assert.equal(state.targets.methods, 95);
valid(state);
model.setBudget(state, 10000);
assert.equal(state.budget, 2000);
valid(state);
model.allocate(state, 'methods', 0);
assert.equal(state.targets.methods, 95);
state = model.initial();
model.sections.forEach(section => { state.locks[section.id] = true; });
const frozen = model.clone(state);
model.setBudget(state, 1000);
model.allocate(state, 'background', 0);
model.transfer(state, 'background', 'methods', 20);
assert.deepEqual(state, frozen);
state = model.initial();
state.targets = { background: 300, methods: 0, results: 0, conclusion: 0 };
model.allocate(state, 'background', 1);
assert.deepEqual(state.targets, { background: 1, methods: 100, results: 100, conclusion: 99 });
valid(state);
model.transfer(state, 'background', 'methods', 999);
assert.equal(state.targets.background, 0);
valid(state);
model.transfer(state, 'background', 'methods', -999);
assert.equal(state.targets.methods, 0);
valid(state);
state.mode = 'free';
model.allocate(state, 'background', 10000);
assert.equal(state.budget, 2000);
valid(state);
model.allocate(state, 'background', -1);
valid(state);
model.setBudget(state, 50);
assert.equal(state.budget, 50);
valid(state);
state = model.initial();
state.versions['methods-comparison'] = 'full';
state.targets.methods = 5;
state.targets.background = 5;
state.targets.results = 10;
state.edits['conclusion-limit'] = 'A custom complete sentence.';
const before = model.clone(state);
const fitted = model.fit(state);
assert.deepEqual(state, before);
assert.ok(model.counts(fitted).total < model.counts(state).total);
assert.notEqual(fitted.versions['methods-comparison'], 'off');
assert.equal(model.text(fitted, 'conclusion-limit'), 'A custom complete sentence.');
model.blocks.forEach(block => {
  if (state.versions[block.id] !== 'off') assert.notEqual(fitted.versions[block.id], 'off');
  const text = model.text(fitted, block.id);
  if (text) assert.match(text, /[.!?]$/);
});
state = model.initial();
state.targets.background = 0;
state.targets.results = 0;
state.protected = { 'background-example': true, 'results-detail': true };
const protectedFit = model.fit(state);
assert.equal(protectedFit.versions['background-example'], 'full');
assert.equal(protectedFit.versions['results-detail'], 'full');
assert.equal(model.text(protectedFit, 'background-example'), model.text(state, 'background-example'));
assert.equal(model.text(protectedFit, 'results-detail'), model.text(state, 'results-detail'));
// Resizing changes complete presets in both directions without shelving content.
const completeContent = (source, resized) => {
  model.blocks.forEach(block => {
    const value = model.text(resized, block.id);
    if (source.versions[block.id] === 'off') {
      assert.equal(resized.versions[block.id], 'off', `${block.id} stays shelved`);
      assert.equal(value, '');
    } else {
      assert.notEqual(resized.versions[block.id], 'off', `${block.id} stays enabled`);
      if (!Object.prototype.hasOwnProperty.call(source.edits, block.id)) {
        assert.match(value, /[.!?]$/, `${block.id} ends with a complete sentence`);
      }
    }
  });
};
const resize = (budget, source = model.initial()) => {
  const next = model.clone(source);
  model.setBudget(next, budget);
  const snapshot = model.clone(next);
  const result = model.fit(next);
  assert.deepEqual(next, snapshot, 'fit does not mutate its input');
  assert.notEqual(result, next, 'fit returns a separate state');
  completeContent(next, result);
  assert.deepEqual(model.fit(result), result, 'fitting twice at one target is stable');
  return result;
};
const medium = resize(500);
assert.ok(model.counts(medium).total > 400 && model.counts(medium).total <= 500);
model.blocks.filter(block => block.initial).forEach(block => {
  assert.ok(model.count(model.text(medium, block.id)) >= model.count(block.full), 'A larger section budget must not shorten its original blocks.');
});
const large = resize(1000);
assert.ok(model.counts(large).total > 850 && model.counts(large).total <= 1000);
const small = resize(50);
assert.ok(model.counts(small).total < 240 && model.counts(small).total <= 70);
const regrown = resize(500, small);
assert.ok(model.counts(regrown).total > 400 && model.counts(regrown).total <= 500);

state = model.initial();
state.targets = { background: 35, methods: 200, results: 35, conclusion: 30 };
const sectionFit = model.fit(state);
assert.ok(model.counts(sectionFit).methods > 150);
for (const id of ['background', 'results', 'conclusion']) {
  assert.ok(model.counts(sectionFit)[id] < model.counts(state)[id], `${id} shrinks when methods receives room`);
}
completeContent(state, sectionFit);

state = model.fit(model.initial());
const baselineCounts = model.counts(state);
const baselineBudget = state.budget;
model.transfer(state, 'background', 'methods', 40);
valid(state);
assert.equal(state.budget, baselineBudget);
const transferred = model.fit(state);
assert.ok(model.counts(transferred).methods > baselineCounts.methods, 'receiving section grows after boundary transfer');
assert.ok(model.counts(transferred).background < baselineCounts.background, 'donating section shrinks after boundary transfer');
completeContent(state, transferred);

state = model.initial();
const manual = '  My exact wording, punctuation, and spacing survive.  ';
state.edits['background-context'] = manual;
state.edits['results-detail'] = '';
state.protected = { 'conclusion-limit': true };
const protectedText = model.text(state, 'conclusion-limit');
for (const budget of [50, 1000]) {
  const preserved = resize(budget, state);
  assert.equal(model.text(preserved, 'background-context'), manual, 'manual text is never padded or trimmed');
  assert.equal(model.text(preserved, 'results-detail'), '', 'an intentionally empty edit stays empty');
  assert.equal(model.text(preserved, 'conclusion-limit'), protectedText, 'protected text is byte exact');
}

state = model.initial();
assert.equal(resize(1000, state).versions['methods-comparison'], 'off');
state.versions['methods-comparison'] = 'full';
const addedSmall = resize(50, state);
assert.notEqual(addedSmall.versions['methods-comparison'], 'off');
const addedLarge = resize(1000, addedSmall);
assert.notEqual(addedLarge.versions['methods-comparison'], 'off');
assert.ok(model.count(model.text(addedLarge, 'methods-comparison')) > model.count(model.text(addedSmall, 'methods-comparison')));

state = model.initial();
state.locks.methods = true;
const lockedText = Object.fromEntries(model.blocks.map(block => [block.id, model.text(state, block.id)]));
for (const budget of [50, 1000]) {
  const locked = resize(budget, state);
  for (const block of model.blocks.filter(block => block.section === 'methods')) {
    assert.equal(model.text(locked, block.id), lockedText[block.id], 'locked section text stays byte exact');
  }
}
for (let index = 0; index < 1000; index++) {
  state = model.initial();
  state.locks.methods = index % 2 === 0;
  model.setBudget(state, 50 + index * 3);
  model.allocate(state, 'background', index * 2);
  model.transfer(state, 'results', 'conclusion', index - 500);
  valid(state);
  if (state.locks.methods) assert.equal(state.targets.methods, 95);
}
console.log('WordShift model checks passed. Seed words:', model.counts(model.initial()).total);
