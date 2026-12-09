import React, {useLayoutEffect, useRef} from 'react';
import type {PaperBlock} from './paper-input';

type Props = {
  id: string;
  text: string;
  marks?: PaperBlock['marks'];
  onActivate?: (id:string)=>void;
  onEdit?: (id:string, text:string)=>void;
  onCommit: (id:string, text:string)=>boolean|void;
};

function displayText(el:HTMLElement,text:string,marks:PaperBlock['marks']) {
  const pieces = document.createDocumentFragment();
  let last = 0;
  for (const mark of marks) {
    const start = Math.max(last, mark.start), end = Math.min(text.length,mark.end);
    if (end<=start) continue;
    pieces.append(text.slice(last,start));
    let node:Node = document.createTextNode(text.slice(start,end));
    for (const tag of [mark.italic && 'em', mark.bold && 'strong']) {
      if (tag) {const wrap = document.createElement(tag); wrap.append(node); node = wrap;}
    }
    pieces.append(node); last = end;
  }
  pieces.append(text.slice(last)); el.replaceChildren(pieces);
}

function editedText(el:HTMLElement) {
  return el.innerText.replace(/\u00a0/g,' ').replace(/ *[\r\n]+ */g,' ');
}

export function WriteSentence({id,text,marks=[],onActivate,onEdit,onCommit}:Props) {
  const el = useRef<HTMLSpanElement>(null);
  const focused = useRef(false), canceled = useRef(false), composing = useRef(false);
  const initialText = useRef(text);
  const previous = useRef({text:'', marks:''});
  const markKey = JSON.stringify(marks);
  useLayoutEffect(()=>{
    // The browser owns the live text and caret, including an IME composition.
    if (focused.current || !el.current) return;
    if (previous.current.text !== text || previous.current.marks !== markKey) {
      displayText(el.current,text,marks);
      previous.current = {text,marks:markKey};
    }
  },[text,markKey]);

  function finish(host:HTMLElement) {
    focused.current = false;
    const next = editedText(host).trim();
    // A simple focus/blur must never replace a newer model result.
    const unchanged = next === initialText.current.trim();
    if (canceled.current || unchanged || onCommit(id,next) === false) {
      displayText(host,text,marks);
      previous.current = { text, marks:markKey };
      if (canceled.current || !unchanged) onEdit?.(id,text);
    } else if (next === text) {
      displayText(host,text,marks);
    }
    canceled.current = false;
  }
  return <span ref={el} data-write-sentence={id} className="write-sentence"
    role="textbox" aria-label="Edit sentence" aria-keyshortcuts="Control+Enter Meta+Enter Escape"
    contentEditable suppressContentEditableWarning spellCheck tabIndex={0}
    onFocus={()=>{initialText.current=text; focused.current=true; canceled.current=false; onActivate?.(id);}}
    onInput={e=>onEdit?.(id,editedText(e.currentTarget))}
    onCompositionStart={()=>{composing.current=true;}}
    onCompositionEnd={e=>{composing.current=false;onEdit?.(id,editedText(e.currentTarget));}}
    onPaste={e=>{
      e.preventDefault();
      const plain = e.clipboardData.getData('text/plain').replace(/ *[\r\n]+ */g,' ');
      if (plain) document.execCommand('insertText',false,plain);
    }}
    onDrop={e=>e.preventDefault()}
    onKeyDown={e=>{
      if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) return;
      if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) {e.stopPropagation();return;}
      if (e.key==='Escape' || e.key==='Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();e.stopPropagation();
        canceled.current=e.key==='Escape';e.currentTarget.blur();
      }
    }}
    onBlur={e=>finish(e.currentTarget)}/>;
}
