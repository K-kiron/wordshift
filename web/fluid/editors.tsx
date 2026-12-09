import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { countWords, formatSentenceForContext, Fact, factOptions, PhraseEdge, Protection, preservation, phraseRetained, Wording, allowedWordings, computeSectionHydration, total, sentencePatch } from './model';

export function EditorDialog({title,children,onClose}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=ref.current;d.showModal();return ()=>d.close()},[]);
  return <dialog ref={ref} className="ws-dialog" aria-label={title} onCancel={e=>{e.preventDefault();onClose()}}
    onClick={e=>{if(e.target===ref.current){const r=ref.current.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose()}}}>
    <div className="dialog-head"><h2>{title}</h2><button type="button" onClick={onClose} aria-label="Close dialog">×</button></div>{children}
  </dialog>;
}
// One explicit edit keeps neighbouring sentences unchanged. Resizing can choose a different allocation later.
export function WordingEditor({block,owner,base,onClose,onSave}){
  const position=owner.blockIds.indexOf(block.id);
  const pool=allowedWordings(block,owner.themeKey,position);
  const hyd=computeSectionHydration(owner,base.catalog);
  const current=hyd.sentencesById[block.id], longest=pool[pool.length-1];
  const p=preservation(block),facts=factOptions(block);
  const [mode,setMode]=useState('extend');
  const [value,setValue]=useState(longest.text);
  const [verified,setVerified]=useState<string[]>([]);
  const text=value.trim(),n=countWords(text);
  const missingPhrase=p.phrases.find(phrase=>!phraseRetained(text,phrase,p));
  const issue=p.exact?'This sentence is locked verbatim. Unlock it in Keep during rewriting to add another wording.':
    !n?'Enter your wording.':mode==='alternative'&&pool.some(v=>v.text===text)?'Change the wording before applying.':
    mode==='extend'&&n<=longest.words?'Add detail beyond the longest available wording ('+longest.words+' words).':
    missingPhrase?'Restore this exact phrase · '+missingPhrase:
    p.facts.some(id=>!verified.includes(id))?'Confirm each protected fact in your new wording.':'';
  const updated={...block,extraWordings:[...(block.extraWordings||[]),text],extraFacts:{...block.extraFacts,[text]:verified}};
  const projected=total(base)-countWords(current)+n;
  return <EditorDialog title={mode==='extend'?'Add a longer wording':'Write an alternative'} onClose={onClose}>
    <p><b>{block.label}</b> · {owner.title}</p>
    <p>The slider uses the wordings currently available. Add a supported detail to extend its range. Only this sentence changes on Apply.</p>
    <div className="wording-modes" role="group" aria-label="Wording purpose">{[['extend','Extend range'],['alternative','Rephrase or shorten']].map(([m,label])=><button type="button" key={m} aria-pressed={m===mode} onClick={()=>{if(m!==mode){setMode(m);if(value===longest.text||value===current)setValue(m==='extend'?longest.text:current);setVerified([])}}}>{label}</button>)}</div>
    <label htmlFor="longer-words" className="edit-label">{mode==='extend'?'Your longer wording':'Your alternative wording'}</label>
    <textarea id="longer-words" autoFocus value={value} onChange={e=>{setValue(e.target.value);setVerified([])}}/>
    {facts.length>0&&<details open={p.facts.length>0||undefined}><summary style={{cursor:'pointer',marginTop:8}}>Confirm facts in this version{p.facts.length?' · '+p.facts.length+' required':''}</summary>
      {facts.map(f=><label key={f.id} style={{display:'block'}}><input type="checkbox" checked={verified.includes(f.id)} onChange={()=>setVerified(v=>v.includes(f.id)?v.filter(x=>x!==f.id):[...v,f.id])}/> {f.label}{p.facts.includes(f.id)?' · protected':''}</label>)}
    </details>}
    <p className="previewbox" aria-live="polite">{n} words in this wording · Draft {total(base)} → {projected} / {base.wordLimit} words</p>
    <p>{issue||'You can shorten back to earlier eligible versions. Undo removes the new wording.'}</p>
    <div className="dialog-actions"><button onClick={onClose}>Cancel</button>
      <button className="primary" disabled={!!issue} onClick={()=>{if(!issue && allowedWordings(updated,owner.themeKey,position).some(w=>w.text===text))onSave(sentencePatch(base,owner,block.id,updated,text))}}>{mode==='extend'?'Apply longer wording':'Apply alternative'}</button></div>
  </EditorDialog>;
}
type LimitPress = {
  pointerId: number, x: number, y: number, startValue: number, current: number,
  width: number, left: number, domain: number, active: boolean, offset: number,
  timer: number, frame: number, lastFrame: number, cursorX: number,
};
export function BudgetFlag({value, domain, track, onPreview, onCommit, onEdit, disabled}) {
  const press = useRef<LimitPress|null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [phase, setPhase] = useState<'idle'|'holding'|'dragging'>('idle');
  function finish(commit: boolean) {
    const g = press.current;
    if (!g) return;
    press.current = null;
    clearTimeout(g.timer); cancelAnimationFrame(g.frame);
    if (button.current?.hasPointerCapture(g.pointerId)) button.current.releasePointerCapture(g.pointerId);
    setPhase('idle'); onPreview(null);
    if (commit && g.active) onCommit(g.current);
  }
  useEffect(()=>{
    const cancel = () => finish(false);
    const escape = e => {if (press.current && e.key === 'Escape') {e.preventDefault(); e.stopImmediatePropagation(); cancel();}};
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); const g=press.current;if(g){clearTimeout(g.timer);cancelAnimationFrame(g.frame)}};
  },[]);
  function preview(g: LimitPress) {
    const fraction=Math.max(0,Math.min(1,(g.cursorX - g.left - g.offset)/g.width));
    g.current=Math.max(0,Math.min(20000,Math.round(fraction*g.domain)));
    onPreview({value:g.current,domain:g.domain});
  }
  function extendAtEdge(g: LimitPress, time: number) {
    if (press.current!==g || !g.active) return;
    const pointerFraction=(g.cursorX-g.left-g.offset)/g.width;
    if (pointerFraction>.97) {
      const elapsed=Math.min(60,time-g.lastFrame);
      const speed=Math.min(1,(pointerFraction-.97)/.03);
      g.domain=Math.min(24000,g.domain*Math.exp(.75*speed*elapsed/1000));
      preview(g);
    }
    g.lastFrame=time;
    g.frame=requestAnimationFrame(t=>extendAtEdge(g,t));
  }
  function begin(e: React.PointerEvent<HTMLButtonElement>){
    if (disabled || !e.isPrimary || e.button!==0 || press.current || !track.current) return;
    const rect=track.current.getBoundingClientRect();
    if (!rect.width) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const g: LimitPress = {pointerId:e.pointerId,x:e.clientX,y:e.clientY,startValue:value,current:value,
      width:rect.width,left:rect.left,domain,active:false,offset:e.clientX-rect.left-(value/domain)*rect.width,
      timer:0,frame:0,lastFrame:0,cursorX:e.clientX};
    press.current=g;setPhase('holding');
    g.timer=window.setTimeout(()=>{
      if (press.current!==g) return;
      g.active=true;g.lastFrame=performance.now();setPhase('dragging');
      onPreview({value,domain});
      g.frame=requestAnimationFrame(t=>extendAtEdge(g,t));
    },450);
  }
  return <button ref={button} data-budget-handle="" data-phase={phase} disabled={disabled} type="button"
    className="limit-flag" aria-label="Adjust ruler word limit"
    title="Click to type a limit. Hold to drag the line. Arrow keys change by one word, Shift by ten."
    onPointerDown={begin}
    onPointerMove={e=>{
      const g=press.current;if(!g || g.pointerId!==e.pointerId)return;
      if(!g.active){if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>7)finish(false);return;}
      g.cursorX=e.clientX;preview(g);
    }}
    onPointerUp={e=>{
      const g=press.current;if(!g || g.pointerId!==e.pointerId)return;
      if(g.active){g.cursorX=e.clientX;preview(g);finish(true);}
      else {finish(false);onEdit();}
    }}
    onPointerCancel={()=>finish(false)} onLostPointerCapture={()=>finish(false)}
    onContextMenu={e=>e.preventDefault()} onClick={e=>{if(e.detail===0 && !press.current)onEdit()}}
    onKeyDown={e=>{if(!press.current && (e.key==='ArrowRight'||e.key==='ArrowLeft')){
      e.preventDefault();onCommit(Math.max(0,Math.min(20000,value+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?10:1))));
    }}}>
      <span>{value.toLocaleString('en-US')} WORDS LIMIT</span>
      <span className="limit-glyph" aria-hidden="true">{phase==='idle'?'✎':phase==='dragging'?'↔':''}
        {phase==='holding'&&<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" pathLength="100"/></svg>}
      </span>
  </button>;
}
export function BudgetEditor({initial,actual,onSave,onClose}){
  const [raw,setRaw]=useState(String(initial));
  const value=Number(raw),valid=/^\d+$/.test(raw)&&Number.isSafeInteger(value)&&value>=0&&value<=20000;
  return <EditorDialog title="Edit word limit" onClose={onClose}>
    <form onSubmit={e=>{e.preventDefault();if(valid)onSave(value)}}>
      <label className="edit-label" htmlFor="budget-edit">Document word limit</label>
      <input autoFocus onFocus={e=>e.target.select()} className="numberbox" id="budget-edit" inputMode="numeric" value={raw} onChange={e=>setRaw(e.target.value)}/>
      <p className="previewbox" aria-live="polite">{!valid?'Enter a whole number from 0 to 20,000.':actual+' words in the draft · '+(value>=actual?(value-actual)+' words available':(actual-value)+' words over this limit')}</p>
      <p>Only the budget marker moves. Your sentences stay as written.</p>
      <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!valid}>Apply limit</button></div>
    </form>
  </EditorDialog>;
}

export function PreservationEditor({block,themeKey,position,sentence,onSave}) {
  const [phrase,setPhrase]=useState('');
  const [idea,setIdea]=useState('');
  const [error,setError]=useState('');
  const p=preservation(block);
  const pool=allowedWordings(block,themeKey,position);
  const item=pool.find(option=>option.text===sentence)||pool[0];
  function save(next,changes={}){
    const nextBlock={...block,...changes,protection:{...next,reference:item.text,referenceFacts:item.facts}};
    if(!allowedWordings(nextBlock,themeKey,position).length){setError('These requirements have no shared wording. Keep the current sentence or remove one requirement.');return;}
    setError('');
    onSave(nextBlock);
  }
  function toggleFact(id){
    save({...p,facts:p.facts.includes(id)?p.facts.filter(x=>x!==id):[...p.facts,id]});
  }
  function addPhrase(){
    const value=phrase.trim();
    if(!value || !item.text.includes(value)){
      setError('Copy a phrase exactly from the displayed sentence, including capitalization.');return;
    }
    save({...p,phrases:[...new Set([...p.phrases,value])],phraseCounts:{...p.phraseCounts,[value]:item.text.split(value).length-1}});
    setPhrase('');
  }
  function addFact(){
    const label=idea.trim();
    if(!label)return;
    if(factOptions(block).some(f=>f.label.toLowerCase()===label.toLowerCase())){
      setError('This fact is already listed.');return;
    }
    const id='user-'+(block.authorFacts?.length||0);
    const tiers=block.tiers.flatMap((_,t)=>formatSentenceForContext(block,themeKey,t,position)===item.text?[t]:[]);
    const entry={id,label,tiers,authoredText:item.text};
    const next={...block,authorFacts:[...(block.authorFacts||[]),entry],
      protection:{...p,facts:[...p.facts,id],reference:item.text,referenceFacts:[...item.facts,id]}};
    onSave(next);setIdea('');setError('');
  }
  const fromSelection=e=>{
    const selection=window.getSelection(),node=e.currentTarget;
    if(selection&&!selection.isCollapsed&&node.contains(selection.anchorNode)&&node.contains(selection.focusNode)){
      const words=selection.toString().trim();if(words && item.text.includes(words)){setPhrase(words);setError('');}
    }
  };
  return <fieldset className="protection-editor"><legend>Keep during rewriting</legend>
    <p className="selected-wording" onMouseUp={fromSelection} onKeyUp={fromSelection}>{item.text}</p>
    <small>Select words above or paste them below to mark an exact phrase.</small>
    <div className="protection-summary">{p.exact?'Whole sentence locked':p.facts.length+p.phrases.length+' active protections'}</div>
    <div className="protection-row"><b>Meaning</b><div>
      {factOptions(block).map(f=><label key={f.id} title={item.facts.includes(f.id)?'Keep this fact when wording changes':'Choose a version that includes this fact first'}>
        <input type="checkbox" checked={p.facts.includes(f.id)} disabled={!item.facts.includes(f.id)} onChange={()=>toggleFact(f.id)}/>{f.label}
      </label>)}
      <details><summary>Mark a fact of my own</summary>
        <p>Describe the fact the model should preserve when rewriting this sentence.</p>
        <input aria-label="Fact in this sentence" value={idea} maxLength={160} onChange={e=>setIdea(e.target.value)} placeholder="e.g. The evaluation was retrospective"/>
        <button type="button" disabled={!idea.trim()} onClick={addFact}>Keep fact</button>
      </details>
    </div></div>
    <div className="protection-row"><b>Exact wording</b><div>
      <label><input type="checkbox" checked={!!p.exact} onChange={()=>save({...p,exact:p.exact?'':item.text})}/>Keep the whole sentence verbatim</label>
      {!p.exact&&<div className="phrase-entry"><input aria-label="Exact phrase" placeholder="Paste a phrase from this sentence" value={phrase} onChange={e=>setPhrase(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addPhrase()}}}/>
        <button type="button" disabled={!phrase.trim()} onClick={addPhrase}>Keep phrase</button></div>}
      {p.phrases.map(q=><button key={q} className="protected-phrase" type="button" aria-label={'Remove protected phrase '+q} onClick={()=>save(removePhraseRule(p,q))}>“{q}” ×</button>)}
    </div></div>
    {error&&<p role="alert" className="text-rose-700">{error}</p>}
  </fieldset>
}

export function HighlightedWording({text, phrases}:{text:string, phrases:string[]}) {
  const boundaries = new Set([0, text.length]);
  const spans:{start:number, end:number, phrase:string}[] = [];
  for (const phrase of phrases.filter(Boolean)) {
    for (let start=text.indexOf(phrase); start>=0; start=text.indexOf(phrase,start+1)) {
      const end=start+phrase.length;
      boundaries.add(start); boundaries.add(end);
      spans.push({start,end,phrase});
    }
  }
  if (!spans.length) return <>{text}</>;
  const cuts=[...boundaries].sort((a,b)=>a-b);
  return <>{cuts.slice(1).map((end,i)=>{
    const start=cuts[i], segment=text.slice(start,end);
    const matches=spans.filter(span=>span.start<=start && span.end>=end);
    return matches.length ? <mark key={start} data-exact-phrase={matches[0].phrase} title={matches.map(span=>'Exact words · '+span.phrase).join(' / ')}>{segment}</mark> : segment;
  })}</>;
}

export function SentenceProtections({block,onRelease}) {
  const [open,setOpen]=useState(false);
  const group=useRef<HTMLSpanElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const panelId=React.useId();
  const p=preservation(block);
  const rules=[
    ...p.facts.map(id=>({key:'fact-'+id,label:factOptions(block).find(f=>f.id===id)?.label||id, kind:'Meaning',remove:()=>({...p,facts:p.facts.filter(other=>other!==id)})})),
    ...p.phrases.map(phrase=>({key:'phrase-'+phrase,label:phrase,kind:'Exact words',remove:()=>removePhraseRule(p,phrase)})),
    ...(p.exact?[{key:'verbatim',label:'Entire sentence',kind:'Verbatim',remove:()=>({...p,exact:''})}]:[])
  ];
  const summary=[p.facts.length ? 'Meaning' : '',p.phrases.length ? 'Exact words' : '',p.exact ? 'Verbatim' : ''].filter(Boolean).join(' · ');
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{if(!group.current?.contains(event.target as Node))setOpen(false)};
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[open]);
  if(!rules.length)return null;
  return <span ref={group} className="rule-group" onKeyDown={e=>{
    if(e.key==='Escape' && open){e.stopPropagation();setOpen(false);trigger.current?.focus({preventScroll:true})}
  }} onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node))setOpen(false)}}>
    <button type="button" ref={trigger} data-protections-for={block.id} aria-label={'Manage sentence protections · '+summary+' · '+block.label} aria-expanded={open} aria-controls={open?panelId:undefined}
      title={rules.map(rule=>rule.kind+' · '+rule.label).join('\n')+'\nClick to manage protections'} onClick={()=>setOpen(!open)}>{summary}</button>
    {open&&<span id={panelId} className="rule-list" role="group" aria-label="Active sentence protections">
      {rules.map(rule=><span className="rule-row" key={rule.key}>
        <span><strong>{rule.kind}</strong> {rule.label}</span>
        <button type="button" data-release-rule={rule.key} aria-label={'Remove '+rule.kind+' protection · '+rule.label} onClick={()=>{
          setOpen(false);onRelease(rule.remove());
          requestAnimationFrame(()=>document.querySelector<HTMLElement>('[data-sentence="'+CSS.escape(block.id)+'"]')?.focus({preventScroll:true}));
        }}>Remove</button>
      </span>)}
    </span>}
  </span>;
}

type PassagePart = {id:string,words:string,sentence:string};
type PassagePick = {id:string, words:string, parts:PassagePart[], crossed:boolean, rect:DOMRect, range:Range, version:number};
function passageSelection(): Omit<PassagePick,'version'> | null {
  const selection=window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range=selection.getRangeAt(0);
  const sentenceOf=(node:Node)=>(node.nodeType===Node.ELEMENT_NODE ? node as Element : node.parentElement)?.closest('[data-sentence]');
  if(!sentenceOf(range.startContainer)||!sentenceOf(range.endContainer))return null;
  const parts:PassagePart[]=[];
  for(const node of document.querySelectorAll<HTMLElement>('[data-sentence]')){
    if(!range.intersectsNode(node))continue;
    const selected=document.createRange();selected.selectNodeContents(node);
    if(range.compareBoundaryPoints(Range.START_TO_START,selected)>0)selected.setStart(range.startContainer,range.startOffset);
    if(range.compareBoundaryPoints(Range.END_TO_END,selected)<0)selected.setEnd(range.endContainer,range.endOffset);
    const words=selected.toString().trim();
    if(words)parts.push({id:node.dataset.sentence,words,sentence:node.textContent});
  }
  if(!parts.length)return null;
  return {id:parts[0].id,words:parts.map(p=>p.words).join(' '),parts,crossed:parts.length>1,
    rect:range.getClientRects()[0]||range.getBoundingClientRect(),range:range.cloneRange()};
}
function removePhraseRule(p:Protection,words:string):Protection {
  const counts={...p.phraseCounts},edges={...p.phraseEdges};
  delete counts[words];delete edges[words];
  return {...p,phrases:p.phrases.filter(q=>q!==words),phraseCounts:counts,phraseEdges:edges};
}
export function ManuscriptSelection({base,onSave,onResize}){
  const [pick,setPick]=useState<PassagePick|null>(null);
  const [meaning,setMeaning]=useState(false);
  const [claim,setClaim]=useState('');
  const [notice,setNotice]=useState('');
  const panel=useRef<HTMLDivElement>(null);
  const pendingFocus=useRef(false);
  const nextVersion=useRef(0);
  const close=()=>{setPick(null);pendingFocus.current=false;};
  useEffect(()=>{
    function capture(event){
      if(panel.current?.contains(event.target) || event.target.closest?.('input,textarea,select,button,.rule-group,[contenteditable=true]')) return;
      if(event.type==='keyup' && !(event.key==='F10' || (event.shiftKey && /Arrow|Home|End/.test(event.key)))) return;
      const passage=passageSelection();
      if(!passage){close();return;}
      setPick({...passage,version:++nextVersion.current});setMeaning(false);setClaim('');setNotice('');
    }
    const outside=e=>{if(!panel.current?.contains(e.target)) close();};
    function key(e){
      if(e.key==='Escape' && panel.current){
        e.preventDefault(); e.stopPropagation(); const pickId=panel.current.dataset.origin;
        close(); window.getSelection()?.removeAllRanges();
        document.querySelector<HTMLElement>('[data-sentence="'+pickId+'"]')?.focus({preventScroll:true});
      }
      if(e.key==='F10' && e.shiftKey && (e.target.closest?.('[data-sentence]') || passageSelection())){
        e.preventDefault();
        if(!passageSelection()){
          const range=document.createRange();range.selectNodeContents(e.target.closest('[data-sentence]'));
          const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
        }
        pendingFocus.current=true;capture(e);
      }
    }
    const refresh=()=>setPick(p=>{
      if(!p || !p.range.startContainer.isConnected)return null;
      const rect=p.range.getClientRects()[0]||p.rect;
      return rect.bottom<0||rect.top>window.innerHeight ? null:{...p,rect};
    });
    document.addEventListener('pointerdown',outside);
    document.addEventListener('pointerup',capture);
    document.addEventListener('keyup',capture);
    document.addEventListener('keydown',key);
    window.addEventListener('resize',refresh);
    window.addEventListener('scroll',refresh,true);
    return ()=>{
      document.removeEventListener('pointerdown',outside);document.removeEventListener('pointerup',capture);
      document.removeEventListener('keyup',capture);document.removeEventListener('keydown',key);
      window.removeEventListener('scroll',refresh,true);window.removeEventListener('resize',refresh);
    };
  },[]);
  React.useLayoutEffect(()=>{
    if(!pick||!panel.current)return;
    const el=panel.current;
    const place=()=>{
      const gap=8,below=pick.rect.bottom+gap;
      el.style.left=Math.max(gap,Math.min(pick.rect.left,window.innerWidth-el.offsetWidth-gap))+'px';
      const top=pick.rect.top-el.offsetHeight-gap;
      el.style.top=Math.max(gap,Math.min(top>=gap ? top : below,window.innerHeight-el.offsetHeight-gap))+'px';
    };
    place();const observer=new ResizeObserver(place);observer.observe(el);
    if(pendingFocus.current){pendingFocus.current=false;el.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});}
    return ()=>observer.disconnect();
  },[pick,meaning]);
  if(!pick)return null;
  const block=base.catalog[pick.id], section=base.sections.find(s=>s.blockIds.includes(pick.id));
  if(!block||!section||section.locked)return null;
  const position=section.blockIds.indexOf(block.id);
  const currentText=computeSectionHydration(section,base.catalog).sentencesById[block.id];
  if(currentText!==pick.parts[0].sentence)return null;
  const item=allowedWordings(block,section.themeKey,position).find(w=>w.text===currentText);
  if(!item)return null;
  const prefs=preservation(block);
  const available=factOptions(block).filter(f=>item.facts.includes(f.id));
  const words=pick.words.toLowerCase().match(/[\p{L}\d%.]+/gu)||[];
  const relevant=(f:Fact)=>words.some(token=>(token.length>=3||/\d/.test(token)) && !['the','with','from','across','which','using','this','that','were','their','over','into','three','more','and','for'].includes(token) && f.label.toLowerCase().includes(token));
  const meaningChoices=[...available].sort((a,b)=>Number(relevant(b))-Number(relevant(a)));
  function save(next, message, additions={}){
    const updated={...block,...additions,protection:{...next,reference:item.text,referenceFacts:[...new Set([...item.facts,...next.facts])]}};
    onSave(sentencePatch(base,section,block.id,updated,item.text));
    setNotice(message);setMeaning(false);setClaim('');onResize(block.id);
  }
  function keepFact(id){
    if(prefs.facts.includes(id))return;
    save({...prefs,facts:[...prefs.facts,id]},'Meaning protected.');
  }
  function customFact(value:string){
    const label=value.trim();if(!label)return;
    const known=available.find(f=>f.label.toLowerCase()===label.toLowerCase());
    if(known){keepFact(known.id);return;}
    const id='selection-fact-'+(block.authorFacts?.length||0);
    const tiers=block.tiers.flatMap((_,t)=>formatSentenceForContext(block,section.themeKey,t,position)===item.text?[t]:[]);
    const entry={id,label,tiers,authoredText:item.text};
    save({...prefs,facts:[...prefs.facts,id]},'Meaning protected in this wording.',{authorFacts:[...(block.authorFacts||[]),entry]});
  }
  function protectPassage(mode:'meaning'|'phrase'|'whole'){
    let draft=base;
    for(const [i,part] of pick.parts.entries()){
      const owner=draft.sections.find(sec=>sec.blockIds.includes(part.id));
      if(!owner || owner.locked)return close();
      const b=draft.catalog[part.id],position=owner.blockIds.indexOf(part.id);
      const original=computeSectionHydration(owner,draft.catalog).sentencesById[part.id];
      if(original!==part.sentence)return close();
      const option=allowedWordings(b,owner.themeKey,position).find(c=>c.text===original);
      if(!option)return close();
      let p=preservation(b),authorFacts=b.authorFacts||[];
      if(mode==='whole')p={...p,exact:original};
      if(mode==='phrase'){
        const edge:PhraseEdge=original===part.words?'whole':i===0?'end':'start';
        p={...p,phrases:[...new Set([...p.phrases,part.words])],
          phraseCounts:{...p.phraseCounts,[part.words]:original.split(part.words).length-1},
          phraseEdges:{...p.phraseEdges,[part.words]:edge}};
      }
      if(mode==='meaning'){
        const known=factOptions(b).find(f=>f.label===part.words&&option.facts.includes(f.id));
        const factId=known?.id||'selection-fact-'+authorFacts.length;
        if(!known)authorFacts=[...authorFacts,{id:factId,label:part.words,tiers:[],authoredText:original}];
        p={...p,facts:[...new Set([...p.facts,factId])]};
      }
      const next={...b,authorFacts,protection:{...p,reference:original,referenceFacts:[...new Set([...option.facts,...p.facts])]}};
      draft=sentencePatch(draft,owner,part.id,next,original);
    }
    close();window.getSelection()?.removeAllRanges();onSave(draft);onResize(pick.id);
  }
  return <div ref={panel} data-selection-tools="" data-origin={pick.id} className="selection-tools" role="dialog" aria-label="Selected text actions">
    <div className="pick-heading"><span title={pick.words}>{pick.crossed?pick.parts.length+' sentences selected':'“'+pick.words+'”'}</span><button type="button" aria-label="Close selected text actions" onClick={close}>×</button></div>
    {pick.crossed ? <div><p>Protect the selected passage across {pick.parts.length} sentences.</p>
        <div className="pick-actions"><button onClick={()=>protectPassage('meaning')}>Keep meaning</button>
        <button onClick={()=>protectPassage('phrase')}>Keep exact words</button>
        <button onClick={()=>protectPassage('whole')}>Lock selected sentences</button></div></div> :
      <><div className="pick-actions">
        <button onClick={()=>protectPassage('meaning')}>Keep meaning</button>
        <button aria-pressed={prefs.phrases.includes(pick.words)} onClick={()=>{
          if(prefs.phrases.includes(pick.words)){
            save(removePhraseRule(prefs,pick.words),'Exact words released.');
          }else save({...prefs,phrases:[...prefs.phrases,pick.words],phraseCounts:{...prefs.phraseCounts,[pick.words]:item.text.split(pick.words).length-1}},'Exact words protected.');
        }}>{prefs.phrases.includes(pick.words)?'Release exact words':'Keep exact words'}</button>
        <button aria-pressed={!!prefs.exact} onClick={()=>save({...prefs,exact:prefs.exact?'':item.text},prefs.exact?'Sentence unlocked.':'Whole sentence locked.')}>{prefs.exact?'Unlock sentence':'Lock sentence'}</button>
        <button onClick={()=>{close();onResize(pick.id)}}>Resize sentence</button>
      </div>
      <button className="specific-meaning" type="button" aria-expanded={meaning} onClick={()=>setMeaning(!meaning)}>Specify a different meaning…</button>
      {meaning&&<div className="pick-meaning">
        <b>What should survive rewriting?</b>
        {meaningChoices.map(f=><button aria-pressed={prefs.facts.includes(f.id)} key={f.id} onClick={()=>prefs.facts.includes(f.id)?save({...prefs,facts:prefs.facts.filter(id=>id!==f.id)},'Meaning released.'):keepFact(f.id)}>{prefs.facts.includes(f.id)?'✓ ':''}{f.label}</button>)}
        <form onSubmit={e=>{e.preventDefault();customFact(claim)}}>
          <label>Your meaning<input value={claim} maxLength={180} onChange={e=>setClaim(e.target.value)} placeholder="State the fact in your own words"/></label>
          <button disabled={!claim.trim()}>Keep this fact</button>
        </form>
      </div>}
      {notice&&<p role="status">{notice} <kbd>Ctrl Z</kbd> to undo.</p>}</>}
  </div>;
}
