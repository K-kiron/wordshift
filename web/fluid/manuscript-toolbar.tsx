import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, Copy, FileText, LoaderCircle, UserRound, Undo2 } from 'lucide-react';
import { EditorDialog } from './editors';
import { WordShiftBrand } from './wordshift-brand';

type Props = {
  mode: 'write' | 'adjust';
  onMode: (mode: 'write' | 'adjust') => void;
  onCopy: () => Promise<number>;
  title: string; words: number; limit: number; connection: string; generating:number;
  dragging: boolean; previewing?: boolean; canUndo: boolean; openBudget: () => void; undo: () => void;
  openTool: (tool: 'import' | 'export' | 'connection') => void;
  loadStudy: () => void; loadGrant: () => void;
  tried: { squeeze: boolean; displaceOrTail: boolean; hoverGhost: boolean };
};

type CopyResult = { state: 'idle' | 'pending' | 'error' } | { state: 'copied'; words: number };

export function ManuscriptToolbar({mode, onMode, onCopy, title, words, limit, connection, generating, dragging, previewing, canUndo, openBudget, undo, openTool, loadStudy, loadGrant, tried}: Props) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [guide, setGuide] = useState(false);
  const [copyResult, setCopyResult] = useState<CopyResult>({ state: 'idle' });
  const copyRequest = useRef(0);
  const ready = connection.endsWith(' · ready');
  const modelName=ready?connection.slice(0,-' · ready'.length):connection;
  const modelLabel=ready?modelName:connection==='Connect a model'?'Local wording':connection;
  const workingText=generating>1?'Generating ('+generating+')':'Generating';
  function closeMenu() {
    if (menu.current) menu.current.open = false;
  }
  useEffect(() => {
    setCopyResult({ state: 'idle' });
    return () => { copyRequest.current += 1; };
  }, [mode, title, words, limit, previewing]);
  useEffect(() => {
    if (copyResult.state !== 'copied' && copyResult.state !== 'error') return;
    const timer = window.setTimeout(() => setCopyResult({ state: 'idle' }), 3500);
    return () => window.clearTimeout(timer);
  }, [copyResult]);
  async function copyText() {
    const request = ++copyRequest.current;
    setCopyResult({ state: 'pending' });
    try {
      const count = await onCopy();
      if (copyRequest.current === request) setCopyResult({ state: 'copied', words: count });
    } catch {
      if (copyRequest.current === request) setCopyResult({ state: 'error' });
    }
  }
  const copyMessage = copyResult.state === 'copied'
    ? 'Copied ' + copyResult.words + (copyResult.words === 1 ? ' word' : ' words')
    : copyResult.state === 'error' ? 'Copy failed. Try again.' : '';
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) closeMenu();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  return <>
    <header className="ms-toolbar">
      <div className="ms-toolbar-inner">
        <div className="ms-toolbar-start">
          <div className="ms-identity" title={title}><WordShiftBrand/></div>
          <div className="ms-mode" role="group" aria-label="Editing mode">
            <button type="button" aria-pressed={mode === 'write'} disabled={dragging} onClick={()=>onMode('write')}>Write</button>
            <button type="button" aria-pressed={mode === 'adjust'} disabled={dragging} onClick={()=>onMode('adjust')}>Adjust length</button>
          </div>
        </div>
        <div className="ms-word-tools">
          <button type="button" className="ms-budget" data-over={words > limit} aria-label="Edit word limit"
            title={words > limit ? (words-limit)+' words over the limit · Edit word limit' : (limit-words)+' words available · Edit word limit'}
            onClick={openBudget} disabled={dragging}>
            <strong>{words}</strong><span>/ {limit}<span className="ms-word-unit"> words</span></span>{previewing&&<span className="fusion-preview-count">· Preview</span>}
          </button>
          <div className="ms-copy-wrap">
            <button type="button" className="ms-copy" aria-label={generating?'Copy current text':'Copy text'} title="Copy current manuscript text"
              disabled={copyResult.state === 'pending' || dragging} onClick={copyText} data-state={copyResult.state}>
              {copyResult.state === 'pending' ? <LoaderCircle className="ms-generating" size={16} aria-hidden="true"/> :
                copyResult.state === 'copied' ? <Check size={16} aria-hidden="true"/> : <Copy size={16} aria-hidden="true"/>}
              <span>{copyResult.state === 'pending' ? 'Copying…' : generating?'Copy current text':'Copy text'}</span>
            </button>
            <span className="ms-copy-status" role="status" data-state={copyResult.state}>{copyMessage}</span>
          </div>
        </div>
        <div className="ms-commands">
          <button type="button" className="ms-model" data-generating={generating||undefined} aria-label={generating?modelName+' · '+workingText:connection}
            title={(generating?modelName+' · '+workingText:connection)+' · Model settings'} onClick={()=>openTool('connection')}>
            {generating?<><LoaderCircle className="ms-generating" size={15} aria-hidden="true"/><strong>{workingText}</strong></>:
              <><UserRound className="fusion-compact-icon" size={19} aria-hidden="true"/><span>{modelLabel}</span><ChevronDown className="fusion-chevron" size={13} aria-hidden="true"/></>}
          </button>
          <button type="button" className="ms-action" aria-label="Undo" title="Undo last edit (Ctrl+Z)" disabled={!canUndo || dragging} onClick={undo}>
            <Undo2 className="fusion-compact-icon" size={20} aria-hidden="true"/><span>Undo</span>
          </button>
          <details ref={menu} className="ms-doc-menu" onKeyDown={e=>{
            if(e.key==='Escape' && menu.current?.open){closeMenu();menu.current.querySelector('summary')?.focus();e.stopPropagation()}
          }} onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) closeMenu()} }>
            <summary role="button" title="Document tools" aria-label="Document tools"><FileText className="fusion-compact-icon" size={19} aria-hidden="true"/><span>Document</span><ChevronDown className="fusion-chevron" size={13} aria-hidden="true"/></summary>
            <div className="ms-doc-items">
              <button onClick={()=>{closeMenu();window.location.assign('/import')}}>Import form response…</button>
              <button onClick={()=>{closeMenu();window.location.assign('/import?view=paper')}}>New writing page…</button>
              <button onClick={()=>{closeMenu();openTool('import')}}>Import manuscript…</button>
              <button onClick={()=>{closeMenu();openTool('export')}}>Export manuscript…</button>
              <div className="ms-menu-group">Examples</div>
              <button onClick={()=>{closeMenu();loadStudy()}} disabled={dragging}>Study-room abstract · 170w</button>
              <button onClick={()=>{closeMenu();loadGrant()}} disabled={dragging}>MRI grant · 228w</button>
              <button className="ms-guide-link" onClick={()=>{closeMenu();setGuide(true)}}><BookOpen size={15} aria-hidden="true"/> Editing guide</button>
            </div>
          </details>
        </div>
      </div>
    </header>
    {guide && <EditorDialog title="Editing guide" onClose={()=>setGuide(false)}>
      <ul className="ms-guide-list">
        <li><strong>Resize a section</strong>Drag its right divider. Watch the wording and shelf while you drag. Release to keep the placement and request new wording.{tried.squeeze && <small>Tried</small>}</li>
        <li><strong>Move an idea</strong>Drag it into a section, into a gap to create a section, or back to the shelf.{tried.displaceOrTail && <small>Tried</small>}</li>
        <li><strong>Anchor an idea</strong>Check the box next to an idea to keep it in its section during compression. Clear the box to let it move to the shelf.</li>
        <li><strong>Inspect or protect wording</strong>Hover over a shelf card to read it. Select words in the manuscript to protect them. Drag a sentence handle sideways to resize or upward to anchor.{tried.hoverGhost && <small>Inspected</small>}</li>
      </ul>
      <p className="ms-key-hint"><kbd>Esc</kbd> Cancel a drag <kbd>Ctrl Z</kbd> Undo</p>
    </EditorDialog>}
  </>;
}
