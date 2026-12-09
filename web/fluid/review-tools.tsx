import React, { useMemo, useState } from 'react';
import { EditorDialog } from './editors';

type Fragment = { sectionId: string; sectionTitle: string; index: number; type: 'insert' | 'delete'; text: string };
type Part = { type: 'insert' | 'delete' | 'equal'; text: string };

function visibleText(text: string) {
  return text.trim() ? text : text.replace(/ /g, '·').replace(/\n/g, '↵').replace(/\t/g, '⇥');
}

export function ReviewChanges({ project, initialSectionId = '', onApply, onClose }) {
  const doc = (window as any).WordShiftDocument;
  const [scope, setScope] = useState(initialSectionId);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState('');
  const pending: Fragment[] = useMemo(() => doc.pending(project), [doc, project]);
  const sectionId = project.sections.some(s => s.id === scope) ? scope : '';
  const changes = sectionId ? pending.filter(change => change.sectionId === sectionId) : pending;
  const current = Math.min(position, Math.max(0, changes.length - 1));
  const change = changes[current];
  const section = project.sections.find(s => s.id === change?.sectionId);
  const parts: Part[] = useMemo(() => section
    ? (window as any).WordShiftDiff.diff(section.text, doc.workingText(project, section.id))
    : [], [doc, project, section]);

  function decide(decision: 'accept' | 'reject', all = false) {
    if (!change || (all && sectionId)) return;
    try {
      const next = all
        ? (decision === 'accept' ? doc.acceptAll(project) : doc.rejectAll(project))
        : doc.decide(project, change.sectionId, change.index, decision);
      if (onApply(next) === false) throw new Error('The decision could not be saved.');
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The decision could not be saved.');
    }
  }

  return <EditorDialog title="Review changes" onClose={onClose}>
    {pending.length > 0 && <label className="edit-label">Section
      <select className="ml-2 rounded border border-slate-300 bg-white p-1" value={sectionId}
        onChange={e => { setScope(e.target.value); setPosition(0); setError(''); }}>
        <option value="">All sections</option>
        {project.sections.map(s => <option value={s.id} key={s.id}>{s.title}</option>)}
      </select>
    </label>}
    {change ? <>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <strong aria-live="polite">{change.sectionTitle} · {current + 1} of {changes.length} changes</strong>
        <div className="flex gap-1">
          <button type="button" aria-label="Previous change" disabled={current === 0}
            onClick={() => { setPosition(current - 1); setError(''); }}>←</button>
          <button type="button" aria-label="Next change" disabled={current + 1 === changes.length}
            onClick={() => { setPosition(current + 1); setError(''); }}>→</button>
        </div>
      </div>
      <div className="rounded-lg border border-slate-200 p-3">
        <div className="mb-1 text-xs font-semibold text-slate-600">
          {change.type === 'insert' ? 'Proposed addition' : 'Proposed removal'}
        </div>
        <div className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-serif text-base">
          {change.type === 'insert'
            ? <ins className="bg-emerald-50 text-emerald-900">{visibleText(change.text)}</ins>
            : <del className="bg-rose-50 text-rose-900">{visibleText(change.text)}</del>}
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" className="primary" onClick={() => decide('accept')}>Accept change</button>
          <button type="button" onClick={() => decide('reject')}>Reject change</button>
        </div>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer">See wording in context</summary>
        <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-serif text-slate-800">
          {parts.map((part, index) => {
            if (part.type === 'equal') return <React.Fragment key={index}>{part.text}</React.Fragment>;
            const Tag = part.type === 'insert' ? 'ins' : 'del';
            return <Tag key={index} className={part.type === 'insert' ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'}>
              {index === change.index ? <strong>{visibleText(part.text)}</strong> : visibleText(part.text)}
            </Tag>;
          })}
        </p>
      </details>
      {!sectionId && (changes.length > 1 || error) && <div className="dialog-actions flex-wrap">
        <button type="button" onClick={() => decide('accept', true)}>Accept all {changes.length} changes</button>
        <button type="button" onClick={() => decide('reject', true)}>Reject all {changes.length} changes</button>
      </div>}
    </> : <p role="status">{pending.length ? 'All changes in this section have been reviewed.' : 'No pending text changes.'}</p>}
    {error && <p role="alert" className="text-rose-800">{error}</p>}
  </EditorDialog>;
}
