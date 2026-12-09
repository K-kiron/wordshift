import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileText, FileUp } from 'lucide-react';
import Manuscript, {openManuscript} from './manuscript';
import {ConnectionDialog} from './document-tools';
import {createInitialCatalog, createInitialSections, SECTION_THEMES} from './model';
import {analyzeResponse, formProject, nameSections, storageKey, titleSession, type FormPlan, type TitleSession} from './form-response';

const colors = Object.values(SECTION_THEMES).map(theme => theme.borderColor);
function sampleResponse() {
  const catalog = createInitialCatalog();
  return createInitialSections().map(section => section.blockIds.map(id => catalog[id].sourceText).join(' ')).join('\n\n');
}

export function FormImport({saved}: {saved: string | null}) {
  const [raw, setRaw] = useState(''), [limit, setLimit] = useState('150'), [filename, setFilename] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [reading, setReading] = useState(false);
  const [connection, setConnection] = useState<TitleSession | null>(null), [settings, setSettings] = useState(false);
  const [phase, setPhase] = useState<'input'|'naming'|'mapping'|'editor'>('input');
  const [imported, setImported] = useState<FormPlan | null>(null);
  const [manuscript, setManuscript] = useState<ReturnType<typeof openManuscript> | null>(null);
  const [skip, setSkip] = useState(false), [flying, setFlying] = useState(false);
  const body = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null);
  const surface = useRef<HTMLDivElement>(null), overlay = useRef<HTMLDivElement>(null);
  const currentRequest = useRef<AbortController | null>(null), revision = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    titleSession(controller.signal).then(value => { if (!controller.signal.aborted) setConnection(value); }).catch(() => {});
    return () => {controller.abort(); currentRequest.current?.abort(); revision.current++;};
  }, []);

  const parsed = useMemo(() => {
    try { return {plan:analyzeResponse(raw), issue:''}; }
    catch (e) { return {plan:{sections:[], words:0}, issue:(e as Error).message}; }
  }, [raw]);
  const plan = imported || parsed.plan, maximum = Number(limit), remaining = maximum - plan.words;
  const missing = plan.sections.filter(s => s.needsTitle).length;
  const validLimit = !!limit.trim() && Number.isInteger(maximum) && maximum >= 1 && maximum <= 20000;
  const valid = plan.sections.length > 0 && validLimit && !parsed.issue && !reading;
  const model = connection?.connection.configured ? connection.connection.model : '';
  function cancelImport() {
    revision.current++; currentRequest.current?.abort(); currentRequest.current = null;
    setPhase('input'); setError(''); setNotice(''); setReading(false);
  }
  function commit(next: FormPlan, warning: string) {
    if (localStorage.getItem(storageKey) !== saved) throw Error('The saved draft changed in another tab. Reload before replacing it.');
    const D = (window as any).WordShiftDocument;
    const project = formProject(next, maximum, filename || 'Application response');
    const serialized = D.serialize(project);
    localStorage.setItem(storageKey, serialized);
    try {
      setManuscript(openManuscript()); setImported(next); setNotice(warning); setPhase('mapping');
    } catch (e) {
      if (localStorage.getItem(storageKey) === serialized) {
        if (saved === null) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, saved);
      }
      throw e;
    }
  }
  async function enter(localOnly = false) {
    if (!valid || (currentRequest.current && !localOnly)) return;
    if (!currentRequest.current && saved !== null && !window.confirm('Replace the saved manuscript with this form response?')) return;
    cancelImport();
    const controller = new AbortController();
    currentRequest.current = controller;
    const ticket = revision.current;
    let next = parsed.plan, warning = '';
    try {
      if (missing && !localOnly) {
        setPhase('naming');
        const service = await titleSession(controller.signal);
        if (ticket !== revision.current) return;
        setConnection(service);
        if (service.connection.configured) next = await nameSections(next, service, controller.signal);
        else warning = 'Imported with paragraph labels. A connected model can suggest titles during import.';
      } else if (localOnly) warning = 'Imported with paragraph labels.';
    } catch {
      warning = 'Section naming was unavailable. Your paragraphs were imported with their numbered labels.';
    } finally {
      if (ticket === revision.current) currentRequest.current = null;
    }
    if (ticket !== revision.current) return;
    try { commit(next, warning); }
    catch (e) { setPhase('input'); setError((e as Error).message); }
  }
  async function readFile(input?: File) {
    if (!input) return;
    body.current?.blur();
    cancelImport(); setReading(true);
    const ticket = revision.current;
    try {
      if (!/\.txt$/i.test(input.name) || input.size > 1200004) throw Error('Choose a UTF-8 .txt file with up to 300,000 characters.');
      const value = new TextDecoder('utf-8', {fatal:true}).decode(await input.arrayBuffer());
      if (ticket !== revision.current) return;
      if (value.includes('\0') || !analyzeResponse(value).sections.length) throw Error('Choose a file with readable response text.');
      setRaw(value); setFilename(input.name.replace(/\.txt$/i, '').slice(0,120));
    } catch (e) {
      if (ticket === revision.current) setError(e instanceof TypeError ? 'Save the file as UTF-8 and try again.' : (e as Error).message);
    } finally {if (ticket === revision.current) setReading(false);}
  }

  useLayoutEffect(() => {
    if (phase !== 'mapping' || !imported) return;
    let disposed = false;
    const layer = overlay.current!, area = surface.current!;
    const animations: Animation[] = [];
    const finish = () => {
      if (disposed) return;
      setPhase('editor'); setFlying(false);
      if (location.pathname === '/import') history.replaceState(null, '', '/');
    };
    if (skip || matchMedia('(prefers-reduced-motion: reduce)').matches || !layer.animate) {finish(); return;}
    // Paragraphs and the limit move to the actual editor geometry, including on a narrow screen.
    const timer = window.setTimeout(() => {
      const origins = [...document.querySelectorAll<HTMLElement>('[data-form-origin]')];
      const destinations = [...area.querySelectorAll<HTMLElement>('[data-segment]')];
      const flag = area.querySelector<HTMLElement>('.limit-flag');
      if (flag) destinations.push(flag);
      setFlying(true);
      origins.forEach((origin,i) => {
        if (!destinations[i]) return;
        const from = origin.getBoundingClientRect(), to = destinations[i].getBoundingClientRect();
        const ghost = document.createElement('div');
        ghost.className = 'ws-form-flight'; ghost.textContent = origin.textContent;
        ghost.style.setProperty('--section',colors[i % colors.length]);
        Object.assign(ghost.style,{left:from.left+'px',top:Math.max(0,Math.min(innerHeight-24,from.top))+'px',width:from.width+'px',height:from.height+'px'});
        layer.appendChild(ghost);
        animations.push(ghost.animate([{opacity:1},{left:to.left+'px',top:to.top+'px',width:to.width+'px',height:to.height+'px',opacity:0}],
          {duration:650,delay:Math.min(i,4)*20,easing:'cubic-bezier(.22,.78,.23,1)',fill:'both'}));
      });
      Promise.all(animations.map(a => a.finished.catch(()=>{}))).then(finish);
    }, 370);
    const interrupt = () => setSkip(true);
    window.addEventListener('resize', interrupt);
    return () => { disposed = true; clearTimeout(timer); animations.forEach(a=>a.cancel()); layer.replaceChildren(); window.removeEventListener('resize',interrupt); };
  }, [phase, imported, skip]);
  useLayoutEffect(() => {
    if (phase === 'editor') surface.current?.querySelector<HTMLElement>('[data-section-heading]')?.focus({preventScroll:true});
  }, [phase]);

  const mapping = phase === 'mapping', naming = phase === 'naming';
  return <>
    {phase !== 'editor' && <main className={'ws-form'+(flying?' departing':'')} inert={flying}>
      <header className="form-mast"><b>WordShift</b><span>Form import</span>
        <button onClick={()=>setSettings(true)} disabled={naming||mapping}>{model || 'Connect a model'}</button></header>
      <div className="form-page">
        <h1>Import your form response</h1><p className="form-intro">Bring in the text you need to fit, along with the word limit from your form.
          {phase==='input' && <> <a className="form-paper-link" href="/import?view=paper">Write on manuscript paper</a></>}</p>
        <section className="form-paper">
          <header><FileText size={20} aria-hidden="true"/><h2>Application response</h2></header>
          <div className="form-layout">
            <div>
              <div className="form-row"><label htmlFor="form-prose">Response text</label>
                {!raw && !mapping && <button className="sample" onClick={()=>{cancelImport();setRaw(sampleResponse());body.current?.focus();}}>Use a sample</button>}
              </div>
              {mapping ? <div className="form-mapped">{plan.sections.map((s,i)=><div key={s.id} style={{'--section':colors[i%colors.length]} as React.CSSProperties}>
                <span data-form-origin="">{s.title} · {s.words}w</span><p>{s.text}</p></div>)}</div> : <>
                <textarea id="form-prose" ref={body} value={raw} onChange={e=>{if(e.target.value!==raw){cancelImport();setFilename('');setRaw(e.target.value);}}}
                  placeholder="Paste your response. Separate untitled paragraphs with a blank line."/>
                <div className="form-file"><button onClick={()=>file.current?.click()} disabled={reading}><FileUp size={15}/>{reading?'Reading…':'Import .txt'}</button>
                  <span>{filename?filename+'.txt':'UTF-8 plain text'}</span><input type="file" ref={file} hidden accept=".txt,text/plain" onChange={e=>{void readFile(e.target.files?.[0]);e.target.value='';}}/></div>
              </>}
            </div>
            <aside><label htmlFor="form-limit">Form word limit</label>
              <div className="form-limit">{mapping ? <b data-form-origin="">{maximum} words</b> : <><input id="form-limit" type="number" min="1" max="20000" value={limit} aria-invalid={!validLimit} onChange={e=>{cancelImport();setLimit(e.target.value);}}/><span>words</span></>}</div>
              {!validLimit && <p role="alert">Enter 1–20,000 words.</p>}
              <div className="form-count"><span>Response length</span><b>{plan.words} words</b></div>
              <div className="form-meter"><i style={{width:(validLimit?Math.min(100,100*plan.words/maximum):0)+'%'}} data-over={remaining<0}/></div>
              {validLimit && <small>{remaining<0?Math.abs(remaining)+' words over the limit':remaining===0?'At the word limit':remaining+' words available'}</small>}
              {!!plan.sections.length && <ul aria-label="Detected sections">{plan.sections.map((s,i)=><li key={s.id}><i style={{background:colors[i%colors.length]}}/><span>{s.title}</span><small>{s.words}w</small></li>)}</ul>}
            </aside>
          </div>
          <footer><p role="status">{mapping?'Mapping sections to the word bar…':naming?'Naming untitled paragraphs…':
            missing&&model?'Opening sends the untitled paragraphs to '+model+' for section titles.':missing?'A connected model receives untitled paragraphs to name them. Offline, they keep numbered labels.':'Import keeps your original wording.'}</p>
            {mapping?<button onClick={()=>setSkip(true)}>Skip animation</button>:naming?<button onClick={()=>void enter(true)}>Use paragraph labels now</button>:
              <button className="form-open" disabled={!valid} onClick={()=>void enter()}>{saved===null?'Open in WordShift':'Replace saved manuscript'}<ArrowRight size={15}/></button>}
          </footer>
          {(error||parsed.issue) && <p role="alert">{error||parsed.issue}</p>}
        </section>
        {saved !== null && !mapping && <a className="form-resume" href="/">Return to saved manuscript</a>}
      </div>
    </main>}
    {manuscript && <div ref={surface} className={phase==='editor'?'':'ws-form-destination'} data-revealed={flying} inert={phase!=='editor'}>
      {phase==='editor' && notice && <div className="ws-import-notice" role="status">{notice}<button aria-label="Dismiss import notice" onClick={()=>setNotice('')}>×</button></div>}
      <Manuscript session={manuscript}/></div>}
    <div className="ws-form-overlay" ref={overlay} aria-hidden="true"/>
    {settings && <ConnectionDialog onClose={()=>setSettings(false)} onConnection={(value,csrfToken)=>{setConnection({connection:value,csrfToken});setSettings(false);}}/>}
  </>;
}
