import React from 'react';
import { CircleAlert, LoaderCircle, MoveHorizontal, Check, PenLine } from 'lucide-react';

export type BarComparison = {
  id: string; title: string; start: number; reference: number; target: number;
  state: 'preview' | 'working' | 'done' | 'error' | 'offered';
};

// Keep each caption beside its boundary. Use another row only where captions would overlap.
export function placeComparisons(items: BarComparison[], domain: number, trackWidth: number) {
  const laneEnds: number[] = [];
  const fraction = (words: number) => Math.min(1, Math.max(0, words / domain));
  const guides = items.map(item => {
    const { reference, target, state } = item;
    const description = state === 'preview' ? `${reference} → ${target}w` :
      state === 'working' ? `Writing to ${target}w` :
      state === 'offered' ? `Target ${target}w · alternative ready` :
      state === 'error' ? `Kept ${reference}w · target ${target}w` :
      reference === target ? `${reference}w · on target` : `${reference}w · target ${target}w`;
    const targetFraction = fraction(item.start + target);
    const width = Math.min(trackWidth, 32 + (Math.min(item.title.length, 22) + description.length) * 6.4);
    const left = Math.max(0, Math.min(trackWidth - width, targetFraction * trackWidth - width / 2));
    let lane = laneEnds.findIndex(end => left >= end + 5);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = left + width;
    return { ...item, description, referenceFraction: fraction(item.start + reference), targetFraction, width, left, lane };
  });
  return { guides, height: laneEnds.length * 25 };
}

export function BarResizeGuides({guides}: Pick<ReturnType<typeof placeComparisons>, 'guides'>) {
  return <>{guides.map(g => {
    const reference = g.referenceFraction * 100, target = g.targetFraction * 100;
    const Icon = g.state === 'working' ? LoaderCircle : g.state === 'error' ? CircleAlert :
      g.state === 'preview' ? MoveHorizontal : g.state==='offered'||g.reference!==g.target ? PenLine : Check;
    const aria = `${g.title} · ${g.state} · ${g.state === 'preview' ? 'Start' : 'Actual'} ${g.reference} words · target ${g.target} words`;
    return <div key={g.id} className="bar-comparison" data-resize-feedback={g.id} data-state={g.state} role="img" aria-label={aria}>
      <i className="bar-change-span" style={{ left: Math.min(reference, target) + '%', width: Math.abs(reference-target) + '%' }} />
      <i data-boundary="reference" data-words={g.reference} style={{ left: reference + '%' }} />
      <i data-boundary="target" data-words={g.target} style={{ left: target + '%' }} />
      <div className="bar-comparison-label" title={aria}
        style={{ left: g.left, maxWidth: g.width, top: `calc(100% + ${23 + g.lane*25}px)` }}>
        <Icon size={12} aria-hidden="true" /><b>{g.title}</b><span>{g.description}</span>
      </div>
    </div>;
  })}</>;
}
