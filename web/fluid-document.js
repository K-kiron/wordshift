(function (root) {
  'use strict';
  const D = root.WordShiftDocument || (typeof module !== 'undefined' && require('./document.js'));
  const STORAGE = 'wordshift.workspace.v1';
  const themes = ['problem', 'method', 'validation', 'impact', 'translation'];
  const sentenceSegments = new Intl.Segmenter(undefined, {granularity:'sentence'});
  const clone = value => JSON.parse(JSON.stringify(value));
  const canonicalId = id => id.replace(/^sec-/, 'section-');
  const fluidId = id => id.replace(/^section-/, 'sec-');
  const words = D.count;
  const workingText = (project, sec) => project.draft?.sections.find(s => s.id === sec.id)?.text ?? sec.text;
  const labelFor = text => text.length > 52 ? text.slice(0, 50) + '…' : text;
  const keys = ['sourceText','shelfText','tiers','extraWordings','extraFacts','authorFacts','protection','squeezedFrom','shelfOrigin','priority','lastSectionKey','originSectionKey'];

  function open(storage, initialStudyDraft, hydrate, factsFor = block => block.authorFacts || []) {
    let saved = storage.getItem(STORAGE);
    let project = saved === null ? null : D.validate(JSON.parse(saved));
    let format = new Map();
    let linked = new Map();
    let notices = [];

    function load(raw) {
      const catalog = Object.create(null), shelfIds = [], sections = [];
      const locations = D.unitCoverages(raw);
      const warnings = [];
      const reserved = new Set(raw.units.map(u => u.fluid?.id ?? u.id));
      // Formatting follows repeated sentences by occurrence, even if a neighbour was shelved.
      const styledPassages = new Map();
      for (const [id, row] of Object.entries(raw.paperLayout || {})) {
        if (!id.startsWith('passage-') || reserved.has(id)) continue;
        const key = row.section + '\n' + row.source;
        const queue = styledPassages.get(key) || [];
        queue.push(id); styledPassages.set(key,queue); reserved.add(id);
      }
      const nextFormat = new Map(), nextLinks = new Map();
      function freeId(base) {
        let id = base;
        for (let i = 1; reserved.has(id) || catalog[id]; i++) id = base + '-' + i;
        return id;
      }
      function makeBlock(unit, id, text, theme, locked) {
        const meta = unit?.fluid || {};
        const sourceText = meta.sourceText ?? unit?.variants[3] ?? text;
        const priority = unit?.priority === 'optional' ? 10 : (meta.priority ?? 25);
        const tiers = [...new Set([...(meta.tiers || []), ...(unit?.variants || []), sourceText].filter(Boolean))];
        const block = {...meta,id,label:unit?.label || labelFor(sourceText),sourceText,priority,tiers,
          lastSectionKey:theme ?? meta.lastSectionKey ?? null,originSectionKey:meta.originSectionKey || theme,
          solid:Boolean(unit?.solid),nativeChecked:true,unplacedNote:!theme && !meta.squeezedFrom && !meta.shelfOrigin,reframedLead:{}};
        delete block.position;
        if(theme){delete block.squeezedFrom;delete block.shelfText;delete block.shelfOrigin;}
        else {
          block.shelfText=text;
          if (!block.shelfOrigin && block.squeezedFrom) {
            const source=raw.sections.find(section=>fluidId(section.id)===block.squeezedFrom.sectionId);
            if (source) block.shelfOrigin={kind:'squeeze',sectionId:fluidId(source.id),title:source.title};
          }
        }
        // A reviewed wording or imported alternative remains selectable even before another model request.
        block.extraWordings = [...new Set([...(meta.extraWordings || []), text].filter(t => !tiers.includes(t)))];
        const p = {facts:[],phrases:[],exact:'',reference:'',referenceFacts:[],...meta.protection};
        if (unit?.priority === 'required' && !p.facts.length) {
          const fact = {id:'required-content',label:unit.variants[unit.level],tiers:[],authoredText:text};
          block.authorFacts = [...(block.authorFacts || []).filter(f => f.id !== fact.id), fact];
          p.facts = [fact.id];
        }
        if (unit?.keepPhrase && !p.phrases.includes(unit.keepPhrase)) p.phrases = [...p.phrases, unit.keepPhrase];
        // Review decisions can explicitly discard protected wording. Report each conflicting
        // rule and retain every rule that still matches the author's new working passage.
        p.phrases = p.phrases.filter(q => {
          const edge=p.phraseEdges?.[q];
          const valid=text.split(q).length-1 >= (p.phraseCounts?.[q] || 1) &&
            (edge!=='whole' || text===q) && (edge!=='start' || text.startsWith(q)) && (edge!=='end' || text.endsWith(q));
          if(!valid)warnings.push('Reviewed text changed in “'+block.label+'”. Exact protection released for “'+q+'”.');
          return valid;
        });
        const confirmed = new Set([...(Object.hasOwn(block.extraFacts || {},text)?block.extraFacts[text]:[]),
          ...(p.reference===text ? p.referenceFacts : [])]);
        for (const fact of block.authorFacts || []) {
          if(fact.authoredText===text || (!fact.authoredText && fact.tiers.some(i=>tiers[i]===text)))confirmed.add(fact.id);
        }
        p.facts=p.facts.filter(fid=>{
          if(confirmed.has(fid))return true;
          const label=block.authorFacts?.find(f=>f.id===fid)?.label || fid;
          warnings.push('Reviewed text changed in “'+block.label+'”. Select the passage to confirm the meaning “'+label+'” again.');
          return false;
        });
        p.exact = unit?.locked || locked ? text : '';
        if (p.exact || p.phrases.length || p.facts.length) {
          p.reference = text;
          p.referenceFacts = [...new Set([...(p.referenceFacts || []), ...p.facts])];
          block.extraFacts = {...block.extraFacts,[text]:[...new Set([...(block.extraFacts?.[text] || []), ...p.facts])]};
        }
        block.protection = p;
        if (unit) nextLinks.set(id, unit.id);
        catalog[id] = block;
      }

      for (const [sectionIndex, docSection] of raw.sections.entries()) {
        const text = workingText(raw,docSection);
        if (docSection.fluidHidden && !text && raw.sections.length > 1) continue;
        const id = fluidId(docSection.id);
        const theme = docSection.fluidTheme || themes[sectionIndex % themes.length];
        const ranges = [];
        for (const unit of raw.units) {
          const found = locations[unit.id];
          if (found.sectionId !== docSection.id || (!unit.sectionId && found.status !== 'displaced')) continue;
          let start = found.start;
          if (found.status === 'ambiguous' && unit.fluid?.position !== undefined &&
              text.slice(unit.fluid.position,unit.fluid.position + found.text.length) === found.text) start = unit.fluid.position;
          else if (!['present','displaced'].includes(found.status)) continue;
          ranges.push({start,end:start + found.text.length,text:found.text,unit});
        }
        ranges.sort((a,b) => a.start - b.start);
        const blockIds = [], sentences = Object.create(null), leading = new Map(), order = new Map();
        let cursor = 0, endOfPrevious = 0;
        function insert(textPart, start, unit) {
          const blockId = unit?.fluid?.id ?? unit?.id ?? styledPassages.get(id + '\n' + textPart)?.shift() ??
            freeId('passage-' + docSection.id + '-' + (blockIds.length + 1));
          makeBlock(unit,blockId,textPart,theme,docSection.locked);
          leading.set(blockId,text.slice(endOfPrevious,start));order.set(blockId,blockIds.length);
          blockIds.push(blockId);sentences[blockId] = textPart;endOfPrevious = start + textPart.length;
        }
        function gap(start,end) {
          for (const {segment,index} of sentenceSegments.segment(text.slice(start,end))) {
            const trimmed = segment.trim();
            if (trimmed) insert(trimmed,start + index + segment.indexOf(trimmed),null);
          }
        }
        for (const range of ranges) {
          if (range.start < cursor) continue;
          gap(cursor,range.start);insert(range.text,range.start,range.unit);cursor = range.end;
        }
        gap(cursor,text.length);
        const budget = Object.values(sentences).reduce((n,t) => n + words(t),0);
        sections.push({id,title:docSection.title,themeKey:theme,locked:docSection.locked,blockIds,budgetWords:budget,authoredLayout:{budget,sentences}});
        nextFormat.set(id,{leading,order,trailing:text.slice(endOfPrevious)});
      }
      for (const unit of raw.units.filter(u => u.sectionId === null)) {
        const id = unit.fluid?.id ?? unit.id;
        if (catalog[id]) continue;
        makeBlock(unit,id,unit.anchor || unit.variants[unit.level],null,false);shelfIds.push(id);
      }
      linked = nextLinks;format = nextFormat;notices = warnings;
      return {catalog,sections,shelfIds,wordLimit:raw.budget};
    }

    function projectDraft(draft, baseline, seed, paperLayout) {
      const result = clone(baseline || D.create());
      if (paperLayout) result.paperLayout = paperLayout;
      if(seed) {
        delete result.paperLayout;
        Object.assign(result,{title:'Finding a study room on a phone (fictional abstract)',sections:[],draft:null,units:[],shelf:[]});
      }
      const oldSections = new Map(result.sections.map(s => [s.id,s]));
      const oldWorking = new Map(result.sections.map(s => [s.id,workingText(result,s)]));
      const oldUnits = new Map(result.units.map(u => [u.id,u]));
      const usedUnits = new Set(), active = new Map(), sections = [], proposals = [];
      const nextLinks = new Map(linked), nextFormat = new Map();
      const hyd = sec => {const result = hydrate(sec,draft.catalog);return result.sentencesById || result;};
      function projectBlock(id,sectionId,text,position) {
        const block = draft.catalog[id];
        const p = block.protection || {};
        // Ordinary passages do not consume the project's 200-card allowance. Their manuscript
        // text and whitespace already live in the canonical section. Materialize metadata on use.
        const isPlainPassage = !seed && !nextLinks.has(id) && id.startsWith('passage-section-') &&
          sectionId && id.startsWith('passage-'+sectionId+'-') && !block.solid && !p.exact &&
          !p.facts?.length && !p.phrases?.length && !block.authorFacts?.length && !block.extraWordings?.length &&
          text===block.sourceText;
        if(isPlainPassage)return;
        let unitId = nextLinks.get(id);
        if(!unitId) {
          for(let n=1;;n++) if(!oldUnits.has('unit-'+n) && !usedUnits.has('unit-'+n)){unitId='unit-'+n;break;}
        }
        const former=oldUnits.get(unitId);
        const source = block.sourceText || block.tiers.at(-1) || text;
        const sourceEdited = former && source !== (former.fluid?.sourceText ?? former.variants[3]);
        const variants = !sourceEdited && former?.variants || ['', '', '',source];
        const unit = former ? {...former,variants:[...variants]} : {id:unitId,variants:[...variants],level:3,coverageNotes:['','','',''],omissions:[]};
        if (sourceEdited) {unit.level=3; unit.coverageNotes=['','','','']; delete unit.beforeLevel;}
        usedUnits.add(unitId);nextLinks.set(id,unitId);
        const oldText = former?.anchor ?? former?.variants[former.level];
        const protectedPhrases = p.phrases || [];
        const exact = p.exact && (!oldSections.get(sectionId)?.locked || former?.locked);
        const changed = former && (sectionId !== former.sectionId || text !== oldText);
        if (changed && !Object.hasOwn(unit,'beforeAnchor')) unit.beforeAnchor = oldText;
        const accepted = oldSections.get(sectionId)?.text;
        if (changed && former.sectionId && former.sectionId !== sectionId && oldText) {
          unit.omissions = unit.omissions.filter(o=>o.sectionId!==former.sectionId);
          unit.omissions.push({sectionId:former.sectionId,text:oldText});
        }
        if (text === unit.variants[unit.level]) delete unit.anchor;
        else unit.anchor = text;
        unit.sectionId = sectionId;
        unit.omissions = unit.omissions.filter(o=>o.sectionId!==sectionId);
        unit.label = block.label.slice(0,120);
        unit.priority = (p.facts || []).length ? 'required' : former?.priority === 'optional' ? 'optional' : 'flexible';
        unit.keepPhrase = protectedPhrases.find(q => unit.variants[unit.level].includes(q) && unit.variants[3].includes(q)) || '';
        unit.locked = Boolean(exact);
        if(block.solid) unit.solid=true;else delete unit.solid;
        unit.fluid = {...Object.fromEntries(keys.filter(k=>block[k]!==undefined).map(k=>[k,block[k]])),id,sourceText:source,position};
        // Each fact checked in this wording is available when it is reopened or exported.
        const annotated = factsFor(block);
        unit.fluid.authorFacts = Object.values(Object.fromEntries(annotated.map(f=>[f.id,f])));
        if (accepted === text || seed) {delete unit.beforeAnchor;delete unit.beforeLevel;}
        active.set(unitId,unit);
      }
      for(const sec of draft.sections) {
        const sectionId=canonicalId(sec.id),before=oldSections.get(sectionId),lines=hyd(sec);
        const fmt = format.get(sec.id), leading = new Map(),order = new Map();
        let text='';
        for(const [index,id] of sec.blockIds.entries()) {
          const current=lines[id],oldIndex=fmt?.order.get(id);
          const between = oldIndex===undefined ? (index?' ':'') :
            index===0 ? (oldIndex===0?fmt.leading.get(id):'') :
            fmt.order.get(sec.blockIds[index-1])===oldIndex-1 ? fmt.leading.get(id) : ' ';
          leading.set(id,between);order.set(id,index);
          text+=between;
          projectBlock(id,sectionId,current,text.length);
          text+=current;
        }
        const trailing=fmt?.trailing || '';
        text+=trailing;nextFormat.set(sec.id,{leading,order,trailing});
        const accepted = seed ? text : before?.text || '';
        if(before?.locked && text!==oldWorking.get(sectionId)) throw new Error('Unlock this section in Review & exchange before changing its wording.');
        sections.push({id:sectionId,title:sec.title,text:accepted,target:before?.target ?? Math.min(20000,words(text)),
          locked:before?.locked || false,kept:false,fluidTheme:sec.themeKey});
        if(text!==accepted)proposals.push({id:sectionId,text});
      }
      for (const id of draft.shelfIds) {
        const block=draft.catalog[id], former=oldUnits.get(nextLinks.get(id));
        const text=block.squeezedFrom?.text || block.shelfText || block.protection?.exact || former?.anchor || former?.variants[former.level] || block.sourceText;
        projectBlock(id,null,text,0);
      }
      // Keep an accepted section in Review Desk until its removal has been reviewed.
      for(const old of oldSections.values()) {
        if(sections.some(s=>s.id===old.id))continue;
        if(old.locked)throw new Error('Unlock the section before removing it.');
        if(old.text){sections.push({...old,target:0,fluidHidden:true});proposals.push({id:old.id,text:''});}
      }
      if(!sections.length)throw new Error('Keep one manuscript section.');
      const sectionIds = new Set(sections.map(s=>s.id));
      for(const unit of oldUnits.values()) {
        if(active.has(unit.id))continue;
        // Retain legacy cards whose ambiguous/missing anchors need a decision in the inspector.
        if(!linked.has(unit.fluid?.id ?? unit.id))active.set(unit.id,unit);
      }
      result.sections=sections;result.units=[...active.values()];result.draft=proposals.length?{sections:proposals}:null;
      for(const u of result.units) {
        u.omissions=u.omissions.filter(item=>sectionIds.has(item.sectionId));
        if(u.sectionId && !sectionIds.has(u.sectionId))u.sectionId=null;
      }
      const budget=draft.wordLimit ?? result.budget;
      const fixed=sections.filter(s=>s.locked).reduce((n,s)=>n+s.target,0);
      if(budget<fixed)throw new Error('Word limit is below the locked section targets.');
      const editable=sections.filter(s=>!s.locked && !s.fluidHidden);
      const weight=editable.reduce((n,s)=>n+s.target,0),remaining=budget-fixed;
      if(sections.reduce((sum,s)=>sum+s.target,0)!==budget) {
        if(!editable.length&&remaining)throw new Error('Unlock a section before changing this word limit.');
        let sum=0;
        for(const [i,s] of editable.entries()){
          s.target=i===editable.length-1?remaining-sum:Math.floor(remaining*(weight?s.target/weight:1/editable.length));
          sum+=s.target;
        }
      }
      result.budget=budget;
      return {project:D.validate(result),links:nextLinks,format:nextFormat};
    }

    function write(next) {
      if(storage.getItem(STORAGE)!==saved)throw new Error('This manuscript changed in another tab. Reload it before editing.');
      const serialized=D.serialize(next);
      storage.setItem(STORAGE,serialized);saved=serialized;project=next;
    }
    function persist(draft, seed=false, paperLayout) {
      const next=projectDraft(draft,project,seed,paperLayout);
      write(next.project);linked=next.links;format=next.format;
    }
    function reset(draft) {
      const oldLinks=linked,oldFormat=format;
      linked=new Map();format=new Map();
      try {persist(draft,true);}catch(error){linked=oldLinks;format=oldFormat;throw error;}
      return load(project);
    }
    const initial=project ? load(project) : reset(initialStudyDraft);
    return {initial,isCurrent:()=>storage.getItem(STORAGE)===saved,get title(){return project.title;},get notices(){return notices.slice();},project:()=>clone(project),save:(draft,layout)=>persist(draft,false,layout),reset,
      replaceProject(raw){const validated=D.validate(raw);const oldLinks=linked,oldFormat=format;
        try{const draft=load(validated);write(validated);return draft;}
        catch(error){linked=oldLinks;format=oldFormat;throw error;}
      }};
  }

  root.WordShiftFluidDocument = {open};
  if(typeof module!=='undefined' && module.exports) module.exports = root.WordShiftFluidDocument;
})(typeof globalThis!=='undefined'?globalThis:window);
