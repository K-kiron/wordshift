import React, { useEffect, useRef } from 'react';

type Destination = { id: string; side: 'before' | 'after' };
export type SectionDrag = { id: string; destination: Destination | null };

export function SectionHeading({id, title, expanded, tiny, onOpen, onStep, onMove, onPreview, children}: {
  id: string; title: string; expanded: boolean; tiny: boolean;
  onOpen: (opener: HTMLButtonElement) => void;
  onStep: (delta: number) => void;
  onMove: (id: string, side: Destination['side']) => void;
  onPreview: (preview: SectionDrag | null) => void;
  children: React.ReactNode;
}) {
  const press = useRef<{ pointer: number; x: number; y: number; moved: boolean } | null>(null);
  const ignoreClick = useRef(false);

  function cancel() {
    if (!press.current) return;
    ignoreClick.current = true;
    press.current = null;
    onPreview(null);
  }

  function destination(e: React.PointerEvent<HTMLButtonElement>): Destination | null {
    const segment = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-segment]');
    if (!segment || segment.dataset.segment === id ||
        segment.closest('[data-track]') !== e.currentTarget.closest('[data-track]')) return null;
    const box = segment.getBoundingClientRect();
    return { id: segment.dataset.segment!, side: e.clientX < box.left + box.width / 2 ? 'before' : 'after' };
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') cancel(); };
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
      cancel();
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
      ignoreClick.current = false;
      press.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      const p = press.current;
      if (!p || p.pointer !== e.pointerId) return;
      if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
      p.moved = true;
      onPreview({ id, destination: destination(e) });
    }}
    onPointerUp={e => {
      const p = press.current;
      if (!p || p.pointer !== e.pointerId) return;
      press.current = null;
      if (!p.moved) return;
      ignoreClick.current = true;
      onPreview(null);
      const target = destination(e);
      if (target) onMove(target.id, target.side);
    }}
    onPointerCancel={cancel} onLostPointerCapture={cancel}
    onClick={e => {
      if (!e.detail || !ignoreClick.current) onOpen(e.currentTarget);
    }}>{children}</button>;
}
