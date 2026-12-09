import React, { useLayoutEffect, useRef } from 'react';
import type { ContentBlock } from './model';

type Section = {id:string,title:string,locked?:boolean,blockIds:string[]};
type Destination = {type:'gap',beforeId:string}|{type:'section',sectionId:string}|{type:'shelf'|'tail'};

export function CardMoveMenu({block,opener,sections,move,close}: {
  block:ContentBlock, opener:HTMLElement, sections:Section[],
  move:(target:Destination,owner:Section|undefined)=>void, close:()=>void
}) {
  const menu=useRef<HTMLDivElement>(null);
  const owner=sections.find(s=>s.blockIds.includes(block.id));
  useLayoutEffect(()=>{
    const el=menu.current!;
    el.showPopover();
    const place=()=>{
      if(!opener.isConnected)return;
      const r=opener.getBoundingClientRect();
      el.style.left=Math.max(8,Math.min(r.left,innerWidth-el.offsetWidth-8))+'px';
      el.style.top=(r.bottom+el.offsetHeight+8<=innerHeight?r.bottom+4:Math.max(8,r.top-el.offsetHeight-4))+'px';
    };
    place();
    el.querySelector('select')?.focus({preventScroll:true});
    window.addEventListener('resize',place);
    document.addEventListener('scroll',place,true);
    return ()=>{window.removeEventListener('resize',place);document.removeEventListener('scroll',place,true)};
  },[opener]);
  function dismiss(){
    close();
    if(opener.isConnected)opener.focus({preventScroll:true});
  }
  return <div ref={menu} popover="auto" className="card-placement" role="dialog" aria-label={'Move '+block.label}
    onToggle={e=>{if(e.newState==='closed')close()}} onKeyDown={e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dismiss()}
    }}>
    <div><strong>{block.label}</strong><button type="button" aria-label="Close placement options" onClick={dismiss}>×</button></div>
    <select aria-label="Move idea" disabled={!!owner?.locked} defaultValue="" onChange={e=>{
      const value=e.target.value;
      if(!value)return;
      const target:Destination=value.startsWith('before:')?{type:'gap',beforeId:value.slice(7)}:
        value==='shelf'||value==='tail'?{type:value}:{type:'section',sectionId:value};
      move(target,owner);
      dismiss();
    }}>
      <option value="">Move to…</option>
      {sections.filter(s=>s!==owner&&!s.locked).map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
      {owner&&sections.some(s=>s.blockIds.some(id=>id!==block.id))&&<option value="shelf">Shelf</option>}
      <optgroup label="Create a new section">
        {sections.map(s=><option key={s.id} value={'before:'+s.id}>New section before {s.title}</option>)}
        <option value="tail">New section at end</option>
      </optgroup>
    </select>
  </div>;
}
