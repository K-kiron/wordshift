import {openManuscript} from './manuscript';
import {allowedWordings, countWords, phraseRetained, preservation} from './model';

type Sentence = {id:string; text:string; needsShorter:boolean; needsLonger:boolean};

export async function prepareWordings(project, csrfToken:string, signal:AbortSignal) {
  const D = (window as any).WordShiftDocument;
  let serialized = D.serialize(project);
  const session = openManuscript({getItem:()=>serialized, setItem:(_,value)=>{serialized=value;}});
  const draft = session.initial;
  const batches:Sentence[][] = [];
  const existing = new Set(project.units.map(unit=>unit.fluid?.id ?? unit.id));
  let freeCards = 200 - project.units.length;
  let batchSize = 0, incomplete = false;
  for (const section of draft.sections) {
    if (section.locked) continue;
    for (const [index,id] of section.blockIds.entries()) {
      const block = draft.catalog[id], rules = preservation(block);
      if (rules.exact || rules.facts.length) continue;
      const text:string = section.authoredLayout.sentences[id], words = countWords(text);
      const options = allowedWordings(block,section.themeKey,index);
      const needsShorter = !options.some(option=>option.words<words);
      const needsLonger = !options.some(option=>option.words>words);
      if (!needsShorter && !needsLonger) continue;
      if (text.length>2000 || (!existing.has(id) && freeCards<=0)) {incomplete=true; continue;}
      let batch = batches.at(-1);
      if (!batch || batch.length>=16 || batchSize+text.length>8000) {
        if (batches.length===4) {incomplete=true; continue;}
        batch=[]; batches.push(batch); batchSize=0;
      }
      batch.push({id,text,needsShorter,needsLonger}); batchSize+=text.length;
      if (!existing.has(id)) freeCards--;
    }
  }

  const changed = new Set<string>();
  for (const sentences of batches) {
    signal.throwIfAborted();
    try {
      const response = await fetch('/api/preview-wordings',{method:'POST',signal,
        headers:{'Content-Type':'application/json','X-WordShift-Token':csrfToken},
        body:JSON.stringify({sentences:sentences.map(({id,text})=>({id,text}))})});
      if (!response.ok) {incomplete=true; break;}
      const {wordings} = await response.json();
      for (const {id,text,needsShorter,needsLonger} of sentences) {
        const row = wordings.find(r=>r.id===id);
        if (!row) {incomplete=true; continue;}
        const block = draft.catalog[id], rules = preservation(block), words = countWords(text);
        const eligible = (variant:string) => rules.phrases.every(phrase => phraseRetained(variant,phrase,rules));
        const shorter = row.shorter.filter(variant => eligible(variant) && countWords(variant)<words);
        const longer = row.longer.filter(variant => eligible(variant) && countWords(variant)>words);
        if ((needsShorter && !shorter.length) || (needsLonger && !longer.length)) incomplete=true;
        const alternatives = [...new Set([...(block.extraWordings||[]), ...shorter, ...longer])];
        if (alternatives.length>(block.extraWordings?.length||0)) {
          block.extraWordings=alternatives; changed.add(id);
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      incomplete=true; break;
    }
  }
  signal.throwIfAborted();
  let prepared = project;
  if (changed.size) {
    try {
      // The document bridge knows each occurrence's ID and offset, even for repeated sentences.
      // Copy only the wording metadata; a preparation pass is not a manuscript edit.
      session.save(draft);
      const materialized = session.project().units.filter(unit=>changed.has(unit.fluid?.id));
      const units = project.units.map(unit=>{
        const updated = materialized.find(row=>row.id===unit.id);
        if (!updated) return unit;
        return {...unit,fluid:{...(unit.fluid ?? updated.fluid),extraWordings:updated.fluid.extraWordings}};
      });
      units.push(...materialized.filter(unit=>!existing.has(unit.fluid.id)));
      prepared = D.validate({...project,units});
    } catch {incomplete=true;}
  }
  return {project:prepared,warning:incomplete ? 'Some sentences have fewer preview wordings. Their length estimates are still available.' : ''};
}
