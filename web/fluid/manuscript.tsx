import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  GripVertical,
  ArrowUp,
  Check,
  ChevronUp,
  ChevronDown,
  RotateCcw,
  Sparkles,
  Layers
} from 'lucide-react';
import { DEFAULT_WORD_LIMIT, SCALE_MAX_BASE, SECTION_THEMES, ContentBlock, createInitialCatalog, createInitialSections, INITIAL_SHELF_IDS, buildCustomBlock, countWords, studySources, factOptions, allowedWordings, preservation, hasRequirements, phraseRetained, Wording, shelfOrigin, shelfWording, computeSectionHydration, pickNextSectionSpec, cues, total, soft, deltaLabel, omitted, restorableIdeas, squeeze, densityLabel, dropPlan, sentencePatch, lengthChoices, liveSentenceBounds, liveSectionBounds, nearestWording } from './model';
import { WordingEditor, BudgetFlag, BudgetEditor, PreservationEditor, HighlightedWording, SentenceProtections, ManuscriptSelection } from './editors';

import { DocumentTools } from './document-tools';
import { ReviewChanges } from './review-tools';
import { SentenceWordings } from './sentence-length';

export function openManuscript() {
  const catalog=createInitialCatalog();
  for(const b of Object.values(catalog)){b.originSectionKey=b.lastSectionKey;b.nativeChecked=true}
  const draft={catalog,sections:createInitialSections(),shelfIds:[...INITIAL_SHELF_IDS],wordLimit:DEFAULT_WORD_LIMIT};
  return (window as any).WordShiftFluidDocument.open(localStorage,draft,computeSectionHydration,factOptions);
}

export default function App({session}) {
  const [wordLimit,setWordLimit]=useState<number>(session.initial.wordLimit);
  const [storageError,setStorageError]=useState('');
  useEffect(()=>{
    const resume=(e:PageTransitionEvent)=>{if(e.persisted&&!session.isCurrent())window.location.reload()};
    window.addEventListener('pageshow',resume);return ()=>window.removeEventListener('pageshow',resume);
  },[session]);
  const [budgetOpen,setBudgetOpen]=useState(false);
  const [tool,setTool]=useState<'import'|'export'|'connection'|'review'|null>(null);

  const documentMenu=useRef<HTMLDetailsElement>(null);
  function openTool(next:NonNullable<typeof tool>){
    if(documentMenu.current)documentMenu.current.open=false;
    setInspect(null);setTool(next);
  }
  const [limitPreview,setLimitPreview]=useState<{value:number,domain:number}|null>(null);
  const visibleLimit=limitPreview?.value??wordLimit;
  const [expandBlock,setExpandBlock]=useState(null);
  const [overPull,setOverPull]=useState(false);
  // Core manuscript state
  const [catalog,setCatalog]=useState<Record<string,ContentBlock>>(session.initial.catalog);
  const [sections,setSections]=useState<any[]>(session.initial.sections);
  const [shelfIds,setShelfIds]=useState<string[]>(session.initial.shelfIds);

  // Ghost input state on the Top Shelf (Enter key drops new pebble onto desk)
  const [ghostInput, setGhostInput] = useState('');
  const customCounterRef=useRef(1+Math.max(0,...Object.keys(session.initial.catalog).map(id=>Number(/^custom-(\d+)$/.exec(id)?.[1])||0)));
  const [nextSection]=useState(()=>(window as any).WordShiftDocument.nextSectionNumber(session.project()));
  const secIdCounterRef=useRef(nextSection);

  // Micro-coach banner state (tracks completed spatial gestures!)
  const [coachCollapsed, setCoachCollapsed] = useState(false);
  const [completedGestures, setCompletedGestures] = useState({
    squeeze: false,
    displaceOrTail: false,
    hoverGhost: false
  });

  // Bidirectional Hover Brushing state
  const [hoveredBlockId, setHoveredBlockId] = useState(null);

  // Live tactile status whisper (replaces noisy modal alerts)
  const [physicsWhisper, setPhysicsWhisper] = useState(null);
  const whisperTimerRef = useRef(null);

  // Animated flying pebbles when blocks POP UPWARD out of a bar onto the Shelf!
  const [flyingPebbles, setFlyingPebbles] = useState([]);
  const flyCounterRef = useRef(1);

  // Elastic tension state when user squeezes against Solid Core floor
  const [tensionSectionId, setTensionSectionId] = useState(null);

  // Recently solidified flash feedback
  const [justSolidifiedId, setJustSolidifiedId] = useState(null);

  // Unified 60fps Pointer Drag state:
  // - dividerDrag: { secId, startX, startBudget, trackPxWidth, scaleWords }
  // - blockDrag: { blockId, originZone: 'shelf'|'bar'|'manuscript', fromSectionId, startX, startY, curX, curY, active, hoverTarget }
  const [dividerDrag, setDividerDrag] = useState(null);
  const [blockDrag, setBlockDrag] = useState(null);

  // DOM Refs for exact hit-testing and trajectory animations
  const barTrackRef = useRef(null);
  const detailRefs = useRef<Record<string,HTMLDivElement|null>>({});
  const [axisWidth,setAxisWidth]=useState(1000);
  useEffect(()=>{
    const el=barTrackRef.current;
    if(!el) return;
    const observer=new ResizeObserver(entries=>setAxisWidth(entries[0].contentRect.width));
    observer.observe(el);return ()=>observer.disconnect();
  },[]);
  const shelfZoneRef = useRef(null);
  const dropTailRef = useRef(null);
  const gapRefs = useRef<Record<string,HTMLSpanElement|null>>({});
  const [orderOpen,setOrderOpen]=useState(false);
  const sectionDomRefs = useRef({});
  const blockDomRefs = useRef({});
  const shelfSlotLandingRef = useRef(null);


  // Sync latest state into a ref so 60fps window pointer listeners never read stale closures
  const latestStateRef = useRef({ catalog, sections, shelfIds,wordLimit });
  latestStateRef.current = { catalog, sections, shelfIds,wordLimit };

  const showWhisper = useCallback((text, tone = 'slate') => {
    if (whisperTimerRef.current) clearTimeout(whisperTimerRef.current);
    setPhysicsWhisper({ text, tone });
    whisperTimerRef.current = setTimeout(() => {
      setPhysicsWhisper(null);
    }, 3400);
  }, []);

  const [sectionPreview,setSectionPreview]=useState<ReturnType<typeof squeeze>|null>(null);
  const [history,setHistory]=useState([]);
  const [inspect,setInspect]=useState(null);
  const [guideSec,setGuideSec]=useState(null);
  const activeBase=useRef(null);
  const pendingLuna=useRef<AbortController|null>(null);
  const [livePreview,setLivePreview]=useState<{id:string,targetWords:number,scope:'sentence'|'section',wording?:string}|null>(null);
  const [lunaStatus,setLunaStatus]=useState<{state:'idle'|'working'|'done'|'error',message:string}>({state:'idle',message:''});
  type RewriteLine={id:string,label:string,before:string,after:string,meanings:string[],phrases:string[],locked:boolean,restored:boolean};
  const [lastRewrite,setLastRewrite]=useState<RewriteLine[]>([]);
  const service=useRef({token:'',model:''});
  const [connection,setConnection]=useState('Checking model…');
  const updateConnection=useCallback((settings,token:string)=>{
    service.current={token,model:settings.configured?settings.model:''};
    setConnection(settings.configured?settings.model+' · ready':'Connect a model');
  },[]);
  useEffect(()=>{
    const probe=new AbortController();
    fetch('/api/session',{signal:probe.signal}).then(async res=>{
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!probe.signal.aborted){
        updateConnection(data.connection,data.csrfToken);
      }
    }).catch(()=>{if(!probe.signal.aborted)setConnection('Model connection unavailable')});
    return ()=>{probe.abort();pendingLuna.current?.abort()};
  },[]);
  const cancelLuna=useCallback(()=>{
    const current=pendingLuna.current;
    if(!current)return false;
    pendingLuna.current=null;current.abort();setSectionPreview(null);
    setLunaStatus({state:'idle',message:'Rewrite cancelled.'});
    return true;
  },[]);
  const previousEdit=useRef(null);
  const displayDraft=useCallback(next=>{
    setSections(next.sections);setShelfIds(next.shelfIds);setCatalog(next.catalog);setWordLimit(next.wordLimit);
    latestStateRef.current=next;
  },[]);
  const project=useMemo(()=>session.project(),[session,sections,shelfIds,catalog,wordLimit]);
  const pendingChanges=useMemo(()=>project.draft?(window as any).WordShiftDocument.pending(project):[],[project]);
  function replaceProject(next){
    const draft=session.replaceProject(next);
    recordReplacement(draft,project);
  }
  function recordReplacement(draft,previous){
    const before={draft:latestStateRef.current,project:previous};
    cancelLuna();setSectionPreview(null);setLivePreview(null);setLastRewrite([]);setLunaStatus({state:'idle',message:''});
    setStorageError('');setInspect(null);setResizeId(null);setExpandBlock(null);setGuideSec(null);
    setHistory(h=>[...h.slice(-39),before]);previousEdit.current=null;
    secIdCounterRef.current=Math.max(secIdCounterRef.current,(window as any).WordShiftDocument.nextSectionNumber(session.project()));
    const maxCustom=Math.max(0,...Object.keys(draft.catalog).map(id=>Number(/^custom-(\d+)$/.exec(id)?.[1])||0));
    customCounterRef.current=Math.max(customCounterRef.current,1+maxCustom);
    displayDraft(draft);
  }
  const applyDraft=useCallback(d=>{
    setSectionPreview(null);
    if(!cancelLuna())setLunaStatus({state:'idle',message:''});
    const next={...d,wordLimit:d.wordLimit??latestStateRef.current.wordLimit};
    const before=previousEdit.current;
    previousEdit.current=null;
    try{session.save(next)}catch(error){
      setStorageError(error instanceof Error?error.message:'The draft could not be saved.');
      return false;
    }
    setStorageError('');
    if(before)setHistory(h=>[...h.slice(-39),before]);
    displayDraft(next);
    return true;
  },[session,cancelLuna,displayDraft]);
  const remember=useCallback((draft,project?)=>{
    cancelLuna();
    previousEdit.current={draft,project};
  },[cancelLuna]);
  const rewriteLive=useCallback(async (base,owner,focusId:string|null,targetWords:number,plan:ReturnType<typeof squeeze>|null=null)=>{
    const working=plan?.draft||base;
    const scope=focusId?'sentence':'section';
    const ids=focusId?[focusId]:owner.blockIds;
    if(!ids.length || owner.locked)return;
    const labels=focusId?'Sentence':owner.title;
    let closestWords:number|null=null;
    function reportFailure(reason:string){
      setSectionPreview(null);
      const closest=closestWords===null?'unavailable':closestWords+' words';
      setLunaStatus({state:'error',message:labels+' · Target: '+targetWords+' words · Closest candidate: '+closest+' · '+reason+' Current wording kept.'});
    }
    if(ids.length>200 || targetWords>2000){
      reportFailure('A single rewrite supports up to 200 sentences and 2,000 target words.');
      return;
    }
    const previous=computeSectionHydration(owner,working.catalog).sentencesById;
    const sentences=ids.map(id=>{
      const b=working.catalog[id],r=preservation(b),known=factOptions(b);
      return {id,text:previous[id],source:b.sourceText||b.tiers[0],exact:r.exact||undefined,
        meaning:r.facts.map(fid=>known.find(f=>f.id===fid)?.label||fid),
        phrases:r.phrases.map(text=>({text,count:r.phraseCounts?.[text]||1,edge:r.phraseEdges?.[text]}))};
    });
    cancelLuna();
    const originalWords=sentences.reduce((sum,s)=>sum+countWords(s.text),0);
    if(targetWords===originalWords || sentences.every(s=>!!s.exact))return;
    if(focusId && !service.current.model){
      const block=base.catalog[focusId],text=previous[focusId],diff=targetWords-originalWords;
      const options=lengthChoices(block,owner,owner.blockIds.indexOf(focusId),text)
        .filter(option=>(option.words-originalWords)*diff>0)
        .sort((a,b)=>Math.abs(a.words-targetWords)-Math.abs(b.words-targetWords));
      if(!options.length){setLunaStatus({state:'idle',message:'Connect a model or add another wording to resize this sentence.'});return}
      remember(base);if(!applyDraft(sentencePatch(base,owner,focusId,block,options[0].text)))return;
      setLunaStatus({state:'done',message:'Local wording · '+originalWords+' → '+options[0].words+' words'});setLastRewrite([]);return;
    }
    const controller=new AbortController();
    pendingLuna.current=controller;
    setLunaStatus({state:'working',message:labels+' · '+originalWords+' → '+targetWords+' words requested. Rewriting…'});
    try{
      if(!service.current.model)throw Error('Connect a model to generate a new wording.');
      const res=await fetch('/api/fluid-rewrite',{method:'POST',headers:{'Content-Type':'application/json','X-WordShift-Token':service.current.token},signal:controller.signal,
        body:JSON.stringify({scope,targetWords,sectionTitle:owner.title,sentences})});
      const result=await res.json();
      if(!res.ok){
        const closest=result.error?.details?.closestWords;
        if(Number.isInteger(closest)&&closest>=0)closestWords=closest;
        throw Error(result.error?.message||'The model could not complete the rewrite.');
      }
      const checked=sentences.reduce((n,s)=>n+(s.exact?0:s.meaning.length),0);
      if(!Array.isArray(result.sentences)||result.sentences.length!==ids.length||result.model!==service.current.model||
         result.verifiedMeanings<checked||(checked>0&&!Number.isInteger(result.verifiedMeanings))||result.targetWords!==targetWords)
        throw Error('The rewrite could not be verified.');
      if(result.sentences.every(row=>typeof row?.text==='string'&&row.text.trim()))
        closestWords=result.sentences.reduce((sum,row)=>sum+countWords(row.text),0);
      const nextCatalog={...working.catalog},layout={...previous};
      let actual=0;
      sentences.forEach((input,index)=>{
        const proposal=result.sentences[index],b=nextCatalog[input.id],r=preservation(b);
        if(proposal?.id!==input.id||typeof proposal.text!=='string'||!proposal.text.trim())
          throw Error('A requested sentence was missing or could not be matched to the draft.');
        if(r.exact&&proposal.text!==r.exact)throw Error('The rewrite changed a locked sentence.');
        if(!r.phrases.every(q=>phraseRetained(proposal.text,q,r)))throw Error('The rewrite changed protected words.');
        const text=proposal.text;
        actual+=countWords(text);
        layout[input.id]=text;
        nextCatalog[input.id]={...b,extraWordings:[...new Set([...(b.extraWordings||[]),text])],
          extraFacts:{...b.extraFacts,[text]:[...new Set([...(b.extraFacts?.[text]||[]),...r.facts])]}};
      });
      if(actual!==result.actualWords)throw Error('The returned word count could not be verified.');
      if(pendingLuna.current!==controller)return;
      pendingLuna.current=null;
      const latest=latestStateRef.current;
      if(latest.catalog!==base.catalog||latest.sections!==base.sections||latest.shelfIds!==base.shelfIds||latest.wordLimit!==base.wordLimit){
        setSectionPreview(null);setLunaStatus({state:'idle',message:'The draft changed during the rewrite. Drag again to use its current wording.'});return;
      }
      const changed=plan?.membershipChanged||ids.some(id=>previous[id]!==layout[id]);
      setSectionPreview(null);
      if(changed){
        const budget=Object.values<string>(layout).reduce((n,t)=>n+countWords(t),0);
        remember(base);
        if(!applyDraft({...working,catalog:nextCatalog,sections:working.sections.map(s=>s.id===owner.id?
          {...s,budgetWords:budget,authoredLayout:{budget,sentences:layout}}:s)}))return;
      }
      setLastRewrite(sentences.map(s=>({id:s.id,label:base.catalog[s.id].label,before:s.text,after:layout[s.id],
        meanings:s.meaning,phrases:s.phrases.map(p=>p.text),locked:!!s.exact,restored:result.sourceRestoredIds?.includes(s.id)===true})));
      setLunaStatus({state:'done',message:labels+' · '+originalWords+' → '+actual+' words, target '+targetWords+' · '+result.model+
        (result.approximate?' · closest verified wording, '+Math.abs(actual-targetWords)+'w '+(actual>targetWords?'above':'below')+' target':'')+
        (checked?' · '+checked+' protected meaning'+(checked===1?'':'s')+' checked':'')+(changed?' · Undo available':' · current wording retained')});
    }catch(err){
      if(controller.signal.aborted||pendingLuna.current!==controller)return;
      pendingLuna.current=null;
      reportFailure(err instanceof Error?err.message:'Connection failed.');
    }
  },[applyDraft,remember,cancelLuna]);
  const restore=useCallback(d=>{
    if(!applyDraft(d))return false;
    setTensionSectionId(null);setHoveredBlockId(null);setFlyingPebbles([]);
    setJustSolidifiedId(null);setInspect(null);setGuideSec(null);setOverPull(false);return true;
  },[applyDraft]);
  const cancel=useCallback(()=>{
    setLivePreview(null);setSectionPreview(null);
    setTensionSectionId(null);setFlyingPebbles([]);
    activeBase.current=null;
    document.body.style.userSelect='';document.body.style.cursor='';
    setDividerDrag(null);setBlockDrag(null);setHoveredBlockId(null);
    showWhisper('Cancelled · draft unchanged');
  },[showWhisper]);
  const undo=()=>{
    if(sentenceGesture.current){endSentenceGesture(true);return}
    if(cancelLuna())return;
    if(activeBase.current || blockDrag){cancel();return;}
    if(!history.length)return;
    const prev=history[history.length-1];
    if(prev.project){
      try{displayDraft(session.replaceProject(prev.project));setStorageError('');setLunaStatus({state:'idle',message:''});setLastRewrite([]);setInspect(null);setResizeId(null);}
      catch(e){setStorageError(String(e));return}
    }else if(!restore(prev.draft))return;
    setHistory(h=>h.slice(0,-1));showWhisper('Undone · '+total(prev.draft)+' words','indigo');
  };
  useEffect(()=>{
    const key=e=>{
      if(e.target.closest?.('dialog'))return;
      if(e.key==='Escape'){
        cancelLuna();
        if(dividerDrag||blockDrag)cancel();
        else {setInspect(null);setHoveredBlockId(null);}
      }
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!e.shiftKey&&!e.target.closest?.('input,textarea,select,[contenteditable=true]')){
        e.preventDefault();undo();
      }
    };
    window.addEventListener('keydown',key);
    if(dividerDrag||blockDrag)window.addEventListener('blur',cancel);
    return ()=>{window.removeEventListener('keydown',key);window.removeEventListener('blur',cancel)};
  });

  // A drag on a sentence changes only that sentence and creates one undo entry.
  const [resizeId,setResizeId]=useState<string|null>(null);
  const sentenceGesture=useRef(null);
  const suppressSentenceClick=useRef(false);
  const [anchorPreview,setAnchorPreview]=useState<{id:string,ready:boolean}|null>(null);
  const anchorSentence=useCallback((id:string)=>{
    const base=latestStateRef.current,block=base.catalog[id];
    const owner=base.sections.find(s=>s.blockIds.includes(id));
    if(!block||!owner||owner.locked)return;
    if(block.solid){showWhisper('This idea is already anchored.');return}
    remember(base);
    if(!applyDraft({...base,catalog:{...base.catalog,[id]:{...block,solid:true}}}))return;
    setJustSolidifiedId(id);setTimeout(()=>setJustSolidifiedId(null),850);
    showWhisper('Anchored · '+block.label,'indigo');
  },[remember,applyDraft,showWhisper]);
  const sentenceHandleRefs=useRef<Record<string,HTMLButtonElement|null>>({});
  const openSentenceResize=(id:string)=>{
    setInspect(null);setHoveredBlockId(null);setResizeId(id);
  };
  function startSentenceGesture(event,id,kind){
    if(event.button!==0||sentenceGesture.current||dividerDrag||blockDrag)return;
    const base=latestStateRef.current;
    const owner=base.sections.find(s=>s.blockIds.includes(id));
    if(!owner || owner.locked)return;
    const text=computeSectionHydration(owner,base.catalog).sentencesById[id];
    const bounds=liveSentenceBounds(base.catalog[id],text);
    suppressSentenceClick.current=false;
    if(kind==='range'&&bounds.min===bounds.max)return;
    cancelLuna();
    const words=countWords(text);
    sentenceGesture.current={id,kind,base,owner,bounds,startX:event.clientX,startY:event.clientY,
      axis:kind==='range'?'horizontal':null,anchorReady:false,originalText:text,words,targetWords:words,pointer:event.pointerId};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function previewSentenceLength(id,requested){
    const gesture=sentenceGesture.current;
    const base=gesture?.base||latestStateRef.current;
    const owner=gesture?.owner||base.sections.find(s=>s.blockIds.includes(id));
    if(!owner||owner.locked||!Number.isFinite(requested))return;
    const bounds=gesture?.bounds||liveSentenceBounds(base.catalog[id],computeSectionHydration(owner,base.catalog).sentencesById[id]);
    const targetWords=Math.min(bounds.max,Math.max(bounds.min,Math.round(requested)));
    if(gesture){
      gesture.targetWords=targetWords;
      const currentText=computeSectionHydration(owner,base.catalog).sentencesById[id];
      const options=allowedWordings(base.catalog[id],owner.themeKey,owner.blockIds.indexOf(id));
      const wording=nearestWording(options,currentText,targetWords)?.text;
      setLivePreview({id,targetWords,scope:'sentence',wording});
    }else{
      void rewriteLive(base,owner,id,targetWords);
    }
  }
  function dragSentenceHandle(event){
    const g=sentenceGesture.current;
    if(!g||g.kind!=='handle'||event.pointerId!==g.pointer)return;
    const dx=event.clientX-g.startX,dy=event.clientY-g.startY;
    if(!g.axis){
      const x=Math.abs(dx),y=Math.abs(dy);
      if(x>=6&&x>y*1.25){g.axis='horizontal';openSentenceResize(g.id)}
      else if(y>=6&&y>x*1.25)g.axis='vertical';
      else return;
      suppressSentenceClick.current=true;
    }
    if(g.axis==='vertical'){
      g.anchorReady=dy<=-24;
      setAnchorPreview({id:g.id,ready:g.anchorReady});
    }else if(g.bounds.min!==g.bounds.max){
      previewSentenceLength(g.id,g.words+dx*Math.max(0.12,(g.bounds.max-g.bounds.min)/260));
    }
  }
  const endSentenceGesture=useCallback((cancelled:boolean,pointer?:number)=>{
    const g=sentenceGesture.current;
    if(!g||(pointer!==undefined&&g.pointer!==pointer))return;
    sentenceGesture.current=null;setAnchorPreview(null);setLivePreview(null);
    if(cancelled){suppressSentenceClick.current=true;return}
    if(g.axis==='vertical'&&g.anchorReady)anchorSentence(g.id);
    else if(g.axis==='horizontal'&&g.targetWords!==g.words)void rewriteLive(g.base,g.owner,g.id,g.targetWords);
  },[rewriteLive,anchorSentence]);
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{
      if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;
      if(sentenceGesture.current)endSentenceGesture(true);
      if(resizeId){
        setResizeId(null);
        sentenceHandleRefs.current[resizeId]?.focus({preventScroll:true});
      }
    };
    const blur=()=>endSentenceGesture(true);
    window.addEventListener('keydown',escape);window.addEventListener('blur',blur);
    return ()=>{window.removeEventListener('keydown',escape);window.removeEventListener('blur',blur)};
  },[endSentenceGesture,resizeId]);
  function sentenceControls(sec){
    if(!resizeId||sec.locked||!sec.blockIds.includes(resizeId))return null;
    const id=resizeId,block=catalog[id],text=sentenceGesture.current?.id===id?sentenceGesture.current.originalText:sec.hydration.sentencesById[id];
    const n=countWords(text),p=preservation(block),{min,max}=liveSentenceBounds(block,text);
    const target=livePreview?.id===id?livePreview.targetWords:n;
    const index=sec.blockIds.indexOf(id);
    const labels=p.facts.map(f=>factOptions(block).find(item=>item.id===f)?.label||f);
    return <div id={'sentence-length-'+id} className="sentence-controls" role="group" aria-label="Adjust one sentence">
      <div className="sentence-heading"><strong>Sentence length</strong><span>{block.label}</span>
        <b aria-live="polite">{target===n?n+' words':n+' → '+target+' words'}</b>
        <button className="sentence-close" aria-label="Close sentence length" onClick={()=>{setResizeId(null);sentenceHandleRefs.current[id]?.focus({preventScroll:true})}}>×</button>
      </div>
      <div className="length-status"><strong>{p.exact?'Whole sentence locked':hasRequirements(block)?'Protected during rewriting':'Flexible wording'}</strong>
        <span>{p.exact?'A section rewrite keeps this sentence exactly.':'Release the slider to request a wording at this length.'}</span></div>
      <div className="sentence-track">
        <button aria-label="Shorten by three words" disabled={!!p.exact||target<=min} onClick={()=>previewSentenceLength(id,Math.max(min,target-3))}>−</button>
        <div className="length-scale"><input aria-label="Sentence word target" type="range" min={min} max={Math.max(min+1,max)} step={1} value={target} disabled={!!p.exact}
          aria-valuetext={target+' words'}
          onPointerDown={e=>startSentenceGesture(e,id,'range')} onChange={e=>previewSentenceLength(id,Number(e.currentTarget.value))}
          onPointerUp={e=>endSentenceGesture(false,e.pointerId)} onPointerCancel={e=>endSentenceGesture(true,e.pointerId)} onLostPointerCapture={e=>endSentenceGesture(true,e.pointerId)}
          onKeyDown={e=>{
            if(!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
            e.preventDefault();const step=e.shiftKey?5:1;
            const to=e.key==='Home'?min:e.key==='End'?max:target+(['ArrowLeft','ArrowDown'].includes(e.key)?-step:step);
            previewSentenceLength(id,Math.max(min,Math.min(max,to)));
          }}/></div>
        <button aria-label="Lengthen by three words" disabled={!!p.exact||target>=max} onClick={()=>previewSentenceLength(id,Math.min(max,target+3))}>+</button>
      </div>
      {(labels.length>0||p.phrases.length>0)&&<ul className="live-protection-list">{labels.map(label=><li key={'m'+label}><strong>Meaning</strong> · {label}</li>)}{p.phrases.map(phrase=><li key={'p'+phrase}><strong>Exact words</strong> · “{phrase}”</li>)}</ul>}
      <SentenceWordings block={block} themeKey={sec.themeKey} index={index} text={text} target={target}
        previewing={livePreview?.id===id} onUse={wording=>{remember(current);applyDraft(sentencePatch(current,sec,id,block,wording))}}/>
      {block.sourceText&&<details className="wording-list"><summary>Compare with imported sentence</summary>
        <p><strong>Imported · {countWords(block.sourceText)}w</strong><br/>{block.sourceText}</p>
        <p><strong>Current · {n}w</strong><br/><HighlightedWording text={text} phrases={p.phrases}/></p>
      </details>}
    </div>;
  }

  // Trigger parabolic pop-up animation from a Bar pebble up onto the Top Shelf
  const launchPopOutAnimation = useCallback((blockId, label, reasonTag) => {
    const sourceEl = blockDomRefs.current[blockId];
    const shelfEl = shelfSlotLandingRef.current || shelfZoneRef.current;
    if (!sourceEl || !shelfEl) return;

    const srcRect = sourceEl.getBoundingClientRect();
    const dstRect = shelfEl.getBoundingClientRect();
    const animId = flyCounterRef.current++;

    const startX = srcRect.left + srcRect.width / 2;
    const startY = srcRect.top + srcRect.height / 2;
    const endX = Math.min(dstRect.right - 90, Math.max(dstRect.left + 90, startX));
    const endY = dstRect.top + dstRect.height / 2;

    setFlyingPebbles((prev) => [
      ...prev,
      {
        animId,blockId,
        label,
        reasonTag,
        startX,
        startY,
        endX,
        endY,
        launched: false
      }
    ]);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setFlyingPebbles((prev) =>
          prev.map((p) => (p.animId === animId ? { ...p, launched: true } : p))
        );
      });
    });

    setTimeout(() => {
      setFlyingPebbles((prev) => prev.filter((p) => p.animId !== animId));
    }, 580);
  }, []);

  const sentencePreview=useMemo(()=>{
    if(livePreview?.scope!=='sentence'||!livePreview.wording)return null;
    const {id,wording}=livePreview,base=latestStateRef.current;
    const owner=base.sections.find(section=>section.blockIds.includes(id));
    if(!owner||computeSectionHydration(owner,base.catalog).sentencesById[id]===wording)return null;
    return sentencePatch(base,owner,id,base.catalog[id],wording);
  },[livePreview,sections,catalog]);
  const visibleSections=sectionPreview?.draft.sections||sentencePreview?.sections||sections;
  const visibleCatalog=sectionPreview?.draft.catalog||catalog;
  const visibleShelf=sectionPreview?.draft.shelfIds||shelfIds;
  const hydratedSections = useMemo(() => visibleSections.map(sec=>({
    ...sec,hydration:computeSectionHydration(sec,visibleCatalog)
  })),[visibleSections,visibleCatalog]);

  const totalActualWords = useMemo(() => {
    return hydratedSections.reduce((sum, s) => sum + s.hydration.actualWords, 0);
  }, [hydratedSections]);

  const totalVisualBarWords = useMemo(() => {
    return hydratedSections.reduce((sum, s) => {
      // During active divider drag on this section, reflect smooth continuous pointer width
      if (dividerDrag?.secId === s.id) {
        return sum+(livePreview?.id===s.id?livePreview.targetWords:s.hydration.actualWords);
      }
      return sum + s.hydration.actualWords;
    }, 0);
  }, [hydratedSections, dividerDrag, livePreview]);

  const scaleMaxWords = useMemo(() => {
    if (dividerDrag?.scaleWords) return dividerDrag.scaleWords;
    if(limitPreview)return limitPreview.domain;
    return Math.min(Number.MAX_SAFE_INTEGER,Math.max(SCALE_MAX_BASE,totalVisualBarWords*1.18,wordLimit*1.12));
  }, [totalVisualBarWords, dividerDrag,wordLimit,limitPreview]);

  const isWithinLimit = totalActualWords <= visibleLimit;
  const limitLeftPct = 100*(visibleLimit/scaleMaxWords);
  const ticksTarget=Math.max(2,Math.min(8,Math.floor(axisWidth/84)));
  const rough=scaleMaxWords/ticksTarget, magnitude=10**Math.floor(Math.log10(rough));
  const tickStep=magnitude*([1,2,2.5,5,10].find(step=>step>=rough/magnitude)??10);
  const rulerTicks=Array.from({length:Math.floor(scaleMaxWords/tickStep)+1},(_,i)=>i*tickStep);
  const narrowSections=hydratedSections.filter(sec=>(sectionPreview?.inputSection.id===sec.id?sectionPreview.wanted:sec.hydration.actualWords)/scaleMaxWords*axisWidth<130);
  function commitWordLimit(n) {
    setLimitPreview(null);
    if(n===wordLimit) return;
    remember(latestStateRef.current);if(!applyDraft({...latestStateRef.current,wordLimit:n}))return;showWhisper('Word limit set to '+n.toLocaleString('en-US'),'indigo');
  }

  const loadGrantExample=()=>{
    if(!window.confirm('Open the fictional MRI grant? Undo restores your current document.'))return;
    try{replaceProject((window as any).WordShiftManuscriptDemo.create((window as any).WordShiftDocument))}
    catch(e){setStorageError(String(e))}
  };
  const handleResetDemo = () => {
    if(!window.confirm('Open the 170-word study-room example? Undo restores your current document.'))return;
    const oldProject=session.project();setInspect(null);setCompletedGestures({squeeze:false,displaceOrTail:false,hoverGhost:false});
    setOverPull(false);
    const freshCat=createInitialCatalog();
    Object.values(freshCat).forEach((b) => {
      b.originSectionKey = b.lastSectionKey;
      b.nativeChecked = true;
    });
    const reset={catalog:freshCat,sections:createInitialSections(),shelfIds:[...INITIAL_SHELF_IDS],wordLimit:DEFAULT_WORD_LIMIT};
    try{recordReplacement(session.reset(reset),oldProject)}catch(e){setStorageError(String(e));return}
    setGhostInput('');
    setHoveredBlockId(null);
    setTensionSectionId(null);
    setFlyingPebbles([]);
    showWhisper('Restored the original 170-word study-room abstract.', 'slate');
  };

  const handleGhostInputKeyDown = (e) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && ghostInput.trim()) {
      remember(latestStateRef.current);
      e.preventDefault();
      const idx = customCounterRef.current++;
      const newBlk = buildCustomBlock(ghostInput, idx);
      const base=latestStateRef.current;
      if(!applyDraft({...base,catalog:{...base.catalog,[newBlk.id]:newBlk},shelfIds:[newBlk.id,...base.shelfIds]}))return;
      setGhostInput('');
      showWhisper('Added to shelf · wording stays as typed','indigo');
    }
  };

  // POINTER DRAG ENGINE PART A: DIVIDER SQUEEZE & STRETCH (`||` HANDLES)
  const dividerTarget=(drag,x)=>Math.min(drag.max,Math.max(drag.min,Math.round(
    drag.startBudget+(x-drag.startX)*(drag.wordsPerPx??drag.scaleWords/drag.trackPxWidth)
  )));
  function dividerBounds(sec,base){
    const bounds=liveSectionBounds(sec,base.catalog);
    if(sec.locked){const words=computeSectionHydration(sec,base.catalog).actualWords;return {...bounds,min:words,max:words};}
    return {...bounds,max:Math.max(bounds.max,...restorableIdeas(base,sec.id).map(b=>b.squeezedFrom.restoreAt))};
  }
  function commitSqueeze(base,secId,targetWords){
    const start=base.sections.find(s=>s.id===secId);
    if(!start||start.locked||computeSectionHydration(start,base.catalog).actualWords===targetWords){setSectionPreview(null);return;}
    const plan=squeeze(base,secId,targetWords),input=plan.inputSection;
    setCompletedGestures(g=>({...g,squeeze:true}));
    if(connection.endsWith(' · ready')&&input.blockIds.some(id=>!preservation(plan.draft.catalog[id]).exact)
        &&targetWords!==input.budgetWords){
      setSectionPreview(plan);
      void rewriteLive(base,input,null,targetWords,plan);
      return;
    }
    const after=plan.draft.sections.find(s=>s.id===secId);
    if(plan.membershipChanged||after.budgetWords!==computeSectionHydration(start,base.catalog).actualWords){
      remember(base);if(!applyDraft(plan.draft))return;
    }
    setSectionPreview(null);
    const delta=plan.removed.length?' · Shelved '+plan.removed.map(id=>base.catalog[id].label).join(', '):
      plan.restored.length?' · Restored '+plan.restored.map(id=>base.catalog[id].label).join(', '):'';
    showWhisper(start.title+' · '+after.budgetWords+' words'+delta+
      (!connection.endsWith(' · ready')?' · Local wording':''));
  }
  const startDividerDrag=(e,displayed)=>{
    if(e.button!==0||dividerDrag||blockDrag||sentenceGesture.current)return;
    const base=latestStateRef.current,sec=base.sections.find(s=>s.id===displayed.id);
    const bounds=dividerBounds(sec,base);
    if(bounds.min===bounds.max||!sec.blockIds.length&&!restorableIdeas(base,sec.id).length)return;
    e.preventDefault();e.stopPropagation();cancelLuna();
    const startBudget=computeSectionHydration(sec,base.catalog).actualWords;
    activeBase.current=base;
    setInspect(null);setHoveredBlockId(null);setPhysicsWhisper(null);
    document.body.style.userSelect='none';document.body.style.cursor='ew-resize';
    setDividerDrag({secId:sec.id,startX:e.clientX,startBudget,min:bounds.min,max:bounds.max,
      wordsPerPx:e.currentTarget.hasAttribute('data-slim-grip')?Math.max(60,startBudget)/220:undefined,
      trackPxWidth:barTrackRef.current.getBoundingClientRect().width,scaleWords:scaleMaxWords,pointer:e.pointerId});
    setLivePreview({id:sec.id,scope:'section',targetWords:startBudget});
    setSectionPreview(squeeze(base,sec.id,startBudget));
  };
  useEffect(()=>{
    const drag=dividerDrag,base=activeBase.current;
    if(!drag||!base)return;
    let lastTarget=drag.startBudget,visibleRemoved:string[]=[];
    const move=e=>{
      if(e.pointerId!==drag.pointer)return;
      const targetWords=dividerTarget(drag,e.clientX);
      if(targetWords===lastTarget)return;
      lastTarget=targetWords;
      const plan=squeeze(base,drag.secId,targetWords);
      const reversed=visibleRemoved.filter(id=>!plan.removed.includes(id));
      if(reversed.length)setFlyingPebbles(flying=>flying.filter(p=>!reversed.includes(p.blockId)));
      for(const id of plan.removed)if(!visibleRemoved.includes(id))launchPopOutAnimation(id,base.catalog[id].label,'To shelf ↑');
      visibleRemoved=plan.removed;
      setSectionPreview(plan);
      setLivePreview({id:drag.secId,scope:'section',targetWords});
      setTensionSectionId(targetWords===drag.min?drag.secId:null);
    };
    const finish=e=>{
      if(e.pointerId!==drag.pointer||activeBase.current!==base)return;
      const targetWords=dividerTarget(drag,e.clientX);
      activeBase.current=null;
      document.body.style.userSelect='';document.body.style.cursor='';
      setDividerDrag(null);setTensionSectionId(null);setLivePreview(null);
      commitSqueeze(base,drag.secId,targetWords);
    };
    const cancelled=e=>{if(e.pointerId===drag.pointer)cancel()};
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&activeBase.current===base){e.preventDefault();e.stopPropagation();cancel()}
    };
    window.addEventListener('keydown',escape,true);
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',cancelled);
    return ()=>{window.removeEventListener('keydown',escape,true);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',cancelled)};
  },[dividerDrag,rewriteLive,cancel,connection]);
  const step=(e,sec)=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key)||dividerDrag||blockDrag)return;
    e.preventDefault();cancelLuna();
    const base=latestStateRef.current,start=base.sections.find(s=>s.id===sec.id);
    const {min,max}=dividerBounds(start,base),increment=e.shiftKey?10:1;
    const words=computeSectionHydration(start,base.catalog).actualWords;
    let targetWords=Math.max(min,Math.min(max,words+(e.key==='ArrowLeft'?-increment:increment)));
    if(!connection.endsWith(' · ready')){
      // Jump to the next attainable local change when cached wordings are sparse.
      const direction=e.key==='ArrowLeft'?-1:1;
      const changes=(target:number)=>{
        const p=squeeze(base,sec.id,target);
        return p.membershipChanged||p.draft.sections.find(s=>s.id===sec.id).budgetWords!==words;
      };
      if(targetWords!==words&&!changes(targetWords)){
        const end=direction<0?min:max;
        if(!changes(end))return;
        let low=Math.abs(words-targetWords),high=Math.abs(end-words);
        while(high-low>1){
          const mid=Math.floor((high+low)/2);
          if(changes(words+direction*mid))high=mid;else low=mid;
        }
        targetWords=words+direction*high;
      }
    }
    commitSqueeze(base,sec.id,targetWords);
  };

  const startBlockPointerGesture = (e, blockId, originZone, fromSectionId = null) => {
    // Ignore right-clicks
    if (e.button!==0 || dividerDrag || blockDrag) return;
    cancelLuna();
    setPhysicsWhisper(null);
    e.stopPropagation();

    setBlockDrag({
      blockId, pointer:e.pointerId,
      originZone, // 'shelf' | 'bar' | 'manuscript'
      fromSectionId,
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      active: false,
      hoverTarget: null
    });
  };

  // Hit-test cursor (x, y) against Top Shelf, Section Bars, and Right Drop-Tail
  const hitTestDropZones = useCallback((x, y) => {
    const pad = 8;
    if (shelfZoneRef.current) {
      const r = shelfZoneRef.current.getBoundingClientRect();
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) {
        return { type: 'shelf' };
      }
    }

    for (const [id,el] of Object.entries(detailRefs.current)) {
      if(!el)continue;
      const r=el.getBoundingClientRect();
      if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom){
        const gap=el.querySelector('[data-detail-gap]')?.getBoundingClientRect();
        if(gap&&x>=gap.left&&x<=gap.right&&y>=gap.top&&y<=gap.bottom)return {type:'gap',beforeId:id};
        return {type:'section',sectionId:id};
      }
    }

    // Gap targets are mounted only during a block drag, leaving the resize handles free at rest.
    for (const [beforeId,el] of Object.entries(gapRefs.current)) {
      if (!el) continue;
      const r=el.getBoundingClientRect();
      if (x>=r.left && x<=r.right && y>=r.top && y<=r.bottom) return {type:'gap',beforeId};
    }
    if (dropTailRef.current) {
      const r = dropTailRef.current.getBoundingClientRect();
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - 12 && y <= r.bottom + 12) {
        return { type: 'tail' };
      }
    }

    const { sections: curSections } = latestStateRef.current;
    for (const sec of curSections) {
      const el = sectionDomRefs.current[sec.id];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top - 14 && y <= r.bottom + 14) {
        return { type: 'section', sectionId: sec.id };
      }
    }

    return null;
  }, []);

  useEffect(() => {
    if (!blockDrag) return;

    const onPointerMove = (e) => {
      if(e.pointerId!==blockDrag.pointer)return;
      const dx = e.clientX - blockDrag.startX;
      const dy = e.clientY - blockDrag.startY;
      const dist = Math.hypot(dx, dy);

      if (!blockDrag.active && dist < 5) return;

      if (!blockDrag.active) {
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
      }

      const target = hitTestDropZones(e.clientX, e.clientY);
      setBlockDrag((prev) =>
        prev
          ? {
              ...prev,
              curX: e.clientX,
              curY: e.clientY,
              active: true,
              hoverTarget: target
            }
          : null
      );
    };

    const onPointerUp=e=>{
      if(e.pointerId!==blockDrag.pointer)return;
      document.body.style.userSelect='';document.body.style.cursor='';
      setBlockDrag(null);
      if(!blockDrag.active){
        setInspect(v=>v===blockDrag.blockId?null:blockDrag.blockId);
        return;
      }
      const target=hitTestDropZones(e.clientX,e.clientY);
      const base=latestStateRef.current;
      const plan=dropPlan(base,blockDrag,target,e.clientY,'sec-'+secIdCounterRef.current);
      if(!plan){showWhisper('No change · release on a different section or the shelf');return;}
      if(target?.type==='tail' || target?.type==='gap')secIdCounterRef.current++;
      commitDrop(base,plan);
    };
    window.addEventListener('pointermove',onPointerMove);
    window.addEventListener('pointerup',onPointerUp);
    window.addEventListener('pointercancel',cancel);
    return ()=>{
      window.removeEventListener('pointermove',onPointerMove);
      window.removeEventListener('pointerup',onPointerUp);
      window.removeEventListener('pointercancel',cancel);
    };
  },[blockDrag,hitTestDropZones,cancel]);
  function commitDrop(base,plan){
    if(!plan)return;
    remember(base);
    plan.removed.forEach(id=>launchPopOutAnimation(id,base.catalog[id].label,'Displaced ↑'));
    if(!applyDraft(plan.draft))return;
    setInspect(null);setHoveredBlockId(null);
    if(plan.anchor){setJustSolidifiedId(plan.anchor);setTimeout(()=>setJustSolidifiedId(null),850)}
    setCompletedGestures(g=>({...g,displaceOrTail:true}));
    showWhisper(plan.label+' · '+deltaLabel(total(plan.draft)-total(base))+moveSummary(plan),'indigo');
  }
  function reorderSection(id,delta) {
    const base=latestStateRef.current;
    const index=base.sections.findIndex(s=>s.id===id);
    const position=index+delta;
    if(index<0 || position<0 || position>=base.sections.length) return;
    const reordered=[...base.sections];
    const [section]=reordered.splice(index,1);
    reordered.splice(position,0,section);
    remember(base);
    applyDraft({...base,sections:reordered});
    setInspect(null);
    setGuideSec(null);
    showWhisper(section.title+' moved to position '+(position+1)+' of '+reordered.length,'indigo');
  }
  function moveSummary(plan){
    return plan.removed.length?' · To shelf · '+plan.removed.map(id=>catalog[id].label).join(', '):'';
  }

  // Mark Gesture 3 complete when user hovers over any block sitting on the Shelf!
  const handleHoverBlock = (id, isOnShelf = false) => {
    if(dividerDrag || blockDrag) return;
    if(id) setPhysicsWhisper(null);
    setHoveredBlockId(id);
    if (id && isOnShelf) {
      setCompletedGestures((prev) =>
        prev.hoverGhost ? prev : { ...prev, hoverGhost: true }
      );
    }
  };

  const hoveredShelfBlock =
    hoveredBlockId && shelfIds.includes(hoveredBlockId) ? catalog[hoveredBlockId] : null;

  const hoveredOrigin=hoveredShelfBlock?shelfOrigin(hoveredShelfBlock,sections):null;
  const draggedBlockObj = blockDrag?.active ? catalog[blockDrag.blockId] : null;
  const originalIds=Object.keys(catalog).filter(id=>!catalog[id].unplacedNote&&!id.startsWith('custom-'));
  const current=latestStateRef.current;
  const preview=blockDrag?.active && dropPlan(current,blockDrag,blockDrag.hoverTarget,blockDrag.curY,'sec-'+secIdCounterRef.current);
  const growOwner=expandBlock&&sections.find(s=>s.blockIds.includes(expandBlock));
  const focusId=inspect||hoveredBlockId;
  const focused=hydratedSections.find(s=>s.blockIds.includes(focusId));
  const line=focused?.hydration.sentencesById[focusId]||'';
  const guide=hydratedSections.find(s=>s.id===(dividerDrag?.secId||guideSec));
  const hint=guide?squeeze(current,guide.id,computeSectionHydration(current.sections.find(s=>s.id===guide.id),catalog).actualWords).hint:'';
  const inspectItem=id=>setInspect(v=>v===id?null:id);
  const access=(id,onShelf)=>({
    tabIndex:0,role:'button','aria-label':'Inspect '+catalog[id].label,'aria-expanded':inspect===id,
    onFocus:()=>handleHoverBlock(id,onShelf),onBlur:()=>handleHoverBlock(null),
    onKeyDown:e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspectItem(id)}}
  });

  return (
    <div
      className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col selection:bg-indigo-100"
      style={{ fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" }}
    >


      {/* TOP HEADER BAR (ZERO WORKSPACE BUTTONS — ONLY SUBTLE RESET LINK)    */}
      <header className="bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-5 py-2.5 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Title & Academic Venue Framing */}
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-xs tracking-tighter shadow-xs">
              WS
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-slate-900">
                  WordShift
                </h1>
                <span className="text-[11px] font-medium text-slate-400">·</span>
                <span className="text-xs font-medium text-slate-600">
                  Fluid &amp; Solid Surrogate Bar
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-tight hidden sm:block">
                {session.title}
              </p>
            </div>
          </div>

          {/* Live Word Budget Status Pill + Subtle Reset Demo Link */}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" title="Edit document word limit" aria-label="Edit word limit" onClick={()=>setBudgetOpen(true)} disabled={!!dividerDrag||!!blockDrag}
              className={`budget-button px-3.5 py-1 rounded-full text-xs font-semibold border transition-all duration-200 flex items-center gap-2 ${
                isWithinLimit
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-300 shadow-2xs'
                  : 'bg-rose-50 text-rose-900 border-rose-300 shadow-2xs'
              }`}
            >
              <span className="tabular-nums font-bold text-sm">
                {totalActualWords} / {visibleLimit} words
              </span>
              <span className="text-slate-300">—</span>
              {isWithinLimit ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  {visibleLimit-totalActualWords}w available
                </span>
              ) : (
                <span className="text-rose-700 font-bold tabular-nums">
                  {totalActualWords - visibleLimit}w over budget
                </span>
              )}<span className="budget-pencil" aria-hidden="true">✎</span>
            </button>

            <details className="examples-menu" ref={documentMenu}>
              <summary>Document</summary>
              <div><button onClick={()=>openTool('import')}>Import manuscript…</button>
              <button onClick={()=>openTool('export')}>Export manuscript…</button></div>
            </details>
            <button className="text-xs font-semibold text-indigo-800" title="Undo last gesture (Ctrl+Z)" disabled={(!history.length&&lunaStatus.state!=='working')||!!dividerDrag||!!blockDrag} onClick={undo}>↶ Undo</button>
            <details className="examples-menu"><summary><RotateCcw className="w-3 h-3" aria-hidden="true"/> Examples</summary>
              <div><button onClick={handleResetDemo} disabled={!!dividerDrag||!!blockDrag}>Study-room abstract · 170w</button>
              <button onClick={loadGrantExample} disabled={!!dividerDrag||!!blockDrag}>MRI grant · 228w</button></div>
            </details>
          </div>
        </div>
        <div className="max-w-6xl mx-auto flex items-center gap-2 flex-wrap text-xs mt-1" data-luna-status={lunaStatus.state}>
          <button type="button" onClick={()=>openTool('connection')} className="font-semibold text-slate-700 underline">{connection}</button>
          {session.notices?.length>0&&<span role="status">{session.notices.join(' ')}</span>}
          {storageError&&<span role="alert">Could not save this edit. {storageError}</span>}
          <span role="status" aria-live="polite" className={lunaStatus.state==='error'?'text-rose-700':'text-slate-600'}>
            {livePreview?.scope==='sentence'?'Sentence target · '+livePreview.targetWords+' words · release to rewrite':lunaStatus.message}
          </span>
          {lunaStatus.state==='done'&&lastRewrite.length>0&&<details className="rewrite-receipt">
            <summary>Compare this rewrite</summary>
            <div className="rewrite-comparison">{lastRewrite.map(row=><section key={row.id}>
              <h3>{row.label}{row.locked?' · Whole sentence held':row.restored?' · Imported wording restored':''}</h3>
              {row.locked?<p>{row.after}</p>:<>
                <p><strong>Before · {countWords(row.before)}w</strong> {row.before}</p>
                <p><strong>After · {countWords(row.after)}w</strong> <HighlightedWording text={row.after} phrases={row.phrases}/></p>
                {row.meanings.map(m=><small key={m}>Meaning checked by the model · {m}</small>)}
                {row.phrases.map(t=><small key={t}>Exact words matched · “{t}”</small>)}
              </>}
            </section>)}</div></details>}
          {lunaStatus.state==='working'&&<button className="text-indigo-800 underline" onClick={cancelLuna}>Cancel rewrite</button>}
        </div>
      </header>
      {tool==='review'&&<ReviewChanges project={project} onApply={replaceProject} onClose={()=>setTool(null)}/>}
      {tool&&tool!=='review'&&<DocumentTools key={tool} tool={tool} project={project} onImport={replaceProject}
        onConnection={(settings,token)=>{cancelLuna();updateConnection(settings,token)}} onClose={()=>setTool(null)}/>}
      {growOwner&&<WordingEditor key={expandBlock} block={catalog[expandBlock]} owner={growOwner} base={current}
        onClose={()=>setExpandBlock(null)} onSave={d=>{remember(current);applyDraft(d);setExpandBlock(null);showWhisper('Wording added · '+total(d)+' words','indigo')}}/>}
      {budgetOpen&&<BudgetEditor initial={wordLimit} actual={totalActualWords} onClose={()=>setBudgetOpen(false)} onSave={n=>{
        commitWordLimit(n);
        setBudgetOpen(false);
      }}/>}


      <div className="max-w-6xl w-full mx-auto px-5 pt-3">
        <div className="rounded-xl bg-slate-900 text-slate-100 px-3.5 py-2 shadow-sm border border-slate-800">
          <div
            role="button" tabIndex={0} aria-expanded={!coachCollapsed} onKeyDown={e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();setCoachCollapsed(v=>!v)}}}
            onClick={() => setCoachCollapsed((c) => !c)}
            className="flex items-center justify-between gap-2 cursor-pointer select-none"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Direct manipulation guide</span>
              <span className="text-[11px] font-normal text-slate-400 hidden md:inline">
                Preview as you drag · Esc cancels · Ctrl Z undoes a gesture
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span>{coachCollapsed ? 'Expand prompts' : 'Hide'}</span>
              {coachCollapsed ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
            </div>
          </div>

          {!coachCollapsed && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 mt-2 pt-2 border-t border-slate-800 text-[11.5px] leading-snug">
              <div
                className={`rounded-lg px-2.5 py-1.5 border transition-colors ${
                  completedGestures.squeeze
                    ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-100'
                    : 'bg-slate-800/70 border-slate-700/70 text-slate-200'
                }`}
              >
                <span className="font-bold text-amber-300 mr-1">Try 1:</span>
                  Drag a <code className="px-1 rounded bg-slate-700 text-white">||</code> divider to squeeze prose, then push a soft idea onto the shelf. Pull back to restore it before release.
              </div>
              <div
                className={`rounded-lg px-2.5 py-1.5 border transition-colors ${
                  completedGestures.displaceOrTail
                    ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-100'
                    : 'bg-slate-800/70 border-slate-700/70 text-slate-200'
                }`}
              >
                <span className="font-bold text-sky-300 mr-1">Try 2:</span>
                  Drop an idea inside a section to add it. Drop on a purple + to create a section at that position.
              </div>
              <div
                className={`rounded-lg px-2.5 py-1.5 border transition-colors ${
                  completedGestures.hoverGhost
                    ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-100'
                    : 'bg-slate-800/70 border-slate-700/70 text-slate-200'
                }`}
              >
                <span className="font-bold text-emerald-300 mr-1">Try 3:</span>
                  Select words in the manuscript to protect their wording or meaning. Use the cards to move ideas.
              </div>
            </div>
          )}
        </div>
      </div>

      <main inert={!!sectionPreview?.membershipChanged && lunaStatus.state==='working'} className="max-w-6xl w-full mx-auto px-5 py-3.5 flex-1 flex flex-col gap-3.5">
        <section
          ref={shelfZoneRef}
          className={`rounded-2xl border-2 border-dashed transition-all duration-150 px-4 py-3 ${
            blockDrag?.active && blockDrag.hoverTarget?.type === 'shelf'
              ? 'border-indigo-500 bg-indigo-50/70 shadow-sm ring-2 ring-indigo-200'
              : 'border-slate-300/90 bg-slate-100/75'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-slate-500" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Squeezed-Out &amp; Scratchpad Shelf
              </span>
              <span className="text-[11px] text-slate-500">
                · Ideas outside manuscript (drag down into bar to include, or hover to inspect)
              </span>
            </div>


          </div>

          <div className="flex flex-wrap items-center gap-2 min-h-[38px]">
            <span ref={shelfSlotLandingRef} className="w-0 h-6" />

            {visibleShelf.map((id) => {
              const blk = visibleCatalog[id];
              if (!blk) return null;
              const estWords = shelfWording(blk).words;
              const isHovered = hoveredBlockId === id;
              const isBeingDragged = blockDrag?.active && blockDrag.blockId === id;
              const origin = shelfOrigin(blk, sections);
              const originTheme = blk.lastSectionKey ? SECTION_THEMES[blk.lastSectionKey] : null;

              return (
                <div
                  key={id}
                  ref={(el) => {
                    blockDomRefs.current[id] = el;
                  }}
                  data-idea={id} data-solid={!!blk.solid} {...access(id,true)}
                  onPointerDown={(e) => startBlockPointerGesture(e, id, 'shelf', null)}
                  onMouseEnter={() => handleHoverBlock(id, true)}
                  onMouseLeave={() => handleHoverBlock(null, false)}
                  className={`group inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs border shadow-2xs select-none cursor-grab active:cursor-grabbing transition-all ${
                    isBeingDragged
                      ? 'opacity-30 scale-95'
                      : isHovered
                      ? 'bg-white border-slate-800 shadow-sm -translate-y-0.5 ring-2 ring-slate-900/10'
                      : 'bg-white/95 border-slate-300 hover:border-slate-400 hover:shadow-xs'
                  }`}
                >
                  <span
                    title={blk.solid?'Solid Core — immune to automatic squeeze-out':undefined}
                    className={blk.solid?'w-2 h-2 rotate-45 bg-amber-400 shrink-0':`w-2 h-2 rounded-full shrink-0 ${
                      originTheme ? originTheme.accentDot : 'bg-slate-400'
                    }`}
                  />
                  <span className="font-medium text-slate-800">{blk.label}</span>
                  <span className="text-[10.5px] font-semibold tabular-nums text-slate-400 bg-slate-100 px-1.5 py-0.2 rounded">
                    ~{estWords}w
                  </span>
                  {origin && (
                    <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                      {origin.kind==='manual'?'Moved from':origin.kind==='squeeze'?'Squeezed out of':'Displaced from'} {origin.title}
                    </span>
                  )}
                </div>
              );
            })}

            {/* Minimalist Ghost Input Slot (Zero Buttons — Type & Press Enter) */}
            <input
              type="text"
              value={ghostInput}
              onChange={(e) => setGhostInput(e.target.value)}
              onKeyDown={handleGhostInputKeyDown}
              aria-label="New idea" maxLength={450} placeholder="Type an idea and press Enter…"
              className="flex-1 min-w-[250px] max-w-[340px] bg-transparent hover:bg-white/60 focus:bg-white text-xs text-slate-800 placeholder:text-slate-400 placeholder:italic px-3 py-1.5 rounded-xl border border-dashed border-slate-300 focus:border-slate-600 focus:outline-none transition-colors"
            />
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200/95 px-4 pt-3.5 pb-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Solid-Fluid Stacked Bar
              </span>
              <span className="text-[11px] text-slate-400 hidden sm:inline">
                · Drag <code className="font-mono text-slate-600">||</code> handles to squeeze liquid prose · Drag pebbles across sections or out to shelf
              </span>
            </div>

            {/* Tactile Visual Legend (Purely Informational, Non-Interactive) */}
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-white border border-dashed border-slate-400 inline-block shadow-2xs" />
                <span>Soft Pebble (squeezable)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-slate-900 border-2 border-amber-400 inline-block shadow-2xs" />
                <span className="font-medium text-slate-700">Solid Core (anchored)</span>
              </span>
              <button type="button" aria-expanded={orderOpen} aria-controls="section-order" onClick={()=>setOrderOpen(v=>!v)}
                className="px-2 py-1 rounded border border-slate-300 text-slate-700 bg-white">Section order</button>
            </div>
          </div>

          {orderOpen && <ol id="section-order" className="section-order" aria-label="Section order">
            {sections.map((sec,i)=><li key={sec.id}>
              <span>{i+1}. {sec.title}</span>
              <button type="button" disabled={i===0} aria-label={'Move '+sec.title+' earlier'}
                title="Move earlier" onClick={()=>reorderSection(sec.id,-1)}>↑</button>
              <button type="button" disabled={i===sections.length-1} aria-label={'Move '+sec.title+' later'}
                title="Move later" onClick={()=>reorderSection(sec.id,1)}>↓</button>
            </li>)}
          </ol>}
          <span className="budget-grip-hint">{limitPreview?'Drag the line · release to set the limit · Esc to cancel':'Word limit · click the flag to type or hold it to drag'}</span>
          <div className="instrument"><div data-budget-scale={scaleMaxWords} className="relative pb-1 select-none">
            <div data-budget-marker="on-scale" style={{left:limitLeftPct+'%', '--flag-ink':isWithinLimit?'#08744e':'#c52a4c'} as React.CSSProperties}>
              <div style={{position:'absolute',width:0,height:'100%',top:0,
                '--flag-shift':limitLeftPct<12?'0%':limitLeftPct>88?'-100%':'-50%'} as React.CSSProperties}>
                <BudgetFlag value={visibleLimit} domain={scaleMaxWords} track={barTrackRef} onPreview={setLimitPreview}
                  onCommit={commitWordLimit} onEdit={()=>setBudgetOpen(true)} disabled={!!dividerDrag||!!blockDrag}/>
              </div>
            </div>

            {/* Main Proportional Bar Track */}
            <div
              data-track="" data-small-only={narrowSections.length===hydratedSections.length} ref={barTrackRef}
              className="relative min-h-[126px] w-full rounded-xl bg-slate-100/90 border border-slate-300 flex items-stretch overflow-visible"
            >
              {/* Over-Budget Warning Zone beyond 180w */}
              <div
                className="absolute top-0 bottom-0 right-0 overbudget-hatch rounded-r-xl pointer-events-none flex items-end justify-end p-2"
                style={{ left: `${limitLeftPct}%` }}
              >
                {!isWithinLimit && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600/80 bg-white/80 px-1.5 py-0.5 rounded">
                    Over-budget zone (+{totalActualWords - visibleLimit}w)
                  </span>
                )}
              </div>

              {/* Active Colored Section Containers */}
              {hydratedSections.map((sec, secIdx) => {
                const theme = SECTION_THEMES[sec.themeKey] || SECTION_THEMES.impact;
                const hyd = sec.hydration;
                const displaySpanWords =
                  sectionPreview?.inputSection.id===sec.id?sectionPreview.wanted:hyd.actualWords;
              const widthPct = (displaySpanWords / scaleMaxWords) * 100;

                const bounds=dividerBounds(sec,sectionPreview?.draft||current);
                const compression=bounds.sourceWords?displaySpanWords/bounds.sourceWords:1;
                const savedSpan=hyd.maxWords-hyd.minWords;
                const liquidRatio=savedSpan>0?hyd.liquidWords/savedSpan:
                  (displaySpanWords-bounds.fixed)/Math.max(1,bounds.sourceWords);
                const liquidPct=100*Math.max(0,Math.min(1,liquidRatio));
                const isDropHovered =
                  blockDrag?.active &&
                  blockDrag.hoverTarget?.type === 'section' &&
                  blockDrag.hoverTarget.sectionId === sec.id;
                const isHighDensity = compression<=.72;
                const isElasticClamped = tensionSectionId === sec.id;

                return (
                  <React.Fragment key={sec.id}>
                  {blockDrag?.active && <span className="gap-slot" data-first={secIdx===0} aria-hidden="true">
                    <span className="gap-target" data-insert-before={sec.id}
                      data-active={blockDrag.hoverTarget?.type==='gap' && blockDrag.hoverTarget.beforeId===sec.id}
                      ref={el=>{if(el)gapRefs.current[sec.id]=el;else delete gapRefs.current[sec.id]}}>
                      <span>+</span>
                    </span>
                  </span>}
                  <div data-segment={sec.id} data-compact={narrowSections.some(s=>s.id===sec.id)} data-index={secIdx+1} title={sec.title+' · '+hyd.actualWords+' words'}
                    ref={(el) => {
                      sectionDomRefs.current[sec.id] = el;
                    }}
                    style={{
                      width: `${widthPct}%`,
                      background: theme.liquidBg,
                      borderColor: theme.borderColor,
                      transition: dividerDrag
                        ? 'none'
                        : 'width 220ms cubic-bezier(0.22, 1, 0.36, 1)'
                    }}
                    className={`relative z-10 flex flex-col justify-between p-2.5 pr-4 border-y border-l ${
                      secIdx === 0 ? 'rounded-l-xl' : ''
                    } ${
                      isDropHovered
                        ? 'ring-3 ring-indigo-500 brightness-102 z-20'
                        : ''
                    } ${isHighDensity ? 'tension-striations' : ''} ${
                      isElasticClamped ? 'ring-2 ring-amber-500' : ''
                    }`}
                  >
                    {/* Subtle Liquid Buffer Level Overlay */}
                    <div
                      className="absolute inset-y-0 left-0 pointer-events-none transition-all duration-200 rounded-l-lg"
                      data-liquid-fill={sec.id} aria-hidden="true"
                      style={{
                        width: `${liquidPct}%`,
                        background: theme.liquidFill
                      }}
                    />

                    {/* Section Header Strip inside the Liquid Container */}
                    <div className="relative z-10 flex items-center justify-between gap-1 mb-1.5 pointer-events-none">
                    <div className="segment-title flex items-center gap-1.5 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${theme.accentDot}`} />
                        <span className={`text-xs font-bold truncate ${theme.headerText}`}>
                          {secIdx + 1}. {sec.title}
                        </span>
                      </div>
                      <span className="text-[11px] font-extrabold tabular-nums text-slate-800 bg-white/75 px-1.5 py-0.2 rounded shadow-2xs shrink-0">
                        {displaySpanWords}w{dividerDrag?.secId===sec.id?' target':''}
                      </span>
                    </div>

                    {/* Buoyant Soft Pebbles & Heavy Solid Core Blocks Sitting Inside the Liquid */}
                    <div className="relative z-10 flex flex-wrap content-start gap-1.5 my-auto py-0.5">
                      {sec.blockIds.map((blkId) => {
                        const blk = catalog[blkId];
                        if (!blk) return null;
                        const sentenceWords = countWords(hyd.sentencesById[blkId]);
                        const isHovered = hoveredBlockId === blkId;
                        const isDragged = blockDrag?.active && blockDrag.blockId === blkId;
                        const justLocked = justSolidifiedId === blkId;

                        return (
                          <div
                          key={blkId} data-idea={blkId} data-solid={!!blk.solid} {...access(blkId,false)}
                            ref={(el) => {
                              blockDomRefs.current[blkId] = el;
                            }}
                            onPointerDown={(e) =>
                              startBlockPointerGesture(e, blkId, 'bar', sec.id)
                            }
                            onMouseEnter={() => handleHoverBlock(blkId, false)}
                            onMouseLeave={() => handleHoverBlock(null, false)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] leading-tight cursor-grab active:cursor-grabbing transition-all max-w-full ${
                              justLocked ? 'animate-solidify' : ''
                            } ${
                              isDragged
                                ? 'opacity-25 scale-95'
                                : blk.solid
                                ? // SOLID CORE VISUAL TEXTURE: Heavy slate stone + bold amber rim
                                  `bg-slate-900 text-white border-2 border-amber-300 shadow-sm font-semibold ${
                                    isHovered ? 'scale-[1.03] ring-2 ring-slate-900/30' : ''
                                  }`
                                : // SOFT PEBBLE VISUAL TEXTURE: Translucent buoyant capsule
                                  `bg-white/80 backdrop-blur-xs text-slate-800 border border-dashed border-slate-400/90 shadow-2xs font-medium ${
                                    isHovered
                                      ? 'bg-white border-slate-800 scale-[1.02] shadow-xs'
                                      : 'hover:bg-white/95'
                                  }`
                            }`}
                          >
                            {blk.solid && (
                              <span
                                className="w-2 h-2 rotate-45 bg-amber-300 shrink-0 inline-block"
                                title="Solid Core — immune to automatic squeeze-out"
                              />
                            )}
                            {!blk.solid&&hasRequirements(blk)&&<span title="Wording protection" aria-label="Wording protection">§</span>}
                            <span className="truncate">{blk.label}</span>
                            <span
                              className={`text-[10px] tabular-nums shrink-0 ${
                                blk.solid ? 'text-amber-200 font-bold' : 'text-slate-500'
                              }`}
                            >
                              {sentenceWords}w
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {/* Section Liquid / Tension Footer Micro-Meter */}
                  <div className="footnote relative z-10 mt-1.5 flex items-center justify-between text-[10px] pointer-events-none">
                      {isHighDensity ? (
                        <span className="font-semibold text-amber-900 bg-amber-100/90 px-1.5 py-0.2 rounded">
                        High syntactic density · {Math.round(compression*100)}%
                        </span>
                      ) : (
                        <span className="text-slate-600/90 font-medium">
                        {hyd.liquidWords>0?'Can shorten by '+hyd.liquidWords+'w':densityLabel(displaySpanWords,bounds.sourceWords)}
                        </span>
                      )}
                      {hyd.solidFloorWords > 0 && (
                        <span className="text-slate-700 font-semibold tabular-nums">
                          Core: {hyd.solidFloorWords}w
                        </span>
                      )}
                    </div>

                    {/* WIDE GRIPPABLE VERTICAL RESIZE HANDLE (`||`) */}
                    <div
                    onPointerDown={(e) => startDividerDrag(e, sec)}
                    onKeyDown={e=>step(e,sec)} role="slider" tabIndex={0} aria-label={sec.title+' length'}
                    aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={displaySpanWords} aria-disabled={bounds.min===bounds.max}
                    onMouseEnter={()=>{if(!dividerDrag&&!blockDrag){setGuideSec(sec.id);setPhysicsWhisper(null)}}} onMouseLeave={()=>setGuideSec(null)}
                    onFocus={()=>{setGuideSec(sec.id);setPhysicsWhisper(null)}} onBlur={()=>setGuideSec(null)}
                    title={sec.title+' · Release to apply the squeeze. Arrow keys adjust by one word, Shift by ten.'}
                      className={`absolute right-0 top-0 bottom-0 w-3.5 z-30 cursor-ew-resize flex items-center justify-center transition-colors border-l border-r ${
                        dividerDrag?.secId === sec.id
                          ? 'bg-slate-900 text-amber-300 border-slate-900'
                          : 'bg-slate-800/15 hover:bg-slate-900/80 text-slate-700 hover:text-white border-slate-400/40'
                      }`}
                    >
                      <GripVertical className="w-3.5 h-3.5 stroke-[2.4]" />
                    </div>
                  </div>
                  </React.Fragment>
                );
              })}

              {/* RIGHT DASHED DROP-TAIL ZONE: "+ New section at end" */}
              <div
                ref={dropTailRef} data-tail=""
                className={`flex-1 min-w-0 overflow-hidden rounded-r-xl border-2 border-dashed ml-1 p-2 flex flex-col items-center justify-center text-center transition-all ${
                  blockDrag?.active && blockDrag.hoverTarget?.type === 'tail'
                    ? 'border-rose-500 bg-rose-50/90 text-rose-900 scale-[1.01] shadow-inner'
                    : 'border-slate-300/85 bg-white/55 text-slate-400'
                }`}
              >
                <span className="text-[11px] font-semibold leading-tight max-w-[130px]">
                  Drop any block here to form a new section
                </span>
                <span className="text-[10px] opacity-80 mt-0.5">
                  {hydratedSections.length + 1}. {pickNextSectionSpec(sections).title}
                </span>
              </div>
            </div>

            {/* Crisp Ruler Scale Ticks */}
            <div className="relative h-4 mt-1.5 text-[10px] text-slate-400 font-medium tabular-nums pointer-events-none">
              {rulerTicks
                .map((tick) => (
                  <span
                    key={tick}
                    style={{ left: (100*tick/scaleMaxWords)+'%', transform:tick===0?'none':tick>scaleMaxWords*.94?'translateX(-100%)':'translateX(-50%)' }}
                    className={`absolute ${
                      tick === wordLimit ? 'font-extrabold text-slate-800' : ''
                    }`}
                  >
                    {Intl.NumberFormat("en", {notation:tick>=10000?"compact":"standard",maximumFractionDigits:1}).format(tick)}w
                  </span>
                ))}
            </div>
          </div></div>
          {narrowSections.length>0 && <div className="slim-sections" aria-label="Section details">
            {narrowSections.map(sec=>{
              const theme=SECTION_THEMES[sec.themeKey]||SECTION_THEMES.impact;
              const bounds=dividerBounds(sec,sectionPreview?.draft||current);
              const target=livePreview?.scope==='section'&&livePreview.id===sec.id?livePreview.targetWords:null;
              return <div key={sec.id} data-slim-section={sec.id} className="slim-section"
                 style={{borderColor:theme.borderColor,background:theme.liquidBg}}
                 ref={el=>{if(el)detailRefs.current[sec.id]=el;else delete detailRefs.current[sec.id]}}>
                {blockDrag?.active&&<span data-detail-gap="" title={'Insert before '+sec.title}>＋</span>}
                <strong>{sections.findIndex(s=>s.id===sec.id)+1}. {sec.title} · {target??sec.hydration.actualWords}w{target!==null?' target':''} · {densityLabel(target??sec.hydration.actualWords,bounds.sourceWords)}</strong>
                {sec.blockIds.map(id=><button key={id} data-slim-idea={id} data-protected={!!catalog[id].solid}
                  {...access(id,false)} onPointerDown={e=>startBlockPointerGesture(e,id,'bar',sec.id)}
                  onMouseEnter={()=>handleHoverBlock(id,false)} onMouseLeave={()=>handleHoverBlock(null,false)}>
                  {catalog[id].label} · {countWords(sec.hydration.sentencesById[id])}w</button>)}
                <span className="slim-grip" data-slim-grip="" tabIndex={0} role="slider" aria-label={sec.title+' detail length'}
                  aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={target??sec.hydration.actualWords} aria-disabled={bounds.min===bounds.max}
                  onPointerDown={e=>startDividerDrag(e,sec)} onKeyDown={e=>step(e,sec)}
                  title={'Drag to resize '+sec.title+' · ← → to fine-tune'}>↔</span>
              </div>
            })}
          </div>}
          <div className="readout" role="status" aria-live="polite">
            {dividerDrag&&livePreview?.scope==='section' ? <><b>{guide?.title} · {dividerDrag.startBudget} → {livePreview.targetWords} words</b> · {sectionPreview?.density} · {sectionPreview?.hint} · {connection.endsWith(' · ready')?'Release to rewrite':'Release to apply local wording'} · Esc cancels</>
              : blockDrag?.active ? preview ? <><b>Release · {preview.label}</b> · {total(preview.draft)}w ({deltaLabel(total(preview.draft)-totalActualWords)}){moveSummary(preview)}{omitted(current,preview.draft)} · Esc to cancel</> : 'Drop on a purple + for a new section, inside a section to add the idea, or on the shelf.'

              : physicsWhisper && !inspect ? <b>{physicsWhisper.text}</b> : guide && !inspect ? <><b>{guide.title}</b> · {guide.hydration.actualWords}w · {hint} · ← → to resize</>
              : focusId && catalog[focusId] ? <>
                <b>Information coverage</b> · {catalog[focusId].label} · {focused ? 'In draft':'On shelf'}
                {focused && hasRequirements(catalog[focusId]) && <span> · Protected · {[
                  ...factOptions(catalog[focusId]).filter(f=>preservation(catalog[focusId]).facts.includes(f.id)).map(f=>f.label),
                  ...preservation(catalog[focusId]).phrases.map(q=>'“'+q+'”'),...(preservation(catalog[focusId]).exact?['whole sentence']:[])].join(' / ')}</span>}
                {focused && !hasRequirements(catalog[focusId]) && (catalog[focusId].sourceText===studySources[focusId]?cues[focusId]||[]:[]).map(cue=>{
                  const found=line.toLowerCase().includes(cue.toLowerCase());
                  return <span key={cue} className={found?'text-emerald-800':'text-amber-800'}>　{found?'✓':'−'} {cue}</span>
                })}
              </> :
              <><b>Information coverage</b> · {originalIds.filter(id=>!visibleShelf.includes(id)).length} of {originalIds.length} original ideas in draft　·　Hover over a block to check wording. Click for options.</>}
            {inspect && !dividerDrag && !blockDrag && catalog[inspect] && (()=>{
              const id=inspect,b=catalog[id],owner=hydratedSections.find(s=>s.blockIds.includes(id));
              const go=target=>commitDrop(current,dropPlan(current,{blockId:id,fromSectionId:owner?.id,originZone:owner?'bar':'shelf'},target,0,'sec-'+secIdCounterRef.current++));
              return <div className="pt-2">

                <PreservationEditor key={id} block={b} themeKey={owner?.themeKey||b.lastSectionKey} position={owner?owner.blockIds.indexOf(id):0}
                  sentence={owner?.hydration.sentencesById[id]||shelfWording(b).text}
                  onSave={next=>{remember(current);applyDraft({...current,catalog:{...catalog,[id]:next}})}}/>
                {owner&&<div style={{marginBottom:8}}><button type="button" style={{marginRight:6}} onClick={()=>{openSentenceResize(id);requestAnimationFrame(()=>sentenceHandleRefs.current[id]?.scrollIntoView({block:'center',behavior:'instant'}))}}>↔ Resize sentence</button><button type="button" disabled={!!preservation(b).exact} title={preservation(b).exact?'Unlock the whole sentence to add a wording':'Extend the available range with your own detail'} onClick={()=>setExpandBlock(id)}>＋ Add a longer wording</button></div>}

                <div className="flex flex-wrap gap-2 items-center">
                  {(owner||b.solid)&&<button disabled={!!owner?.locked} onClick={()=>{remember(current);applyDraft({...current,catalog:{...catalog,[id]:{...b,solid:!b.solid}}});showWhisper(b.solid?'Anchor removed':'Idea anchored in section');setInspect(null)}}>{b.solid?'Unpin idea':'Protect idea'}</button>}
                  <select aria-label="Move idea" disabled={!!owner?.locked} value="" onChange={e=>{
                    const v=e.target.value;
                    if(v.startsWith('before:')) go({type:'gap',beforeId:v.slice(7)});
                    else if(v) go(v==='tail'||v==='shelf'?{type:v}:{type:'section',sectionId:v});
                  }}>

                    <option value="">Move to…</option>
                    {sections.filter(s=>s.id!==owner?.id).map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
                    {owner&&sections.flatMap(s=>s.blockIds).length>1&&<option value="shelf">Shelf</option>}
                    <optgroup label="Create a new section">
                      {sections.map(s=><option key={s.id} value={'before:'+s.id}>New section before {s.title}</option>)}
                      <option value="tail">New section at end</option>
                    </optgroup>
                  </select>
                  <span>{owner?(hasRequirements(b)?'Checked requirements protect this idea.':b.solid?'Protected from automatic removal. Wording can shorten.':'Soft ideas can move to the shelf.'):'Outside the word count.'}</span>
                  <button className="ml-auto" onClick={()=>setInspect(null)}>Close</button>
                </div>
              </div>
            })()}
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200/95 px-6 py-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                {session.title}
              </span>
              <span className="text-[11px] text-slate-400">
              · Select words to protect them. Drag ↔ sideways to resize a sentence or up to anchor its idea.
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs font-semibold tabular-nums text-slate-500">
              {pendingChanges.length>0&&<button className="review-trigger" type="button" onClick={()=>openTool('review')}>
                Review changes · {pendingChanges.length}</button>}
              <span>{hydratedSections.length} sections · {totalActualWords} words</span>
            </div>
          </div>

          <ManuscriptSelection base={current} onSave={draft=>{remember(current);applyDraft(draft)}} onResize={openSentenceResize}/>
          {/* Clean Scholarly Abstract Divided Softly by Section */}
          <div className="space-y-4">
            {hydratedSections.map((sec, secIdx) => {
              const theme = SECTION_THEMES[sec.themeKey] || SECTION_THEMES.impact;
              const hyd = sec.hydration;

              // Check if user is hovering a Shelf block that popped out from THIS section!
              const showSectionGhostHere =
                hoveredOrigin?.sectionId === sec.id;

              return (
                <div
                  key={sec.id}
                  className={`pl-3.5 border-l-3 ${theme.marginRule} transition-colors`}
                >
                  <div className="flex items-center gap-2 mb-1 select-none">
                    <span className={`text-[11px] font-bold uppercase tracking-wide ${theme.headerText}`}>
                      {secIdx + 1}. {sec.title}
                    </span>
                    <span className="text-[10.5px] text-slate-400 tabular-nums">
                      ({hyd.actualWords}w · {sectionPreview?.inputSection.id===sec.id?sectionPreview.density+' · '+sectionPreview.wanted+'w target':densityLabel(hyd.actualWords,liveSectionBounds(sec,visibleCatalog).sourceWords)})
                    </span>
                  </div>

                  <p
                    className="text-[15px] leading-[1.75] text-slate-800"
                    style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                  >
                    {sec.blockIds.map((blkId) => {
                      const blk = catalog[blkId];
                      if (!blk) return null;
                      const sentence = hyd.sentencesById[blkId];
                      const isHovered = hoveredBlockId === blkId;
                      const isDimmed =
                        hoveredBlockId &&
                        !hoveredShelfBlock &&
                        hoveredBlockId !== blkId;

                      return (
                        <span key={blkId} className="sentence-with-handle">
                        <span
                        data-sentence={blkId} data-preview-wording={sentencePreview&&livePreview?.id===blkId?true:undefined} data-verbatim={preservation(blk).exact ? true : undefined} data-resize-active={resizeId===blkId||undefined}
                          tabIndex={0} aria-keyshortcuts="Shift+F10"
                          onKeyDown={e=>{
                            if(e.shiftKey && ['ArrowRight','ArrowLeft'].includes(e.key)){
                              const selection=window.getSelection();
                              if(selection && !e.currentTarget.contains(selection.anchorNode)){
                                const range=document.createRange();range.selectNodeContents(e.currentTarget);
                                range.collapse(e.key==='ArrowRight');selection.removeAllRanges();selection.addRange(range);
                              }
                            }
                          }}

                          onMouseEnter={() => handleHoverBlock(blkId, false)}
                          onMouseLeave={() => handleHoverBlock(null, false)}
                          title="Select wording for actions · Shift + F10 for sentence actions"
                          className={`inline rounded px-1 py-0.5 mr-1 transition-colors duration-150 ${
                            isHovered
                              ? `${theme.manuscriptHighlight} underline decoration-2 underline-offset-4 shadow-2xs`
                              : blk.solid && !hasRequirements(blk)
                              ? 'decoration-amber-400/80 underline decoration-1 underline-offset-4'
                              : ''
                          } ${isDimmed ? 'opacity-45' : ''}`}
                        >
                          <HighlightedWording text={sentence} phrases={preservation(blk).phrases}/>
                        </span><button type="button" className="sentence-handle" data-sentence-handle={blkId} disabled={!!sec.locked}
                          ref={el=>{sentenceHandleRefs.current[blkId]=el}}
                          aria-label={'Resize sentence · '+blk.label} aria-keyshortcuts="ArrowUp"
                          title="Drag sideways to resize. Pull up or press ↑ to anchor this idea. Click for length controls."
                          onKeyDown={e=>{if(e.key==='ArrowUp'){e.preventDefault();if(!e.repeat)anchorSentence(blkId)}}}
                          onPointerDown={e=>startSentenceGesture(e,blkId,'handle')} onPointerMove={dragSentenceHandle}
                          onPointerUp={e=>endSentenceGesture(false,e.pointerId)} onPointerCancel={e=>endSentenceGesture(true,e.pointerId)}
                          onLostPointerCapture={e=>endSentenceGesture(true,e.pointerId)}
                          onClick={e=>{if(e.detail===0||!suppressSentenceClick.current)openSentenceResize(blkId)}}/>
                        {anchorPreview?.id===blkId&&<span role="status" className="inline-block rounded bg-slate-900 px-2 py-0.5 font-sans text-xs text-white">
                          {blk.solid?'Already anchored':anchorPreview.ready?'↑ Release to anchor':'↑ Pull farther to anchor'}
                        </span>}<SentenceProtections block={blk} onRelease={next=>{
                            remember(current);applyDraft(sentencePatch(current,sec,blkId,{...blk,protection:next},sentence));openSentenceResize(blkId);
                          }}/>{' '}</span>
                      );
                    })}

                    {/* Translucent Ghost Callout when hovering a Shelf block squeezed out of this section */}
                    {showSectionGhostHere && (
                      <span
                        className={`inline-block align-baseline rounded-lg border border-dashed px-2.5 py-0.5 ml-1 text-[13.5px] italic ${theme.ghostCallout}`}
                      >
                        [Excluded on Shelf: “{shelfWording(hoveredShelfBlock).text}”]
                      </span>
                    )}
                  </p>
                  {sentenceControls(sec)}
                </div>
              );
            })}

            {/* Translucent Ghost Callout for Unplaced Notes (or popped blocks whose old section dissolved) */}
            {hoveredShelfBlock &&
              !hydratedSections.some(s=>s.id===hoveredOrigin?.sectionId) && (
                <div className="pl-3.5 border-l-3 border-dashed border-slate-400 py-1">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-0.5 font-sans">
                    Ghost Preview · Currently Sitting on Scratchpad Shelf
                  </div>
                  <p
                    className="text-[14.5px] italic text-slate-500 bg-slate-100/80 border border-dashed border-slate-300 rounded-lg px-3 py-1.5"
                    style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                  >
                    “{shelfWording(hoveredShelfBlock).text}” —{' '}
                    <span className="not-italic font-sans text-xs font-semibold text-slate-600">
                      Drag this pebble into a section bar or onto the right tail to include it.
                    </span>
                  </p>
                </div>
              )}
          </div>
        </section>
      </main>

      {draggedBlockObj && blockDrag?.active && (
        <div
          style={{
            left: blockDrag.curX,
            top: blockDrag.curY,
            transform: 'translate(-50%, -65%)'
          }}
          className={`fixed z-50 pointer-events-none px-3 py-1.5 rounded-xl shadow-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap ${draggedBlockObj.solid?'bg-slate-900 text-white border-2 border-amber-300':'bg-white text-slate-800 border border-dashed border-slate-400'}`}
        >
          {draggedBlockObj.solid&&<span className="w-2 h-2 rotate-45 bg-amber-300 inline-block" />}
          <span>{draggedBlockObj.label}</span>
          {blockDrag.originZone === 'manuscript' &&
            blockDrag.startY - blockDrag.curY >= 24 &&
            (!blockDrag.hoverTarget ||
              (blockDrag.hoverTarget.type === 'section' &&
                blockDrag.hoverTarget.sectionId === blockDrag.fromSectionId)) && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                <ArrowUp className="w-3 h-3 stroke-[3]" /> Release to Solidify!
              </span>
            )}
        </div>
      )}

      {/* ANIMATED POP-OUT TRAJECTORY PEBBLES (BAR -> TOP SHELF ARC)          */}
      {flyingPebbles.map((fp) => (
        <div
            key={fp.animId} data-flight=""
          style={{
            left: fp.launched ? fp.endX : fp.startX,
            top: fp.launched ? fp.endY : fp.startY,
            transform: `translate(-50%, -50%) scale(${fp.launched ? 1.02 : 0.92})`,
            opacity: fp.launched ? 0.96 : 1,
            transition:
              'left 520ms cubic-bezier(0.22, 1, 0.36, 1), top 520ms cubic-bezier(0.22, 1, 0.36, 1), transform 520ms ease'
          }}
          className="fixed z-50 pointer-events-none px-3 py-1.5 rounded-xl bg-amber-50 text-amber-950 border-2 border-amber-400 shadow-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
        >
          <span className="px-1.5 py-0.2 rounded bg-amber-500 text-white text-[10px] font-extrabold">
            {fp.reasonTag}
          </span>
          <span>{fp.label}</span>
        </div>
      ))}
    </div>
  );
}
