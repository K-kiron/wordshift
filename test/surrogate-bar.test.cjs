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

test('a shelf drop displaces destination wording only and anchors the incoming block', () => {
  const state=fixture(), next=Bar.move(state,'unit-2','section-1');
  assert.ok(D.workingText(next,'section-1').includes(spare));
  assert.ok(!D.workingText(next,'section-1').includes(full));
  assert.equal(D.workingText(next,'section-2'),D.workingText(state,'section-2'));
  assert.equal(next.units.find(u=>u.id==='unit-2').solid,true);
  assert.equal(next.units.find(u=>u.id==='unit-2').priority,'flexible');
  assert.equal(next.budget,state.budget);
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
  const state=Bar.move(fixture(),'unit-2','section-1');
  const squeezed=Bar.resize(state,'section-1',-100);
  assert.equal(squeezed.units.find(u=>u.id==='unit-2').sectionId,'section-1');
  const returned=Bar.move(squeezed,'unit-2',null).units.find(u=>u.id==='unit-2');
  assert.equal(returned.sectionId,null);
  assert.equal(Boolean(returned.solid),false);
  assert.equal(returned.priority,'flexible');
  const required=D.updateUnit(state,'unit-2',{priority:'required'});
  assert.throws(()=>Bar.move(required,'unit-2',null),/required/i);
});

test('a destination fits shorter incoming wording before ejecting resident findings', () => {
  const state=require('../web/manuscript-demo.js').create(D);
  const next=Bar.move(state,'unit-9','section-3');
  assert.equal(D.counts(next).sections['section-3'].working,58);
  assert.deepEqual(next.units.filter(u=>u.sectionId==='section-3').map(u=>u.id).sort(),['unit-7','unit-8','unit-9']);
  assert.ok(next.units.find(u=>u.id==='unit-9').level < 3);
});
