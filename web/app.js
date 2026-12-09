(() => {
  'use strict';
  const D=WordShiftDocument, $=id=>document.getElementById(id), STORAGE='wordshift.workspace.v1', PREFS='wordshift.preferences.v1';
  const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let state=D.create(), history=[], scope='all', selected=null, editor=null, controlIds='', csrfToken='', connection={configured:false,hasKey:false}, request=null, revision=0, timer=null, gesture=null, recovery=null, connectionBusy=false, connectionTest=null, importRevision=0, importLoading=false;
  const clone=value=>JSON.parse(JSON.stringify(value));
  let highlightedUnit = null, passage = null, variantRequest = null;
  const sectionTitleRequests = new Map();
  const canvas = WordShiftContentUI.create({
    root: $('content-workspace'), getState: () => state, change, notify, highlight, stageExchange,
    isConnected: () => connection.configured,
    async suggest(unit, {signal}) {
      if (!connection.configured) throw new Error('Connect a model to suggest detail levels.');
      variantRequest?.abort();
      const controller = new AbortController();
      variantRequest = controller;
      const abort = () => controller.abort();
      if (signal.aborted) abort();
      signal.addEventListener('abort', abort, {once: true});
      try {
        const result = await api('content-variants', {
          method: 'POST', body: {text: unit.variants[3], keepPhrase: unit.keepPhrase || ''}, signal: controller.signal
        });
        if (controller.signal.aborted || signal.aborted) throw new Error('Suggestion request cancelled.');
        return result.variants;
      } finally {
        signal.removeEventListener('abort', abort);
        if (variantRequest === controller) variantRequest = null;
      }
    }
  });
  const surrogate = typeof WordShiftSurrogateBar !== 'undefined' ? WordShiftSurrogateBar.create({
    root: $('surrogate-stage'),
    previewRoot: $('article-preview'),
    getState: () => state,
    change,
    startGesture: () => startGesture(false),
    endGesture,
    cancelGesture,
    getRevision: () => revision,
    stageExchange,
    notify,
    highlight,
    requestSectionTitle,
    isConnected: () => connection.configured,
    async draftIdea(idea, signal) {
      const sections = state.sections.map(section => ({
        title: section.title,
        text: D.workingText(state, section.id)
      }));
      const {variants} = await api('idea-sentence', {method:'POST', body:{idea, title:state.title, sections}, signal});
      if (!Array.isArray(variants) || variants.length !== 4 || variants.some(text=>typeof text !== 'string') ||
          !variants[3].trim() || !variants.slice(0,3).some(text=>text.trim())) {
        throw new Error('The model did not return a sentence with a shorter version. Try again.');
      }
      return variants;
    },
    openVariants: unitId => {
      const drawer = document.querySelector('.advanced-content-drawer');
      if (drawer) drawer.open = true;
      canvas.select(unitId, true);
    }
  }) : null;
  const snapshot=()=>({state:clone(state),scope,selected:selected&&{...selected}});
  function remember(value=snapshot()) { history.push(value);if(history.length>50)history.shift(); }
  function notify(message,error=false) { $('notice-text').textContent=message;$('notice').hidden=false;$('notice').classList.toggle('warning',error); }
  function status(message) { $('rewrite-status').textContent=message; }
  function targetFeedback(actual,target) {
    const result=D.targetStatus(target,actual);
    return result.met?'within target range':`${Math.abs(result.deviation)} ${result.deviation<0?'below':'above'} target`;
  }
  function cancelSectionTitle(id) {
    sectionTitleRequests.get(id)?.controller.abort();
    sectionTitleRequests.delete(id);
  }
  function cancelSectionTitles() {
    for (const id of sectionTitleRequests.keys()) cancelSectionTitle(id);
  }
  function pruneSectionTitles(next) {
    for (const [id, ticket] of sectionTitleRequests) {
      const section = next.sections.find(item=>item.id === id);
      const text = next.draft?.sections.find(item=>item.id === id)?.text ?? section?.text;
      if (section?.title !== ticket.originalTitle || text !== ticket.text) cancelSectionTitle(id);
    }
  }
  function applySectionTitles() {
    if (gesture || document.activeElement?.dataset?.sectionTitle) return;
    let changed = false;
    for (const [id, ticket] of sectionTitleRequests) {
      if (!ticket.title) continue;
      sectionTitleRequests.delete(id);
      state = D.updateSection(state, id, {title:ticket.title});
      // Make the automatic title part of the drop, including when undoing later edits.
      const laterSnapshots = history.slice(history.indexOf(ticket.beforeDrop) + 1);
      for (const entry of laterSnapshots) {
        const section = entry.state.sections.find(item=>item.id === id);
        if (section?.title === ticket.originalTitle) section.title = ticket.title;
      }
      changed = true;
    }
    if (changed) {save();render();}
  }
  async function requestSectionTitle(id) {
    if (!connection.configured || connectionBusy) return;
    const section = state.sections.find(item=>item.id === id);
    const text = D.workingText(state, id);
    const controller = new AbortController();
    const ticket = {controller, text, originalTitle:section.title, beforeDrop:history.at(-1)};
    sectionTitleRequests.set(id, ticket);
    try {
      const {title} = await api('section-title', {method:'POST', body:{text}, signal:controller.signal});
      if (sectionTitleRequests.get(id) !== ticket) return;
      if (typeof title !== 'string' || !title.trim() || title.length > 120) throw new Error('Invalid section title.');
      ticket.title = title.trim();
      applySectionTitles();
    } catch {
      if (sectionTitleRequests.get(id) !== ticket) return;
      sectionTitleRequests.delete(id);
      notify('Could not generate a title. You can rename the new section in section settings.', true);
    }
  }
  function invalidate(message) {
    revision++;clearTimeout(timer);timer=null;
    variantRequest?.abort();
    surrogate?.cancelIdea();
    clearPassage();
    if(request){request.controller.abort();request=null;status(message||'Request cancelled because the document changed.');}
  }
  let savedProject = null;
  function save() {
    if(recovery!==null){$('save-status').textContent='Recovery copy pending · not saved';return;}
    try {
      if(localStorage.getItem(STORAGE)!==savedProject){$('save-status').textContent='Newer draft in another tab';notify('Reload to use the latest manuscript. Export this tab to keep your edits.',true);return;}
      const value=D.serialize(state);localStorage.setItem(STORAGE,value);savedProject=value;$('save-status').textContent='Saved on this device';
    }
    catch { $('save-status').textContent='Not saved';$('storage-message').textContent='Browser storage is unavailable or full. Export a project file to keep this workspace.';$('storage-notice').hidden=false; }
  }
  function change(fn,{record=true,paint=true}={}) {
    try {
      if(record&&gesture)endGesture();
      const next=D.validate(fn(state));
      if(JSON.stringify(next)===JSON.stringify(state))return false;
      pruneSectionTitles(next);
      if(record)remember();invalidate();state=next;save();if(paint)render();else renderActions();return true;
    } catch(error){notify(error.message,true);if(paint)render();return false;}
  }
  function availableChanges(changes=D.pending(state)) { return changes.filter(c=>scope==='all'||c.sectionId===scope); }
  const isSelected=c=>selected?.id===c.sectionId&&selected.index===c.index;
  function select(c){selected=c?{id:c.sectionId,index:c.index}:null;}
  function focusSelected() {
    $('review-drawer').open = true;
    const card=selected&&$('change-review').querySelector(`[data-review-id="${selected.id}"][data-review-index="${selected.index}"]`);
    if(card){card.querySelector('button').focus({preventScroll:true});card.scrollIntoView({block:'nearest'});}
    else (state.draft?$('review-section'):$('undo')).focus({preventScroll:true});
  }
  function stageExchange(next) {
    const affected = new Set(next.sections.filter(section =>
      D.workingText(state, section.id) !== D.workingText(next, section.id)
    ).map(section => section.id));
    if (!change(() => next, {paint:false})) return false;
    $('show-changes').checked = true;
    scope = 'all';
    select(D.pending(state).find(fragment => affected.has(fragment.sectionId)));
    render();
    if (selected && affected.has(selected.id)) focusSelected();
    return true;
  }
  function decide(id,index,decision,before,after) {
    if(state.sections.find(s=>s.id===id)?.text!==before||D.workingText(state,id)!==after)return notify('The proposal changed. Select the fragment again.');
    const current=availableChanges(), position=current.findIndex(c=>c.sectionId===id&&c.index===index), neighbor=current[position+1]||current[position-1];
    selected={id,index};
    if(!change(s=>D.decide(s,id,index,decision),{paint:false}))return;
    const pending=availableChanges();select(pending.find(c=>neighbor&&c.sectionId===neighbor.sectionId&&c.type===neighbor.type&&c.text===neighbor.text)||pending[Math.min(Math.max(position,0),pending.length-1)]);
    render();focusSelected();notify(`${decision==='accept'?'Accepted':'Rejected'} one change. Adjust the targets whenever you want another revision.`);
  }
  async function api(path,{method='GET',body,signal}={}) {
    const response=await fetch(`/api/${path}`,{method,signal,headers:{...(body?{'Content-Type':'application/json'}:{}),...(method!=='GET'?{'X-WordShift-Token':csrfToken}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const data=await response.json().catch(()=>null);
    if(!response.ok)throw new Error(data?.error?.message||`The local service returned an error (${response.status}).`);
    if(!data)throw new Error('The local service returned an unreadable response.');
    return data;
  }
  function autoRequest() {
    clearTimeout(timer);timer=null;
    if(!$('auto-rewrite').checked)return status('Targets updated. Use Generate to targets to revise the text.');
    if(!connection.configured)return status('Allocation updated. Connect a model to revise the text.');
    if(state.sections.every(s=>s.locked))return status('All sections are locked. Unlock a section to rewrite it.');
    status('Allocation changed. A rewrite will start when the controls settle.');
    timer=setTimeout(()=>{timer=null;rewrite();},650);
  }
  function allocationFeedback() {
    status($('auto-rewrite').checked?'Targets updated. Release the control to request a revision.':'Targets updated. Use Generate to targets to revise the text.');
  }
  async function rewrite() {
    clearTimeout(timer);timer=null;
    if(!connection.configured){connectionFields();$('connection-dialog').showModal();return;}
    if(!state.sections.some(s=>D.workingText(state,s.id).trim())&&!state.instructions.trim()){const message='Import source text or add a writing brief before generating a draft.';status(message);return notify(message,true);}
    if(!state.sections.some(s=>!s.locked)){const message='All sections are locked. Unlock a section to rewrite it.';status(message);return notify(message);}
    let constraints;
    try { constraints = D.contentConstraints(state); }
    catch (error) { status(error.message); notify(error.message, true); return; }
    invalidate();const controller=new AbortController(), ticket={controller,revision};request=ticket;
    const payload={budget:state.budget,instructions:state.instructions,sections:state.sections.map(s=>({
      id:s.id,title:s.title,text:D.workingText(state,s.id),target:s.target,locked:s.locked,
      ...(constraints[s.id].keep.length || constraints[s.id].omit.length || constraints[s.id].cards.length ? {constraints:constraints[s.id]} : {})
    }))};
    status(`Writing toward ${state.budget} words with ${connection.model}… Larger targets may take longer. Your accepted draft is safe.`);renderActions();
    try {
      const result=await api('rewrite',{method:'POST',body:payload,signal:controller.signal});
      if(request!==ticket||revision!==ticket.revision)return;
      const changedIds=new Set(result.sections.filter(section=>section.text!==D.workingText(state,section.id)).map(section=>section.id));
      const next=D.stage(state,result.sections);
      surrogate?.cancelIdea();
      pruneSectionTitles(next);
      remember();state=next;revision++;request=null;save();
      const pending=D.pending(state);scope='all';select(pending.find(change=>changedIds.has(change.sectionId))||pending[0]);
      if (changedIds.size) $('show-changes').checked = true;
      render();
      if(selected&&changedIds.has(selected.id)){
        $('review-drawer').open = true;
        $('change-review').querySelector('.selected')?.scrollIntoView({block:'nearest'});
      }
      const counts=D.counts(state);
      const unmet=state.sections.filter(section=>!D.targetStatus(section.target,counts.sections[section.id].working).met);
      status(`${unmet.length?`Target not reached in ${unmet.length} section${unmet.length===1?'':'s'}`:'Section targets reached'} · ${counts.working} actual / ${state.budget} target words. ${changedIds.size?'Review the generated preview below.':'No new wording returned. Existing suggestions remain available for review.'}`);
      if(result.warnings?.length)notify(result.warnings.join(' '),true);
    } catch(error) {
      if(request!==ticket)return;
      request=null;
      status(error.name==='AbortError'?'Request cancelled. Your draft is unchanged.':'Rewrite failed. Your draft is unchanged.');
      if(error.name!=='AbortError')notify(error.message,true);
    } finally { if(request===ticket)request=null;renderActions(); }
  }
  function startGesture(requestRewrite = true) {
    if (!gesture) gesture = {...snapshot(), requestRewrite: requestRewrite !== false};
  }
  function endGesture() {
    if (!gesture) return;
    const before = gesture;
    gesture = null;
    const changed = JSON.stringify(before.state) !== JSON.stringify(state);
    if (changed) remember(before);
    renderActions();
    if (changed && before.requestRewrite) autoRequest();
    applySectionTitles();
  }
  function cancelGesture() {
    if (!gesture) return;
    const before = gesture;
    gesture = null;
    invalidate();
    pruneSectionTitles(before.state);
    state = before.state;
    scope = before.scope;
    selected = before.selected;
    save();
    render();
    applySectionTitles();
  }
  function numberInput(id,fn) {
    const input=$(id);
    const commit=()=>{if(input.value===''){render();return;}if(change(s=>fn(s,Number(input.value))))autoRequest();};
    input.onchange=commit;input.onkeydown=e=>{if(e.key==='Enter')input.blur();};
  }
  function buildControls() {
    const ids=state.sections.map(s=>s.id).join('|');if(ids===controlIds)return;controlIds=ids;
    $('section-controls').innerHTML=state.sections.map((s,i)=>`<div><div class="control-top"><label class="control-title" id="target-label-${s.id}" for="target-${s.id}"></label><button class="allocation-lock" data-lock="${s.id}" aria-label="Lock allocation for ${escape(s.title)}" aria-pressed="${s.locked}">Lock</button></div><div class="section-range-row"><input type="range" id="target-${s.id}" min="0" max="20000" aria-label="${escape(s.title)} word target"><input type="number" id="number-${s.id}" min="0" max="20000" aria-label="${escape(s.title)} target words"></div><p class="control-meta" id="meta-${s.id}"></p></div>`).join('');
    $('allocation-bar').innerHTML=state.sections.map((s,i)=>`<div class="allocation-segment tone-${i%6}" id="segment-${s.id}"><span></span><strong></strong></div>`).join('')+state.sections.slice(0,-1).map((s,i)=>`<button class="boundary" id="boundary-${i}" role="slider" aria-label="Transfer target words between sections ${i+1} and ${i+2}" aria-valuemin="0">↔</button>`).join('');
    state.sections.forEach(s=>{
      const range=$(`target-${s.id}`);
      range.oninput=()=>{startGesture();if(change(doc=>D.allocate(doc,s.id,Number(range.value)),{record:false}))allocationFeedback();};range.onchange=endGesture;
      range.onpointerup=endGesture;range.onpointercancel=endGesture;range.onblur=endGesture;
      numberInput(`number-${s.id}`,(doc,n)=>D.allocate(doc,s.id,n));
    });
    document.querySelectorAll('[data-lock]').forEach(button=>button.onclick=()=>change(doc=>D.updateSection(doc,button.dataset.lock,{locked:!doc.sections.find(s=>s.id===button.dataset.lock).locked})));
    state.sections.slice(0,-1).forEach((section,index)=>{
      const handle=$(`boundary-${index}`), right=state.sections[index+1];
      handle.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();
        const left=state.sections.find(s=>s.id===section.id), next=state.sections.find(s=>s.id===right.id);
        const delta=e.key==='Home'?left.target:e.key==='End'?-next.target:(e.key==='ArrowLeft'?1:-1)*(e.shiftKey?10:1);
        if(change(doc=>D.transfer(doc,section.id,right.id,Math.min(left.target,Math.max(-next.target,delta)))))autoRequest();
      };
      handle.onpointerdown=e=>{
        if(handle.disabled)return;e.preventDefault();startGesture();const original=clone(state), x=e.clientX, width=$('allocation-bar').getBoundingClientRect().width;
        handle.setPointerCapture(e.pointerId);
        const move=event=>{
          const left=original.sections[index], next=original.sections[index+1], delta=Math.min(left.target,Math.max(-next.target,Math.round((x-event.clientX)/width*original.budget)));
          if(change(()=>D.transfer(original,left.id,next.id,delta),{record:false}))allocationFeedback();
        };
        const finish=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',finish);handle.removeEventListener('pointercancel',finish);endGesture();};
        handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',finish);handle.addEventListener('pointercancel',finish);
      };
    });
  }
  function renderBudget(counts) {
    buildControls();$('total-number').value=state.budget;$('total-range').value=state.budget;
    const locked=state.sections.filter(s=>s.locked).reduce((sum,s)=>sum+s.target,0), allLocked=state.sections.every(s=>s.locked);
    for(const id of ['total-number','total-range']){$(id).disabled=allLocked;$(id).min=locked;}
    $('working-count').textContent=`${counts.working} / ${state.budget}`;
    const unmet=state.sections.filter(section=>!D.targetStatus(section.target,counts.sections[section.id].working).met);
    $('budget-status').textContent=`${targetFeedback(counts.working,state.budget)}${unmet.length?` · ${unmet.length} section${unmet.length===1?'':'s'} off target`:''}`;
    $('accepted-count').textContent=`${counts.accepted} accepted words`;
    const protectedSections=state.sections.filter(section=>section.locked);
    $('rewrite-protection').hidden=!protectedSections.length;
    $('rewrite-protection').textContent=protectedSections.length?`Locked: ${protectedSections.map(section=>`${section.title||'Untitled section'} (${counts.sections[section.id].working} actual / ${section.target} target)`).join(', ')}. Unlock these sections to change their targets or generate new wording.`:'';
    const overBy = counts.working - state.budget;
    $('header-budget-detail').textContent = overBy > 0 ? `${overBy}w over budget` : overBy < 0 ? `${-overBy}w available` : 'Within budget';
    document.querySelector('.usage').classList.toggle('over', overBy > 0);
    $('prepare-passages').hidden = state.units.length > 0 || !counts.working;
    let used=0;
    state.sections.forEach((section,i)=>{
      const others=state.sections.filter(s=>s.id!==section.id), held=others.filter(s=>s.locked).reduce((sum,s)=>sum+s.target,0), otherTotal=others.reduce((sum,s)=>sum+s.target,0);
      const disabled=section.locked||(state.mode==='fixed'&&!others.some(s=>!s.locked));
      const min=0,max=state.mode==='free'?20000-otherTotal:state.budget-held;
      for(const id of [`target-${section.id}`,`number-${section.id}`]){const input=$(id);input.value=section.target;input.min=min;input.max=max;input.disabled=disabled;input.setAttribute('aria-label',`${section.title} ${id.startsWith('target')?'word target':'target words'}`);}
      $(`target-label-${section.id}`).textContent=section.title||'Untitled section';
      $(`meta-${section.id}`).textContent=`${counts.sections[section.id].working} actual / ${section.target} target · ${targetFeedback(counts.sections[section.id].working,section.target)} · ${(state.budget?section.target/state.budget*100:0).toFixed(1)}% target / ${(counts.working?counts.sections[section.id].working/counts.working*100:0).toFixed(1)}% actual${section.locked?' · Locked':''}`;
      const segment=$(`segment-${section.id}`);segment.style.width=`${state.budget?section.target/state.budget*100:100/state.sections.length}%`;segment.querySelector('span').textContent=section.title;segment.querySelector('strong').textContent=section.target;
      const button=document.querySelector(`[data-lock="${section.id}"]`);button.setAttribute('aria-pressed',section.locked);button.setAttribute('aria-label',`Lock allocation for ${section.title}`);button.textContent=section.locked?'Locked':'Lock';
      used+=section.target;
      if(i<state.sections.length-1){const handle=$(`boundary-${i}`);handle.style.left=`${state.budget?used/state.budget*100:(i+1)/state.sections.length*100}%`;handle.disabled=!state.budget||section.locked||state.sections[i+1].locked;handle.setAttribute('aria-valuenow',section.target);handle.setAttribute('aria-valuemax',section.target+state.sections[i+1].target);}
    });
    document.querySelectorAll('[data-mode]').forEach(button=>button.setAttribute('aria-pressed',button.dataset.mode===state.mode));
  }
  function highlight(unit, {scroll = false} = {}) {
    highlightedUnit = unit?.id || null;
    const preview = $('article-preview');
    for (const mark of preview.querySelectorAll('[data-article-unit]')) {
      mark.classList.toggle('active-unit', mark.dataset.articleUnit === highlightedUnit);
    }
    if (scroll && highlightedUnit) {
      const mark = preview.querySelector(`[data-article-unit="${highlightedUnit}"]`);
      mark?.focus({preventScroll:true});
      mark?.scrollIntoView({block:'center'});
    }
  }
  function clearPassage() {
    passage = null;
    $('capture-passage').disabled = true;
  }
  function readPassage() {
    const selection = document.getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return clearPassage();
    const range = selection.getRangeAt(0);
    const parent = node => node.nodeType === 1 ? node : node.parentElement;
    const copy = parent(range.startContainer)?.closest('.article-copy');
    if (!copy || !copy.contains(range.endContainer) || !$('article-preview').contains(copy)) return clearPassage();
    const fragment = range.cloneContents();
    // A struck-through fragment belongs only to the accepted side.
    if (parent(range.commonAncestorContainer)?.closest('del, .article-empty') || fragment.querySelector('del, .article-empty')) return clearPassage();
    const text = range.toString().trim(), sectionId = copy.closest('[data-preview-section]').dataset.previewSection;
    if (!text || !D.workingText(state, sectionId).includes(text)) return clearPassage();
    passage = {sectionId, text};
    $('capture-passage').disabled = false;
  }
  function marked(section, ranges) {
    const current=D.workingText(state,section.id);
    const parts = $('show-changes').checked ? WordShiftDiff.diff(section.text,current) : [{type:'equal',text:current}];
    let offset = 0, rangeIndex = 0;
    return parts.map((part, index) => {
      function segment(text, span) {
        if (!text) return '';
        const unitId = span?.id;
        const reviewable = part.type !== 'equal';
        const classes = [reviewable && 'inline-review', unitId && 'article-unit', span?.solid && 'solid-unit', unitId && highlightedUnit === unitId && 'active-unit'].filter(Boolean).join(' ');
        const reviewAttrs = reviewable ? `data-select-section="${section.id}" data-select-part="${index}" aria-pressed="${selected?.id===section.id&&selected.index===index}"` : '';
        const unitAttrs = unitId ? `data-article-unit="${unitId}"` : '';
        let lineOffset = offset;
        return text.split(/(\r\n|\r|\n)/).map(line => {
          const start = lineOffset;
          lineOffset += line.length;
          if (!line || /^[\r\n]+$/.test(line)) return escape(line);
          const wording = escape(line);
          const proseOffset = !unitId && part.type !== 'delete' ? `data-prose-offset="${start}"` : '';
          if (!reviewable && !unitId) return `<span ${proseOffset}>${wording}</span>`;
          if (!reviewable) return `<span role="button" tabindex="0" class="${classes}" ${unitAttrs} title="Inspect this passage or drag it into the bar">${wording}</span>`;
          const markup = part.type === 'insert' ? `<ins class="diff-added">${wording}</ins>` : `<del class="diff-removed">${wording}</del>`;
          return `<button type="button" class="${classes}" ${reviewAttrs} ${unitAttrs} ${proseOffset} title="Review this change">${markup}</button>`;
        }).join('');
      }
      if (part.type === 'delete') return segment(part.text);
      const end = offset + part.text.length;
      let html = '';
      while (offset < end) {
        while (ranges[rangeIndex]?.end <= offset) rangeIndex++;
        const range = ranges[rangeIndex];
        const inside = range && range.start <= offset;
        const stop = Math.min(end, inside ? range.end : range?.start ?? end);
        html += segment(current.slice(offset, stop), inside ? range : null);
        offset = stop;
      }
      return html;
    }).join('');
  }
  function renderDocument(counts,pending,coverages,sectionMetrics) {
    if(document.activeElement!==$('document-title'))$('document-title').value=state.title;
    if(document.activeElement!==$('instructions'))$('instructions').value=state.instructions;
    $('draft-state').textContent=pending.length?`${pending.length} pending changes`:'Accepted draft';
    const ranges = new Map(state.sections.map(s => [s.id, []]));
    for (const unit of state.units) {
      const coverage = coverages[unit.id];
      if (coverage.status === 'present') ranges.get(coverage.sectionId).push({...coverage, id:unit.id, solid:unit.solid || unit.locked || unit.priority === 'required'});
    }
    for (const spans of ranges.values()) spans.sort((a,b) => a.start-b.start);
    const copies=new Map(state.sections.map(section=>[section.id,marked(section,ranges.get(section.id))])), preview=$('article-preview'), scroll=preview.scrollTop;
    const additions=pending.filter(change=>change.type==='insert').length, deletions=pending.length-additions;
    $('preview-summary').textContent=`${state.sections.length} section${state.sections.length===1?'':'s'} · ${counts.working} working / ${counts.accepted} accepted words · ${additions} pending addition${additions===1?'':'s'} · ${deletions} pending deletion${deletions===1?'':'s'}`;
    preview.innerHTML=state.sections.map((section,index)=>{
      const changes=pending.filter(change=>change.sectionId===section.id), added=changes.filter(change=>change.type==='insert').length, removed=changes.length-added;
      const statusLine = changes.length && $('show-changes').checked
        ? `<p class="article-section-status">${added} addition${added===1?'':'s'} · ${removed} deletion${removed===1?'':'s'} pending</p>` : '';
      const density = sectionMetrics[index]?.densityLabel;
      return `<section class="article-section tank-tone-${index % 6}" data-preview-section="${section.id}"><div class="article-section-head"><h3>${escape(section.title||'Untitled section')}</h3><span class="section-stats">${counts.sections[section.id].working} / ${section.target} words${density ? ' · ' + escape(density) : ''}</span></div>${statusLine}<div class="article-copy">${copies.get(section.id)||'<span class="article-empty">This section has no text yet.</span>'}</div></section>`;
    }).join('');
    preview.scrollTop=scroll;
    $('sections').innerHTML=state.sections.map((section,index)=>`<section class="doc-section"><div class="section-heading"><input class="section-title" data-section-title="${section.id}" value="${escape(section.title)}" maxlength="120" aria-label="Section ${index+1} title"><span class="section-stats ${!D.targetStatus(section.target,counts.sections[section.id].working).met?'over':''}">${counts.sections[section.id].working} actual / ${section.target} target</span></div><div class="section-copy ${!section.text&&!D.workingText(state,section.id)?'empty-copy':''}">${copies.get(section.id)||'Your writing belongs here. Add a writing brief, edit text, or import a draft to begin.'}</div><div class="section-tools"><button data-edit="${section.id}">Edit text</button><button class="delete-section" data-remove="${section.id}" ${state.sections.length===1||section.locked?'disabled':''}>Remove section</button></div></section>`).join('');
    $('document-count').textContent=`${counts.working} working words · ${counts.accepted} accepted`;
    document.querySelectorAll('[data-section-title]').forEach(input=>{
      const id = input.dataset.sectionTitle;
      input.oninput = () => cancelSectionTitle(id);
      input.onchange = () => change(doc=>D.updateSection(doc,id,{title:input.value.trim()||'Untitled section'}));
      input.onblur = () => { if (sectionTitleRequests.size) setTimeout(applySectionTitles, 0); };
    });
    document.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>{
      editor=button.dataset.edit;const section=state.sections.find(s=>s.id===editor);$('edit-heading').textContent=`Edit ${section.title}`;$('edit-text').value=section.text;$('edit-count').textContent=`${D.count($('edit-text').value)} words`;$('edit-dialog').showModal();$('edit-text').focus();
    });
    document.querySelectorAll('[data-remove]').forEach(button=>button.onclick=()=>confirmAction('Remove this section?','Its text and pending suggestions will be removed. Undo can restore it during this session.',()=>change(doc=>D.removeSection(doc,button.dataset.remove))));
    document.querySelectorAll('[data-select-section]').forEach(button=>button.onclick=()=>{
      if (document.getSelection?.()?.type === 'Range') return;
      if (button.dataset.articleUnit) canvas.select(button.dataset.articleUnit, false);
      scope=button.dataset.selectSection;selected={id:scope,index:Number(button.dataset.selectPart)};render();focusSelected();
    });
    document.querySelectorAll('[data-article-unit]').forEach(mark => {
      if (mark.dataset.selectSection) return;
      mark.onkeydown = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        mark.click();
      };
      mark.onclick = () => {
        if (document.getSelection?.()?.type !== 'Range') {
          $('content-drawer').open = true;
          canvas.select(mark.dataset.articleUnit);
        }
      };
    });
  }
  function renderReview(counts,pending) {
    $('review-section').innerHTML=`<option value="all">All sections (${pending.length})</option>`+state.sections.map(s=>`<option value="${s.id}">${escape(s.title)} (${pending.filter(c=>c.sectionId===s.id).length})</option>`).join('');$('review-section').value=scope;
    const scoped=availableChanges(pending), index=scoped.findIndex(isSelected);
    $('review-position').textContent=scoped.length?`${index+1} of ${scoped.length} changes`:(pending.length?'This section is reviewed. Choose another section.':'No pending changes. Your accepted text is up to date.');
    $('review-prev').disabled=index<=0;$('review-next').disabled=index>=scoped.length-1||!scoped.length;
    const scroll=$('change-review').scrollTop;
    $('change-review').innerHTML=scoped.map(c=>`<article class="review-card ${isSelected(c)?'selected':''}" data-review-id="${c.sectionId}" data-review-index="${c.index}"><div class="review-card-head"><strong>${c.type==='insert'?'Addition +':'Deletion −'}${D.count(c.text)}w</strong><span>${escape(c.sectionTitle)}</span></div><p class="review-fragment"><${c.type==='insert'?'ins':'del'} class="${c.type==='insert'?'diff-added':'diff-removed'}">${escape(c.text.trim()||'[Spacing or line breaks]')}</${c.type==='insert'?'ins':'del'}></p><div class="review-actions"><button data-decision="accept" data-section="${c.sectionId}" data-part="${c.index}">Accept</button><button data-decision="reject" data-section="${c.sectionId}" data-part="${c.index}">Reject</button></div></article>`).join('')||'<p class="empty-review">Model suggestions appear here after a rewrite. Your original draft stays intact until you decide.</p>';
    $('change-review').scrollTop=scroll;
    document.querySelectorAll('[data-decision]').forEach(button=>{const id=button.dataset.section,before=state.sections.find(s=>s.id===id).text,after=D.workingText(state,id);button.onclick=()=>decide(id,Number(button.dataset.part),button.dataset.decision,before,after);});
    $('accept-all').disabled=!state.draft;$('reject-all').disabled=!state.draft;
    const unmet=state.sections.filter(section=>!D.targetStatus(section.target,counts.sections[section.id].working).met);
    $('bulk-status').textContent=state.draft?(unmet.length?`${unmet.length} section target${unmet.length===1?' is':'s are'} not reached. Accept this preview or continue revising.`:'Section targets reached within ±5% (at least 2 words). Review the suggestions before accepting.'):'Nothing waiting for review.';
  }
  function renderShelf() {
    $('shelf-summary').textContent=`Shelf (${state.shelf.length})`;
    $('shelf-items').innerHTML=state.shelf.map(item=>`<article class="shelf-card"><h3>${escape(item.sectionTitle)} · ${D.count(item.text)} words</h3><p>${escape(item.text)}</p><label for="destination-${item.id}">Restore to section</label><select id="destination-${item.id}">${state.sections.map(section=>`<option value="${section.id}" ${section.locked?'disabled':''}>${escape(section.title)}${section.locked?' (locked)':''}</option>`).join('')}</select><div class="review-actions"><button data-restore="${item.id}">Restore to preview</button><button data-shelf-note="${item.id}">Copy to inventory</button><button data-shelf-remove="${item.id}">Remove from shelf</button></div></article>`).join('')||'<p class="shelf-empty">Accepted deletions and rejected additions will appear here.</p>';
    state.shelf.forEach(item=>{
      const destination=$(`destination-${item.id}`), original=state.sections.find(section=>section.id===item.sectionId&&!section.locked), fallback=state.sections.find(section=>!section.locked);
      destination.value=(original||fallback||state.sections[0]).id;destination.disabled=!fallback;
      const button=document.querySelector(`[data-restore="${item.id}"]`);button.disabled=!fallback;
      document.querySelector(`[data-shelf-note="${item.id}"]`).onclick = () => canvas.addNote(item.text);
      button.onclick=()=>{
        const id=destination.value;
        if(!change(doc=>D.restore(doc,item.id,id),{paint:false}))return;
        $('show-changes').checked = true;
        scope=id;select(null);render();focusSelected();
        notify('Restored to the preview. Review the addition and its effect on the section targets before accepting it.');
      };
    });
    document.querySelectorAll('[data-shelf-remove]').forEach(button=>button.onclick=()=>{if(change(doc=>D.removeShelf(doc,button.dataset.shelfRemove)))$('shelf-summary').focus();});
  }
  function renderActions() {
    $('load-manuscript-demo').textContent = state.title === WordShiftManuscriptDemo.title ? 'Reset example' : 'Load example';
    $('undo').disabled=!history.length;$('cancel-rewrite').hidden=!request;$('rewrite').disabled=!!request;$('rewrite').textContent=request?'Writing to targets…':'Generate to targets ↗';
    $('connection-label').textContent=connection.configured?connection.model:'Connect a model';$('connection-dot').textContent=connection.configured?'●':'○';$('connection-open').classList.toggle('ready',connection.configured);
    $('provider-footer').textContent=connection.configured?`Model: ${connection.model} · ${new URL(connection.baseUrl).host}`:'No model connected';
    $('add-section').disabled=state.sections.length>=12;
    for(const id of ['base-url','model-id','api-key'])$(id).disabled=connectionBusy;
    $('connection-form').querySelector('button[type="submit"]').disabled=connectionBusy;
    $('disconnect').disabled=connectionBusy||!connection.configured;
    $('test-connection').disabled=connectionBusy||!!connectionTest;
  }
  function render() {
    if(scope!=='all'&&!state.sections.some(s=>s.id===scope))scope='all';
    const pending=D.pending(state), scoped=availableChanges(pending);if(!scoped.some(isSelected))select(scoped[0]);
    const counts = D.counts(state), coverages = D.unitCoverages(state);
    const sectionMetrics = surrogate ? state.sections.map(section => WordShiftSurrogateBar.measure(state, section, coverages, counts)) : [];
    renderBudget(counts);renderDocument(counts,pending,coverages,sectionMetrics);renderReview(counts,pending);renderShelf();renderActions();
    canvas.render();
    if (surrogate) surrogate.render(counts, coverages, sectionMetrics);
  }
  function confirmAction(title,message,action) {
    $('confirm-title').textContent=title;$('confirm-message').textContent=message;$('confirm-action').onclick=()=>{action();$('confirm-dialog').close();};$('confirm-dialog').showModal();
  }
  function download(content,name,type='text/plain;charset=utf-8') {
    const url=URL.createObjectURL(new Blob([content],{type})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function connectionFields() {
    cancelConnectionTest();
    $('base-url').value=connection.baseUrl||'https://api.openai.com/v1';$('model-id').value=connection.model||'';$('api-key').value='';
    $('key-status').textContent=connection.hasKey?'A key is in server memory. Leave blank to keep it for the same endpoint.':'Nothing is saved to disk. Local providers may allow an empty key.';
    $('connection-message').textContent='';renderActions();
  }
  function connectionBody() {
    let baseUrl;
    try{baseUrl=new URL($('base-url').value.trim()).href.replace(/\/+$/,'');}catch{throw new Error('Enter a valid provider base URL.');}
    const model=$('model-id').value.trim(),key=$('api-key').value;
    return {baseUrl,model,...(key||!connection.hasKey||baseUrl!==connection.baseUrl?{apiKey:key}:{})};
  }
  function cancelConnectionTest() {
    if(connectionTest){connectionTest.controller.abort();connectionTest=null;}
  }
  async function saveConnection(close) {
    if(connectionBusy)return false;
    let body;
    try{body=connectionBody();}catch(error){$('connection-message').textContent=error.message;return false;}
    cancelConnectionTest();connectionBusy=true;renderActions();
    try {cancelSectionTitles();invalidate('Request cancelled because the connection changed.');const data=await api('connection',{method:'PUT',body});connection=data.connection;$('api-key').value='';$('disconnect').disabled=false;renderActions();$('key-status').textContent=connection.hasKey?'Connection is configured. Your key is held only in local server memory.':'Connection is configured without a key for this local provider.';if(close)$('connection-dialog').close();status('Model configured. Import your writing or request a revision.');return true;}
    catch(error){$('connection-message').textContent=error.message;return false;}finally{connectionBusy=false;renderActions();}
  }
  $('connection-open').onclick=()=>{connectionFields();$('connection-dialog').showModal();};
  $('connection-form').onsubmit=async event=>{event.preventDefault();await saveConnection(true);};
  $('test-connection').onclick=async()=>{
    if(connectionBusy||connectionTest)return;
    let body;
    try{body=connectionBody();}catch(error){$('connection-message').textContent=error.message;return;}
    const ticket={controller:new AbortController()};connectionTest=ticket;
    $('connection-message').textContent='Checking the provider…';renderActions();
    try{const data=await api('connection/test',{method:'POST',body,signal:ticket.controller.signal});if(connectionTest!==ticket)return;$('connection-message').textContent=data.warning|| (data.modelFound?'Connection checked. Your model is listed by the provider. Save connection to use these settings.':'Connection checked. Model availability must be verified by a rewrite. Save connection to use these settings.');}
    catch(error){if(connectionTest===ticket&&error.name!=='AbortError')$('connection-message').textContent=error.message;}finally{if(connectionTest===ticket)connectionTest=null;renderActions();}
  };
  $('disconnect').onclick=async()=>{if(connectionBusy)return;cancelConnectionTest();connectionBusy=true;renderActions();try{cancelSectionTitles();invalidate();connection=(await api('connection',{method:'DELETE'})).connection;connectionFields();status('Disconnected. Drafts remain on this device.');}catch(error){$('connection-message').textContent=error.message;}finally{connectionBusy=false;renderActions();}};
  for(const id of ['base-url','model-id','api-key'])$(id).oninput=()=>{cancelConnectionTest();$('connection-message').textContent='';renderActions();};
  document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>{$(button.dataset.close).close();if(button.dataset.close==='connection-dialog')$('api-key').value='';});
  $('connection-dialog').addEventListener('close',()=>{cancelConnectionTest();$('api-key').value='';renderActions();});
  $('rewrite').onclick=rewrite;$('cancel-rewrite').onclick=()=>{invalidate();status('Request cancelled. Your draft is unchanged.');renderActions();};
  $('auto-rewrite').onchange=()=>{try{localStorage.setItem(PREFS,JSON.stringify({autoRewrite:$('auto-rewrite').checked}));}catch{}clearTimeout(timer);timer=null;status($('auto-rewrite').checked?'Automatic rewriting is on. A settled target change sends one revision request.':'Automatic rewriting is off. Use Generate to targets when ready.');};
  $('total-range').oninput=()=>{startGesture();if(change(doc=>D.setBudget(doc,Number($('total-range').value)),{record:false}))allocationFeedback();};$('total-range').onchange=endGesture;for(const event of ['pointerup','pointercancel','blur'])$('total-range').addEventListener(event,endGesture);numberInput('total-number',(doc,n)=>D.setBudget(doc,n));
  document.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>change(doc=>D.setMode(doc,button.dataset.mode)));
  $('show-changes').onchange=()=>{clearPassage();render();};
  $('article-preview').addEventListener('pointerup', readPassage);
  $('article-preview').addEventListener('keyup', readPassage);
  document.addEventListener('selectionchange', () => {
    if (document.activeElement !== $('capture-passage') && !document.getSelection().isCollapsed) readPassage();
  });
  $('capture-passage').onmousedown = event => event.preventDefault();
  $('capture-passage').onclick = () => {
    if (!passage) return;
    const {sectionId, text} = passage;
    $('content-drawer').open = true;
    canvas.capture(sectionId, text);
  };
  $('prepare-passages').onclick = () => {
    const changed = change(doc => WordShiftPassages.prepare(doc, D));
    notify(changed ? 'The manuscript’s identifiable sentences are ready to drag.' : 'Select a unique passage in the manuscript to make a card.');
  };
  $('review-section').onchange=()=>{scope=$('review-section').value;select(null);render();};
  for(const [id,step] of [['review-prev',-1],['review-next',1]])$(id).onclick=()=>{const pending=availableChanges(),index=pending.findIndex(isSelected),next=pending[index+step];if(next){select(next);render();focusSelected();}};
  $('accept-all').onclick=()=>change(D.acceptAll);$('reject-all').onclick=()=>change(D.rejectAll);
  $('undo').onclick=()=>{const last=history.pop();if(!last)return;invalidate();pruneSectionTitles(last.state);canvas.reset();if (surrogate) surrogate.reset();state=last.state;scope=last.scope;selected=last.selected;save();render();applySectionTitles();status('Restored the previous document state.');};
  $('document-title').oninput=()=>change(doc=>D.updateMeta(doc,{title:$('document-title').value}),{paint:false});
  $('instructions').oninput=()=>change(doc=>D.updateMeta(doc,{instructions:$('instructions').value}),{paint:false});
  $('add-section').onclick=()=>{
    try{const next=D.addSection(state);$('add-section-title').value='';$('add-section-target').value=next.sections.at(-1).target;$('add-section-message').textContent='The new section will be developed from your document and writing brief.';$('add-section-dialog').showModal();$('add-section-title').focus();}
    catch(error){notify(error.message,true);}
  };
  $('add-section-form').onsubmit=event=>{
    event.preventDefault();
    try{const next=D.addSection(state,$('add-section-title').value.trim()||'New section'),id=next.sections.at(-1).id,allocated=D.allocate(next,id,Number($('add-section-target').value));if(!change(()=>allocated))return;$('add-section-dialog').close();scope=id;select(null);render();if($('auto-rewrite').checked)autoRequest();else status('Section added. Adjust its target or use Generate to targets to write it from the document context.');}
    catch(error){$('add-section-message').textContent=error.message;}
  };
  $('edit-text').oninput=()=>$('edit-count').textContent=`${D.count($('edit-text').value)} words`;
  $('edit-form').onsubmit=event=>{event.preventDefault();if($('edit-text').value===state.sections.find(s=>s.id===editor).text||change(doc=>D.setText(doc,editor,$('edit-text').value)))$('edit-dialog').close();};
  $('import-open').onclick=()=>{$('import-message').textContent='';$('import-dialog').showModal();};
  $('import-file-open').onclick=()=>$('import-file').click();
  function cancelImportRead(){importRevision++;importLoading=false;}
  $('import-dialog').addEventListener('close',cancelImportRead);
  $('import-text').oninput=()=>{cancelImportRead();$('import-file').value='';$('import-file-name').textContent='No file selected';$('import-message').textContent='';};
  $('import-file').onchange=async()=>{
    cancelImportRead();const ticket=importRevision;
    const file=$('import-file').files[0];$('import-file-name').textContent=file?file.name:'No file selected';if(!file)return;
    if(file.size>12*1024*1024){$('import-message').textContent='Choose a file of at most 12 MB.';return;}
    importLoading=true;$('import-message').textContent=`Reading ${file.name}…`;
    try{const text=await file.text();if(ticket!==importRevision)return;$('import-text').value=text;$('import-message').textContent=`Loaded ${file.name}. Import to replace this workspace.`;}catch{if(ticket===importRevision)$('import-message').textContent='The file could not be read.';}finally{if(ticket===importRevision)importLoading=false;}
  };
  $('import-form').onsubmit=event=>{
    event.preventDefault();const text=$('import-text').value;
    try{
      if(importLoading)throw new Error('Wait for the selected file to finish loading.');
      const trimmed=text.trim();if(!trimmed)throw new Error('Paste text or choose a project file first.');
      let parsed;
      const projectFile=$('import-file').files?.[0]?.name.toLowerCase().endsWith('.json');
      if(projectFile)parsed=JSON.parse(trimmed);
      else if(trimmed.startsWith('{')){try{parsed=JSON.parse(trimmed);}catch{if(/"version"\s*:/.test(trimmed))throw new Error('This project file is not valid JSON.');}}
      const isProject=parsed&&typeof parsed==='object'&&('version' in parsed||'sections' in parsed);
      let next=projectFile||isProject?D.validate(parsed):D.importText(text);
      if (!projectFile && !isProject && $('import-cards').checked) next=WordShiftPassages.prepare(next, D);
      cancelSectionTitles();
      canvas.reset();
      if (surrogate) surrogate.reset();
      recovery=null;$('storage-notice').hidden=true;$('recovery').hidden=true;
      if(!change(()=>next))save();scope='all';select(null);render();$('import-dialog').close();$('import-file').value='';$('import-file-name').textContent='No file selected';notify('Imported your writing. Set the targets, then request a revision.');
    }catch(error){$('import-message').textContent=`Import failed. ${error.message}`;}
  };
  $('export-open').onclick=()=>$('export-dialog').showModal();
  document.querySelectorAll('[data-export]').forEach(button=>button.onclick=()=>{
    const kind=button.dataset.export;
    if(kind==='project')download(D.serialize(state),'wordshift-project.json','application/json');
    else download(`# ${state.title}\n\n`+state.sections.map(s=>`## ${s.title}\n\n${kind==='working'?D.workingText(state,s.id):s.text}`).join('\n\n'),'wordshift-'+kind+'.md');
    $('export-dialog').close();
  });
  $('new-document').onclick=()=>confirmAction('Start a new document?','The saved workspace on this browser will be replaced. Export a project first to keep a permanent copy. Undo is available until you refresh.',()=>{cancelSectionTitles();canvas.reset();if (surrogate) surrogate.reset();recovery=null;$('storage-notice').hidden=true;$('recovery').hidden=true;if(!change(()=>D.create()))save();scope='all';select(null);render();});
  $('load-manuscript-demo').onclick = () => confirmAction('Load the grant example?',
    'Open the three-section example at 228 words with a 180-word limit. Undo restores your current manuscript during this session.', () => {
      cancelSectionTitles();
      canvas.reset();
      surrogate?.reset();
      change(() => WordShiftManuscriptDemo.create(D));
      $('show-changes').checked = false;
      scope = 'all';
      select(null);
      render();
    });
  $('notice-dismiss').onclick=()=>$('notice').hidden=true;
  $('recovery').onclick=()=>download(recovery,'wordshift-recovery.json','application/json');
  try {
    const saved = savedProject = localStorage.getItem(STORAGE);
    state = saved === null ? WordShiftManuscriptDemo.create(D) : D.validate(JSON.parse(saved));
  }
  catch {try{recovery=localStorage.getItem(STORAGE);}catch{}$('storage-message').textContent='The saved workspace could not be opened. Download its recovery copy before starting again.';$('storage-notice').hidden=false;$('recovery').hidden=!recovery;}
  try{$('auto-rewrite').checked=JSON.parse(localStorage.getItem(PREFS)||'{}').autoRewrite===true;}catch{}
  render();
  function openLinkedTool() {
    const hash=globalThis.location?.hash;
    const button={'#import':'import-open','#export':'export-open','#connection':'connection-open'}[hash];
    if(button)$(button).click();
    if(hash==='#review'){$('review-drawer').open=true;$('review-drawer').scrollIntoView({block:'start'});}
    if(hash==='#exchange'){$('content-drawer').open=true;$('content-drawer').scrollIntoView({block:'start'});}
  }
  if(globalThis.location?.hash!=='#connection')openLinkedTool();
  addEventListener('hashchange',openLinkedTool);
  api('session').then(data=>{csrfToken=data.csrfToken;connection=data.connection;renderActions();if(globalThis.location?.hash==='#connection')openLinkedTool();status(connection.configured?'Model configured. Ready to revise your writing.':'Connect a model when you are ready. Your writing stays local until you request model suggestions or a rewrite.');}).catch(()=>{notify('The local service is unavailable. Start this workspace with npm start; opening the HTML file directly cannot connect a model.',true);status('Local service unavailable.');});
})();
