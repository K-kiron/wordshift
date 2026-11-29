const test = require('node:test');
const assert = require('node:assert/strict');
const { suggest } = require('../web/exchange-plans.js');

function donor(id, sectionId, priority, reductions) {
  return {unit:{id, sectionId, priority}, choices:reductions.map(([value, saved]) => ({
    value, delta:-saved, text:value === 'shelf' ? '' : id + ' ' + value, label:value
  }))};
}

function measure(initial, selection) {
  const afterWords = initial.afterWords + selection.reduce((sum, choice) => sum + choice.delta, 0);
  return { afterWords, canApply:afterWords <= Math.max(initial.budget, initial.beforeWords) };
}

test('an already over-budget article offers distinct whole plans for its new passage', () => {
  const initial = { beforeWords:184, afterWords:198, budget:170 };
  const donors = [
    donor('background', 'intro', 'flexible', [['0',16],['1',12],['2',5],['shelf',19]]),
    donor('result', 'findings', 'required', [['0',16],['1',12],['2',5]]),
    donor('conclusion', 'discussion', 'optional', [['0',16],['1',11],['2',7],['shelf',20]])
  ];
  const options = suggest(initial, donors, selection => measure(initial, selection));
  assert.deepEqual(options.map(plan => plan.kind), ['compress','shelve','spread']);
  const selections = options.map(plan => plan.selected.map(c => c.id + '/' + c.value).join(','));
  assert.equal(new Set(selections).size, 3);
  for (const option of options) {
    assert.equal(new Set(option.selected.map(c => c.id)).size, option.selected.length);
    assert.equal(option.afterWords, measure(initial, option.selected).afterWords);
    assert.equal(option.saved, 198 - option.afterWords);
    assert.ok(option.withinBudget && option.afterWords <= 170);
  }
  assert.ok(options[1].selected.some(c => c.id === 'conclusion' && c.value === 'shelf'));
  assert.equal(new Set(options[2].selected.map(c => c.sectionId)).size, 3);
});

test('the same strategy can offer different passages, while identical cuts or a one-section spread are not repeated', () => {
  const initial = {beforeWords:18, afterWords:20, budget:18};
  const one = donor('a','first','optional',[['0',3],['1',3]]);
  one.choices[1].text = one.choices[0].text;
  const preview = selected => measure(initial, selected);
  assert.equal(suggest(initial, [one], preview).length, 1);
  const shelfOnly = [donor('a','first','optional',[['shelf',3]]), donor('b','first','optional',[['shelf',2]])];
  assert.deepEqual(suggest(initial, shelfOnly, preview).map(plan => plan.selected[0].id), ['b','a']);
  assert.deepEqual(suggest({...initial, budget:20}, shelfOnly, () => assert.fail('no reductions needed')), []);
});

test('displaced passages and actual measured totals determine which proposals are offered', () => {
  const initial = {beforeWords:110, afterWords:115, budget:100};
  const choices = [donor('a','one','required',[['0',16],['1',15],['2',9],['shelf',20]])];
  const options = suggest(initial, choices, selected => {
    const [{value}] = selected;
    assert.notEqual(value, 'shelf');
    if (value === '1') throw new Error('overlap');
    return value === '0' ? {afterWords:100, canApply:true} : {afterWords:104, canApply:true};
  });
  assert.deepEqual(options.map(plan => [plan.selected[0].value,plan.saved,plan.withinBudget]), [['0',15,true]]);
  const partial = suggest(initial, [donor('b','two','flexible',[['0',8]])], selected => measure(initial, selected));
  assert.deepEqual(partial.map(plan => [plan.afterWords,plan.withinBudget]), [[107,false]]);
  assert.deepEqual(suggest(initial, [donor('c','two','required',[['0',4]])], selected => measure(initial, selected)), []);
});

test('candidate validation stays bounded with a full inventory', () => {
  const initial = {beforeWords:600, afterWords:620, budget:450};
  const donors = Array.from({length:199}, (_, i) => donor('card'+i,'section'+(i%12),'optional',
    [['0',13],['1',8],['2',5],['shelf',20]]));
  let checks = 0;
  assert.deepEqual(suggest(initial, donors, () => { checks++; throw new Error('conflict'); }), []);
  assert.ok(checks > 0 && checks <= 18);
});
