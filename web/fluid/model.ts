export const DEFAULT_WORD_LIMIT = 170;
export const SCALE_MAX_BASE = 200;

export const SECTION_THEMES = {
  problem: {
    key: 'problem',
    defaultTitle: 'Background',
    liquidBg: 'linear-gradient(#e1ebfc, #d9e7fb)',
    liquidFill: 'linear-gradient(90deg, #bdd3f547, #bbd3f624)',
    borderColor: '#9eafc7',
    headerText: 'text-slate-950',
    accentDot: 'bg-blue-600',
    pillTint: 'bg-blue-50/90 text-blue-950 border-blue-300/90',
    manuscriptHighlight: 'bg-blue-100/90 decoration-blue-500',
    ghostCallout: 'border-blue-300 bg-blue-50/55 text-blue-900/75',
    marginRule: 'border-l-blue-500'
  },
  method: {
    key: 'method',
    defaultTitle: 'Methods',
    liquidBg: 'linear-gradient(#e0eeda, #dbe9d6)',
    liquidFill: 'linear-gradient(90deg, #c2d8b94d, #bdd0b42b)',
    borderColor: '#a7b7a0',
    headerText: 'text-slate-950',
    accentDot: 'bg-green-700',
    pillTint: 'bg-green-50/90 text-green-950 border-green-300/90',
    manuscriptHighlight: 'bg-green-100/90 decoration-green-600',
    ghostCallout: 'border-green-300 bg-green-50/55 text-green-900/75',
    marginRule: 'border-l-green-600'
  },
  validation: {
    key: 'validation',
    defaultTitle: 'Results',
    liquidBg: 'linear-gradient(#f9eed7, #f1e6d0)',
    liquidFill: 'linear-gradient(90deg, #e6cd9a38, #e2ce9f28)',
    borderColor: '#beaf90',
    headerText: 'text-slate-950',
    accentDot: 'bg-amber-700',
    pillTint: 'bg-amber-50/90 text-amber-950 border-amber-300/90',
    manuscriptHighlight: 'bg-amber-100/90 decoration-amber-700',
    ghostCallout: 'border-amber-300 bg-amber-50/55 text-amber-900/75',
    marginRule: 'border-l-amber-600'
  },
  impact: {
    key: 'impact',
    defaultTitle: 'Conclusion',
    liquidBg: 'linear-gradient(#e8dff3, #e1d9ed)',
    liquidFill: 'linear-gradient(90deg, #c3b0de47, #c6b8db2b)',
    borderColor: '#b3a7c4',
    headerText: 'text-slate-950',
    accentDot: 'bg-violet-600',
    pillTint: 'bg-violet-50/90 text-violet-950 border-violet-300/90',
    manuscriptHighlight: 'bg-violet-100/90 decoration-violet-600',
    ghostCallout: 'border-violet-300 bg-violet-50/55 text-violet-900/75',
    marginRule: 'border-l-violet-500'
  },
  translation: {
    key: 'translation',
    defaultTitle: 'Discussion',
    liquidBg: 'linear-gradient(180deg, #FEF3C7 0%, #FDE68A 100%)',
    liquidFill: 'linear-gradient(90deg, rgba(217,119,6,0.25) 0%, rgba(251,191,36,0.12) 100%)',
    borderColor: '#FBBF24',
    headerText: 'text-amber-950',
    accentDot: 'bg-amber-600',
    pillTint: 'bg-amber-50/90 text-amber-950 border-amber-300/90',
    manuscriptHighlight: 'bg-amber-100/90 decoration-amber-500',
    ghostCallout: 'border-amber-300 bg-amber-50/55 text-amber-900/75',
    marginRule: 'border-l-amber-500'
  }
};

// 2. IMPORTED STUDY-ROOM ABSTRACT
export type ContentBlock = {
  id:string, label:string, sourceText:string, priority:number, solid:boolean, lastSectionKey:string|null,
  tiers:string[], reframedLead:Record<string,string>, originSectionKey?:string|null,
  nativeChecked?:boolean, unplacedNote?:boolean, protection?:Protection, shelfText?:string,
  shelfOrigin?:{kind:'manual'|'squeeze'|'displaced', sectionId:string, title:string},
  squeezedFrom?:{sectionId:string, index:number, restoreAt:number, text?:string},
  authorFacts?:Fact[], extraWordings?:string[], extraFacts?:Record<string,string[]>
};
export function createInitialCatalog(sampleWordings=false):Record<string,ContentBlock> {
  function studySentence(id:string, label:string, sourceText:string, theme:string|null,
    extraFacts:Record<string,string[]>, priority=25):ContentBlock {
    return {id,label,sourceText,priority:sampleWordings?priority:25,solid:false,lastSectionKey:theme,unplacedNote:theme===null,
      tiers:[sourceText],reframedLead:{},...(sampleWordings && {extraWordings:Object.keys(extraFacts),extraFacts})};
  }
  return {
    context:studySentence('context',sampleWordings?'Room listings':'Name-based room listings',
      'Campus libraries often list study rooms by name, even when students care more about finding a room near their next class.','problem',{
        'Students may prefer rooms near their next class over listings by name.':['context-location'],
        'Campus libraries often list rooms by name, but students may prefer rooms near their next class.':['context-listing','context-location'],
        'Campus libraries often list study rooms by name, though students may prefer a room near their next class.':['context-listing','context-location']
      }),
    screen:studySentence('screen','Small-screen comparison',
      'On a small screen, readers must compare room names, floors, and seat counts while remembering which rooms they have already checked.','problem',{
        'Readers on small screens must compare room names, floors, and seat counts.':['screen-comparison'],
        'On small screens, readers compare room names, floors, and seat counts while tracking rooms already checked.':['screen-comparison','screen-memory']
      },20),
    cohort:studySentence('cohort','24 participants',
      'Each of the 24 students tried both the room list and the floor map on the same phone.','method',{
        'Each of 24 students tried both interfaces.':['cohort-sample'],
        'All 24 students tried the room list and floor map on the same phone.':['cohort-sample','cohort-both','cohort-device']
      }),
    task:studySentence('task','Room-finding task',
      'In each task, the student had to find a room with four seats near a specified classroom, then explain the choice aloud.','method',{
        'Students sought a four-seat room near a specified classroom.':['task-criteria'],
        'Students sought a room with four seats near a specified classroom and explained their choice aloud.':['task-criteria','task-aloud']
      }),
    outcome:studySentence('outcome','First-attempt accuracy',
      'Eighteen students chose the intended room on their first attempt with the map, compared with twelve when they used the list in this simulation.','validation',{
        'In simulation, more students chose the intended room on their first try using the map.':['outcome-simulation'],
        'In the simulation, 18 students chose the intended room on their first try with the map versus 12 with the list.':['outcome-comparison','outcome-simulation']
      }),
    comments:studySentence('comments','Seat counts and walking distance',
      'Several students said that the list made seat counts easier to scan, while the map made walking distance easier to judge.','validation',{
        'Several students found seat counts easier to scan in the list.':['comments-list'],
        'Several students found the list easier for scanning seat counts and the map easier for judging walking distances.':['comments-list','comments-map']
      }),
    implication:studySentence('implication','Ruling out distant rooms',
      'A floor map may help readers rule out distant rooms, especially when several rooms on different floors have similar names.','impact',{
        'Floor maps may help readers rule out distant rooms.':['implication-tentative'],
        'A map may help exclude distant rooms with similar names on different floors.':['implication-tentative','implication-ambiguity']
      }),
    follow:studySentence('follow','Future walking-distance study',
      'A future study could test this explanation in unfamiliar buildings and record how far students actually walk to class after making a booking.','impact',{
        'Future work could test this explanation in unfamiliar buildings.':['follow-buildings'],
        'Future work could test this in unfamiliar buildings and measure walking distance to class after booking.':['follow-buildings','follow-distance']
      }),
    order:studySentence('order','Interface order',
      'Twelve participants tried the list first, and the other twelve tried the map first.',null,{
        'Twelve tried the list first and twelve the map first.':['order-balance']
      })
  };
}
export const createInitialSections = () => [
  {id:'sec-1',themeKey:'problem',title:'Background',blockIds:['context','screen'],budgetWords:42},
  {id:'sec-2',themeKey:'method',title:'Methods',blockIds:['cohort','task'],budgetWords:40},
  {id:'sec-3',themeKey:'validation',title:'Results',blockIds:['outcome','comments'],budgetWords:45},
  {id:'sec-4',themeKey:'impact',title:'Conclusion',blockIds:['implication','follow'],budgetWords:43}
];
export const INITIAL_SHELF_IDS = ['order'];

export const buildCustomBlock = (rawText: string, indexNum: number) => {
  const text = rawText.trim();
  return { id: 'custom-' + indexNum, label: text.length > 38 ? text.slice(0,36)+'…' : text,
    priority: 25, solid:false, lastSectionKey:null, unplacedNote:true,
    sourceText:text,tiers:[text], reframedLead:{} };
};

// 3. WORD COUNTING, DISCOURSE ADAPTATION & SOLID-FLUID ALLOCATION PHYSICS
export const countWords = (text:string) => (globalThis as any).WordShiftDocument.count(text || '');

// A source sentence retains its wording when it is moved.
export const formatSentenceForContext = (block,themeKey,tierIndex,positionInSection) =>
  block.tiers[Math.max(0,Math.min(block.tiers.length-1,tierIndex))];

export type Fact = {id:string, label:string, tiers:number[], authoredText?:string};
const sampleFacts:Record<string,Fact[]> = {
  context:[
    {id:'context-listing',label:'Campus libraries often list study rooms by name.',tiers:[0]},
    {id:'context-location',label:'Students may value proximity to their next class.',tiers:[0]} ],
  screen:[
    {id:'screen-comparison',label:'On a small screen, readers compare room names, floors, and seat counts.',tiers:[0]},
    {id:'screen-memory',label:'Readers must remember which rooms they have already checked.',tiers:[0]} ],
  cohort:[
    {id:'cohort-sample',label:'The study involved 24 students.',tiers:[0]},
    {id:'cohort-both',label:'Each student tried both the room list and the floor map.',tiers:[0]},
    {id:'cohort-device',label:'Both interfaces were tried on the same phone.',tiers:[0]} ],
  task:[
    {id:'task-criteria',label:'The target room had four seats and was near a specified classroom.',tiers:[0]},
    {id:'task-aloud',label:'Students explained their choice aloud.',tiers:[0]} ],
  outcome:[
    {id:'outcome-comparison',label:'In the simulation, 18 students chose the intended room on their first attempt with the map versus 12 with the list.',tiers:[0]},
    {id:'outcome-simulation',label:'The result concerns a simulated room-finding task.',tiers:[0]} ],
  comments:[
    {id:'comments-list',label:'Several students said seat counts were easier to scan in the list.',tiers:[0]},
    {id:'comments-map',label:'Several students said walking distance was easier to judge on the map.',tiers:[0]} ],
  implication:[
    {id:'implication-tentative',label:'A floor map may help readers rule out distant rooms.',tiers:[0]},
    {id:'implication-ambiguity',label:'This may particularly help with similar room names on different floors.',tiers:[0]} ],
  follow:[
    {id:'follow-buildings',label:'Testing the explanation in unfamiliar buildings is proposed as future work.',tiers:[0]},
    {id:'follow-distance',label:'The proposed study would record actual walking distance to class after booking.',tiers:[0]} ],
  order:[
    {id:'order-balance',label:'Twelve participants tried the list first and twelve tried the map first.',tiers:[0]} ]
};
export const studySources = Object.fromEntries(Object.values(createInitialCatalog()).map(b=>[b.id,b.sourceText]));
export function factOptions(block):Fact[] {
  const curated=block.sourceText===studySources[block.id] ? sampleFacts[block.id]||[] : [];
  return [...new Map<string,Fact>([...curated,...(block.authorFacts||[])].map(f=>[f.id,f])).values()];
}
export type PhraseEdge = 'start'|'end'|'whole';
export type Protection = {phraseEdges?:Record<string,PhraseEdge>, phraseCounts?:Record<string,number>,facts:string[], phrases:string[], exact:string, reference:string, referenceFacts:string[]};
export function preservation(block):Protection {
  return {facts:[],phrases:[],exact:'',reference:'',referenceFacts:[],...block.protection};
}
export function hasRequirements(block) {
  const p=preservation(block);
  return Boolean(p.facts.length || p.phrases.length || p.exact);
}
export function phraseRetained(text,phrase,p) {
  const occurrences=(s,q)=>s.split(q).length-1;
  const edge=p.phraseEdges?.[phrase];
  if(edge==='whole'&&text!==phrase || edge==='start'&&!text.startsWith(phrase) || edge==='end'&&!text.endsWith(phrase)) return false;
  return occurrences(text,phrase)>=(p.phraseCounts?.[phrase]||1);
}
export function isProtected(block) { return block.solid || hasRequirements(block); }
export type Wording = {text:string, facts:string[], words:number};
export function allowedWordings(block,themeKey,position):Wording[] {
  const p=preservation(block);
  const sample=factOptions(block);
  const candidates=block.tiers.map((_,t)=>{
    const text=formatSentenceForContext(block,themeKey,t,position);
    const facts=sample.filter(f=>f.tiers.includes(t) && (!f.authoredText || f.authoredText===text)).map(f=>f.id);
    return {text,facts};
  });
  (block.extraWordings||[]).forEach(text=>candidates.push({text,facts:block.extraFacts?.[text]||[]}));
  // Keep the known-good wording when moving would change an exact phrase or the sentence.
  if(hasRequirements(block) && p.reference) candidates.push({text:p.reference,facts:p.referenceFacts});
  // A wording can be supplied by more than one source. Keep every confirmed
  // fact about identical text before checking the user's requirements.
  const factsByText = new Map<string, Set<string>>();
  for (const {text, facts} of candidates) {
    if (!text) continue;
    const known = factsByText.get(text) || new Set<string>();
    for (const fact of facts) known.add(fact);
    factsByText.set(text, known);
  }
  for (const fact of sample) {
    if (fact.authoredText) factsByText.get(fact.authoredText)?.add(fact.id);
  }
  const allowed: Wording[] = [];
  for (const [text, known] of factsByText) {
    if (p.exact && p.exact !== text) continue;
    if (!p.phrases.every(phrase => phraseRetained(text, phrase, p))) continue;
    if (!p.facts.every(id => known.has(id))) continue;
    allowed.push({text, facts:[...known], words:countWords(text)});
  }
  return allowed.sort((a,b) => a.words-b.words);
}
export function nearestWording(options:Wording[],current:string,target:number){
  return options.reduce<Wording|undefined>((best,candidate)=>{
    const distance=Math.abs(candidate.words-target);
    const previous=best?Math.abs(best.words-target):Infinity;
    return distance<previous||(distance===previous&&candidate.text===current)?candidate:best;
  },undefined);
}

export function shelfWording(block):Wording {
  const pool = allowedWordings(block, block.lastSectionKey, 0);
  const text = block.squeezedFrom?.text || block.shelfText || block.sourceText;
  return pool.find(option => option.text === text) || pool[Math.floor((pool.length - 1) / 2)];
}

// Walk outward from the wording on the page. Small, repeatable steps give
// the same preview when a handle passes the same position in either direction.
function resizeAuthoredTiers(tiers:number[], wordMatrix:number[][], target:number, blocks) {
  let total = tiers.reduce((sum,tier,i) => sum + wordMatrix[i][tier], 0);
  const direction = Math.sign(target - total);
  while (direction && (target - total) * direction > 0) {
    let bestRow = -1, bestTier = -1, bestStep = Infinity;
    for (let row = 0; row < tiers.length; row++) {
      const counts = wordMatrix[row], current = tiers[row];
      let next = current + direction;
      while (counts[next] === counts[current]) next += direction;
      if (next < 0 || next >= counts.length) continue;
      const step = Math.abs(counts[next] - counts[current]);
      if (step < bestStep || (step === bestStep && direction * (blocks[row].priority - blocks[bestRow].priority) > 0)) {
        bestRow = row;
        bestTier = next;
        bestStep = step;
      }
    }
    if (bestRow < 0 || Math.abs(target - total - direction * bestStep) >= Math.abs(target - total)) break;
    tiers[bestRow] = bestTier;
    total += direction * bestStep;
  }
}

// For a section with no authored wording, distribute its budget from the shortest versions.
function initialSectionTiers(activeBlocks, wordMatrix:number[][], minWords:number, target:number) {
  const tiers = activeBlocks.map(() => 0);
  let runningWords = minWords;
  let improved = true;
  while (improved) {
    improved = false;
    const order = activeBlocks
      .map((blk, idx) => ({ blk, idx, tier: tiers[idx] }))
      .filter((item) => item.tier + 1 < wordMatrix[item.idx].length)
      .sort((a, b) => a.tier - b.tier || b.blk.priority - a.blk.priority);
    for (const item of order) {
      const nextTier = item.tier + 1;
      const delta = wordMatrix[item.idx][nextTier] - wordMatrix[item.idx][item.tier];
      if (Math.abs(runningWords + delta - target) <= Math.abs(runningWords - target)) {
        tiers[item.idx] = nextTier;
        runningWords += delta;
        improved = true;
        break;
      }
    }
  }
  return tiers;
}

export const computeSectionHydration = (section, catalog) => {
  const activeBlocks = section.blockIds.map((id) => catalog[id]).filter(Boolean);
  if (activeBlocks.length === 0) {
    return {
      tiersById: {},
      sentencesById: {},
      actualWords: 0,
      minWords: 0,
      maxWords: 0,
      solidFloorWords: 0,
      liquidWords: 0,
      densityState: 'balanced'
    };
  }

  const candidates=activeBlocks.map((block,idx)=>allowedWordings(block,section.themeKey,idx));
  const wordMatrix=candidates.map(pool=>pool.map(option=>option.words));

  const minWords = wordMatrix.reduce((sum, row) => sum + row[0], 0);
  const maxWords = wordMatrix.reduce((sum, row) => sum + row[row.length-1], 0);
  const solidFloorWords = activeBlocks.reduce(
    (sum, blk, idx) => sum + (isProtected(blk) ? wordMatrix[idx][0] : 0),
    0
  );

  const target = section.budgetWords;
  const chosen = section.authoredLayout;
  const saved = chosen && activeBlocks.map((block,i) => candidates[i].findIndex(v => v.text === chosen.sentences[block.id]));
  let tiers:number[];
  if (saved && saved.every(index => index >= 0)) {
    tiers = saved;
    if (target !== chosen.budget) resizeAuthoredTiers(tiers, wordMatrix, target, activeBlocks);
  } else {
    tiers = initialSectionTiers(activeBlocks, wordMatrix, minWords, target);
  }
  const tiersById = {};
  const sentencesById = {};
  let actualWords = 0;

  activeBlocks.forEach((blk, idx) => {
    const t = tiers[idx];
    const sentence = candidates[idx][t].text;
    tiersById[blk.id] = t;
    sentencesById[blk.id] = sentence;
    actualWords += countWords(sentence);
  });

  const liquidWords = Math.max(0, actualWords - minWords);
  const avgTier = tiers.reduce((sum,t,i)=>sum+(candidates[i].length>1 ? 4*t/(candidates[i].length-1) : 0),0)/tiers.length;
  const densityState =
    avgTier <= 0.6 ? 'tight' : avgTier >= 3.1 ? 'verbose' : 'balanced';

  return {
    tiersById,
    sentencesById,
    actualWords,
    minWords,
    maxWords,
    solidFloorWords,
    liquidWords,
    densityState
  };
};

// Pick next clean academic section theme when user drops a block onto the right Drop-Tail
export const pickNextSectionSpec = (existingSections) => {
  const usedKeys = new Set(existingSections.map((s) => s.themeKey));
  const candidates = ['impact', 'translation', 'validation', 'method', 'problem'];
  for (const key of candidates) {
    if (!usedKeys.has(key)) {
      return { themeKey: key, title: SECTION_THEMES[key].defaultTitle };
    }
  }
  return {
    themeKey: 'impact',
    title: `Extended Scope ${existingSections.length + 1}`
  };
};

// These are literal cues in the supplied sample, not a semantic score.
export const cues:Record<string,string[]> = {
  context:['by name','next class'],
  screen:['small screen','room names','floors','seat counts'],
  cohort:['24','room list','floor map','same phone'],
  task:['four seats','specified classroom','aloud'],
  outcome:['Eighteen','first attempt','twelve','simulation'],
  comments:['seat counts','walking distance'],
  implication:['may','different floors','similar names'],
  follow:['could','unfamiliar buildings','walk to class'],
  order:['Twelve','list first','map first']
};

export const total = ({sections,catalog}) => sections.reduce((n,s)=>n+computeSectionHydration(s,catalog).actualWords,0);
export const soft = (s,c) => s.blockIds.map(id=>c[id]).filter(b=>!isProtected(b)).sort((a,b)=>a.priority-b.priority);
export const deltaLabel = (n:number) => (n>0?'+':'') + n + 'w';
const evictGap = 4.2;
export function omitted(base,after){
  const lines=d=>Object.assign({},...d.sections.map(s=>computeSectionHydration(s,d.catalog).sentencesById));
  const a=lines(base),b=lines(after);
  const lost=Object.keys(a).flatMap(id=>b[id]?(cues[id]||[]).filter(word=>
    a[id].toLowerCase().includes(word.toLowerCase())&&!b[id].toLowerCase().includes(word.toLowerCase())):[]);
  return lost.length?' · Wording omitted · '+lost.join(', '):'';
}

export function restorableIdeas(draft,sectionId){
  return draft.shelfIds.map(id=>draft.catalog[id]).filter(block=>block?.squeezedFrom?.sectionId===sectionId)
    .sort((a,b)=>a.squeezedFrom.restoreAt-b.squeezedFrom.restoreAt);
}

export function shelfOrigin(block:ContentBlock, sections:{id:string,title:string}[]):ContentBlock['shelfOrigin'] | null {
  const saved=block.shelfOrigin;
  const sectionId=saved?.sectionId ?? block.squeezedFrom?.sectionId;
  if(!sectionId)return null;
  const title=sections.find(section=>section.id===sectionId)?.title ?? saved?.title;
  return title===undefined ? null : {sectionId,title,kind:saved?.kind ?? 'squeeze'};
}

// This is a preview threshold, not a linguistic minimum. Use measured local
// short forms when available; a new sentence has room to compress before it pops.
function squeezeFloor(block,text,section,index){
  const words=countWords(text),hard=liveSentenceBounds(block,text).min;
  const known=allowedWordings(block,section.themeKey,index)[0].words;
  return Math.max(hard,Math.min(words,known,Math.ceil(countWords(block.sourceText||text)*0.54)));
}

export function squeeze(base, secId, wanted) {
  const start=base.sections.find(s=>s.id===secId);
  const hyd=computeSectionHydration(start,base.catalog),lines={...hyd.sentencesById};
  const ids=[...start.blockIds],catalog={...base.catalog};
  const removed:string[]=[],restored:string[]=[];
  const floor=()=>ids.reduce((n,id,i)=>n+squeezeFloor(catalog[id],lines[id],start,i),0);
  if(wanted>hyd.actualWords){
    for(const b of restorableIdeas(base,secId)){
      const from=b.squeezedFrom;
      if(wanted<from.restoreAt)break;
      ids.splice(Math.min(ids.length,from.index),0,b.id);
      const options=allowedWordings(b,start.themeKey,from.index);
      lines[b.id]=options.find(option=>option.text===from.text)?.text||options[Math.floor((options.length-1)/2)].text;
      restored.push(b.id);
      catalog[b.id]={...b,squeezedFrom:undefined,shelfOrigin:undefined,shelfText:undefined};
    }
  }
  let floorWords=floor();
  while(ids.length && wanted<hyd.actualWords && (wanted===0 || wanted<floorWords-evictGap)){
    const candidate=soft({...start,blockIds:ids},catalog)[0];
    if(!candidate)break;
    const index=ids.indexOf(candidate.id),text=lines[candidate.id];
    catalog[candidate.id]={...candidate,lastSectionKey:start.themeKey,unplacedNote:false,
      shelfOrigin:{kind:'squeeze',sectionId:secId,title:start.title},
      squeezedFrom:{sectionId:secId,index,restoreAt:floorWords,text}};
    removed.push(candidate.id);ids.splice(index,1);delete lines[candidate.id];floorWords=floor();
  }
  const membershipChanged=!!(removed.length||restored.length);
  const availableWords=ids.reduce((n,id)=>n+countWords(lines[id]),0);
  const inputSection={...start,blockIds:ids,budgetWords:availableWords,authoredLayout:{budget:availableWords,sentences:lines}};
  // Preview only wording that is already available and satisfies the protections.
  // At the start position restore the exact draft, including equal-length variants.
  const proposed=wanted===hyd.actualWords&&!membershipChanged?start:{...inputSection,budgetWords:wanted};
  const local=computeSectionHydration(proposed,catalog);
  const section={...proposed,budgetWords:local.actualWords,authoredLayout:{budget:local.actualWords,sentences:local.sentencesById}};
  const draft={...base,catalog,sections:base.sections.map(s=>s.id===secId?section:s),
    shelfIds:[...removed,...base.shelfIds.filter(id=>!restored.includes(id))]};
  const next=soft(section,catalog)[0],nextReturn=restorableIdeas(draft,secId)[0];
  const nextEjectAt=next?Math.max(0,Math.ceil(floorWords-evictGap)-1):null;
  const sourceWords=ids.reduce((n,id)=>n+countWords(catalog[id].sourceText||lines[id]),0);
  const density=densityLabel(wanted,sourceWords);
  const hint=next?'At '+nextEjectAt+'w, '+next.label+' moves to shelf':
    ids.length?'Protected ideas stay in this section':'All ideas on shelf';
  return {draft,inputSection,removed,restored,membershipChanged,density,wanted,
    hint:hint+(nextReturn?' · Grow to '+nextReturn.squeezedFrom.restoreAt+'w to restore '+nextReturn.label:'')};
}

export function densityLabel(words,source){
  if(!source)return 'Empty section';
  const ratio=words/source;
  return ratio<=.72?'High syntactic density':ratio<=.9?'Compact prose':ratio>1.12?'Expanded prose':'Balanced prose';
}

function newSectionAt(rest, original, beforeId, fresh) {
  const boundary = beforeId ? original.findIndex(s => s.id === beforeId) : original.length;
  if (boundary < 0) return null;
  const preceding = new Set(original.slice(0,boundary).map(s => s.id));
  const index = rest.filter(s => preceding.has(s.id)).length;
  const left = rest[index-1], right = rest[index];
  const location = left && right ? 'between '+left.title+' and '+right.title :
    right ? 'before '+right.title : left ? 'after '+left.title : 'as the first section';
  return { sections:[...rest.slice(0,index),fresh,...rest.slice(index)], location };
}

function moveLayout(section, blockIds:string[], sentences:Record<string,string>) {
  const lines = Object.fromEntries(blockIds.map(id => [id, sentences[id]]));
  const budget = Object.values(lines).reduce((sum, text) => sum + countWords(text), 0);
  return {...section, blockIds, budgetWords:budget, authoredLayout:{budget,sentences:lines}};
}

// A shelf insertion reuses the destination's space. Preserve the incoming sentence and
// displace optional content only if using every permitted short form still cannot fit it.
function exchangeFromShelf(section, catalog, sentences:Record<string,string>, incoming:string) {
  const donors = section.blockIds.map((id, index) => {
    const block = catalog[id];
    const options = allowedWordings(block, section.themeKey, index);
    return {id, block, options, current:countWords(sentences[id])};
  }).sort((a, b) => Number(isProtected(a.block)) - Number(isProtected(b.block)) || a.block.priority - b.block.priority);
  const capacity = donors.reduce((sum, donor) => sum + donor.current, 0);
  const removed:string[] = [];
  let minimum = countWords(incoming) + donors.reduce((sum, donor) => sum + donor.options[0].words, 0);
  for (const donor of donors) {
    if (minimum <= capacity || isProtected(donor.block)) break;
    removed.push(donor.id);
    minimum -= donor.options[0].words;
  }
  const remaining = donors.filter(donor => !removed.includes(donor.id));
  let excess = countWords(incoming) + remaining.reduce((sum, donor) => sum + donor.current, 0) - capacity;
  for (const donor of remaining) {
    if (excess <= 0) break;
    const shorter = donor.options.filter(option => option.words < donor.current);
    if (!shorter.length) continue;
    // Use the closest shorter wording that releases enough space.
    const chosen = shorter.filter(option => option.words <= donor.current - excess).at(-1) || shorter[0];
    sentences[donor.id] = chosen.text;
    excess -= donor.current - chosen.words;
  }
  return removed;
}

// Hover and release share the same displacement calculation.
export function dropPlan(base, drag, target, y, newId) {
  const {catalog,sections,shelfIds}=base;
  const id=drag.blockId, blk=catalog[id];
  const own=sections.find(s=>s.id===drag.fromSectionId);
  if(!blk || !(drag.fromSectionId ? own?.blockIds.includes(id) : shelfIds.includes(id)))return null;
  if(own?.locked || sections.find(s=>s.id===target?.sectionId)?.locked)return null;
  const same=own && target?.type==='section' && target.sectionId===own.id;
  const wholeSection=same && target.beforeBlockId===undefined;
  const pull=drag.originZone==='manuscript' && drag.startY-y>=24;
  if (pull && (!target || wholeSection)) {
    if (blk.solid) return null;
    return {draft:{...base,catalog:{...catalog,[id]:{...blk,solid:true}}},label:'Protect · '+blk.label,removed:[],anchor:id};
  }
  if (!target || wholeSection || (target.type==='shelf' && !own)) return null;
  const sourceLines = own && computeSectionHydration(own,catalog).sentencesById;
  const movedText = own ? sourceLines[id] : shelfWording(blk).text;
  const rest=sections.flatMap(s=>{
    if(s!==own || same)return [s];
    const blockIds=s.blockIds.filter(k=>k!==id);
    return blockIds.length || restorableIdeas(base,s.id).length ? [moveLayout(s,blockIds,sourceLines)]:[];
  });
  const closed=own && !rest.some(s=>s.id===own.id)?' · Close '+own.title:'';
  if (target.type==='shelf') {
    if (!rest.length) return null;
    return {draft:{...base,sections:rest,shelfIds:[id,...shelfIds],catalog:{...catalog,
      [id]:{...blk,shelfText:movedText,squeezedFrom:undefined,lastSectionKey:own.themeKey,unplacedNote:false,
        shelfOrigin:{kind:'manual',sectionId:own.id,title:own.title}}}},
      label:'To shelf · '+blk.label+closed,removed:[],anchor:null};
  }
  const tail=target.type==='tail' || target.type==='gap';
  const dest=tail?{...pickNextSectionSpec(sections),id:newId,blockIds:[],budgetWords:0}:sections.find(s=>s.id===target.sectionId);
  if (!dest || tail && rest.length>=12) return null;
  const blockIds=dest.blockIds.filter(k=>k!==id);
  const slot=target.beforeBlockId==null ? blockIds.length : blockIds.indexOf(target.beforeBlockId);
  if(slot<0 || (same && slot===dest.blockIds.indexOf(id)))return null;
  blockIds.splice(slot,0,id);
  const c=same?catalog:{...catalog,[id]:{...blk,shelfText:undefined,squeezedFrom:undefined,shelfOrigin:undefined,lastSectionKey:dest.themeKey,unplacedNote:false}};
  const destLines = {...computeSectionHydration(dest,catalog).sentencesById, [id]:movedText};
  const removed = tail || own ? [] : exchangeFromShelf(dest,c,destLines,movedText);
  for (const removedId of removed) {
    c[removedId] = {...catalog[removedId],shelfText:destLines[removedId],squeezedFrom:undefined,lastSectionKey:dest.themeKey,unplacedNote:false,
      shelfOrigin:{kind:'displaced',sectionId:dest.id,title:dest.title}};
  }
  const section = moveLayout(dest,blockIds.filter(k=>!removed.includes(k)),destLines);
  const insertion = tail ? newSectionAt(rest,sections,target.beforeId,section) : null;
  if (tail && !insertion) return null;
  const draft={...base,catalog:c,shelfIds:[...removed,...shelfIds.filter(k=>k!==id)],
    sections:insertion ? insertion.sections : rest.map(s=>s===dest?section:s)};
  const label=insertion ? 'New section · '+dest.title+' '+insertion.location : (same?'Reorder in ':'Move to ')+dest.title;
  return {draft,removed,anchor:null,label:label+closed};
}

export function sentencePatch(base, owner, id, newBlock, text){
  const render=computeSectionHydration(owner,base.catalog);
  const sentences={...render.sentencesById,[id]:text};
  const budget=Object.values<string>(sentences).reduce((n,t)=>n+countWords(t),0);
  return {...base,catalog:{...base.catalog,[id]:newBlock},sections:base.sections.map(s=>s.id===owner.id?
    {...s,budgetWords:budget,authoredLayout:{budget,sentences}}:s)};
}

// The author's wording becomes the source for subsequent model requests and squeezes.
export function editManuscriptSentence(base, owner, id:string, text:string, newId:number) {
  const lines=computeSectionHydration(owner,base.catalog).sentencesById;
  const block=base.catalog[id];
  let ids=owner.blockIds;
  const catalog={...base.catalog};
  if(owner.locked) throw Error('This section is locked.');
  if(block && lines[id]===text) return base;
  if(!block) {
    if(ids.length || !text) throw Error('This section changed. Reopen it to edit its current text.');
    const fresh=buildCustomBlock(text,newId);
    id=fresh.id;
    catalog[id]={...fresh,lastSectionKey:owner.themeKey,originSectionKey:owner.themeKey,unplacedNote:false};
    ids=[id];
    lines[id]=text;
  } else if(!text) {
    if(isProtected(block)) throw Error('Release the protection or Solid Core anchor before deleting this idea.');
    ids=ids.filter(key=>key!==id);
    delete catalog[id]; delete lines[id];
  } else {
    const p=preservation(block);
    if(p.exact) throw Error('Release the locked sentence in Adjust length before editing its wording.');
    const conflict=p.phrases.find(phrase=>!phraseRetained(text,phrase,p));
    if(conflict) throw Error('This edit would remove protected wording “'+conflict+'”. Release that protection in Adjust length first.');
    const confirmed=allowedWordings(block,owner.themeKey,ids.indexOf(id)).find(option=>option.text===text);
    if(p.facts.length && !confirmed) throw Error('This wording has not been confirmed to keep the protected meaning. Release the meaning protection in Adjust length before editing, then confirm the wording there.');
    const confirmedFacts=confirmed?.facts ?? [];
    const facts=factOptions(block).filter(f=>confirmedFacts.includes(f.id)).map(f=>({...f,tiers:[0],authoredText:text}));
    catalog[id]={...block,sourceText:text,tiers:[text],extraWordings:[],extraFacts:{},authorFacts:facts,
      label:id.startsWith('passage-')||id.startsWith('custom-')?(text.length>52?text.slice(0,50)+'…':text):block.label,
      protection:{...p,reference:text,referenceFacts:confirmedFacts}};
    lines[id]=text;
  }
  const section=moveLayout(owner,ids,lines);
  return {...base,catalog,sections:base.sections.map(s=>s.id===owner.id?section:s)};
}
export function lengthChoices(block,section,index,currentText) {
  const candidates=allowedWordings(block,section.themeKey,index);
  const byLength=new Map<number,Wording>();
  for (const option of candidates) {
    if (!byLength.has(option.words)||option.text===currentText) byLength.set(option.words,option);
  }
  return [...byLength.values()].sort((a,b)=>a.words-b.words);
}
export function liveSentenceBounds(block,text){
  const rules=preservation(block);
  const length=countWords(text);
  if(rules.exact)return {min:length,max:length};
  const min=Math.max(1,...rules.phrases.map(q=>countWords(q)*(rules.phraseCounts?.[q]||1)));
  return {min,max:Math.max(length,Math.min(2000,Math.max(60,length*3)))};
}

export function liveSectionBounds(sec,catalog){
  const lines=computeSectionHydration(sec,catalog).sentencesById;
  let min=0, fixed=0, sourceWords=0;
  for(const id of sec.blockIds){
    const b=catalog[id],rule=preservation(b);
    if(isProtected(b))min+=liveSentenceBounds(b,lines[id]).min;
    fixed+=rule.exact?countWords(rule.exact):0;
    sourceWords+=countWords(b.sourceText||b.tiers[0]);
  }
  const words=Object.values<string>(lines).reduce((n,t)=>n+countWords(t),0) as number;
  return {min,fixed,sourceWords,max:min===words && sec.blockIds.every(id=>preservation(catalog[id]).exact)?words:Math.max(words,Math.min(2000,Math.max(90,words*3)))};
}
