import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AlignCenter, AlignLeft, Bold, Italic, Undo2} from 'lucide-react';
import {countWords, createInitialCatalog, createInitialSections} from './model';
import {WordShiftBrand} from './wordshift-brand';
import {ConnectionDialog} from './document-tools';

type Mark = {start:number; end:number; bold:boolean; italic:boolean};
export type PaperBlock = {kind:'body'|'heading'; align:'left'|'center'; text:string; marks:Mark[]};
export type PaperDraft = {title:string; limit:number; blocks:PaperBlock[]; studySample?:boolean};
type Props = {onBuild:(draft:PaperDraft,useModel:boolean)=>void; phase:'naming'|'wordings'|null; onSkipWordings:()=>void; error:string; hasSaved:boolean;
  model:string; onModelChange:(model:string)=>void; onCancel:()=>void; onResume:()=>void};
const draftKey = 'wordshift.paper-input.v1';
const emptyDraft = ():PaperDraft => ({title:'', limit:150, blocks:[]});
const bodyBlock = (text:string):PaperBlock => ({kind:'body', align:'left', text, marks:[]});
const blockTags = /^(P|DIV|H[1-6])$/;

function readDraft():PaperDraft {
  try {
    const value = JSON.parse(localStorage.getItem(draftKey) || 'null');
    if (value && typeof value.title === 'string' && Number.isInteger(value.limit) &&
        Array.isArray(value.blocks) && value.blocks.every((block:PaperBlock) =>
          typeof block.text === 'string' && Array.isArray(block.marks) && block.marks.every(mark =>
            Number.isInteger(mark.start) && Number.isInteger(mark.end) && mark.start >= 0 &&
            mark.end > mark.start && mark.end <= block.text.length))) return value;
  } catch { /* The input page can still start when local storage is unavailable. */ }
  return emptyDraft();
}

// Read visible text and the four supported formatting controls, never raw pasted markup.
function readBlocks(editor:HTMLElement) {
  const blocks:PaperBlock[] = [];
  let block = bodyBlock('');
  function flush() {
    if (block.text.trim()) blocks.push(block);
    block = bodyBlock('');
  }
  function visit(node:Node, bold = false, italic = false) {
    if (node.nodeType === Node.TEXT_NODE) {
      const start = block.text.length;
      block.text += (node.textContent || '').replace(/\u00a0/g, ' ');
      if ((bold || italic) && block.text.length > start) {
        const last = block.marks.at(-1);
        if (last && last.end === start && last.bold === bold && last.italic === italic) last.end = block.text.length;
        else block.marks.push({start, end:block.text.length, bold, italic});
      }
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') {
      if (node.nextSibling) block.text += '\n';
      return;
    }
    const isBlock = blockTags.test(node.tagName);
    if (isBlock) {
      flush();
      block.kind = /^H[1-6]$/.test(node.tagName) ? 'heading' : 'body';
      block.align = node.matches('[align="center" i], [style*="text-align: center" i], [style*="text-align:center" i]') ? 'center' : 'left';
    }
    const weight = node.style.fontWeight;
    const strong = weight ? weight==='bold'||Number(weight)>=600 : bold || /^(STRONG|B)$/.test(node.tagName);
    const emph = node.style.fontStyle ? node.style.fontStyle === 'italic' : italic || /^(EM|I)$/.test(node.tagName);
    node.childNodes.forEach(child => visit(child, strong, emph));
    if (isBlock) flush();
  }
  editor.childNodes.forEach(node=>visit(node)); flush();
  return blocks;
}

function paragraph(block:PaperBlock) {
  const p = document.createElement(block.kind === 'heading' ? 'h2' : 'p');
  if (block.align === 'center') p.style.textAlign = 'center';
  let end = 0;
  for (const mark of block.marks) {
    if (mark.start < end) continue;
    p.append(block.text.slice(end,mark.start));
    let content:Node = document.createTextNode(block.text.slice(mark.start,mark.end));
    for (const tag of [mark.italic && 'i',mark.bold && 'b']) {
      if (!tag) continue;
      const el = document.createElement(tag); el.append(content); content = el;
    }
    p.append(content); end = mark.end;
  }
  p.append(block.text.slice(end));
  return p;
}

export function PaperInput({onBuild,phase,onSkipWordings,error,hasSaved,onResume,onCancel,model,onModelChange}:Props) {
  const busy = phase !== null;
  const [initial] = useState(readDraft);
  const [title, setTitle] = useState(initial.title);
  const [limit, setLimit] = useState(String(initial.limit));
  const [blocks, setBlocks] = useState(initial.blocks);
  const [notice, setNotice] = useState('');
  const [reading, setReading] = useState(false);
  const [studySample, setStudySample] = useState(!!initial.studySample);
  const [useModel,setUseModel] = useState(true);
  const [settings,setSettings] = useState(false);
  const [format, setFormat] = useState({kind:'body',bold:false,italic:false,center:false});
  const editor = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null);
  const titleField = useRef<HTMLInputElement>(null), lastWriter = useRef<'title'|'body'>('body');
  const editRevision = useRef(0);
  const selected = useRef<Range|null>(null);
  const issue = blocks.reduce((sum,b)=>sum+b.text.length,0)>300000 ? 'Use up to 300,000 characters.' : '';
  const words = issue ? 0 : blocks.reduce((sum,b)=>sum+(b.kind==='body'?countWords(b.text):0),0);
  const budget = Number(limit), validLimit = /^\d+$/.test(limit) && budget >= 1 && budget <= 20000;
  const locked = busy || reading;
  useLayoutEffect(()=>{
    const el = editor.current!;
    el.replaceChildren(...initial.blocks.map(paragraph));
  },[initial]);
  useEffect(()=>{
    if (!validLimit || issue) return;
    try {localStorage.setItem(draftKey,JSON.stringify({title,limit:budget,blocks,studySample}));}
    catch {setNotice('Draft storage is unavailable in this browser.');}
  },[title,budget,blocks,validLimit,issue,studySample]);

  function selectionState() {
    const el = editor.current, selection = window.getSelection();
    if (!el || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;
    selected.current = range.cloneRange();
    const anchor = selection.anchorNode;
    const parent = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
    const kind = parent?.closest('h1,h2,h3,h4,h5,h6') ? 'heading' : 'body';
    setFormat({kind,bold:document.queryCommandState('bold'),italic:document.queryCommandState('italic'),
      center:document.queryCommandState('justifyCenter')});
  }
  useEffect(()=>{
    document.addEventListener('selectionchange',selectionState);
    return ()=>document.removeEventListener('selectionchange',selectionState);
  },[]);
  function restoreSelection() {
    const el = editor.current!, selection = window.getSelection()!;
    const saved = selected.current;
    el.focus({preventScroll:true});
    if (saved && el.contains(saved.commonAncestorContainer)) {
      selection.removeAllRanges(); selection.addRange(saved);
    } else if (!selection.rangeCount || !el.contains(selection.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(el); range.collapse(false);
      selection.removeAllRanges(); selection.addRange(range);
    }
  }
  function sync() {
    editRevision.current++;
    setBlocks(readBlocks(editor.current!));
    selectionState();
  }
  // Native editing commands keep both the text selection and Chromium's undo history.
  function execute(command:string, value?:string) {
    if (locked) return;
    if (command==='undo' && lastWriter.current==='title') {
      titleField.current?.focus({preventScroll:true});
      document.execCommand('undo');return;
    }
    restoreSelection();
    document.execCommand(command,false,value); sync();
  }
  function insertParagraphs(next:PaperBlock[], replace:boolean) {
    const el = editor.current!;
    if (replace) {
      el.focus({preventScroll:true});
      const range = document.createRange(); range.selectNodeContents(el);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    }
    const safe = document.createElement('div');
    safe.append(...next.map(paragraph));
    document.execCommand('insertHTML',false,safe.innerHTML); sync();
  }
  function sample() {
    const catalog = createInitialCatalog();
    const next = createInitialSections().map(s=>bodyBlock(s.blockIds.map(id=>catalog[id].sourceText).join(' ')));
    insertParagraphs(next,true);
    setTitle('Finding a study room on a phone'); setNotice(''); setStudySample(true);
  }
  async function openFile(source?:File) {
    if (!source) return;
    setReading(true);setNotice('');
    const revision = editRevision.current;
    try {
      if (!/\.txt$/i.test(source.name) || source.size>1200004) throw Error('Choose a UTF-8 .txt file of up to 300,000 characters.');
      const raw = new TextDecoder('utf-8',{fatal:true}).decode(await source.arrayBuffer());
      if (revision !== editRevision.current) throw Error('The manuscript changed while the file was opening. Select the file again to replace it.');
      if (raw.length>300000 || raw.includes('\0')) throw Error('Choose a plain text file of up to 300,000 characters.');
      if (!raw.trim()) throw Error('This file contains no text.');
      const lines = raw.replace(/\r\n?/g,'\n').split(/\n\s*\n/).map(text=>bodyBlock(text.trim()));
      insertParagraphs(lines,true);setTitle(source.name.replace(/\.txt$/i,'').slice(0,120));setStudySample(false);
    } catch (e) {setNotice(e instanceof TypeError?'This file could not be read as UTF-8 text.':(e as Error).message);}
    finally {setReading(false);}
  }
  function paste(e:React.ClipboardEvent) {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');
    if (!text || locked) return;
    const selection = window.getSelection()?.toString() || '';
    if (editor.current!.innerText.length-selection.length+text.length>300000) {setNotice('Use up to 300,000 characters.');return;}
    if (!blocks.length || selection.trim() === editor.current!.innerText.trim()) setStudySample(false);
    document.execCommand('insertText',false,text); sync();
  }
  const toolbarButton = (label:string,command:string,icon:React.ReactNode,active?:boolean) =>
    <button type="button" aria-label={label} title={label} disabled={locked} aria-pressed={active}
      onMouseDown={e=>e.preventDefault()} onClick={()=>execute(command)}>{icon}</button>;
  const status = error || issue || (!validLimit ? 'Enter a word limit from 1 to 20,000.' : notice);
  function build(withModel:boolean) {
    onBuild({title:title.trim() || 'Untitled manuscript',limit:budget,blocks:readBlocks(editor.current!),studySample},withModel);
  }
  return <main className="paper-entry">
    <header className="paper-head">
      <WordShiftBrand/>
      <span className="paper-head-title" title={title}>{title.trim() || 'Untitled manuscript'}</span>
      <div className="paper-budget"><strong>{issue?'—':words.toLocaleString()} words</strong>
        <label>Limit <input aria-label="Word limit" type="number" min="1" max="20000" value={limit} disabled={locked}
          onChange={e=>setLimit(e.target.value)}/></label></div>
      <div className="paper-head-actions">
        <button type="button" disabled={locked} onClick={()=>file.current?.click()}>{reading?'Reading…':'Import .txt'}</button>
        <input ref={file} type="file" accept=".txt,text/plain" hidden onChange={e=>{void openFile(e.target.files?.[0]);e.target.value='';}}/>
        <button className="paper-build" disabled={locked||!!issue||!validLimit||!words}
          onClick={()=>build(useModel)}>
          {busy?'Building…':'Build section bar'}</button>
      </div>
    </header>
    <div className="paper-tools" role="toolbar" aria-label="Text formatting">
      <select aria-label="Paragraph style" title="Paragraph style" disabled={locked} value={format.kind} onChange={e=>execute('formatBlock',e.target.value==='heading'?'h2':'p')}>
        <option value="body">Body</option><option value="heading">Heading</option>
      </select>
      <i aria-hidden="true"/>
      {toolbarButton('Bold','bold',<Bold size={17}/>,format.bold)}
      {toolbarButton('Italic','italic',<Italic size={17}/>,format.italic)}
      <i aria-hidden="true"/>
      {toolbarButton('Align left','justifyLeft',<AlignLeft size={18}/>,!format.center)}
      {toolbarButton('Align center','justifyCenter',<AlignCenter size={18}/>,format.center)}
      <i aria-hidden="true"/>
      {toolbarButton('Undo','undo',<><Undo2 size={16}/><span>Undo</span></>)}
    </div>
    {(words > 0 || busy) && <div className="paper-naming">
      {busy ? <><span role="status">{phase==='wordings'?'Preparing shorter and longer wordings':'Naming untitled paragraphs'}{model?' with '+model:''}…</span>
        {phase==='wordings'? <button type="button" onClick={onSkipWordings}>Open without previews</button> :
          <button type="button" onClick={()=>build(false)}>Use paragraph labels now</button>}
        <button type="button" onClick={onCancel}>Cancel import</button></> :
        <><label><input type="checkbox" checked={useModel} onChange={e=>setUseModel(e.target.checked)}/>
          Use {model || 'a connected model'} for section titles and shorter and longer preview wordings</label>
          <button type="button" onClick={()=>setSettings(true)}>{model ? 'Model settings' : 'Connect a model'}</button></>}
    </div>}
    <article data-paper-intake="" className="intake-page">
      <input ref={titleField} aria-label="Manuscript title" className="intake-title" maxLength={120} placeholder="Untitled manuscript"
        value={title} onChange={e=>{editRevision.current++; setTitle(e.target.value);}} disabled={locked}
        onFocus={()=>{lastWriter.current='title';}}
        onKeyDown={e=>{if(e.key==='Enter') {e.preventDefault();editor.current?.focus();}}}/>
      <div className="intake-writing">
        {!blocks.length && <span className="intake-hint" aria-hidden="true">Paste your text here or start writing…</span>}
        <div aria-label="Manuscript text" role="textbox" aria-multiline="true" aria-readonly={locked} contentEditable={!busy}
          data-paper-body="" suppressContentEditableWarning ref={editor} onInput={sync} onPaste={paste}
          onDrop={e=>e.preventDefault()} onFocus={()=>{lastWriter.current='body';document.execCommand('defaultParagraphSeparator',false,'p');}}/>
      </div>
      <footer className="intake-footer">
        <span aria-live="polite" className={words>budget?'intake-over':''}>{!validLimit?'':words>budget?(words-budget)+' words over':words?budget-words+' words available':''}</span>
        <div>{!blocks.length&&<button type="button" disabled={locked} onClick={sample}>Use 170-word sample</button>}
          {hasSaved&&<button type="button" disabled={locked} onClick={onResume}>Resume manuscript</button>}</div>
      </footer>
    </article>
    {status&&<p role="alert" className="intake-alert">{status}</p>}
    {settings && <ConnectionDialog onClose={()=>setSettings(false)}
      onConnection={value=>onModelChange(value.configured ? value.model : '')}/>}
  </main>;
}
