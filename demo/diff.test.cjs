const assert = require('node:assert/strict');
const { diff } = require('./dist/diff.js');
const model = require('./dist/model.js');

let checks = 0;
function check(before, after) {
  const segments = diff(before, after);
  assert.equal(segments.filter(part => part.type !== 'insert').map(part => part.text).join(''), before);
  assert.equal(segments.filter(part => part.type !== 'delete').map(part => part.text).join(''), after);
  segments.forEach((part, index) => {
    assert.ok(['equal', 'insert', 'delete'].includes(part.type));
    assert.ok(part.text.length > 0);
    if (index) assert.notEqual(part.type, segments[index - 1].type);
  });
  checks++;
  return segments;
}

for (const [before, after] of [
  ['', ''], ['', 'hello'], ['hello', ''], ['unchanged\n text', 'unchanged\n text'],
  ['a b', 'a b c'], ['b c', 'a b c'], ['a b c', 'a c'],
  ['the cat sat on the mat', 'the dog sat on the mat'],
  ['a a b a b', 'a b a a b'], ['one two one', 'two one two'],
  ['  a\tb\r\nc\n', '\ta b\n c  '], ['\r\n', '\n'], ['\u00a0x\u2003', 'x\u00a0'],
  ['Hello, world!', 'Hello; world?'], ['café 🐈 中文 e\u0301', 'café 🐕 中文 é'],
  ['<img src=x onerror=alert(1)> safe', '<script>alert("x")</script> safe']
]) {
  check(before, after);
  check(after, before);
}
assert.deepEqual(diff('', ''), []);
assert.deepEqual(diff('same', 'same'), [{ type: 'equal', text: 'same' }]);
assert.deepEqual(diff('the cat sat', 'the dog sat'), [
  { type: 'equal', text: 'the ' }, { type: 'delete', text: 'cat' },
  { type: 'insert', text: 'dog' }, { type: 'equal', text: ' sat' }
]);
assert.deepEqual(check('campus maps show buildings', 'Campus maps show places'), [
  { type: 'delete', text: 'campus' }, { type: 'insert', text: 'Campus' },
  { type: 'equal', text: ' maps show ' }, { type: 'delete', text: 'buildings' },
  { type: 'insert', text: 'places' }
]);
assert.deepEqual(check('the quick brown fox jumped', 'the agile red fox skipped'), [
  { type: 'equal', text: 'the ' }, { type: 'delete', text: 'quick brown' },
  { type: 'insert', text: 'agile red' }, { type: 'equal', text: ' fox ' },
  { type: 'delete', text: 'jumped' }, { type: 'insert', text: 'skipped' }
]);
assert.deepEqual(check('Keep the final word', 'Keep the final word and expand.'), [
  { type: 'equal', text: 'Keep the final word' },
  { type: 'insert', text: ' and expand.' }
]);
assert.equal(globalThis.WordShiftDiff.diff, diff);
assert.throws(() => diff(null, ''), TypeError);
assert.throws(() => diff('', {}), TypeError);

for (const block of model.blocks) {
  for (const option of model.options(block.id)) {
    check(block.full, option.text);
    check(option.text, block.full);
  }
}

const longBefore = 'prefix ' + Array.from({ length: 1000 }, (_, i) => 'old' + i).join(' ') + ' suffix';
const longAfter = 'prefix ' + Array.from({ length: 1000 }, (_, i) => 'new' + i).join(' ') + ' suffix';
assert.deepEqual(check(longBefore, longAfter).map(part => part.type), ['equal', 'delete', 'insert', 'equal']);
assert.equal(diff('prefix ' + 'same '.repeat(20000) + 'old suffix', 'prefix ' + 'same '.repeat(20000) + 'new suffix').length, 4);

// Deterministic varied sequences catch repeated-token alignments and whitespace preservation.
let seed = 17;
const tokens = ['a', 'b', 'a', '🐈', '<b>', ' ', '\n', '\t', 'word,'];
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };
for (let trial = 0; trial < 500; trial++) {
  const text = () => Array.from({ length: random() % 30 }, () => tokens[random() % tokens.length]).join('');
  check(text(), text());
}
console.log(`Diff tests passed (${checks} reconstruction cases).`);
