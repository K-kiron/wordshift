const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');
globalThis.WordShiftDocument = D;
const {allowedWordings, computeSectionHydration, createInitialCatalog, dropPlan, editManuscriptSentence,
  shelfOrigin, shelfWording, squeeze} = require('../web/fluid/model.ts');

function block(id, texts, attributes = {}) {
  return {id, label:id, sourceText:texts[0], tiers:texts, priority:25, solid:false, ...attributes};
}

function section(id, sentences) {
  const budget = D.count(Object.values(sentences).join(' '));
  return {id, title:id, themeKey:'problem', blockIds:Object.keys(sentences), budgetWords:budget,
    authoredLayout:{budget, sentences}};
}

function lines(draft, sectionId) {
  return computeSectionHydration(draft.sections.find(s => s.id === sectionId), draft.catalog).sentencesById;
}

function move(draft, id, fromSectionId, target) {
  return dropPlan(draft, {blockId:id, fromSectionId, originZone:fromSectionId ? 'bar' : 'shelf'}, target, 0, 'sec-new');
}

const full = 'On a small screen, readers must compare room names, floors, and seat counts while remembering which rooms they have already checked.';
const short = 'Compare rooms.';

function manuscript() {
  return {
    wordLimit:170, shelfIds:[],
    catalog:{
      screen:block('screen', [short, full]),
      left:block('left', ['Other words.', 'Keep this.']),
      right:block('right', ['Old version.', 'Stay here.'])
    },
    sections:[section('sec-1', {left:'Keep this.', screen:full}), section('sec-2', {right:'Stay here.'})]
  };
}

test('resizing uses only directional wordings and retains the displayed text of unchanged sentences', () => {
  const catalog = {
    sample:block('sample',['Here.', 'Right over here.', 'It happened right over here.']),
    method:block('method',['Four separate conditions.', 'We tested four separate conditions.', 'We tested each of the four separate conditions.']),
    unchanged:block('unchanged',['Same length.', 'Keep intact.'])
  };
  const current = {sample:'Here.', method:'We tested four separate conditions.', unchanged:'Keep intact.'};
  const draft = {catalog, sections:[section('methods',current)], shelfIds:[]};
  const countAt = target => computeSectionHydration({...draft.sections[0], budgetWords:target},catalog).sentencesById;
  const shrunk = squeeze(draft,'methods',6);
  assert.deepEqual(lines(shrunk.draft,'methods'), {...current, method:'Four separate conditions.'});
  const grown = squeeze(draft,'methods',10);
  assert.deepEqual(lines(grown.draft,'methods'), {...current, sample:'Right over here.'});
  let previous = countAt(1);
  for (let target=2; target<=20; target++) {
    const next = countAt(target);
    assert.equal(next.unchanged,'Keep intact.');
    for (const id of Object.keys(current)) assert.ok(D.count(next[id]) >= D.count(previous[id]));
    previous = next;
  }
  assert.deepEqual(countAt(draft.sections[0].budgetWords),current);
});

test('the default study example keeps its original cards and only the extended example adds saved wordings', () => {
  const original=createInitialCatalog(), extended=createInitialCatalog(true);
  assert.equal(original.context.label,'Name-based room listings');
  assert.equal(extended.context.label,'Room listings');
  assert.deepEqual(Object.keys(original),Object.keys(extended));
  for (const [id,card] of Object.entries(original)) {
    assert.equal(card.priority,25);
    assert.deepEqual(allowedWordings(card,card.lastSectionKey,0).map(w=>w.text),[card.sourceText]);
    assert.equal(extended[id].priority,id==='screen'?20:25);
    assert.equal(extended[id].sourceText,card.sourceText);
    assert.ok(allowedWordings(extended[id],card.lastSectionKey,0).length>1);
  }
});

test('writing cannot replace a locked sentence or silently certify unconfirmed meaning', () => {
  const base=manuscript(), owner=base.sections[0], card=base.catalog.screen;
  card.protection={exact:full};
  assert.throws(()=>editManuscriptSentence(base,owner,'screen','Changed sentence.',1),/locked sentence/i);
  const known='Readers compare seat counts on a small screen.';
  card.extraWordings=[short,known];
  card.authorFacts=[{id:'seats',label:'Readers compare seat counts.',tiers:[],authoredText:full}];
  card.extraFacts={[known]:['seats']};
  card.protection={facts:['seats'],reference:full,referenceFacts:['seats']};
  for (const text of [short,'All rooms have the same number of seats.']) {
    assert.throws(()=>editManuscriptSentence(base,owner,'screen',text,1),/protected meaning/i);
  }
  const edited=editManuscriptSentence(base,owner,'screen',known,1);
  assert.equal(lines(edited,owner.id).screen,known);
  assert.deepEqual(allowedWordings(edited.catalog.screen,owner.themeKey,1).map(w=>w.facts),[['seats']]);
  assert.equal(lines(base,owner.id).screen,full);
});

test('writing can change other words while preserving an exact phrase and a placement anchor', () => {
  const base=manuscript(), owner=base.sections[0];
  Object.assign(base.catalog.screen,{solid:true,protection:{phrases:['seat counts']}});
  const allowed='Readers compare seat counts on their phones.';
  assert.throws(()=>editManuscriptSentence(base,owner,'screen',short,1),/protected wording/i);
  assert.throws(()=>editManuscriptSentence(base,owner,'screen','',1),/protection|anchor/i);
  const edited=editManuscriptSentence(base,owner,'screen',allowed,1);
  assert.deepEqual(lines(edited,owner.id),{left:'Keep this.',screen:allowed});
  assert.equal(edited.catalog.screen.solid,true);
  assert.deepEqual(edited.catalog.screen.protection.phrases,['seat counts']);
});

test('dragging a sentence to an intermediate new section preserves its 21 words and both neighbours', () => {
  const base = manuscript();
  const {draft} = move(base, 'screen', 'sec-1', {type:'gap', beforeId:'sec-2'});
  assert.deepEqual(draft.sections.map(s => s.id), ['sec-1','sec-new','sec-2']);
  assert.deepEqual(lines(draft, 'sec-new'), {screen:full});
  assert.equal(draft.sections[1].budgetWords, 21);
  assert.equal(draft.catalog.screen.solid,false);
  assert.deepEqual(lines(draft, 'sec-1'), {left:'Keep this.'});
  assert.deepEqual(lines(draft, 'sec-2'), {right:'Stay here.'});
  assert.equal(draft.wordLimit, 170);
  assert.deepEqual(lines(base, 'sec-1'), {left:'Keep this.', screen:full});
});

test('moving into an existing section grows it by the actual sentence length and preserves its rules', () => {
  const base = manuscript();
  const fact = 'checked-rooms', phrase = 'seat counts';
  const protection = {facts:[fact], phrases:[phrase], reference:full, referenceFacts:[fact], exact:''};
  base.catalog.screen.protection = protection;
  const {draft} = move(base, 'screen', 'sec-1', {type:'section', sectionId:'sec-2'});
  assert.deepEqual(lines(draft, 'sec-2'), {right:'Stay here.', screen:full});
  assert.equal(draft.sections[1].budgetWords, 23);
  assert.deepEqual(lines(draft, 'sec-1'), {left:'Keep this.'});
  assert.deepEqual(draft.catalog.screen.protection, protection);
  assert.equal(draft.catalog.screen.solid,false);
});

test('manual shelf and return retain the chosen wording and count even with alternatives', () => {
  const base = manuscript();
  const shelved = move(base, 'screen', 'sec-1', {type:'shelf'}).draft;
  assert.deepEqual(shelved.shelfIds, ['screen']);
  assert.equal(shelfWording(shelved.catalog.screen).text, full);
  assert.equal(shelfWording(shelved.catalog.screen).words, 21);
  assert.deepEqual(lines(shelved, 'sec-1'), {left:'Keep this.'});
  const restored = move(shelved, 'screen', null, {type:'tail'}).draft;
  assert.deepEqual(lines(restored, 'sec-new'), {screen:full});
  assert.equal(restored.catalog.screen.shelfText, undefined);
  assert.deepEqual(restored.shelfIds, []);
  assert.equal(restored.wordLimit, 170);
});

test('a shelf move grows the destination past the limit while preserving available wordings', () => {
  const catalog = {
    flexible:block('flexible', ['Compact now.', 'This text previously took six words.']),
    neighbour:block('neighbour', ['This stays.', 'Same size.']),
    incoming:block('incoming', ['Old.', 'Add four new words.'], {
      shelfText:'Add four new words.', shelfOrigin:{kind:'manual',sectionId:'sec-2',title:'Earlier section'}
    })
  };
  const base = {catalog, wordLimit:8, shelfIds:['incoming'], sections:[
    section('sec-1', {flexible:'This text previously took six words.', neighbour:'This stays.'})
  ]};
  const {draft} = move(base, 'incoming', null, {type:'section',sectionId:'sec-1'});
  assert.deepEqual(lines(draft, 'sec-1'), {
    flexible:'This text previously took six words.', neighbour:'This stays.', incoming:'Add four new words.'
  });
  assert.equal(draft.sections[0].budgetWords, 12);
  assert.equal(draft.wordLimit, 8);
  assert.deepEqual(draft.shelfIds, []);
  assert.deepEqual(draft.catalog.flexible.tiers, catalog.flexible.tiers);
});

test('a previously displaced shelf card can still be restored at a chosen position', () => {
  const catalog = {
    anchor:block('anchor', ['Locked text.', 'Softer.'], {priority:1, protection:{exact:'Locked text.'}}),
    donor:block('donor', ['Two words.', 'Original text illustrated.'], {
      shelfText:'Original text illustrated.', shelfOrigin:{kind:'displaced',sectionId:'sec-1',title:'sec-1'}
    }),
    incoming:block('incoming', ['One.', 'We add this.'])
  };
  const base = {catalog, shelfIds:['donor'], sections:[
    section('sec-1', {anchor:'Locked text.', incoming:'We add this.'})
  ]};
  const {draft} = move(base, 'donor', null, {type:'section',sectionId:'sec-1',beforeBlockId:'incoming'});
  assert.deepEqual(draft.sections[0].blockIds, ['anchor', 'donor', 'incoming']);
  assert.deepEqual(lines(draft, 'sec-1'), {
    anchor:'Locked text.', donor:'Original text illustrated.', incoming:'We add this.'
  });
  assert.equal(shelfOrigin(draft.catalog.donor,draft.sections),null);
  assert.deepEqual(draft.shelfIds, []);
});

test('only explicit anchoring makes a block solid, and placement preserves existing rules', () => {
  const base=manuscript();
  base.catalog.screen.protection={phrases:['seat counts']};
  assert.equal(move(base,'screen','sec-1',{type:'section',sectionId:'sec-1'}),null);
  const pulled=dropPlan(base,{blockId:'screen',fromSectionId:'sec-1',originZone:'manuscript',startY:50},null,10,'sec-3');
  assert.equal(pulled.anchor,'screen');
  for(const draft of [base,pulled.draft]){
    const expected=draft.catalog.screen;
    const cross=move(draft,'screen','sec-1',{type:'section',sectionId:'sec-2'});
    const shelf=move(cross.draft,'screen','sec-2',{type:'shelf'});
    const inserted=move(shelf.draft,'screen',null,{type:'gap',beforeId:'sec-2'});
    for(const result of [cross,shelf,inserted]){
      assert.equal(result.anchor,null);
      assert.equal(result.draft.catalog.screen.solid,expected.solid);
      assert.deepEqual(result.draft.catalog.screen.protection,expected.protection);
    }
    assert.deepEqual(shelfOrigin(shelf.draft.catalog.screen,shelf.draft.sections),{kind:'manual',title:'sec-2',sectionId:'sec-2'});
    assert.equal(shelfOrigin(inserted.draft.catalog.screen,inserted.draft.sections),null);
  }
});

test('squeeze provenance follows its section ID, keeps its title after removal, and clears on restore', () => {
  const base=manuscript();
  base.sections[0].title='Study design';
  const shrunk=squeeze(base,'sec-1',0).draft;
  const block=shrunk.catalog.screen;
  const origin={kind:'squeeze',title:'Study design',sectionId:'sec-1'};
  assert.deepEqual(shelfOrigin(block,[]),origin);
  assert.deepEqual(shelfOrigin(block,[{id:'sec-1',title:'Methods'}]),{...origin,title:'Methods'});
  const legacy={...block,shelfOrigin:undefined};
  assert.deepEqual(shelfOrigin(legacy,base.sections),origin);
  assert.equal(shelfOrigin(legacy,[]),null);
  assert.equal(shelfOrigin({...legacy,squeezedFrom:undefined},base.sections),null);
  const restored=squeeze(shrunk,'sec-1',100).draft;
  assert.equal(shelfOrigin(restored.catalog.screen,restored.sections),null);
});
