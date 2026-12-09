import React, { useEffect, useRef } from 'react';
import {flushSync} from 'react-dom';

type Destination = { id: string; side: 'before' | 'after' };
export type SectionDrag = { id:string; from:number; to:number; slotLeft:number; slotWidth:number };

type Press = {
  pointer:number; x:number; y:number; moved:boolean; heading:HTMLButtonElement;
  section:HTMLElement; track:HTMLElement; bounds:DOMRect; slots:{id:string; rect:DOMRect}[];
  from:number; lastIndex?:number;
};

// Use the resting centers for hit testing. A neighbor sliding under a stationary pointer must not change the order.
function projectedIndex(p:Press, x:number, y:number) {
  const {slots,from,bounds}=p;
  if(y<bounds.top || y>bounds.bottom || x<slots[0].rect.left || x>slots[slots.length-1].rect.right) return from;
  let index=0;
  for(const [i,{rect}] of slots.entries()) {
    if(i!==from && x>=rect.left+rect.width/2) index++;
  }
  return index;
}

function settle(section:HTMLElement, from:DOMRect, lifted:boolean) {
  const to=section.getBoundingClientRect();
  const dx=from.left-to.left, dy=from.top-to.top;
  if(!to.width || !to.height || (!lifted && Math.abs(dx)+Math.abs(dy)<1)) return;
  const start={transformOrigin:'top left', transform:`translate(${dx}px,${dy}px) scale(${from.width/to.width},${from.height/to.height})`};
  const animation=section.animate([lifted?{...start,boxShadow:'0 10px 18px #23365335'}:start,
    {transformOrigin:'top left',transform:'none'}],{duration:180,easing:'cubic-bezier(.2,.72,.22,1)'});
  animation.id='section-reorder';
  section.dataset.sectionSettling=lifted?'drop':'shift';
  const clear=()=>{if(!section.getAnimations().some(a=>a.id==='section-reorder' && a.playState==='running')) delete section.dataset.sectionSettling;};
  animation.onfinish=clear;animation.oncancel=clear;
}

export function SectionHeading({id, title, expanded, tiny, onOpen, onStep, onMove, onPreview, children}: {
  id: string; title: string; expanded: boolean; tiny: boolean;
  onOpen: (opener: HTMLButtonElement) => void;
  onStep: (delta: number) => void;
  onMove: (id: string, side: Destination['side']) => void;
  onPreview: (preview: SectionDrag | null) => void;
  children: React.ReactNode;
}) {
  const press = useRef<Press|null>(null);
  const ignoreClick = useRef(false);

  function end(target:Destination|null, animate=true) {
    const p=press.current;
    if (!p) return;
    ignoreClick.current = true;
    press.current = null;
    if(p.heading.hasPointerCapture(p.pointer)) p.heading.releasePointerCapture(p.pointer);
    if(!p.moved) return;
    const motion=animate && p.track.isConnected && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const positions=motion ? Array.from(p.track.querySelectorAll<HTMLElement>('[data-segment]'),
      el=>({el,rect:el.getBoundingClientRect()})) : [];
    delete p.section.dataset.sectionLift;
    p.section.style.removeProperty('translate');
    if(!animate) {onPreview(null);return;}
    // Measure the actual committed order, including the case where saving a move fails.
    flushSync(()=>{
      onPreview(null);
      if(target) onMove(target.id,target.side);
    });
    if(target && p.heading.isConnected && document.activeElement===document.body) p.heading.focus({preventScroll:true});
    for(const {el,rect} of positions) settle(el,rect,el===p.section);
  }

  useEffect(() => {
    const cancel=()=>end(null);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && press.current) {e.preventDefault();cancel();} };
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    window.addEventListener('scroll', cancel, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
      window.removeEventListener('scroll', cancel, true);
      window.removeEventListener('keydown', key);
      end(null,false);
    };
  }, [onPreview]);

  return <button type="button" data-section-heading={id} data-section-inspect=""
    className={tiny ? 'tiny-section section-handle' : 'segment-title section-handle flex items-center gap-1.5 min-w-0'}
    aria-label={tiny ? 'Inspect section ' + title : 'Move section ' + title}
    aria-expanded={expanded} aria-keyshortcuts="ArrowLeft ArrowRight"
    title={'Drag ' + title + ' to reorder. Click for options or use the left and right arrow keys.'}
    onKeyDown={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (!press.current) {
          const heading = e.currentTarget;
          onStep(e.key === 'ArrowLeft' ? -1 : 1);
          requestAnimationFrame(() => heading.focus({ preventScroll: true }));
        }
      }
    }}
    onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return;
      const heading=e.currentTarget, section=heading.closest<HTMLElement>('[data-segment]'), track=section?.closest<HTMLElement>('[data-track]');
      if(!section || !track || track.hasAttribute('data-ordering')) return;
      for(const animation of track.getAnimations({subtree:true})) if(animation.id==='section-reorder') animation.cancel();
      ignoreClick.current = false;
      const slots=Array.from(track.querySelectorAll<HTMLElement>('[data-segment]'),
        el=>({id:el.dataset.segment!,rect:el.getBoundingClientRect()}));
      press.current = { pointer:e.pointerId, x:e.clientX, y:e.clientY, moved:false, heading,section,track,
        bounds:track.getBoundingClientRect(),slots,from:slots.findIndex(slot=>slot.id===id) };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      const p = press.current;
      if (!p || p.pointer !== e.pointerId) return;
      if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
      p.moved = true;
      p.section.dataset.sectionLift=id;
      p.section.style.translate=`${e.clientX-p.x}px ${e.clientY-p.y}px`;
      const to=projectedIndex(p,e.clientX,e.clientY);
      if(p.lastIndex===to) return;
      p.lastIndex=to;
      const slotWidth=p.slots[p.from].rect.width, target=p.slots[to].rect;
      const left=to>p.from ? target.right-slotWidth : target.left;
      onPreview({id,from:p.from,to,slotLeft:left-p.bounds.left,slotWidth});
    }}
    onPointerUp={e => {
      const p = press.current;
      if (!p || p.pointer !== e.pointerId) return;
      if (!p.moved) {press.current=null;return;}
      const to=projectedIndex(p,e.clientX,e.clientY);
      end(to===p.from ? null : {id:p.slots[to].id,side:to<p.from?'before':'after'});
    }}
    onPointerCancel={e=>{if(press.current?.pointer===e.pointerId)end(null);}}
    onLostPointerCapture={e=>{if(press.current?.pointer===e.pointerId)end(null);}}
    onClick={e => {
      if (!e.detail || !ignoreClick.current) onOpen(e.currentTarget);
    }}>{children}</button>;
}
