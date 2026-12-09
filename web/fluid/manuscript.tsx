import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  GripVertical,
  ArrowUp,
  Layers
} from 'lucide-react';
import { DEFAULT_WORD_LIMIT, SCALE_MAX_BASE, SECTION_THEMES, ContentBlock, createInitialCatalog, createInitialSections, INITIAL_SHELF_IDS, buildCustomBlock, countWords, factOptions, allowedWordings, preservation, hasRequirements, phraseRetained, shelfOrigin, shelfWording, computeSectionHydration, total, deltaLabel, restorableIdeas, squeeze, densityLabel, dropPlan, sentencePatch, lengthChoices, liveSentenceBounds, liveSectionBounds, nearestWording } from './model';
import { WordingEditor, BudgetFlag, BudgetEditor, HighlightedWording, SentenceProtections, ManuscriptSelection } from './editors';

import { DocumentTools } from './document-tools';
import { ManuscriptToolbar } from './manuscript-toolbar';
import { SentenceLengthHint, RewriteFeedback, type RewriteStatus } from './rewrite-feedback';
import { ReviewChanges } from './review-tools';
import { SentenceWordings } from './sentence-length';
import { SectionHeading, type SectionDrag } from './section-heading';
import { BarResizeGuides, type BarComparison, placeComparisons } from './bar-resize-feedback';
import { CardMoveMenu } from './card-move-menu';
import { CardStack, restingCardCenters } from './card-stack';
import {currentMarks, paperParagraphs} from './paper-layout';
import {WriteSentence} from './write-sentence';
import {editManuscriptSentence} from './model';

export function openManuscript(storage: Pick<Storage,'getItem'|'setItem'> = localStorage, sampleWordings=false) {
  const catalog=createInitialCatalog(sampleWordings);
  for(const b of Object.values(catalog)){b.originSectionKey=b.lastSectionKey;b.nativeChecked=true}
  const draft={catalog,sections:createInitialSections(),shelfIds:[...INITIAL_SHELF_IDS],wordLimit:DEFAULT_WORD_LIMIT};
  return (window as any).WordShiftFluidDocument.open(storage,draft,computeSectionHydration,factOptions);
}

// Changes elsewhere in the manuscript do not invalidate a section's wording or protections.
function sameDraftSection(left,right,id:string){
  const section=left.sections.find(s=>s.id===id);
  return !!section && right.sections.includes(section) && section.blockIds.every(key=>left.catalog[key]===right.catalog[key]);
}

export default function App({session}) {
  const [mode,setMode]=useState<'write'|'adjust'>(()=>new URLSearchParams(location.search).get('view')==='write'?'write':'adjust');
  const [wordDelta,setWordDelta]=useState(0);
  const [writingDirty,setWritingDirty]=useState(false);
  const activeWriting=useRef<{owner:string,id:string,original:string,text:string}|null>(null);
  const [writeError,setWriteError]=useState('');
  const caret=useRef<{id:string,offset:number}|null>(null);
  const [wordLimit,setWordLimit]=useState<number>(session.initial.wordLimit);
  const [storageError,setStorageError]=useState('');
  useEffect(()=>{
    const resume=(e:PageTransitionEvent)=>{if(e.persisted&&!session.isCurrent())window.location.reload()};
    window.addEventListener('pageshow',resume);return ()=>window.removeEventListener('pageshow',resume);
  },[session]);
  const [budgetOpen,setBudgetOpen]=useState(false);
  const [tool,setTool]=useState<'import'|'export'|'connection'|'review'|null>(null);

  function openTool(next:NonNullable<typeof tool>){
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
  const cardMoved=useRef(false);

  // DOM Refs for exact hit-testing and trajectory animations
  const barTrackRef = useRef(null);
  const [detailId,setDetailId]=useState<string|null>(null);
  const detailPanel=useRef<HTMLDivElement|null>(null);
  const detailOpener=useRef<HTMLElement|null>(null);
  const openSectionDetail=(id:string,opener:HTMLElement)=>{
    detailOpener.current=opener;
    setInspect(null);
    setDetailId(id);
  };
  function closeSectionDetail(){
    setDetailId(null);
    if(detailOpener.current?.isConnected)detailOpener.current.focus({preventScroll:true});
  }
  useEffect(()=>{
    if(!detailId)return;
    detailPanel.current?.focus({preventScroll:true});
    const outside=(e:PointerEvent)=>{
      // Leave the destination open when a card drag starts elsewhere.
      if(!detailPanel.current?.contains(e.target as Node)&&!(e.target as Element).closest('[data-section-inspect],[data-idea],[data-slim-idea]'))setDetailId(null);
    };
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[detailId]);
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
  const [sectionDrag,setSectionDrag]=useState<SectionDrag|null>(null);
  const sectionDomRefs = useRef({});
  const blockDomRefs = useRef({});
  const shelfSlotLandingRef = useRef(null);


  // Sync latest state into a ref so 60fps window pointer listeners never read stale closures
  const latestStateRef = useRef({ catalog, sections, shelfIds,wordLimit });


  const showWhisper = useCallback((text, tone = 'slate') => {
    if (whisperTimerRef.current) clearTimeout(whisperTimerRef.current);
    setPhysicsWhisper({ text, tone });
    whisperTimerRef.current = setTimeout(() => {
      setPhysicsWhisper(null);
    }, 3400);
  }, []);

  const [sectionPreview,setSectionPreview]=useState<ReturnType<typeof squeeze>|null>(null);
  const [history,setHistory]=useState([]);
  const [inspect,setInspect]=useState<{id:string,opener:HTMLElement}|null>(null);
  const [locatedId,setLocatedId]=useState<string|null>(null);
  const sentenceRefs=useRef<Record<string,HTMLSpanElement|null>>({});
  const suppressCardClick=useRef<string|null>(null);
  const [guideSec,setGuideSec]=useState(null);
  const activeBase=useRef(null);
  const [rewriteStatuses,setRewriteStatuses]=useState<RewriteStatus[]>([]);
  const pendingLuna=useRef(new Map<string,{controller:AbortController,base:typeof latestStateRef.current,editId:number,retained:boolean}>());
  const editSequence=useRef(0);
  const [livePreview,setLivePreview]=useState<{id:string,targetWords:number,scope:'sentence'|'section',wording?:string}|null>(null);
  const showRewrite=useCallback((status:RewriteStatus)=>{
    setRewriteStatuses(rows=>[...rows.filter(row=>row.sectionId!==status.sectionId),status]);
  },[]);
  const dismissRewrite=useCallback((id:string)=>{
    setRewriteStatuses(rows=>rows.filter(row=>row.sectionId!==id||row.state==='working'));
  },[]);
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
    const jobs=pendingLuna.current;
    return ()=>{probe.abort();for(const job of jobs.values())job.controller.abort();jobs.clear()};
  },[]);
  const cancelLuna=useCallback((sectionId?:string)=>{
    const jobs=pendingLuna.current;
    for(const [id,job] of jobs){
      if(sectionId!==undefined && sectionId!==id)continue;
      jobs.delete(id);
      job.controller.abort();
      if(!job.retained)setHistory(h=>h.filter(entry=>entry.id!==job.editId));
      setRewriteStatuses(rows=>rows.filter(row=>row.sectionId!==id));
    }
  },[]);
  const previousEdit=useRef(null);
  const displayDraft=useCallback(next=>{
    setSections(next.sections);setShelfIds(next.shelfIds);setCatalog(next.catalog);setWordLimit(next.wordLimit);
    latestStateRef.current=next;
  },[]);
  const project=useMemo(()=>session.project(),[session,sections,shelfIds,catalog,wordLimit]);
  const paperLayout=project.paperLayout || {};
  const pendingChanges=useMemo(()=>project.draft?(window as any).WordShiftDocument.pending(project):[],[project]);
  function replaceProject(next){
    const draft=session.replaceProject(next);
    recordReplacement(draft,project);
  }
  function recordReplacement(draft,previous){
    const before={id:++editSequence.current,draft:latestStateRef.current,project:previous};
    cancelLuna();setSectionPreview(null);setLivePreview(null);setRewriteStatuses([]);
    setStorageError('');setInspect(null);setResizeId(null);setExpandBlock(null);setGuideSec(null);
    setHistory(h=>[...h.slice(-39),before]);previousEdit.current=null;
    secIdCounterRef.current=Math.max(secIdCounterRef.current,(window as any).WordShiftDocument.nextSectionNumber(session.project()));
    const maxCustom=Math.max(0,...Object.keys(draft.catalog).map(id=>Number(/^custom-(\d+)$/.exec(id)?.[1])||0));
    customCounterRef.current=Math.max(customCounterRef.current,1+maxCustom);
    displayDraft(draft);
  }
  const applyDraft=useCallback((d,layout?)=>{
    const previous=latestStateRef.current;
    const next={...d,wordLimit:d.wordLimit??previous.wordLimit};
    const before=previousEdit.current;
    previousEdit.current=null;
    try{session.save(next,layout)}catch(error){
      setStorageError(error instanceof Error?error.message:'The draft could not be saved.');
      return false;
    }
    setStorageError('');
    for(const [id,job] of pendingLuna.current)if(!sameDraftSection(job.base,next,id))cancelLuna(id);
    setRewriteStatuses(rows=>rows.filter(row=>sameDraftSection(previous,next,row.sectionId)));
    setSectionPreview(preview=>preview&&next.sections.some(s=>s.id===preview.inputSection.id)?squeeze(next,preview.inputSection.id,preview.wanted):null);
    if(before)setHistory(h=>[...h.slice(-39),before]);
    displayDraft(next);
    return true;
  },[session,cancelLuna,displayDraft]);
  const remember=useCallback((draft,project?)=>{
    const entry={id:++editSequence.current,draft,project};
    previousEdit.current=entry;
    return entry.id;
  },[]);
  const rewriteLive=useCallback(async (base,owner,focusId:string|null,targetWords:number,committedEdit?:number,gestureWords?:number,previewLines?:Record<string,string>)=>{
    const scope=focusId?'sentence':'section';
    const ids=focusId?[focusId]:owner.blockIds;
    if(!ids.length || owner.locked)return;
    const labels=focusId?'Sentence':owner.title;
    const previous=computeSectionHydration(owner,base.catalog).sentencesById;
    const sentences=ids.map(id=>{
      const b=base.catalog[id],r=preservation(b),known=factOptions(b);
      const saved=previewLines?.[id]??(focusId?nearestWording(allowedWordings(b,owner.themeKey,owner.blockIds.indexOf(id)),previous[id],targetWords)?.text:undefined);
      return {id,text:previous[id],source:b.sourceText||b.tiers[0],exact:r.exact||undefined,
        previewText:!r.exact&&saved!==previous[id]?saved:undefined,
        meaning:r.facts.map(fid=>known.find(f=>f.id===fid)?.label||fid),
        phrases:r.phrases.map(text=>({text,count:r.phraseCounts?.[text]||1,edge:r.phraseEdges?.[text]}))};
    });
    cancelLuna(owner.id);
    const originalWords=sentences.reduce((sum,s)=>sum+countWords(s.text),0);
    const info={sectionId:owner.id,sectionTitle:owner.title,focusId,fromWords:gestureWords??originalWords,targetWords};
    let closestWords:number|null=null;
    function reportFailure(reason:string){
      const closest=closestWords===null?'unavailable':closestWords+' words';
      showRewrite({...info,state:'error',reason,closestWords,lines:[],
        message:labels+' · Target: '+targetWords+' words · Closest candidate: '+closest+' · '+reason+' Current wording kept.'});
    }
    if(ids.length>200 || targetWords>2000){reportFailure('A single rewrite supports up to 200 sentences and 2,000 target words.');return}
    if(targetWords===originalWords || sentences.every(s=>!!s.exact))return;
    if(focusId && !service.current.model){
      const block=base.catalog[focusId],text=previous[focusId],diff=targetWords-originalWords;
      const options=lengthChoices(block,owner,owner.blockIds.indexOf(focusId),text)
        .filter(option=>(option.words-originalWords)*diff>0)
        .sort((a,b)=>Math.abs(a.words-targetWords)-Math.abs(b.words-targetWords));
      if(!options.length){reportFailure('Connect a model or add another wording to resize this sentence.');return}
      remember(base);if(!applyDraft(sentencePatch(base,owner,focusId,block,options[0].text)))return;
      showRewrite({...info,state:'done',actualWords:options[0].words,lines:[],message:'Local wording · '+originalWords+' → '+options[0].words+' words'});return;
    }
    const controller=new AbortController();
    const editId=committedEdit??++editSequence.current;
    if(committedEdit===undefined)setHistory(h=>[...h.slice(-39),{id:editId,draft:base}]);
    pendingLuna.current.set(owner.id,{controller,base,editId,retained:committedEdit!==undefined});
    const editable=sentences.filter(s=>!s.exact);
    const remaining=targetWords-sentences.reduce((sum,s)=>sum+(s.exact?countWords(s.text):0),0);
    const budgets=remaining>=editable.length?(window as any).WordShiftDocument.planWordBudgets(editable,remaining):[];
    const pendingWords=Object.fromEntries(editable.map((s,i)=>[s.id,budgets[i]??null]));
    showRewrite({...info,state:'working',pendingWords,lines:[],message:labels+' · '+originalWords+' → '+targetWords+' words requested. Rewriting…'});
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
      const checked=sentences.reduce((n,s)=>n+(s.exact?0:new Set(s.meaning).size),0);
      if(!Array.isArray(result?.sentences)||result.sentences.length!==ids.length||
         !result.sentences.every((row,i)=>row?.id===ids[i]&&typeof row.text==='string'&&row.text.trim()))
        throw Error('The response did not contain wording for each requested sentence.');
      closestWords=result.sentences.reduce((sum,row)=>sum+countWords(row.text),0);
      if(result.model!==service.current.model)throw Error('The response model did not match the connected model.');
      if(result.targetWords!==targetWords)throw Error('The response target did not match the requested length.');
      if(result.verifiedMeanings<checked||(checked>0&&!Number.isInteger(result.verifiedMeanings)))
        throw Error('The response did not confirm '+(checked===1?'the selected meaning':'all '+checked+' selected meanings')+'.');
      const updatedBlocks:Record<string,ContentBlock>={},layout={...previous};
      let actual=0;
      sentences.forEach((input,index)=>{
        const proposal=result.sentences[index],b=base.catalog[input.id],r=preservation(b);
        if(r.exact&&proposal.text!==r.exact)throw Error('The rewrite changed a locked sentence.');
        if(!r.phrases.every(q=>phraseRetained(proposal.text,q,r)))throw Error('The rewrite changed protected words.');
        const text=proposal.text;
        actual+=countWords(text);
        layout[input.id]=text;
        updatedBlocks[input.id]={...b,extraWordings:[...new Set([...(b.extraWordings||[]),text])],
          extraFacts:{...b.extraFacts,[text]:[...new Set([...(b.extraFacts?.[text]||[]),...r.facts])]}};
      });
      if(actual!==result.actualWords)throw Error('The returned word count could not be verified.');
      if(pendingLuna.current.get(owner.id)?.controller!==controller)return;
      const latest=latestStateRef.current;
      if(!sameDraftSection(base,latest,owner.id)){cancelLuna(owner.id);return}
      const displayed=latest.sections.find(s=>s.id===owner.id);
      const oldLines=computeSectionHydration(displayed,latest.catalog).sentencesById;
      const changed=ids.some(id=>oldLines[id]!==layout[id]);
      const budget=Object.values<string>(layout).reduce((n,t)=>n+countWords(t),0);
      const revisedSection={...displayed,budgetWords:budget,authoredLayout:{budget,sentences:layout}};
      const withWording=draft=>({...draft,catalog:{...draft.catalog,...updatedBlocks},
        sections:draft.sections.map(s=>s.id===owner.id?revisedSection:s)});
      pendingLuna.current.delete(owner.id);
      const lines=sentences.map(s=>({id:s.id,label:base.catalog[s.id].label,before:oldLines[s.id],after:layout[s.id],
        meanings:s.meaning,phrases:s.phrases.map(p=>p.text),locked:!!s.exact,restored:result.sourceRestoredIds?.includes(s.id)===true}));
      const match=(window as any).WordShiftDocument.targetStatus(targetWords,actual);
      if(!match.met){
        if(committedEdit===undefined)setHistory(h=>h.filter(entry=>entry.id!==editId));
        if(!result.approximate || !changed){
          reportFailure('The model did not produce a different verified wording within the requested range.');
          return;
        }
        const note='Target '+targetWords+' words (±'+match.tolerance+'). The closest verified wording is '+actual+' words.';
        showRewrite({...info,state:'offered',closestWords:actual,lines,message:note+' Your current wording is still in place.',
          useCandidate:()=>{
            const current=latestStateRef.current;
            if(!sameDraftSection(latest,current,owner.id)||pendingLuna.current.has(owner.id))return;
            remember(current);
            if(applyDraft(withWording(current)))showRewrite({...info,state:'done',actualWords:actual,approximate:true,lines,
              message:'Applied the '+actual+'-word alternative you chose. '+note+' Undo is available.'});
          }});
        return;
      }
      if(changed){
        if(!applyDraft(withWording(latest))){
          if(committedEdit===undefined)setHistory(h=>h.filter(entry=>entry.id!==editId));
          reportFailure('The revised wording could not be saved.');
          return;
        }
        // Undo follows gesture order even if different sections finish in reverse order.
        setHistory(h=>h.map(entry=>entry.id>editId && sameDraftSection(base,entry.draft,owner.id)?
          {...entry,draft:withWording(entry.draft)}:entry));
      }else if(committedEdit===undefined)setHistory(h=>h.filter(entry=>entry.id!==editId));
      showRewrite({...info,state:'done',actualWords:actual,approximate:result.approximate,lines,message:labels+' · '+originalWords+' → '+actual+' words, target '+targetWords+' · '+result.model+
        (result.usedSavedPreview?' · checked and applied the saved preview':'')+
        (checked?' · '+checked+' protected meaning'+(checked===1?'':'s')+' checked':'')+(changed||committedEdit!==undefined?' · Undo available':' · current wording retained')});
    }catch(err){
      if(controller.signal.aborted||pendingLuna.current.get(owner.id)?.controller!==controller)return;
      pendingLuna.current.delete(owner.id);
      if(committedEdit===undefined)setHistory(h=>h.filter(entry=>entry.id!==editId));
      reportFailure(err instanceof Error?err.message:'Connection failed.');
    }
  },[applyDraft,remember,cancelLuna,showRewrite]);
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
    if(activeBase.current || blockDrag){cancel();return;}
    if(!history.length)return;
    const prev=history[history.length-1];
    for(const [id,job] of pendingLuna.current)if(job.editId===prev.id)cancelLuna(id);
    if(prev.project){
      try{cancelLuna();displayDraft(session.replaceProject(prev.project));setStorageError('');setRewriteStatuses([]);setInspect(null);setResizeId(null);}
      catch(e){setStorageError(String(e));return}
    }else if(!restore(prev.draft))return;
    setHistory(h=>h.filter(entry=>entry.id!==prev.id));showWhisper('Undone · '+total(prev.draft)+' words','indigo');
  };
  useEffect(()=>{
    const key=e=>{
      if(e.target.closest?.('dialog'))return;
      if(e.key==='Escape'){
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
  const [protectionNotice,setProtectionNotice]=useState('');
  const sentenceGesture=useRef(null);
  const suppressSentenceClick=useRef(false);
  const [anchorPreview,setAnchorPreview]=useState<{id:string,ready:boolean}|null>(null);
  const setAnchor=useCallback((id:string,solid:boolean)=>{
    const base=latestStateRef.current,block=base.catalog[id];
    const owner=base.sections.find(s=>s.blockIds.includes(id));
    if(!block||!owner||owner.locked)return;
    if(!!block.solid===solid){if(solid)showWhisper('This idea is already anchored.');return}
    remember(base);
    if(!applyDraft({...base,catalog:{...base.catalog,[id]:{...block,solid}}}))return;
    if(solid){setJustSolidifiedId(id);setTimeout(()=>setJustSolidifiedId(null),850)}
    showWhisper((solid?'Anchored · ':'Anchor removed · ')+block.label,'indigo');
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
      if(targetWords!==gesture.targetWords)cancelLuna(owner.id);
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
    if(g.axis==='vertical'&&g.anchorReady)setAnchor(g.id,true);
    else if(g.axis==='horizontal'&&g.targetWords!==g.words){
      const latest=latestStateRef.current,owner=latest.sections.find(s=>s.id===g.owner.id&&s.blockIds.includes(g.id));
      if(owner)void rewriteLive(latest,owner,g.id,g.targetWords);
    }
  },[rewriteLive,setAnchor]);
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
    if(sec.locked)return null;
    const id=resizeId,block=catalog[id],text=sentenceGesture.current?.id===id?sentenceGesture.current.originalText:sec.hydration.sentencesById[id];
    const n=countWords(text),p=preservation(block),{min,max}=liveSentenceBounds(block,text);
    const target=livePreview?.id===id?livePreview.targetWords:n;
    const index=sec.blockIds.indexOf(id);
    return <div id={'sentence-length-'+id} className="sentence-controls" role="group" aria-label="Adjust one sentence">
      <div className="sentence-heading"><strong>Sentence length</strong><span>{block.label}</span>
        <b aria-live="polite">{target===n?n+' words':n+' → '+target+' words'}</b>
        <button className="sentence-close" aria-label="Close sentence length" onClick={()=>{setResizeId(null);sentenceHandleRefs.current[id]?.focus({preventScroll:true})}}>×</button>
      </div>
      <div className="length-status">{p.exact?'Sentence locked. Use the Verbatim badge to unlock it.':
        service.current.model?'Release to request wording at the target length.':'Release to use the closest saved length in this direction.'}</div>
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
      <button type="button" disabled={!!p.exact} onClick={()=>setExpandBlock(id)}>Add a longer wording</button>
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
  const sentenceHints=useMemo(()=>{
    const hints=new Map<string,{before?:string,delta?:number}>();
    if(!livePreview)return hints;
    const focus=livePreview.scope==='sentence'?livePreview.id:null;
    const start=sections.find(s=>focus?s.blockIds.includes(focus):s.id===livePreview.id);
    const section=hydratedSections.find(s=>s.id===start?.id);
    if(!start||!section||start.locked)return hints;
    const original=computeSectionHydration(start,catalog);
    if(livePreview.targetWords===(focus?countWords(original.sentencesById[focus]):original.actualWords))return hints;
    const lines=section.hydration.sentencesById;
    const editable=[];
    let remaining=livePreview.targetWords;
    for(const id of focus?[focus]:section.blockIds){
      const block=visibleCatalog[id],rules=preservation(block);
      if(rules.exact){remaining-=countWords(lines[id]);continue}
      const before=original.sentencesById[id]??'';
      if(before!==lines[id])hints.set(id,{before});
      const text=sectionPreview?.inputSection.authoredLayout.sentences[id]??before;
      editable.push({id,text,meaning:factOptions(block).filter(f=>rules.facts.includes(f.id)).map(f=>f.label),
        phrases:rules.phrases.map(p=>({text:p,count:rules.phraseCounts?.[p]??1,edge:rules.phraseEdges?.[p]}))});
    }
    if(editable.length && remaining>=editable.length){
      const budgets=(window as any).WordShiftDocument.planWordBudgets(editable,remaining);
      editable.forEach((row,i)=>{
        const delta=budgets[i]-countWords(lines[row.id]);
        if(delta && !hints.has(row.id))hints.set(row.id,{delta});
      });
    }
    return hints;
  },[livePreview,sectionPreview,sections,catalog,visibleCatalog,hydratedSections]);

  const totalActualWords = useMemo(() => {
    return hydratedSections.reduce((sum, s) => sum + s.hydration.actualWords, 0);
  }, [hydratedSections]);

  const spanWords=sec=>sectionPreview?.inputSection.id===sec.id?sectionPreview.wanted:sec.hydration.actualWords;
  const comparisons:BarComparison[]=[];
  let totalVisualBarWords=0;
  for(const section of hydratedSections){
    const status=rewriteStatuses.find(row=>row.sectionId===section.id);
    const preview=dividerDrag?.secId===section.id&&livePreview?.scope==='section'&&livePreview.id===section.id;
    if(preview || (status && !status.focusId)){
      comparisons.push({id:section.id,title:section.title,start:totalVisualBarWords,
        density:preview?sectionPreview?.density:undefined,
        reference:preview?dividerDrag.startBudget:section.hydration.actualWords,
        target:preview?livePreview.targetWords:status.targetWords,state:preview?'preview':status.state});
    }
    totalVisualBarWords+=spanWords(section);
  }
  // A target can extend into a neighbour or beyond the current draft. Keep its endpoint on the axis.
  const scaleMaxWords=Math.min(Number.MAX_SAFE_INTEGER,Math.max(totalVisualBarWords,
    dividerDrag?.scaleWords??limitPreview?.domain??Math.max(SCALE_MAX_BASE,totalVisualBarWords*1.12,wordLimit*1.12),
    ...comparisons.map(c=>c.start+Math.max(c.reference,c.target))));
  const barFeedback=placeComparisons(comparisons,scaleMaxWords,axisWidth);

  const limitLeftPct = 100*(visibleLimit/scaleMaxWords);
  const ticksTarget=Math.max(2,Math.min(4,Math.floor(axisWidth/100)));
  const rough=scaleMaxWords/ticksTarget, magnitude=10**Math.floor(Math.log10(rough));
  const tickStep=magnitude*([1,2,2.5,5,10].find(step=>step>=rough/magnitude)??10);
  const rulerTicks=Array.from({length:Math.floor(scaleMaxWords/tickStep)+1},(_,i)=>i*tickStep);
  const minorStep=tickStep/4;
  const minorTicks=Array.from({length:Math.floor(scaleMaxWords/minorStep)},(_,i)=>i+1)
    .filter(i=>i%4!==0).map(i=>i*minorStep);
  const sectionDetails=hydratedSections.find(sec=>sec.id===detailId);
  const segmentPixels=sec=>spanWords(sec)*axisWidth/scaleMaxWords;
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
    const freshCat=createInitialCatalog(true);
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
    if(!start||start.locked){setSectionPreview(null);return}
    const fromWords=computeSectionHydration(start,base.catalog).actualWords;
    if(fromWords===targetWords){setSectionPreview(null);return}
    const plan=squeeze(base,secId,targetWords),input=plan.inputSection;
    setCompletedGestures(g=>({...g,squeeze:true}));
    if(connection.endsWith(' · ready')&&input.blockIds.some(id=>!preservation(plan.draft.catalog[id]).exact)
        &&targetWords!==input.budgetWords){
      let committedEdit:number|undefined;
      if(plan.membershipChanged){
        committedEdit=remember(base);
        if(!applyDraft(plan.draft)){setSectionPreview(null);return}
      }
      setSectionPreview(null);
      const previewSection=plan.draft.sections.find(s=>s.id===secId);
      const previewLines=computeSectionHydration(previewSection,plan.draft.catalog).sentencesById;
      void rewriteLive(latestStateRef.current,input,null,targetWords,committedEdit,fromWords,previewLines);
      return;
    }
    const after=plan.draft.sections.find(s=>s.id===secId);
    if(plan.membershipChanged||after.budgetWords!==fromWords){
      remember(base);if(!applyDraft(plan.draft))return;
      showRewrite({sectionId:secId,sectionTitle:start.title,focusId:null,state:'done',fromWords,targetWords,actualWords:after.budgetWords,
        lines:[],message:'Applied the available wording and shelf placement · '+after.budgetWords+' words'});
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
    e.preventDefault();e.stopPropagation();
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
      cancelLuna(drag.secId);
      lastTarget=targetWords;
      const plan=squeeze(latestStateRef.current,drag.secId,targetWords);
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
      commitSqueeze(latestStateRef.current,drag.secId,targetWords);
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
    e.preventDefault();cancelLuna(sec.id);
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
    if (!e.isPrimary || e.button!==0 || dividerDrag || blockDrag || sectionDrag) return;
    cardMoved.current=false;
    suppressCardClick.current=null;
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
      rows:Object.fromEntries(Object.entries<HTMLElement>(sectionDomRefs.current).filter(([,el])=>el)
        .map(([id,el])=>[id,restingCardCenters(el)])),
      detailRows:detailPanel.current ? restingCardCenters(detailPanel.current) : [],
      active: false,
      hoverTarget: null
    });
  };

  // The shelf, section bar, and manuscript share the same drop plan.
  const hitTestDropZones = useCallback((x, y,drag) => {
    const pad = 8;
    function inSection(sectionId:string,el:HTMLElement,top:number,rows:ReturnType<typeof restingCardCenters>) {
      const previous=drag.hoverTarget;
      if(previous?.type==='section' && previous.sectionId===sectionId) {
        const slot=el.querySelector('[data-card-slot]')?.getBoundingClientRect();
        if(slot?.height && y>=slot.top && y<=slot.bottom)return previous;
      }
      return {type:'section',sectionId,beforeBlockId:rows.find(row=>row.id!==drag.blockId && y-top<row.center)?.id??null};
    }
    if (shelfZoneRef.current) {
      const r = shelfZoneRef.current.getBoundingClientRect();
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) {
        return { type: 'shelf' };
      }
    }

    const el=detailPanel.current;
    if(el){
      const id=el.dataset.slimSection;
      const r=el.getBoundingClientRect();
      if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom){
        const gap=el.querySelector('[data-detail-gap]')?.getBoundingClientRect();
        if(gap&&x>=gap.left&&x<=gap.right&&y>=gap.top&&y<=gap.bottom)return {type:'gap',beforeId:id};
        return inSection(id,el,r.top,drag.detailRows);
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
        return inSection(sec.id,el,r.top,drag.rows[sec.id]??[]);
      }
    }

    if (drag.originZone === 'shelf') {
      const paper = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-manuscript-section]');
      const sectionId = paper?.dataset.manuscriptSection;
      if (sectionId) {
        const previous = drag.hoverTarget;
        if (previous?.paperHeight && previous.sectionId === sectionId) return previous;
        return {type:'section', sectionId, beforeBlockId:null, paperHeight:paper.getBoundingClientRect().height};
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

      if (!cardMoved.current && dist < 5) return;

      if (!cardMoved.current) {
        cardMoved.current=true;
        suppressCardClick.current=blockDrag.blockId;
        setHoveredBlockId(null);
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
        if(e.pointerType==='touch') barTrackRef.current?.setPointerCapture(e.pointerId);
      }

      const target = hitTestDropZones(e.clientX, e.clientY,blockDrag);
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
      if(!cardMoved.current)return;
      const target=hitTestDropZones(e.clientX,e.clientY,blockDrag);
      const base=latestStateRef.current;
      const plan=dropPlan(base,blockDrag,target,e.clientY,'sec-'+secIdCounterRef.current);
      if(!plan)return;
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
    if(!applyDraft(plan.draft))return;
    setInspect(null);setHoveredBlockId(null);
    if(plan.anchor){setJustSolidifiedId(plan.anchor);setTimeout(()=>setJustSolidifiedId(null),850)}
    setCompletedGestures(g=>({...g,displaceOrTail:true}));
    showWhisper(plan.label+' · '+deltaLabel(total(plan.draft)-total(base)),'indigo');
  }
  function reorderSection(id:string,targetId:string,side:'before'|'after') {
    const base=latestStateRef.current;
    const index=base.sections.findIndex(s=>s.id===id);
    const targetIndex=base.sections.findIndex(s=>s.id===targetId);
    if(index<0 || targetIndex<0 || id===targetId) return;
    const position=targetIndex+(side==='after'?1:0)-(index<targetIndex?1:0);
    if(index===position)return;
    const reordered=[...base.sections];
    const [section]=reordered.splice(index,1);
    reordered.splice(position,0,section);
    remember(base);
    if(!applyDraft({...base,sections:reordered}))return;
    setInspect(null);
    setGuideSec(null);
    showWhisper(section.title+' moved to position '+(position+1)+' of '+reordered.length,'indigo');
  }
  function stepSection(id:string,delta:number) {
    const all=latestStateRef.current.sections;
    const neighbor=all[all.findIndex(sec=>sec.id===id)+delta];
    if(neighbor)reorderSection(id,neighbor.id,delta>0?'after':'before');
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
    !blockDrag?.active && hoveredBlockId && shelfIds.includes(hoveredBlockId) ? catalog[hoveredBlockId] : null;

  const hoveredOrigin=hoveredShelfBlock?shelfOrigin(hoveredShelfBlock,sections):null;
  const draggedBlockObj = blockDrag?.active ? catalog[blockDrag.blockId] : null;
  const current=latestStateRef.current;
  const dropTarget=blockDrag?.hoverTarget;
  const pullToAnchor=blockDrag?.originZone==='manuscript' && blockDrag.startY-blockDrag.curY>=24;
  const preview=useMemo(()=>blockDrag?.active && dropPlan(current,blockDrag,dropTarget,blockDrag.curY,'sec-'+secIdCounterRef.current),
    [current,blockDrag?.active,blockDrag?.blockId,dropTarget?.type,dropTarget?.sectionId,dropTarget?.beforeBlockId,dropTarget?.beforeId,pullToAnchor]);
  const placement=preview && !preview.anchor ? preview.draft : null;
  const paperSections=useMemo(()=>placement ? placement.sections.map(sec=>({...sec,hydration:computeSectionHydration(sec,placement.catalog)}))
    : hydratedSections,[placement,hydratedSections]);
  const displayedWords=placement ? paperSections.reduce((sum,sec)=>sum+sec.hydration.actualWords,0)
    : totalVisualBarWords+(mode==='write'?wordDelta:0);
  const isWithinLimit=displayedWords<=visibleLimit;
  function slotCard(id:string) {
    return <span key={'slot-'+id} data-card-slot={id} aria-hidden="true">{catalog[id].label}</span>;
  }
  const growOwner=expandBlock&&sections.find(s=>s.blockIds.includes(expandBlock));
  const guide=hydratedSections.find(s=>s.id===(dividerDrag?.secId||guideSec));
  const hint=guide?squeeze(current,guide.id,computeSectionHydration(current.sections.find(s=>s.id===guide.id),catalog).actualWords).hint:'';
  function showSentence(id:string) {
    const sentence=sentenceRefs.current[id];
    if(!sentence)return;
    setInspect(null);setDetailId(null);setResizeId(null);setHoveredBlockId(null);
    setLocatedId(id);
    sentence.focus({preventScroll:true});
    sentence.scrollIntoView({block:'center',inline:'nearest'});
  }
  const coreControl=(id:string,locked:boolean)=><label className="core-control" title={catalog[id].solid?'Remove Solid Core anchor':'Anchor in section to prevent squeeze-out'}>
    <input type="checkbox" checked={!!catalog[id].solid} disabled={locked}
      aria-label={'Solid Core · '+catalog[id].label} onChange={e=>setAnchor(id,e.currentTarget.checked)}/>
  </label>;
  function focusWriting(owner:string,id:string,text:string) {
    activeWriting.current={owner,id,original:text,text};
    caret.current={id,offset:caret.current?.id===id?caret.current.offset:0};
  }
  function trackWriting(id:string,text:string) {
    const edit=activeWriting.current;
    if(!edit || edit.id!==id) return;
    edit.text=text;
    setWritingDirty(text!==edit.original);
    if(text!==edit.original) {
      if(pendingLuna.current.has(edit.owner)) cancelLuna(edit.owner);
      setWriteError('');
    }
    if(text.length<=300000) setWordDelta(countWords(text)-countWords(edit.original));
    else setWriteError('Use up to 300,000 characters for a manuscript.');
  }
  function finishWriting(id:string,text:string) {
    const edit=activeWriting.current;
    activeWriting.current=null;setWordDelta(0);setWritingDirty(false);
    if(!edit || edit.id!==id || text===edit.original) return true;
    const base=latestStateRef.current;
    const owner=base.sections.find(s=>s.id===edit.owner);
    try {
      if(!owner || (computeSectionHydration(owner,base.catalog).sentencesById[id]??'')!==edit.original)
        throw Error('This sentence changed while you were editing. Its latest wording is on the page.');
      const before=session.project();
      const next=editManuscriptSentence(base,owner,id,text,customCounterRef.current);
      const layout=before.paperLayout;
      if(layout?.[id]) {
        if(text) layout[id]={...layout[id],marks:currentMarks(layout[id],text),source:text};
        else delete layout[id];
      }
      remember(base,session.project());
      if(!applyDraft(next,layout)) return false;
      if(!base.catalog[id]) customCounterRef.current++;
      setWriteError('');
      return true;
    } catch(e) {
      setWriteError(e instanceof Error?e.message:'Could not apply this edit.');
      return false;
    }
  }
  function blurWriting() {
    if(document.activeElement instanceof HTMLElement && document.activeElement.hasAttribute('data-write-sentence'))
      document.activeElement.blur();
  }
  useEffect(()=>{
    const onHidden=()=>{if(document.visibilityState==='hidden') blurWriting();};
    window.addEventListener('pagehide',blurWriting);
    document.addEventListener('visibilitychange',onHidden);
    return ()=>{window.removeEventListener('pagehide',blurWriting);document.removeEventListener('visibilitychange',onHidden);};
  },[]);
  function changeView(next:'write'|'adjust') {
    if(mode===next) return;
    blurWriting();
    activeWriting.current=null;setWordDelta(0);setWritingDirty(false);
    setInspect(null);setResizeId(null);setDetailId(null);setHoveredBlockId(null);setGuideSec(null);
    const url=new URL(location.href);
    if(next==='write') url.searchParams.set('view','write'); else url.searchParams.delete('view');
    window.history.replaceState(window.history.state,'',url);
    setMode(next);
  }
  useEffect(()=>{
    const capture=()=>{
      const s=window.getSelection();
      const node=s?.anchorNode;
      if(!s?.isCollapsed || !node || !s.rangeCount) return;
      const span=(node instanceof Element?node:node.parentElement)?.closest<HTMLElement>('[data-write-sentence],[data-sentence]');
      if(!span) return;
      const r=s.getRangeAt(0).cloneRange();r.selectNodeContents(span);r.setEnd(node,s.anchorOffset);
      caret.current={id:span.dataset.writeSentence||span.dataset.sentence,offset:r.toString().length};
    };
    document.addEventListener('selectionchange',capture);
    return ()=>document.removeEventListener('selectionchange',capture);
  },[]);
  React.useLayoutEffect(()=>{
    if(!caret.current) return;
    const {id,offset}=caret.current;
    const attr=mode==='write'?'data-write-sentence':'data-sentence';
    const el=document.querySelector<HTMLElement>('['+attr+'="'+CSS.escape(id)+'"]');
    if(!el) return;
    el.focus({preventScroll:true});
    if(mode==='write') {
      const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      const range=document.createRange();range.selectNodeContents(el);range.collapse(false);
      let pos=offset,node:Node|null;
      while(node=walker.nextNode()){
        if(pos<=node.textContent.length){range.setStart(node,pos);range.collapse(true);break;}
        pos-=node.textContent.length;
      }
      const s=window.getSelection();s?.removeAllRanges();s?.addRange(range);
    }
  },[mode]);
  async function copyCurrentText() {
    blurWriting();
    const saved=session.project(),D=(window as any).WordShiftDocument;
    const paragraphs=saved.sections.map(s=>D.workingText(saved,s.id).trim()).filter(Boolean);
    const text=paragraphs.join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const previous=document.activeElement as HTMLElement;
      const field=document.createElement('textarea');
      field.value=text;field.className='sr-only';document.body.appendChild(field);
      try {field.select();if(!document.execCommand('copy')) throw Error('Clipboard unavailable.');}
      finally {field.remove();previous?.focus({preventScroll:true});}
    }
    return paragraphs.reduce((sum,t)=>sum+countWords(t),0);
  }
  function writer(section,id:string,text:string) {
    return <WriteSentence id={id} text={text} marks={currentMarks(paperLayout[id],text)}
      onActivate={()=>focusWriting(section.id,id,text)} onEdit={trackWriting} onCommit={finishWriting}/>;
  }
  const access=(id:string,onShelf:boolean)=>({
    'aria-label':(onShelf?'Move idea · ':'Show sentence · ')+catalog[id].label,
    title:onShelf?'Choose a destination, or drag this idea':'Show sentence · right-click or Shift+F10 for placement',
    'aria-keyshortcuts':'Shift+F10',
    onClick:e=>{
      if(e.detail>0&&suppressCardClick.current===id){suppressCardClick.current=null;return}
      if(onShelf)setInspect({id,opener:e.currentTarget});else showSentence(id);
    },
    onContextMenu:e=>{e.preventDefault();setInspect({id,opener:e.currentTarget})},
    onFocus:()=>handleHoverBlock(id,onShelf),onBlur:()=>handleHoverBlock(null),
    onKeyDown:e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){
      e.preventDefault();setInspect({id,opener:e.currentTarget});
    }}
  });

  return (
    <div
      className="fusion-workspace min-h-screen flex flex-col" data-work-mode={mode}
    >


      <ManuscriptToolbar mode={mode} onMode={changeView} onCopy={copyCurrentText} title={session.title}
        words={displayedWords}
        previewing={!!livePreview||!!placement} limit={visibleLimit} connection={connection}
        generating={rewriteStatuses.filter(s=>s.state==='working').length}
        dragging={!!dividerDrag||!!blockDrag} canUndo={history.length>0||writingDirty} openBudget={()=>setBudgetOpen(true)} undo={undo}
        openTool={openTool} tried={completedGestures} loadStudy={handleResetDemo} loadGrant={loadGrantExample}/>
      {tool==='review'&&<ReviewChanges project={project} onApply={replaceProject} onClose={()=>setTool(null)}/>}
      {tool&&tool!=='review'&&<DocumentTools key={tool} tool={tool} project={project} onImport={replaceProject}
        onConnection={(settings,token)=>{cancelLuna();updateConnection(settings,token)}} onClose={()=>setTool(null)}/>}
      {growOwner&&<WordingEditor key={expandBlock} block={catalog[expandBlock]} owner={growOwner} base={current}
        onClose={()=>setExpandBlock(null)} onSave={d=>{remember(current);applyDraft(d);setExpandBlock(null);showWhisper('Wording added · '+total(d)+' words','indigo')}}/>}
      {budgetOpen&&<BudgetEditor initial={wordLimit} actual={totalActualWords} onClose={()=>setBudgetOpen(false)} onSave={n=>{
        commitWordLimit(n);
        setBudgetOpen(false);
      }}/>}


      <main className="fusion-desk w-full flex-1 flex flex-col">
        {session.notices?.length>0&&<p role="status" className="ms-notice">{session.notices.join(' ')}</p>}
        {storageError&&<p role="alert" className="ms-notice">Could not save this edit. {storageError}</p>}
        {writeError&&<p role="alert" className="ms-notice">{writeError}</p>}
        <section
          ref={shelfZoneRef}
          aria-label="Shelf" className="fusion-shelf"
          data-drop-active={blockDrag?.active && blockDrag.hoverTarget?.type === 'shelf' || undefined}
        >
          <h2 className="sr-only">Shelf</h2>

          <div className="fusion-shelf-items">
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
                <button
                  type="button" key={id}
                  ref={(el) => {
                    blockDomRefs.current[id] = el;
                  }}
                  data-idea={id} data-solid={!!blk.solid} data-shelf-preview={sectionPreview?.removed.includes(id)||undefined} {...access(id,true)}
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
                    {estWords}w
                  </span>
                  {origin && (
                    <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                      {origin.kind==='manual'?'Moved from':origin.kind==='squeeze'?'Squeezed out of':'Displaced from'} {origin.title}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Minimalist Ghost Input Slot (Zero Buttons — Type & Press Enter) */}
            <input
              type="text"
              value={ghostInput}
              onChange={(e) => setGhostInput(e.target.value)}
              onKeyDown={handleGhostInputKeyDown}
              aria-label="New idea" maxLength={450} placeholder="Add idea…"
              className="flex-1 min-w-[250px] max-w-[340px] bg-transparent hover:bg-white/60 focus:bg-white text-xs text-slate-800 placeholder:text-slate-400 placeholder:italic px-3 py-1.5 rounded-xl border border-dashed border-slate-300 focus:border-slate-600 focus:outline-none transition-colors"
            />
          </div>
        </section>

        <section aria-label="Section lengths" className="fusion-instrument relative">
              {hydratedSections.some(sec=>segmentPixels(sec)<24)&&
                <select aria-label="Find a narrow section" value="" data-section-inspect=""
                  className="px-2 py-1 rounded border border-slate-300 text-slate-700 bg-white"
                  onChange={e=>openSectionDetail(e.currentTarget.value,e.currentTarget)}>
                  <option value="" disabled>Find a narrow section…</option>
                  {hydratedSections.filter(sec=>segmentPixels(sec)<24).map(sec=><option key={sec.id} value={sec.id}>{sec.title}</option>)}
                </select>}
          <div className="instrument"><div data-budget-scale={scaleMaxWords} className="relative pb-1 select-none"
            style={{'--comparison-height':barFeedback.height+'px'} as React.CSSProperties}>
            <div data-budget-marker="on-scale" style={{left:limitLeftPct+'%', '--flag-ink':isWithinLimit?'#087451':'#b42328'} as React.CSSProperties}>
              <div style={{position:'absolute',width:0,height:'100%',top:0,
                '--flag-shift':limitLeftPct<12?'0%':limitLeftPct>88?'-100%':'-50%'} as React.CSSProperties}>
                <BudgetFlag value={visibleLimit} domain={scaleMaxWords} track={barTrackRef} onPreview={setLimitPreview}
                  onCommit={commitWordLimit} onEdit={()=>setBudgetOpen(true)} disabled={!!dividerDrag||!!blockDrag}/>
              </div>
            </div>

            {/* Main Proportional Bar Track */}
            <div
              data-track="" data-small-only={hydratedSections.every(sec=>segmentPixels(sec)<48)} ref={barTrackRef}
              data-ordering={sectionDrag ? true : undefined}
              className="relative min-h-[126px] w-full rounded-xl bg-slate-100/90 border border-slate-300 flex items-stretch overflow-visible"
            >
              <BarResizeGuides guides={barFeedback.guides}/>
              {sectionDrag && <span aria-hidden="true" data-section-slot=""
                style={{left:sectionDrag.slotLeft,width:sectionDrag.slotWidth}}/>}
              {/* Over-Budget Warning Zone beyond 180w */}
              <div
                className="absolute top-0 bottom-0 right-0 overbudget-hatch rounded-r-xl pointer-events-none flex items-end justify-end p-2"
                style={{ left: `${limitLeftPct}%` }}
              />

              {/* Active Colored Section Containers */}
              {hydratedSections.map((sec, secIdx) => {
                const theme = SECTION_THEMES[sec.themeKey] || SECTION_THEMES.impact;
                const hyd = sec.hydration;
                const displaySpanWords=spanWords(sec);
                const rewrite=rewriteStatuses.find(status=>status.sectionId===sec.id);
                const widthPct=displaySpanWords/scaleMaxWords*100;
                const tiny=segmentPixels(sec)<48;
                let shift=0;
                if(sectionDrag) {
                  const {from,to,slotWidth}=sectionDrag;
                  if(from<secIdx && secIdx<=to) shift=-slotWidth;
                  if(to<=secIdx && secIdx<from) shift=slotWidth;
                }
                const headingProps={id:sec.id,title:(secIdx+1)+': '+sec.title,tiny,expanded:detailId===sec.id,
                  onOpen:(opener:HTMLButtonElement)=>detailId===sec.id?closeSectionDetail():openSectionDetail(sec.id,opener),
                  onStep:(delta:number)=>stepSection(sec.id,delta),onPreview:setSectionDrag,
                  onMove:(targetId:string,side:'before'|'after')=>reorderSection(sec.id,targetId,side)};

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
                // Keep the bar at rest while the insertion is previewed below it.
                const barPlacement=placement && dropTarget?.type==='section' && !dropTarget.paperHeight;
                const inserting=isDropHovered && !!barPlacement;
                const cards=barPlacement
                  ? placement.sections.find(s=>s.id===sec.id)?.blockIds??[] : sec.blockIds;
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
                  <div data-segment={sec.id} data-tiny={tiny} data-compact={segmentPixels(sec)<130} title={sec.title+' · '+hyd.actualWords+' words'}
                    data-rewrite-state={dividerDrag?.secId===sec.id?'preview':rewrite?.state}
                    data-order-source={sectionDrag?.id===sec.id || undefined}
                    ref={(el) => {
                      sectionDomRefs.current[sec.id] = el;
                    }}
                    style={{
                      width: `${widthPct}%`,
                      transform: shift ? `translateX(${shift}px)` : undefined,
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

                    {tiny&&<SectionHeading {...headingProps}><span>{secIdx+1}. {sec.title}</span></SectionHeading>}
                    {/* Section Header Strip inside the Liquid Container */}
                    <div className="segment-summary relative z-10 flex items-center justify-between gap-1 mb-1.5 pointer-events-none">
                    {!tiny&&<SectionHeading {...headingProps}>
                        <GripVertical aria-hidden="true" className={`w-3 h-3 shrink-0 ${theme.headerText}`} />
                        <span className={`text-xs font-bold truncate ${theme.headerText}`}>
                          <span className="section-index">{secIdx + 1}. </span>{sec.title}
                        </span>
                      </SectionHeading>}
                      <span className="text-[11px] font-extrabold tabular-nums text-slate-800 bg-white/75 px-1.5 py-0.2 rounded shadow-2xs shrink-0">
                        {displaySpanWords}w{dividerDrag?.secId===sec.id?' target':''}
                      </span>
                    </div>

                    {/* Buoyant Soft Pebbles & Heavy Solid Core Blocks Sitting Inside the Liquid */}
                    <CardStack className="segment-cards relative z-10 flex flex-wrap content-start gap-1.5 my-auto py-0.5"
                      layout={JSON.stringify([cards,inserting&&blockDrag.blockId])} opening={inserting && cards.length>sec.blockIds.length}>
                      {cards.map((blkId) => {
                        if(inserting && blkId===blockDrag.blockId)return slotCard(blkId);
                        const blk = catalog[blkId];
                        if (!blk) return null;
                        const sentenceWords = countWords(hyd.sentencesById[blkId]);
                        const isHovered = hoveredBlockId === blkId;
                        const isDragged = blockDrag?.active && blockDrag.blockId === blkId;
                        const justLocked = justSolidifiedId === blkId;

                        return (
                          <div
                          key={blkId} data-idea={blkId} data-solid={!!blk.solid}
                            ref={(el) => {
                              blockDomRefs.current[blkId] = el;
                            }}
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
                            {coreControl(blkId,!!sec.locked)}
                            <button type="button" className="card-sentence-link" {...access(blkId,false)}
                              onPointerDown={e=>startBlockPointerGesture(e,blkId,'bar',sec.id)}>
                            {!blk.solid&&hasRequirements(blk)&&<span title="Wording protection" aria-label="Wording protection">§</span>}
                            <span className="truncate">{blk.label}</span>
                            <span
                              className={`card-word-count text-[10px] tabular-nums shrink-0 ${
                                blk.solid ? 'text-amber-200 font-bold' : 'text-slate-500'
                              }`}
                            >
                              {sentenceWords}w
                            </span>
                            </button>
                          </div>
                        );
                      })}
                    </CardStack>
                    <div className="footnote section-capacity" aria-label="Section capacity">
                      <span data-dense={isHighDensity || undefined}>{isHighDensity
                        ? 'High syntactic density · '+Math.round(compression*100)+'%'
                        : hyd.liquidWords>0?'Saved versions: up to −'+hyd.liquidWords+'w':densityLabel(displaySpanWords,bounds.sourceWords)}</span>
                      {hyd.solidFloorWords>0 && <span>Core: {hyd.solidFloorWords}w</span>}
                    </div>

                    {/* WIDE GRIPPABLE VERTICAL RESIZE HANDLE (`||`) */}
                    <div
                    onPointerDown={(e) => startDividerDrag(e, sec)}
                    onKeyDown={e=>step(e,sec)} role="slider" tabIndex={0} aria-label={sec.title+' length'}
                    aria-describedby={dividerDrag?.secId===sec.id?'drag-bubble-'+sec.id:undefined}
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
                ref={dropTailRef} data-tail="" title="Drop a card here to create a new section"
                className={`flex-1 min-w-0 overflow-hidden rounded-r-xl border-2 border-dashed ml-1 p-2 flex flex-col items-center justify-center text-center transition-all ${
                  blockDrag?.active && blockDrag.hoverTarget?.type === 'tail'
                    ? 'border-rose-500 bg-rose-50/90 text-rose-900 scale-[1.01] shadow-inner'
                    : 'border-slate-300/85 bg-white/55 text-slate-400'
                }`}
              >
                <span className="text-[11px] font-semibold leading-tight">＋<span className="tail-label"> New section</span></span>
              </div>
            </div>

            {/* Crisp Ruler Scale Ticks */}
            <div className="fusion-ruler" aria-label="Scale in words">
              {minorTicks.map(tick => <i key={tick} aria-hidden="true" data-minor-tick="" style={{left:(100*tick/scaleMaxWords)+'%'}}/>)}
              {rulerTicks.map(tick => (
                <span key={tick} data-ruler-tick={tick} style={{left:(100*tick/scaleMaxWords)+'%'}}>
                  <span className={tick===0?'first':tick>scaleMaxWords*.96?'last':undefined}>
                    {Intl.NumberFormat("en",{notation:tick>=10000?"compact":"standard",maximumFractionDigits:1}).format(tick)}
                  </span>
                </span>
              ))}
            </div>
          {sectionDetails&&(()=>{
              const sec=sectionDetails;
              const theme=SECTION_THEMES[sec.themeKey]||SECTION_THEMES.impact;
              const bounds=dividerBounds(sec,sectionPreview?.draft||current);
              const target=livePreview?.scope==='section'&&livePreview.id===sec.id?livePreview.targetWords:null;
              const index=hydratedSections.indexOf(sec);
              const center=hydratedSections.slice(0,index).reduce((sum,s)=>sum+segmentPixels(s),segmentPixels(sec)/2);
              const width=Math.min(axisWidth,290),left=Math.max(0,Math.min(center-width/2,axisWidth-width));
              return <div data-slim-section={sec.id} className="slim-section" role="region" aria-label={sec.title+' details'}
                 style={{left,width,'--pointer-left':Math.max(8,Math.min(center-left,width-8))+'px','--section-color':theme.borderColor} as React.CSSProperties}
                 ref={detailPanel} tabIndex={-1} onKeyDown={e=>{
                   if(e.key==='Escape'&&!dividerDrag&&!blockDrag){e.preventDefault();e.stopPropagation();closeSectionDetail()}
                 }}>
                {blockDrag?.active&&<span data-detail-gap="" title={'Insert before '+sec.title}>＋</span>}
                <div className="detail-heading"><strong>{index+1}. {sec.title} · {target??sec.hydration.actualWords}w{target!==null?' target':''}</strong>
                  <button type="button" onClick={closeSectionDetail} aria-label="Close section details">×</button></div>
                <span className="detail-density">{densityLabel(target??sec.hydration.actualWords,bounds.sourceWords)}
                  {sec.hydration.liquidWords>0 && ' · Saved wording can free '+sec.hydration.liquidWords+'w'}
                  {sec.hydration.solidFloorWords>0 && ' · Solid core '+sec.hydration.solidFloorWords+'w'}</span>
                <div className="section-moves">
                  <button type="button" disabled={index===0} aria-label={'Move '+sec.title+' earlier'}
                    onClick={()=>stepSection(sec.id,-1)}>← Earlier</button>
                  <button type="button" disabled={index===hydratedSections.length-1} aria-label={'Move '+sec.title+' later'}
                    onClick={()=>stepSection(sec.id,1)}>Later →</button>
                </div>
                {segmentPixels(sec)<48&&<><CardStack className="detail-card-list" opening={false}
                  layout={JSON.stringify([paperSections.find(s=>s.id===sec.id)?.blockIds,dropTarget?.sectionId===sec.id&&blockDrag?.blockId])}>
                  {(placement ? paperSections.find(s=>s.id===sec.id)?.blockIds??[] : sec.blockIds).map(id=>
                    placement && dropTarget?.sectionId===sec.id && id===blockDrag.blockId ? slotCard(id) : <div key={id} className="detail-card">
                  {coreControl(id,!!sec.locked)}
                  <button type="button" data-slim-idea={id} data-protected={!!catalog[id].solid}
                    {...access(id,false)} onPointerDown={e=>startBlockPointerGesture(e,id,'bar',sec.id)}
                    onMouseEnter={()=>handleHoverBlock(id,false)} onMouseLeave={()=>handleHoverBlock(null,false)}>
                    {catalog[id].label} · {countWords(sec.hydration.sentencesById[id])}w</button>
                </div>)}</CardStack>
                <span className="slim-grip" data-slim-grip="" tabIndex={0} role="slider" aria-label={sec.title+' detail length'}
                  aria-describedby={dividerDrag?.secId===sec.id?'drag-bubble-'+sec.id:undefined}
                  aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={target??sec.hydration.actualWords} aria-disabled={bounds.min===bounds.max}
                  onPointerDown={e=>startDividerDrag(e,sec)} onKeyDown={e=>step(e,sec)}
                  title={'Drag to resize '+sec.title+' · ← → to fine-tune'}>↔ Resize</span></>}
              </div>
            })()}
          </div></div>
          <div className="readout" role="status" aria-live="polite">
            {dividerDrag&&livePreview?.scope==='section' ? <><b>{sectionPreview?.density}</b> · {sectionPreview?.hint} · {connection.endsWith(' · ready')?'Release to rewrite':'Release to apply local wording'}</>
              : blockDrag?.active ? preview ? <><b>Release · {preview.label}</b> · {displayedWords}w ({deltaLabel(displayedWords-totalActualWords)}) · Esc to cancel</>
                : blockDrag.originZone==='shelf' ? 'Drop on a section bar or manuscript section, or on a purple + for a new section.'
                : 'Drop on a purple + for a new section, inside a section to add the idea, or on the shelf.'

              : physicsWhisper ? <b>{physicsWhisper.text}</b> : guide && !rewriteStatuses.some(s=>s.sectionId===guide.id) ? <><b>{guide.title}</b> · {hint} · ← → to resize</> : null}
          </div>
        </section>

        <section className="fusion-paper">
          <header className="fusion-paper-header">
              <h1>{session.title.replace(/ \(fictional abstract\)$/, '')}</h1>
              {pendingChanges.length>0&&<button className="review-trigger" type="button" onClick={()=>openTool('review')}>
                Review changes · {pendingChanges.length}</button>}
          </header>

          <span className="sr-only" role="status">{protectionNotice}</span>
          {mode==='adjust'&&<ManuscriptSelection base={current} onSave={(draft,message)=>{remember(current);if(applyDraft(draft))setProtectionNotice(message)}} onResize={openSentenceResize}/>}
          {/* Clean Scholarly Abstract Divided Softly by Section */}
          <div className="fusion-prose-list">
            {paperSections.map((sec, secIdx) => {
              const theme = SECTION_THEMES[sec.themeKey] || SECTION_THEMES.impact;
              const hyd = sec.hydration;

              // Check if user is hovering a Shelf block that popped out from THIS section!
              const showSectionGhostHere =
                hoveredOrigin?.sectionId === sec.id;
              const previewing=livePreview && (livePreview.scope==='section'?livePreview.id===sec.id:sec.blockIds.includes(livePreview.id));
              const movingHere=!!placement && sec.blockIds.includes(blockDrag.blockId);
              const status=previewing || movingHere ? null:rewriteStatuses.find(row=>row.sectionId===sec.id);

              return (
                <div
                  key={sec.id}
                  data-manuscript-section={sec.id}
                  style={movingHere && dropTarget?.paperHeight ? { minHeight: dropTarget.paperHeight } : undefined}
                  className={`pl-3.5 border-l-3 ${theme.marginRule} transition-colors`}
                >
                  <div className="flex items-center gap-2 mb-1 select-none" data-heading-align={paperLayout['heading-'+sec.id]?.align}>
                    <h2 className="fusion-prose-title"><HighlightedWording text={sec.title} phrases={[]} marks={currentMarks(paperLayout['heading-'+sec.id],sec.title)}/></h2>
                    <span className="text-[10.5px] text-slate-400 tabular-nums" data-prose-feedback={previewing?'preview':undefined} data-for-section={sec.id}>
                      {movingHere?'Insertion preview · '+hyd.actualWords+'w':previewing?'Preview · target '+livePreview.targetWords+'w'+(livePreview.scope==='sentence'?' in sentence':''):
                        hyd.actualWords+'w · '+densityLabel(hyd.actualWords,liveSectionBounds(sec,visibleCatalog).sourceWords)}
                    </span>
                  </div>

                  <div
                    className="fusion-prose"
                  >
                    {mode==='write'&&!sec.blockIds.length&&!sec.locked&&writer(sec,'empty-'+sec.id,'')}
                    {paperParagraphs(sec.blockIds,paperLayout).map(paragraph => <div key={paragraph.ids[0]} className="paper-paragraph" data-paper-align={paragraph.align}>
                    {paragraph.ids.map((blkId) => {
                      const blk = catalog[blkId];
                      if (!blk) return null;
                      const sentence = hyd.sentencesById[blkId];
                      if(movingHere && blkId===blockDrag.blockId) return <React.Fragment key={blkId}><mark data-sentence={blkId} data-insert-preview="">
                        <HighlightedWording text={sentence} phrases={preservation(blk).phrases} marks={currentMarks(paperLayout[blkId],sentence)}/>
                      </mark>{' '}</React.Fragment>;
                      if(mode==='write') return <React.Fragment key={blkId}>{sec.locked||preservation(blk).exact
                        ? <span title={sec.locked?'Locked section':'Locked sentence'}>{sentence}</span>
                        : writer(sec,blkId,sentence)}{' '}</React.Fragment>;
                      const hint=sentenceHints.get(blkId);
                      const pendingWords=status?.state==='working'?status.pendingWords?.[blkId]:undefined;
                      const changed=status?.state==='done'?status.lines.find(row=>row.id===blkId&&row.after===sentence&&row.before!==sentence):undefined;
                      const isHovered = hoveredBlockId === blkId;
                      const isDimmed =
                        hoveredBlockId &&
                        !hoveredShelfBlock &&
                        hoveredBlockId !== blkId;

                      return (
                        <React.Fragment key={blkId}><span className="sentence-with-handle">
                        <span
                        data-sentence={blkId} ref={el=>{sentenceRefs.current[blkId]=el}}
                        data-wording-updated={!!changed||undefined}
                        data-located={locatedId===blkId||undefined} onBlur={()=>setLocatedId(id=>id===blkId?null:id)}
                        data-preview-wording={sentencePreview&&livePreview?.id===blkId?true:undefined} data-verbatim={preservation(blk).exact ? true : undefined} data-resize-active={resizeId===blkId||undefined}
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
                          title="Select words to protect them · Shift + F10 for sentence actions"
                          className={`inline rounded px-1 py-0.5 mr-1 transition-colors duration-150 ${
                            isHovered
                              ? `${theme.manuscriptHighlight} underline decoration-2 underline-offset-4 shadow-2xs`
                              : blk.solid && !hasRequirements(blk)
                              ? 'decoration-amber-400/80 underline decoration-1 underline-offset-4'
                              : ''
                          } ${isDimmed ? 'opacity-45' : ''}`}
                        >
                          <HighlightedWording text={sentence} phrases={preservation(blk).phrases} previousText={hint?.before??changed?.before} committed={!!changed} marks={currentMarks(paperLayout[blkId],sentence)}/>
                        </span>{pendingWords!==undefined
                          ? <SentenceLengthHint pending delta={pendingWords===null?0:pendingWords-countWords(sentence)}/>
                          : hint?.delta&&<SentenceLengthHint delta={hint.delta}/>}<button type="button" className="sentence-handle" data-sentence-handle={blkId} disabled={!!sec.locked}
                          ref={el=>{sentenceHandleRefs.current[blkId]=el}}
                          aria-label={'Resize sentence · '+blk.label} aria-keyshortcuts="ArrowUp"
                          title="Drag sideways to resize. Pull up or press ↑ to anchor this idea. Click for length controls."
                          onKeyDown={e=>{if(e.key==='ArrowUp'){e.preventDefault();if(!e.repeat)setAnchor(blkId,true)}}}
                          onPointerDown={e=>startSentenceGesture(e,blkId,'handle')} onPointerMove={dragSentenceHandle}
                          onPointerUp={e=>endSentenceGesture(false,e.pointerId)} onPointerCancel={e=>endSentenceGesture(true,e.pointerId)}
                          onLostPointerCapture={e=>endSentenceGesture(true,e.pointerId)}
                          onClick={e=>{if(e.detail===0||!suppressSentenceClick.current)openSentenceResize(blkId)}}/>
                        {anchorPreview?.id===blkId&&<span role="status" className="inline-block rounded bg-slate-900 px-2 py-0.5 font-sans text-xs text-white">
                          {blk.solid?'Already anchored':anchorPreview.ready?'↑ Release to anchor':'↑ Pull farther to anchor'}
                        </span>}<SentenceProtections block={blk} readOnly={!!sec.locked} onRelease={next=>{
                            remember(current);applyDraft(sentencePatch(current,sec,blkId,{...blk,protection:next},sentence));
                          }}/>{' '}</span>
                        {resizeId===blkId&&sentenceControls(sec)}
                        </React.Fragment>
                      );
                    })}</div>)}

                    {/* Translucent Ghost Callout when hovering a Shelf block squeezed out of this section */}
                    {showSectionGhostHere && (
                      <span
                        className={`inline-block align-baseline rounded-lg border border-dashed px-2.5 py-0.5 ml-1 text-[13.5px] italic ${theme.ghostCallout}`}
                      >
                        [Excluded on Shelf: “{shelfWording(hoveredShelfBlock).text}”]
                      </span>
                    )}
                  </div>
                  <RewriteFeedback statuses={status?[status]:[]} cancel={cancelLuna} dismiss={dismissRewrite}/>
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

      {inspect && catalog[inspect.id] && <CardMoveMenu block={catalog[inspect.id]} catalog={catalog} opener={inspect.opener} sections={sections}
        close={()=>setInspect(null)} move={(target,owner)=>{
          const base=latestStateRef.current;
          const plan=dropPlan(base,{blockId:inspect.id,fromSectionId:owner?.id,originZone:owner?'bar':'shelf'},target,0,'sec-'+secIdCounterRef.current);
          if(!plan){showWhisper('This idea cannot move to that destination.');return}
          if(target.type==='tail'||target.type==='gap')secIdCounterRef.current++;
          commitDrop(base,plan);
          const movedId=inspect.id;
          requestAnimationFrame(()=>{
            const card=blockDomRefs.current[movedId] as HTMLElement|undefined;
            const control=card?.matches('button')?card:card?.querySelector<HTMLButtonElement>('.card-sentence-link');
            if(control?.getClientRects().length)control.focus();
            else {
              const destination=plan.draft.sections.find(s=>s.blockIds.includes(movedId));
              sectionDomRefs.current[destination?.id]?.querySelector('[data-section-heading]')?.focus();
            }
          });
        }}/>}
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
          {preview?.anchor && (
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
