const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');
const Bar = require('../web/surrogate-bar.js');

const full = 'Readers compare room names and floors while tracking previously checked rooms.';
const concise = 'Readers compare rooms and track earlier choices.';
const minimal = 'Readers compare rooms.';
const fixed = 'The same twelve students participated.';
const spare = 'We counterbalanced the presentation order.';

function fixture() {
  let state = D.importText('# Background\n'+full+' '+fixed+'\n# Methods\nStudents completed both tasks.');
  state = D.addUnit(state,{sectionId:'section-1',text:full});
  state = D.updateUnit(state,'unit-1',{variants:[minimal,concise,'',full]});
  state = D.addUnit(state,{sectionId:null,text:spare});
  return state;
}

test('a divider stages each saved wording once and expands it back from its actual size', () => {
  const state=fixture(), id='section-1', section=state.sections[0];
  const target=words=>D.count(fixed)+D.count(words);
  const squeezed=Bar.resize(state,id,target(minimal));
  assert.equal(Bar.measure(squeezed,squeezed.sections[0]).working,target(minimal));
  assert.equal(squeezed.units[0].level,0);
  assert.equal(squeezed.sections[0].text,section.text);
  assert.equal(squeezed.sections[0].target,section.target);
  const expanded=Bar.resize(squeezed,id,target(full));
  assert.equal(D.workingText(expanded,id),section.text);
  assert.equal(expanded.mode,'fixed');
  assert.equal(expanded.budget,state.budget);
});

test('squeezing past compact wording preserves ordinary prose and keeps its source on the shelf', () => {
  const state=fixture(), next=Bar.resize(state,'section-1',0);
  assert.equal(D.workingText(next,'section-1').trim(),fixed);
  assert.equal(next.units.find(x=>x.id==='unit-1').sectionId,null);
  assert.equal(next.units.find(x=>x.id==='unit-1').omissions[0].text,full);
  assert.deepEqual(next.units.find(x=>x.id==='unit-1').fluid.shelfOrigin,{kind:'squeeze',sectionId:'sec-1',title:'Background'});
  assert.equal(D.counts(next).accepted,D.counts(state).accepted);
});

test('locked cards, required information and explicit phrases survive auto-ejection', () => {
  for(const policy of [{locked:true},{priority:'required'},{keepPhrase:'Readers compare'}]){
    const state=D.updateUnit(fixture(),'unit-1',policy);
    const next=Bar.resize(state,'section-1',-50);
    const unit=next.units.find(u=>u.id==='unit-1');
    assert.equal(unit.sectionId,'section-1');
    assert.equal(D.unitCoverage(next,unit.id).text,policy.locked ? full : minimal);
  }
});

test('moving a card between sections preserves whether it is solid', () => {
  for (const solid of [false, true]) {
    const state = D.updateUnit(fixture(), 'unit-1', { solid });
    const moved = Bar.move(state, 'unit-1', 'section-2');
    const card = moved.units.find(unit => unit.id === 'unit-1');
    assert.equal(card.sectionId, 'section-2');
    assert.equal(Boolean(card.solid), solid);
    assert.equal(D.workingText(moved, 'section-1').trim(), fixed);
    assert.equal(D.unitCoverage(moved, card.id).text, full);
  }
});

test('a shelf drop keeps every sentence and can go over the word limit', () => {
  const state = D.updateUnit(fixture(), 'unit-1', { variants:['', '', '', full] });
  const next = Bar.move(state, 'unit-2', 'section-1');
  const incoming = next.units.find(unit => unit.id === 'unit-2');
  assert.equal(D.workingText(next, 'section-1'), D.workingText(state, 'section-1') + spare);
  assert.equal(D.workingText(next, 'section-2'), D.workingText(state, 'section-2'));
  assert.equal(next.units.find(unit => unit.id === 'unit-1').sectionId, 'section-1');
  assert.equal(incoming.sectionId, 'section-1');
  assert.equal(Boolean(incoming.solid), false);
  assert.equal(incoming.priority, 'flexible');
  assert.equal(D.counts(next).working, D.counts(state).working + D.count(spare));
  assert.ok(D.counts(next).working > next.budget);
  assert.equal(next.budget, state.budget);
  assert.equal(next.mode, state.mode);
});

test('forming a section and packing its card stay together, or fail without affecting the document', () => {
  const state=fixture(), moved=Bar.move(state,'unit-2','new'), destination=moved.sections.at(-1);
  assert.equal(destination.title,'New section');
  assert.equal(D.workingText(moved,destination.id),spare);
  assert.equal(moved.sections[0].text,state.sections[0].text);
  const locked=D.updateUnit(state,'unit-1',{locked:true});
  assert.throws(()=>Bar.move(locked,'unit-1','new'),/Unlock/);
  assert.equal(locked.sections.length,2);
});

test('a physical core resists squeeze but can be explicitly returned without changing its rewrite policy', () => {
  const state=D.updateUnit(Bar.move(fixture(),'unit-2','section-1'),'unit-2',{solid:true});
  const squeezed=Bar.resize(state,'section-1',-100);
  assert.equal(squeezed.units.find(u=>u.id==='unit-2').sectionId,'section-1');
  const returned=Bar.move(squeezed,'unit-2',null).units.find(u=>u.id==='unit-2');
  assert.equal(returned.sectionId,null);
  assert.equal(returned.solid,true);
  assert.deepEqual(returned.fluid.shelfOrigin,{kind:'manual',sectionId:'sec-1',title:'Background'});
  assert.equal(returned.priority,'flexible');
  const required=D.updateUnit(state,'unit-2',{priority:'required'});
  assert.throws(()=>Bar.move(required,'unit-2',null),/required/i);
});

test('new sections cannot reuse the original section ID of a shelf item', () => {
  let state=D.addUnit(fixture(),{sectionId:'section-2',text:'Students completed both tasks.'});
  state=D.removeSection(state,'section-2');
  const origin=state.units.find(unit=>unit.id==='unit-3').fluid.shelfOrigin;
  assert.deepEqual(origin,{kind:'manual',sectionId:'sec-2',title:'Methods'});
  assert.equal(D.addSection(D.validate(JSON.parse(D.serialize(state)))).sections.at(-1).id,'section-3');
});

test('moving a shelf card keeps its selected wording even when a shorter version is available', () => {
  const state = require('../web/manuscript-demo.js').create(D);
  const incoming = state.units.find(unit => unit.id === 'unit-9');
  const wording = D.unitCoverage(state, incoming.id).text;
  const next = Bar.move(state, incoming.id, 'section-3');
  assert.equal(D.workingText(next, 'section-3'), D.workingText(state, 'section-3') + '\n\n' + wording);
  assert.deepEqual(next.units.filter(unit => unit.sectionId === 'section-3').map(unit => unit.id).sort(),
    ['unit-7', 'unit-8', 'unit-9']);
  assert.equal(next.units.find(unit => unit.id === incoming.id).level, incoming.level);
});

test('density follows saved wording, including the last three words of compressible prose', () => {
  const state = D.updateUnit(fixture(), 'unit-1', {variants: [
    minimal, 'Readers compare rooms and remember choices.', concise, full
  ]});
  const section = state.sections[0];
  const before = Bar.measure(state, section);
  assert.equal(before.densityLabel, 'Verbose framing');
  assert.equal(before.highDensity, false);
  const sized = text => Bar.measure(Bar.resize(state, section.id, D.count(text) + D.count(fixed)), section);
  const four = sized(concise);
  assert.equal(four.fluid, 4);
  assert.equal(four.highDensity, false);
  const three = sized('Readers compare rooms and remember choices.');
  assert.equal(three.fluid, 3);
  assert.equal(three.highDensity, true);
  assert.equal(three.densityLabel, 'Balanced prose');
  const shortest = sized(minimal);
  assert.equal(shortest.fluid, 0);
  assert.equal(shortest.highDensity, true);
  assert.equal(shortest.densityLabel, 'Telegraphic density');
});

test('core meter excludes uncaptured prose and only counts protected blocks shown as solid', () => {
  const state = fixture(), section = state.sections[0];
  const soft = Bar.measure(state, section);
  assert.equal(soft.coreWords, 0);
  assert.equal(soft.floor, D.count(fixed));
  for (const patch of [{solid:true}, {priority:'required'}, {locked:true}]) {
    const metric = Bar.measure(D.updateUnit(state, 'unit-1', patch), section);
    assert.equal(metric.coreWords, D.count(patch.locked ? full : minimal));
    assert.equal(metric.floor, D.count(fixed) + metric.coreWords);
  }
});

test('single-wording imports and wording locks do not imply high syntax density', () => {
  const Passages = require('../web/manuscript-import.js');
  const imported = Passages.prepare(D.importText('# Methods\n' + fixed), D);
  const locked = D.updateUnit(fixture(), 'unit-1', {locked:true});
  for (const state of [imported, locked]) {
    const metric = Bar.measure(state, state.sections[0]);
    assert.equal(metric.fluid, 0);
    assert.equal(metric.highDensity, false);
    assert.equal(metric.densityLabel, '');
  }
});
