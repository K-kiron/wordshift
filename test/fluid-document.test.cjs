const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');
const {open} = require('../web/fluid-document.js');
const grant = require('../web/manuscript-demo.js');

const storageKey = 'wordshift.workspace.v1';
function memory(value) {
  const items=new Map(value ? [[storageKey,value]] : []);
  return {getItem:k=>items.get(k) ?? null,setItem:(k,v)=>items.set(k,v)};
}
const hydrate = (section,catalog) => ({sentencesById:Object.fromEntries(section.blockIds.map(id=>[id,section.authoredLayout?.sentences[id] ?? catalog[id].tiers[0]]))});
const seed={wordLimit:7,shelfIds:[],sections:[{id:'sec-1',title:'Results',themeKey:'validation',blockIds:['study'],budgetWords:7}],
  catalog:{study:{id:'study',label:'Study result',sourceText:'In a simulation, the map saved time.',tiers:['In a simulation, the map saved time.'],priority:25}}};

test('fluid working text, rules and wordings survive project export and Review Desk decisions',()=>{
  const store=memory(),session=open(store,seed,hydrate);
  const draft=session.initial;
  const old=draft.catalog.study.sourceText;
  const fresh='The simulated map saved time.';
  draft.catalog.study.extraWordings=[fresh];
  draft.catalog.study.authorFacts=[{id:'sim',label:'The study is simulated.',tiers:[0],authoredText:old}];
  draft.catalog.study.protection={facts:['sim'],phrases:['saved time'],exact:'',reference:old,referenceFacts:['sim']};
  draft.catalog.study.extraFacts={[fresh]:['sim']};
  draft.sections[0].authoredLayout.sentences.study=fresh;
  session.save(draft);
  let p=session.project();
  assert.equal(p.sections[0].text,old);assert.equal(D.workingText(p,'section-1'),fresh);
  assert.equal(p.units.length,1);assert.equal(p.units[0].priority,'required');
  p=D.validate(JSON.parse(D.serialize(p)));
  let opened=open(memory(D.serialize(p)),seed,hydrate).initial;
  assert.equal(opened.sections[0].authoredLayout.sentences.study,fresh);
  assert.deepEqual(opened.catalog.study.protection.facts,['sim']);
  assert.deepEqual(opened.catalog.study.protection.phrases,['saved time']);
  assert.deepEqual(opened.catalog.study.extraFacts[fresh],['sim']);
  for(const [review,expected] of [[D.acceptAll,fresh],[D.rejectAll,old]]){
    opened=open(memory(D.serialize(review(p))),seed,hydrate).initial;
    assert.equal(opened.sections[0].authoredLayout.sentences.study,expected);
  }
});

test('native four-level grant project uses the same text, shelf and card variants',()=>{
  const legacy=grant.create(D),store=memory(D.serialize(legacy));
  const session=open(store,seed,hydrate);
  assert.equal(session.title,legacy.title);assert.equal(session.initial.shelfIds.length,2);
  session.save(session.initial);
  const again=session.project();
  assert.equal(again.units.length,legacy.units.length);
  assert.deepEqual(again.sections.map(s=>s.text),legacy.sections.map(s=>s.text));
  assert.equal(again.draft,null);
  for(const unit of legacy.units)assert.deepEqual(again.units.find(u=>u.id===unit.id).variants,unit.variants);
});

test('fluid editing preserves imported paragraph separators and unrelated accepted text',()=>{
  const p=D.importText('## One\n  An initial sentence.\n\nNext sentence.  \n## Two\nSecond section.');
  const session=open(memory(D.serialize(p)),seed,hydrate),draft=session.initial;
  draft.sections[0].authoredLayout.sentences[draft.sections[0].blockIds[1]]='Another sentence.';
  session.save(draft);
  const result=session.project();assert.equal(D.workingText(result,'section-1'),'  An initial sentence.\n\nAnother sentence.  \n');
  assert.equal(result.sections[0].text,p.sections[0].text);assert.deepEqual(result.draft.sections.map(s=>s.id),['section-1']);
});

test('shelf moves retain accepted evidence and restore-at budget across reload',()=>{
  const store=memory(),session=open(store,seed,hydrate),d=session.initial;
  d.shelfIds=['study'];d.sections[0].blockIds=[];d.catalog.study.squeezedFrom={sectionId:'sec-1',index:0,restoreAt:5,text:'Previously compressed wording.'};
  session.save(d);assert.equal(D.workingText(session.project(),'section-1'),'');
  assert.equal(session.project().sections[0].text,seed.catalog.study.sourceText);
  const reopened=open(store,seed,hydrate);assert.deepEqual(reopened.initial.shelfIds,['study']);
  assert.deepEqual(reopened.initial.catalog.study.squeezedFrom,d.catalog.study.squeezedFrom);
  const restored=reopened.initial;
  restored.shelfIds=[];restored.sections[0].blockIds=['study'];restored.sections[0].authoredLayout.sentences.study=restored.catalog.study.squeezedFrom.text;
  delete restored.catalog.study.squeezedFrom;reopened.save(restored);
  assert.equal(D.workingText(reopened.project(),'section-1'),'Previously compressed wording.');
});

test('stale concurrent saves and damaged imports cannot overwrite the saved project',()=>{
  const store=memory(),a=open(store,seed,hydrate),b=open(store,seed,hydrate);
  b.initial.wordLimit=20;b.save(b.initial);
  assert.throws(()=>a.save(a.initial),/another tab/);
  assert.equal(JSON.parse(store.getItem(storageKey)).budget,20);
  const corrupt=memory('broken');assert.throws(()=>open(corrupt,seed,hydrate));
  assert.equal(corrupt.getItem(storageKey),'broken');
});


test('ordinary prose in a document with 201 sentences does not use card capacity',()=>{
  const text=Array.from({length:201},(_,i)=>'Sentence '+i+' remains.').join(' ');
  const p=D.importText('## Imported\n'+text);
  const store=memory(D.serialize(p)),s=open(store,seed,hydrate),draft=s.initial;
  assert.equal(draft.sections[0].blockIds.length,201);
  s.save(draft);assert.equal(s.project().units.length,0);
  const id=draft.sections[0].blockIds.at(-1), revised='The final sentence stays.';
  draft.sections[0].authoredLayout.sentences[id]=revised;
  draft.catalog[id].extraWordings=[revised];s.save(draft);
  assert.equal(s.project().units.length,1);
  const doc=JSON.parse(store.getItem(storageKey));assert.equal(doc.sections[0].text,text);
  assert.match(D.workingText(doc,'section-1'),/The final sentence stays\.$/);
});
test('a Review rejection releases only missing wording and reports the changed phrase',()=>{
  const store=memory(),session=open(store,seed,hydrate),draft=session.initial;
  const candidate='In a simulation, the map clearly saved time.';
  draft.catalog.study.extraWordings=[candidate];
  draft.sections[0].authoredLayout.sentences.study=candidate;
  draft.catalog.study.protection={facts:[],phrases:['clearly','saved time'],reference:candidate,referenceFacts:[],exact:''};
  session.save(draft);
  const reverted=open(memory(D.serialize(D.rejectAll(session.project()))),seed,hydrate);
  assert.equal(reverted.initial.sections[0].authoredLayout.sentences.study,seed.catalog.study.sourceText);
  assert.deepEqual(reverted.initial.catalog.study.protection.phrases,['saved time']);
  assert.match(reverted.notices.join(' '),/clearly/);
});
test('legacy exchange and review decisions are authoritative on the next manuscript visit',()=>{
  const initial=grant.create(D),store=memory(D.serialize(initial));
  const start=open(store,seed,hydrate);start.save(start.initial);
  const unit=start.project().units.find(u=>u.sectionId && !u.locked && u.priority==='flexible');
  const blockId=unit.fluid?.id ?? unit.id;
  const originalSection=start.initial.sections.find(sec=>sec.blockIds.includes(blockId));
  const wording=originalSection.authoredLayout.sentences[blockId];
  const moved=D.applyContent({...start.project(),mode:'free'},[{id:unit.id,sectionId:null}]);
  const shelved=open(memory(D.serialize(moved)),seed,hydrate);
  assert.equal(shelved.project().units.find(u=>u.id===unit.id).sectionId,null);
  assert(shelved.initial.shelfIds.includes(blockId));
  assert.equal(shelved.initial.catalog[blockId].shelfText,wording);
  const reviewed=open(memory(D.serialize(D.rejectAll(moved))),seed,hydrate);
  assert.equal(D.unitCoverages(reviewed.project())[unit.id].sectionId,unit.sectionId);
  assert(!reviewed.initial.shelfIds.includes(blockId));
  const section=reviewed.initial.sections.find(sec=>sec.id===originalSection.id);
  assert(section.blockIds.includes(blockId));
  assert.equal(section.authoredLayout.sentences[blockId],wording);
});


test('a manually shelved rewrite keeps its actual wording after reload',()=>{
  const store=memory(),s=open(store,seed,hydrate),d=s.initial;
  d.catalog.study.shelfText='The map saved time in simulation.';
  d.catalog.study.extraWordings=[d.catalog.study.shelfText];
  d.shelfIds=['study'];d.sections[0].blockIds=[];
  s.save(d);const again=open(store,seed,hydrate);
  assert.equal(again.initial.catalog.study.shelfText,d.catalog.study.shelfText);
  assert.equal(again.project().units[0].anchor,d.catalog.study.shelfText);
});

test('shelf protection and the actual source section survive export and reimport',()=>{
  const store=memory(),session=open(store,seed,hydrate),draft=session.initial;
  const block=draft.catalog.study,source=block.sourceText;
  block.solid=true;
  block.shelfText=source;
  block.shelfOrigin={kind:'manual',sectionId:'sec-1',title:'Validation'};
  block.protection={facts:['simulation'],phrases:['saved time'],exact:source,reference:source,referenceFacts:['simulation']};
  block.authorFacts=[{id:'simulation',label:'Simulated result',tiers:[0],authoredText:source}];
  draft.sections[0].title='Validation';
  draft.shelfIds=['study'];draft.sections[0].blockIds=[];
  session.save(draft);
  const saved=D.serialize(session.project());
  const reopened=open(memory(saved),seed,hydrate).initial.catalog.study;
  assert.equal(reopened.solid,true);
  assert.equal(reopened.protection.exact,source);
  assert.deepEqual(reopened.protection.phrases,['saved time']);
  assert.deepEqual(reopened.protection.facts,['simulation']);
  assert.deepEqual(reopened.shelfOrigin,block.shelfOrigin);
  assert.equal(reopened.unplacedNote,false);
});
