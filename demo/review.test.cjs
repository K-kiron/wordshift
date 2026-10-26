const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const diff = require('./dist/diff.js');
const review = require('./dist/review.js');
const model = require('./dist/model.js');
const choose = (before, after, type, decision) => {
  const change = review.changes(before, after).find(part => part.type === type);
  assert.ok(change, `${type} exists`);
  return review.decide(before, after, change.index, decision);
};

assert.deepEqual(choose('One end.', 'One new end.', 'insert', 'accept'), { before: 'One new end.', after: 'One new end.' });
assert.deepEqual(choose('One end.', 'One new end.', 'insert', 'reject'), { before: 'One end.', after: 'One end.' });
assert.deepEqual(choose('One old end.', 'One end.', 'delete', 'accept'), { before: 'One end.', after: 'One end.' });
assert.deepEqual(choose('One old end.', 'One end.', 'delete', 'reject'), { before: 'One old end.', after: 'One old end.' });
assert.deepEqual(choose('Old ending.', 'New ending.', 'insert', 'accept'), { before: 'Old New ending.', after: 'New ending.' });
assert.deepEqual(choose('Old ending.', 'New ending.', 'delete', 'reject'), { before: 'Old ending.', after: 'Old New ending.' });

const original = 'Start old center remove ending.';
const proposed = 'Start new center added ending.';
const parts = diff.diff(original, proposed);
assert.deepEqual(review.changes(original, proposed), parts.flatMap((part, index) => part.type === 'equal' ? [] : [{ index, ...part }]));
let mixed = choose(original, proposed, 'insert', 'accept');
assert.equal(mixed.before, 'Start old new center remove ending.');
assert.equal(mixed.after, proposed);
mixed = choose(mixed.before, mixed.after, 'delete', 'reject');
assert.equal(mixed.before, 'Start old new center remove ending.');
assert.equal(mixed.after, 'Start old new center added ending.');
assert.ok(review.changes(mixed.before, mixed.after).some(part => part.text.trim() === 'remove'));
assert.ok(review.changes(mixed.before, mixed.after).some(part => part.text.trim() === 'added'));

for (const [before, after] of [
  ['', 'all new'], ['all old', ''], ['  \t\r\n', '\n  '],
  ['  one\told\nend  ', '  one\tnew\nend  '],
  ['你好 café 👩‍🔬 old τέλος', '你好 café 👩‍🔬 new τέλος'],
  ['<script>literal()</script> old', '<script>literal()</script> new']
]) {
  const snapshot = diff.diff(before, after);
  for (const change of review.changes(before, after)) {
    for (const decision of ['accept', 'reject']) {
      const result = review.decide(before, after, change.index, decision);
      assert.equal(decision === 'accept' ? result.after : result.before, decision === 'accept' ? after : before, 'a decision changes only its intended side');
      let settled = result, remaining = review.changes(settled.before, settled.after), steps = 0;
      while (remaining.length) {
        assert.ok(steps++ < snapshot.length * 2 + 20, 'remaining decisions converge');
        settled = review.decide(settled.before, settled.after, remaining[0].index, decision);
        remaining = review.changes(settled.before, settled.after);
      }
      assert.equal(settled.before, decision === 'accept' ? after : before, 'consistent decisions preserve exact original or proposed text');
      assert.equal(settled.after, settled.before);
    }
  }
}
assert.deepEqual(review.changes('', ''), []);
assert.deepEqual(review.changes('unchanged\n  ', 'unchanged\n  '), []);
for (const index of [-1, 99, 0.5, NaN, '1']) assert.throws(() => review.decide('a', 'b', index, 'accept'), /index/);
assert.throws(() => review.decide('a same', 'b same', 2, 'accept'), /unchanged/);
assert.throws(() => review.decide('', 'a', 0, 'maybe'), /accept or reject/);
assert.throws(() => review.decide('', '', 0, 'accept'), /invalid or stale/);
assert.throws(() => review.changes(null, ''), /strings/);
const settled = choose('One end.', 'One new end.', 'insert', 'accept');
assert.throws(() => review.decide(settled.before, settled.after, 1, 'accept'), /invalid or stale/);
const firstWord = choose('University students continue.', 'Campus students continue.', 'insert', 'accept');
assert.equal(firstWord.before, 'University Campus students continue.');
assert.deepEqual(choose(firstWord.before, firstWord.after, 'delete', 'reject'), { before: firstWord.before, after: firstWord.before }, 'rejecting the original first word cannot duplicate an accepted replacement');

let baseline = model.initial();
baseline.targets = { background: 30, methods: 200, results: 35, conclusion: 35 };
let draft = model.fit(baseline);
const methodId = 'methods-design', backgroundId = 'background-context';
const methodDecision = choose(model.text(baseline, methodId), model.text(draft, methodId), 'insert', 'accept');
baseline.edits[methodId] = methodDecision.before;
draft.edits[methodId] = methodDecision.after;
const totalBeforeRejection = model.counts(draft).total;
const backgroundDecision = choose(model.text(baseline, backgroundId), model.text(draft, backgroundId), 'delete', 'reject');
baseline.edits[backgroundId] = backgroundDecision.before;
draft.edits[backgroundId] = backgroundDecision.after;
assert.ok(model.counts(draft).total > totalBeforeRejection, 'restoring rejected deletion raises the live total');
assert.equal(model.text(baseline, methodId), methodDecision.before, 'an independent decision preserves accepted method text');
assert.equal(model.text(draft, methodId), methodDecision.after);
for (const target of [50, 1000]) {
  for (const source of [baseline, draft]) {
    const next = model.clone(source);
    model.setBudget(next, target);
    const fitted = model.fit(next);
    for (const id of [methodId, backgroundId]) assert.equal(model.text(fitted, id), model.text(source, id), 'reviewed exact text survives later fitting');
  }
}

const browser = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('./dist/diff.js'), 'utf8'), browser);
vm.runInContext(fs.readFileSync(require.resolve('./dist/review.js'), 'utf8'), browser);
assert.equal(browser.WordShiftReview.decide('', '<script>globalThis.executed = true</script>', 0, 'accept').before, '<script>globalThis.executed = true</script>');
assert.equal(browser.executed, undefined, 'HTML stays literal text');
console.log('WordShift independent review checks passed.');
