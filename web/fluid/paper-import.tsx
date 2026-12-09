import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import Manuscript, {openManuscript} from './manuscript';
import {nameSections, storageKey, titleSession, type FormPlan} from './form-response';
import {PaperInput, type PaperDraft} from './paper-input';
import {paperProject} from './paper-layout';
import {prepareWordings} from './prepare-wordings';

export function PaperImport({saved}: {saved:string|null}) {
  const [session,setSession] = useState<ReturnType<typeof openManuscript>|null>(null);
  const [phase,setPhase] = useState<'naming'|'wordings'|null>(null), [moving,setMoving] = useState(false);
  const [error,setError] = useState(''), [notice,setNotice] = useState(''), [model,setModel] = useState('');
  const request = useRef<AbortController|null>(null);
  const wordingRequest = useRef<AbortController|null>(null);
  const origin = useRef<DOMRect|null>(null);
  const surface = useRef<HTMLDivElement>(null);
  function cancel() {
    request.current?.abort(); request.current=null; setPhase(null);
  }
  useEffect(() => {
    const controller=new AbortController();
    titleSession(controller.signal).then(session=>{
      if (!controller.signal.aborted && session.connection.configured) setModel(session.connection.model);
    }).catch(()=>{});
    window.addEventListener('pagehide',cancel);
    return ()=>{controller.abort(); request.current?.abort(); window.removeEventListener('pagehide',cancel);};
  },[]);

  async function build(draft:PaperDraft, useModel:boolean) {
    if(request.current && useModel) return;
    if(!request.current && saved !== null && !window.confirm('Replace the saved manuscript with this draft?')) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(''); setPhase('naming');
    try {
      const service = useModel ? await titleSession(controller.signal).catch(()=>null) : null;
      controller.signal.throwIfAborted();
      const connected = service?.connection.configured;
      if (useModel) setModel(connected ? service.connection.model : '');
      async function suggestTitles(plan:FormPlan) {
        return nameSections(plan,service,controller.signal);
      }
      let {project,warning} = await paperProject(draft,controller.signal,openManuscript,connected?suggestTitles:undefined);
      if (connected) {
        controller.signal.throwIfAborted();
        const previews = new AbortController();
        wordingRequest.current = previews;
        setPhase('wordings');
        try {
          const result = await prepareWordings(project,service.csrfToken,AbortSignal.any([controller.signal,previews.signal]));
          project = result.project;
          warning = [warning,result.warning].filter(Boolean).join(' ');
        } catch {
          controller.signal.throwIfAborted();
          if (!previews.signal.aborted) warning = [warning,'Preview wordings could not be prepared.'].filter(Boolean).join(' ');
        } finally {
          if (wordingRequest.current===previews) wordingRequest.current=null;
        }
      }
      if(controller.signal.aborted) return;
      if(localStorage.getItem(storageKey) !== saved) throw Error('Your manuscript changed in another tab. Reload to continue with the saved version.');
      const serialized = (window as any).WordShiftDocument.serialize(project);
      localStorage.setItem(storageKey,serialized);
      try {
        const opened = openManuscript();
        origin.current = document.querySelector('[data-paper-intake]')?.getBoundingClientRect() || null;
        window.scrollTo({top:0,behavior:'instant'});
        setNotice(warning); setMoving(true); setSession(opened);
      } catch(e) {
        if(localStorage.getItem(storageKey)===serialized) {
          if(saved===null) localStorage.removeItem(storageKey);
          else localStorage.setItem(storageKey,saved);
        }
        throw e;
      }
    } catch(e) {
      if(!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Could not open this manuscript.');
    } finally {
      if(request.current===controller) {request.current=null; setPhase(null);}
    }
  }

  useLayoutEffect(() => {
    if(!session || !moving || !surface.current) return;
    const paper = surface.current.querySelector<HTMLElement>('.fusion-paper');
    const animations:Animation[] = [];
    let active = true;
    const finish = () => {
      if(!active) return;
      active=false;
      history.replaceState(null,'','/editor');
      setMoving(false);
      if(paper) {paper.tabIndex=-1; paper.focus({preventScroll:true});}
    };
    const initial = origin.current;
    if(!initial || !paper?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {finish(); return;}
    const destination = paper.getBoundingClientRect();
    const easing = 'cubic-bezier(.22,.72,.24,1)';
    animations.push(paper.animate([
      {transformOrigin:'top left',transform:`translate(${initial.left-destination.left}px,${initial.top-destination.top}px) scale(${initial.width/destination.width})`},
      {transformOrigin:'top left',transform:'none'}
    ], {duration:440,easing}));
    for(const target of surface.current.querySelectorAll<HTMLElement>('.fusion-shelf, .fusion-instrument')) {
      animations.push(target.animate([{opacity:0,transform:'translateY(-14px)'},{opacity:1,transform:'none'}],
        {duration:330,delay:65,easing,fill:'backwards'}));
    }
    Promise.all(animations.map(a=>a.finished.catch(()=>{}))).then(finish);
    const interrupt = (event:KeyboardEvent) => {if(event.key==='Escape') finish();};
    window.addEventListener('keydown',interrupt);
    window.addEventListener('resize',finish);
    return () => {
      active=false; animations.forEach(a=>a.cancel());
      window.removeEventListener('keydown',interrupt);
      window.removeEventListener('resize',finish);
    };
  },[session,moving]);

  if(!session) return <PaperInput onBuild={build} onCancel={cancel} onSkipWordings={()=>wordingRequest.current?.abort()}
    model={model} onModelChange={setModel} phase={phase} error={error} hasSaved={saved!==null}
    onResume={()=>location.assign('/editor')}/>;
  return <div ref={surface} data-paper-transition={moving?'':undefined}>
    <Manuscript session={session}/>
    {notice && <aside className="paper-import-note" role="status">{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss import notice">×</button></aside>}
  </div>;
}
