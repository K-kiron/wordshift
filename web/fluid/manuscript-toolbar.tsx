import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, FileText, LoaderCircle, Pencil, Settings2, Undo2 } from 'lucide-react';
import { EditorDialog } from './editors';

type Props = {
  title: string; words: number; limit: number; connection: string; generating:number;
  dragging: boolean; canUndo: boolean; openBudget: () => void; undo: () => void;
  openTool: (tool: 'import' | 'export' | 'connection') => void;
  loadStudy: () => void; loadGrant: () => void;
  tried: { squeeze: boolean; displaceOrTail: boolean; hoverGhost: boolean };
};

export function ManuscriptToolbar({title, words, limit, connection, generating, dragging, canUndo, openBudget, undo, openTool, loadStudy, loadGrant, tried}: Props) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [guide, setGuide] = useState(false);
  const ready = connection.endsWith(' · ready');
  const modelName=ready?connection.slice(0,-' · ready'.length):connection;
  const workingText=generating>1?'Generating ('+generating+')':'Generating';
  function closeMenu() {
    if (menu.current) menu.current.open = false;
  }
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
        <div className="ms-identity"><span className="ms-brand">WordShift</span><span className="ms-document-name" title={title}>{title}</span></div>
        <div className="ms-commands">
          <button type="button" className="ms-budget" data-over={words > limit} aria-label="Edit word limit"
            title={words > limit ? (words-limit)+' words over the limit · Edit word limit' : (limit-words)+' words available · Edit word limit'}
            onClick={openBudget} disabled={dragging}>
            <strong>{words}</strong><span>/ {limit} words</span><Pencil size={12} aria-hidden="true"/>
          </button>
          <button type="button" className="ms-model" data-generating={generating||undefined} aria-label={generating?modelName+' · '+workingText:connection}
            title={(generating?modelName+' · '+workingText:connection)+' · Model settings'} onClick={()=>openTool('connection')}>
            {generating?<><LoaderCircle className="ms-generating" size={15} aria-hidden="true"/><strong>{workingText}</strong></>:
              <><i data-ready={ready} aria-hidden="true"/><span>{modelName}</span><Settings2 size={15} aria-hidden="true"/></>}
          </button>
          <button type="button" className="ms-action" aria-label="Undo" title="Undo last edit (Ctrl+Z)" disabled={!canUndo || dragging} onClick={undo}>
            <Undo2 size={16} aria-hidden="true"/><span>Undo</span>
          </button>
          <details ref={menu} className="ms-doc-menu" onKeyDown={e=>{
            if(e.key==='Escape' && menu.current?.open){closeMenu();menu.current.querySelector('summary')?.focus();e.stopPropagation()}
          }} onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) closeMenu()} }>
            <summary title="Document tools"><FileText size={15} aria-hidden="true"/><span>Document</span><ChevronDown size={12} aria-hidden="true"/></summary>
            <div className="ms-doc-items">
              <button onClick={()=>{closeMenu();window.location.assign('/import')}}>Import form response…</button>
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
        <li><strong>Inspect or protect wording</strong>Hover over a shelf card to read it. Select words in the manuscript to protect them. Drag a sentence handle sideways to resize or upward to anchor.{tried.hoverGhost && <small>Inspected</small>}</li>
      </ul>
      <p className="ms-key-hint"><kbd>Esc</kbd> Cancel a drag <kbd>Ctrl Z</kbd> Undo</p>
    </EditorDialog>}
  </>;
}
