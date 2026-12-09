import type {PaperBlock, PaperDraft} from './paper-input';
import {analyzeResponse, formProject, type FormPlan} from './form-response';
import type {openManuscript} from './manuscript';

type Mark = PaperBlock['marks'][number];
export type PaperStyle = {source:string; group:number; align:'left'|'center'; marks:Mark[]; section:string};
type Layout = Record<string, PaperStyle>;

function scratch(serialized:string|null = null) {
  return {getItem:() => serialized, setItem:(_key:string,value:string) => {serialized=value;}};
}

export async function paperProject(draft:PaperDraft, signal:AbortSignal, makeSession:typeof openManuscript,
  suggestTitles?:(plan:FormPlan)=>Promise<FormPlan>) {
  const D = (window as any).WordShiftDocument;
  let raw = '';
  const origins = draft.blocks.map((block,group) => {
    if (group) raw += '\n\n';
    if (block.kind === 'heading') raw += '## ';
    const start = raw.length;
    raw += block.text;
    return {block,group,start,end:raw.length};
  });
  const parsed = analyzeResponse(raw);
  let plan = parsed;
  let example;
  if (draft.studySample) {
    example = makeSession(scratch(),true).project();
    plan = {...parsed,sections:parsed.sections.map(s=>{
      const known=example.sections.find(e=>e.text===s.text);
      return known && s.needsTitle ? {...s,title:known.title,needsTitle:false} : s;
    })};
  }
  let warning='';
  if (plan.sections.some(s=>s.needsTitle)) {
    try {
      if (suggestTitles) plan=await suggestTitles(plan);
      if (plan.sections.some(s=>s.needsTitle)) warning='Imported with numbered paragraph labels.';
    } catch(e) {
      if (signal.aborted) throw e;
      warning='Section naming was unavailable. Untitled paragraphs use numbered labels.';
    }
  }
  signal.throwIfAborted();
  const project = formProject(plan,draft.limit,draft.title.trim() || 'Untitled manuscript');
  if (example) {
    // Reuse saved wording only for sentences the writer actually kept from the sample.
    let serial=Math.max(0,...project.units.map(u=>Number(u.id.slice(5))));
    for(const unit of example.units) {
      const source=unit.variants[3];
      const owner=project.sections.find(s=>s.text.includes(source));
      if (unit.sectionId && (!owner || owner.text.indexOf(source)!==owner.text.lastIndexOf(source))) continue;
      if (!unit.sectionId && owner) continue;
      project.units=project.units.filter(u=>u.sectionId!==owner?.id || u.variants[3]!==source);
      project.units.push({...unit,id:'unit-'+(++serial),sectionId:owner?.id??null});
    }
  }

  const session=makeSession(scratch(D.serialize(project)));
  const layout:Layout=Object.create(null);
  let cursor=0, originIndex=0;
  function capture(id:string, section:string, source:string, start:number) {
    if(start<0) throw Error('Could not locate the original paragraph. Your input is still on the page.');
    while(originIndex+1<origins.length && origins[originIndex].end<=start) originIndex++;
    const origin=origins[originIndex];
    if(!origin) return;
    const offset=start-origin.start;
    const marks=origin.block.marks
      .map(m=>({...m,start:Math.max(0,m.start-offset),end:Math.min(source.length,m.end-offset)}))
      .filter(m=>m.end>m.start);
    layout[id]={section,group:origin.group,source,align:origin.block.align,marks};
  }
  session.initial.sections.forEach((section,i) => {
    const input=parsed.sections[i];
    if(!input.needsTitle) {
      const at=raw.indexOf(input.title,cursor);
      capture('heading-'+section.id,section.id,input.title,at);
      cursor=at+input.title.length;
    }
    for(const id of section.blockIds) {
      const source=section.authoredLayout.sentences[id];
      const at=raw.indexOf(source,cursor);
      capture(id,section.id,source,at);
      cursor=at+source.length;
    }
  });
  project.paperLayout=layout;
  return {project:D.validate(project),warning};
}

export function paperParagraphs(ids:string[], layout:Layout) {
  const groups:{group:number|undefined;align:'left'|'center';ids:string[]}[]=[];
  for(const id of ids) {
    const style=layout[id];
    const last=groups.at(-1);
    if(last && last.group===style?.group && last.align===(style?.align||'left')) last.ids.push(id);
    else groups.push({group:style?.group,align:style?.align||'left',ids:[id]});
  }
  return groups;
}

export function currentMarks(style:PaperStyle|undefined, text:string):Mark[] {
  if(!style?.marks.length) return [];
  if(style.source===text) return style.marks;
  // Formatting follows retained words. Newly generated text has no source selection.
  let before=0, after=0;
  const marks:Mark[]=[];
  for(const part of (window as any).WordShiftDiff.diff(style.source,text)) {
    const size=part.text.length;
    if(part.type==='equal') {
      for(const m of style.marks) {
        const start=Math.max(before,m.start),end=Math.min(before+size,m.end);
        if(end>start) marks.push({...m,start:after+start-before,end:after+end-before});
      }
    }
    if(part.type!=='insert') before+=size;
    if(part.type!=='delete') after+=size;
  }
  return marks;
}
