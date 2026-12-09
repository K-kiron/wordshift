import React, { useState } from 'react';
import { ChevronDown, Check, CircleAlert, LoaderCircle, X } from 'lucide-react';
import { HighlightedWording } from './editors';
import { countWords } from './model';

type RewriteLine = { id: string; label: string; before: string; after: string; meanings: string[]; phrases: string[]; locked: boolean; restored: boolean };
export type RewriteStatus = {
  sectionId: string; sectionTitle: string; state: 'working'|'done'|'error'; message: string;
  fromWords: number; targetWords: number; actualWords?: number; closestWords?: number|null;
  reason?: string; approximate?: boolean; lines: RewriteLine[];
};

export function RewriteFeedback({statuses, cancel, dismiss}: {
  statuses: RewriteStatus[]; cancel: (id:string)=>void; dismiss: (id:string)=>void;
}){
  const [expanded, setExpanded] = useState<string|null>(null);
  if(!statuses.length)return null;
  return <section className="ms-rewrites" aria-label="Section rewrites">
    <ul>{statuses.map(item=>{
      const id=item.sectionId, open=expanded===id, working=item.state==='working';
      const missed='Wording kept · target '+item.targetWords+'w · '+(item.closestWords==null?'no count available':'closest '+item.closestWords+'w');
      const summary=working?'Rewriting to '+item.targetWords+'w':item.state==='error'?missed:
        item.actualWords===undefined?'Wording updated':item.actualWords+'w of '+item.targetWords+'w requested';
      const Icon=working?LoaderCircle:item.state==='error'?CircleAlert:Check;
      return <li key={id} data-luna-status={item.state} data-section-id={id}>
        <button className="ms-result" title={item.reason} aria-label={'Rewrite details · '+item.sectionTitle+' · '+summary} aria-expanded={open}
          aria-controls={'rewrite-detail-'+id} onClick={()=>setExpanded(open?null:id)}>
          <Icon size={14} aria-hidden="true"/><span className="ms-result-name">{item.sectionTitle}</span><span>{summary}</span><ChevronDown size={12} aria-hidden="true"/>
        </button>
        {open&&<div className="ms-result-detail" id={'rewrite-detail-'+id}>
          <div className="ms-result-heading"><strong>{item.sectionTitle}</strong>
            {working?<button onClick={()=>cancel(id)}>Cancel rewrite</button>:
              <button aria-label={'Dismiss rewrite details for '+item.sectionTitle} onClick={()=>{setExpanded(null);dismiss(id)}}><X size={15} aria-hidden="true"/></button>}
          </div>
          <p>{item.message}</p>
          {!!item.lines?.length&&<details className="ms-compare"><summary>Compare this rewrite</summary>
            {item.lines.map(row=><article key={row.id}>
              <h4>{row.label}{row.locked?' · Whole sentence held':row.restored?' · Imported wording restored':''}</h4>
              {row.locked?<p>{row.after}</p>:<>
                <p><b>Before · {countWords(row.before)}w</b> {row.before}</p>
                <p><b>After · {countWords(row.after)}w</b> <HighlightedWording text={row.after} phrases={row.phrases}/></p>
                {row.meanings.map(m=><small key={m}>Meaning checked by the model · {m}</small>)}
                {row.phrases.map(t=><small key={t}>Exact words matched · “{t}”</small>)}
              </>}
            </article>)}
          </details>}
        </div>}
      </li>;
    })}</ul>
    <span className="sr-only" role="status">{statuses.map(s=>s.sectionTitle+' · '+(s.state==='working'?'Rewriting':s.state==='error'?'Wording kept. Open rewrite details for the reason.':'Wording updated')).join('. ')}</span>
  </section>;
}
