(() => {
  'use strict';
  const W = WordShift, $ = id => document.getElementById(id);
  const colors = ['#d9e7ff', '#cce8d7', '#f5dfb8', '#e4ddf1'];
  let state = W.initial(), draft = null, history = [], gesture = null, editorId = null, liveSection = null, selectedChange = null, reviewSection = 'all';
  state.budget = W.counts(state).total;
  W.sections.forEach(s => state.targets[s.id] = W.counts(state)[s.id]);
  state.protected = {};
  state.seen = {};
  state.reviewed = {};
  const resetState = W.clone(state);
  const sectionName = id => W.sections.find(s => s.id === id).name;
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const current = () => draft || state;
  const marked = (parts,blockId) => parts.map((part,index) => part.type==='equal'?escape(part.text):`<button type="button" class="inline-review" data-select-block="${blockId}" data-select-part="${index}" aria-pressed="${selectedChange?.id===blockId&&selectedChange.index===index}" aria-label="Review ${part.type==='insert'?'addition':'deletion'} in ${sectionName(W.blocks.find(b=>b.id===blockId).section)}: ${escape(part.text.trim().slice(0,90))}"><${part.type==='insert'?'ins':'del'} class="${part.type==='insert'?'diff-added':'diff-removed'}">${escape(part.text)}</${part.type==='insert'?'ins':'del'}></button>`).join('');
  const compared = (before, after, blockId) => $('show-changes').checked ? marked(WordShiftDiff.diff(before,after),blockId) : escape(after);
  const snapshot = () => ({state:W.clone(state),draft:draft&&W.clone(draft),reviewSection,liveSection,selectedChange:selectedChange&&{...selectedChange}});
  const remember = () => { history.push(snapshot()); if(history.length > 50) history.shift(); };
  function notify(message) { $('toast').textContent=message; $('toast').classList.add('show'); clearTimeout(notify.timer); notify.timer=setTimeout(()=>$('toast').classList.remove('show'),3200); }
  function syncConfig() { if(draft) for(const key of ['budget','mode','targets','locks','protected','reviewed']) draft[key]=W.clone(state[key]); }
  function changedBlocks() { return W.blocks.filter(b => W.text(state,b.id) !== W.text(current(),b.id) || W.active(state,b.id) !== W.active(current(),b.id)); }
  function cleanDraft() { if(draft && !changedBlocks().length) draft=null; }
  function pendingChanges() {
    return draft ? W.blocks.flatMap(block=>WordShiftReview.changes(W.text(state,block.id),W.text(draft,block.id)).map(change=>({...change,block}))) : [];
  }
  const inReviewSection = change => reviewSection==='all' || change.block.section===reviewSection;
  const isSelected = change => selectedChange?.id===change.block.id && selectedChange.index===change.index;
  const reviewableChanges = () => pendingChanges().filter(change=>inReviewSection(change)&&!current().protected[change.block.id]);
  function selectChange(change) { selectedChange=change?{id:change.block.id,index:change.index}:null; }
  function focusReview() {
    const card=selectedChange&&$('change-review').querySelector(`[data-review-id="${selectedChange.id}"][data-review-index="${selectedChange.index}"]`);
    const button=card?.querySelector('[data-decision="accept"]');
    if(button && !button.disabled) { button.focus({preventScroll:true});card.scrollIntoView({block:'nearest'}); }
    else (draft?$('review-section'):$('undo')).focus({preventScroll:true});
  }
  function moveReview(step) {
    const available=reviewableChanges(), index=available.findIndex(isSelected), next=available[index+step];
    if(!next)return;
    selectChange(next);liveSection=next.block.section;render();focusReview();
  }
  function writeReviewedText(target,id,text,omitted) {
    target.versions[id]=text?'full':'off';
    if(text || omitted) target.edits[id]=text || omitted;
    else delete target.edits[id];
    target.reviewed[id]=true;
    if(text)target.seen[id]=true;
  }
  function decideChange(id,index,decision,snapshot) {
    if(W.text(state,id)!==snapshot.before || W.text(current(),id)!==snapshot.after)return notify('The preview changed. Select this fragment again.');
    if(current().protected[id])return notify('Unprotect this idea before reviewing it.');
    const available=reviewableChanges(), position=available.findIndex(change=>change.block.id===id&&change.index===index);
    const neighbor=available[position+1] || available[position-1];
    const result=WordShiftReview.decide(snapshot.before,snapshot.after,index,decision);
    selectedChange={id,index};remember();const next=W.clone(current());
    writeReviewedText(state,id,result.before,snapshot.before||snapshot.after);
    writeReviewedText(next,id,result.after,snapshot.after||snapshot.before);
    draft=next;cleanDraft();
    const remaining=reviewableChanges();
    selectChange(remaining.find(change=>neighbor&&change.block.id===neighbor.block.id&&change.type===neighbor.type&&change.text===neighbor.text) || remaining[Math.min(Math.max(position,0),remaining.length-1)]);
    render();focusReview();
    notify(decision==='accept'?'Change accepted. Other edits remain available.':'Change rejected. Your accepted edits are kept.');
  }
  function bindReviewControls() {
    document.querySelectorAll('[data-select-block]').forEach(button=>{
      const id=button.dataset.selectBlock,index=Number(button.dataset.selectPart),snapshot={before:W.text(state,id),after:W.text(current(),id)};
      button.onclick=()=>{
        if(W.text(state,id)!==snapshot.before || W.text(current(),id)!==snapshot.after)return notify('The preview changed. Select the fragment again.');
        reviewSection=W.blocks.find(block=>block.id===id).section;liveSection=reviewSection;
        selectedChange={id,index};render();focusReview();
      };
    });
    document.querySelectorAll('[data-decision]').forEach(button=>{
      const id=button.dataset.block,index=Number(button.dataset.part),snapshot={before:W.text(state,id),after:W.text(current(),id)};
      button.onclick=()=>decideChange(id,index,button.dataset.decision,snapshot);
    });
  }
  function allocationUpdate(fn, sectionId) {
    selectedChange=null;
    fn(state); syncConfig();
    draft=W.fit(current());
    liveSection=sectionId || 'background';
    reviewSection=sectionId || 'all';
    cleanDraft(); render();
  }
  function startGesture() { if(!gesture) gesture=snapshot(); }
  function finishGesture() { if(gesture && (JSON.stringify(gesture.state)!==JSON.stringify(state) || JSON.stringify(gesture.draft)!==JSON.stringify(draft))) history.push(gesture); gesture=null; $('undo').disabled=!history.length; }
  function stageVersion(id,version) {
    if(current().protected[id]) return notify('Unprotect this idea before changing it.');
    remember(); reviewSection=W.blocks.find(block=>block.id===id).section;liveSection=reviewSection;selectedChange=null; draft ||= W.clone(state); draft.versions[id]=version; cleanDraft(); render();
  }
  function addIdea(id, destination) {
    const block=W.blocks.find(b=>b.id===id);
    if(!block) return notify('Drag an idea from the exchange desk or shelf.');
    if(destination && block.section!==destination) return notify(`This idea belongs in ${sectionName(block.section)}. Drop it there or use its Add button.`);
    if(current().versions[id]!=='off') return notify('This idea is already in the preview.');
    stageVersion(id,'full'); notify(`Added to ${sectionName(block.section)}. Review the exchange before applying.`);
  }
  function buildControls() {
    $('allocation-bar').innerHTML = W.sections.map((s,i)=>`<div class="allocation-segment" id="segment-${s.id}" style="background:${colors[i]}"><span>${s.name}</span><strong id="segment-value-${s.id}"></strong></div>`).join('') + W.sections.slice(0,-1).map((s,i)=>`<div class="boundary" id="boundary-${i}" role="slider" tabindex="0" aria-label="Transfer words from ${s.name} to ${W.sections[i+1].name}" aria-valuemin="0">↔</div>`).join('');
    $('section-controls').innerHTML=W.sections.map((s,i)=>`<div class="section-control"><div class="control-head"><span class="dot" style="background:${colors[i]};border:1px solid ${s.color}"></span><label for="target-${s.id}" class="section-name">${s.name}</label><button class="lock-button" data-lock="${s.id}" aria-label="Lock ${s.name} allocation" aria-pressed="false">Lock</button></div><div class="section-range-row"><input type="range" id="target-${s.id}" min="0" max="2000" aria-label="${s.name} target slider"><input type="number" id="number-${s.id}" min="0" max="2000" aria-label="${s.name} target words"></div><p class="control-meta" id="meta-${s.id}"></p></div>`).join('');
    W.sections.forEach(s=> {
      const range=$(`target-${s.id}`), number=$(`number-${s.id}`);
      range.addEventListener('pointerdown',startGesture);
      range.addEventListener('input',()=>{startGesture(); allocationUpdate(st=>W.allocate(st,s.id,Number(range.value)),s.id);});
      range.addEventListener('change',finishGesture);
      const commitNumber=()=>{if(number.value===''){render();return;}if(Number(number.value)===state.targets[s.id])return;remember();allocationUpdate(st=>W.allocate(st,s.id,Number(number.value)),s.id);};
      number.addEventListener('change',commitNumber);number.addEventListener('blur',commitNumber);number.addEventListener('keydown',e=>{if(e.key==='Enter')number.blur();});
    });
    document.querySelectorAll('[data-lock]').forEach(button=>button.onclick=()=>{remember(); const id=button.dataset.lock; state.locks[id]=!state.locks[id]; syncConfig(); render();});
    W.sections.slice(0,-1).forEach((s,i)=>{
      const handle=$(`boundary-${i}`), right=W.sections[i+1];
      handle.addEventListener('keydown',event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
        event.preventDefault(); remember();
        const delta=event.key==='Home'?state.targets[s.id]:event.key==='End'?-state.targets[right.id]:(event.key==='ArrowLeft'?1:-1)*(event.shiftKey?10:1);
        allocationUpdate(st=>W.transfer(st,s.id,right.id,delta),delta>=0?right.id:s.id);
      });
      handle.addEventListener('pointerdown',event=>{
        if(state.locks[s.id] || state.locks[right.id]) return;
        event.preventDefault(); startGesture(); const initial=W.clone(state), x=event.clientX, width=$('allocation-bar').getBoundingClientRect().width;
        handle.setPointerCapture(event.pointerId);
        const move=e=>{state.targets={...initial.targets}; const delta=Math.round((x-e.clientX)/width*initial.budget); allocationUpdate(st=>W.transfer(st,s.id,right.id,delta),delta>=0?right.id:s.id);};
        const end=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',end);handle.removeEventListener('pointercancel',end);finishGesture();};
        handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
      });
    });
  }
  function renderNumbers() {
    const shown=current(), counts=W.counts(shown), accepted=W.counts(state), pending=pendingChanges();
    $('total-number').value=state.budget; $('total-range').value=state.budget;
    const allLocked=W.sections.every(s=>state.locks[s.id]); $('total-range').disabled=allLocked; $('total-number').disabled=allLocked;
    $('usage-number').textContent=`${counts.total} / ${state.budget}`;
    const difference=state.budget-counts.total;
    $('usage-status').textContent=difference<0?`Working: ${-difference} words over limit`:`Working: ${difference} words available`;
    $('accepted-count').textContent=`Accepted ${accepted.total} words · ${pending.length} pending`;
    $('accepted-count').classList.toggle('accepted-over',accepted.total>state.budget);
    document.querySelector('.usage').classList.toggle('over',difference<0);
    let cumulative=0;
    W.sections.forEach((s,i)=>{
      const target=state.targets[s.id]; $(`segment-${s.id}`).style.width=`${target/state.budget*100}%`; $(`segment-value-${s.id}`).textContent=target;
      $(`target-${s.id}`).value=target; $(`target-${s.id}`).max=state.mode==='fixed'?state.budget:2000; $(`target-${s.id}`).disabled=!!state.locks[s.id];
      $(`number-${s.id}`).value=target; $(`number-${s.id}`).disabled=!!state.locks[s.id];
      const reviewed=W.blocks.some(b=>b.section===s.id&&state.reviewed[b.id]);
      const range=W.limits(shown,s.id), limitNote=reviewed?' · Reviewed text kept':target>range.max?' · Most detailed preset':counts[s.id]>target?' · Minimum / protected text':'';
      $(`meta-${s.id}`).textContent=`${counts[s.id]} actual / ${target} requested${limitNote}`;
      const lock=document.querySelector(`[data-lock="${s.id}"]`); lock.setAttribute('aria-pressed',!!state.locks[s.id]);lock.textContent=state.locks[s.id]?'Locked':'Lock';lock.setAttribute('aria-label',`${state.locks[s.id]?'Unlock':'Lock'} ${s.name} allocation`);
      cumulative+=target;
      if(i<3){const handle=$(`boundary-${i}`);handle.style.left=`${cumulative/state.budget*100}%`;handle.setAttribute('aria-valuenow',target);handle.setAttribute('aria-valuemax',target+state.targets[W.sections[i+1].id]);handle.setAttribute('aria-valuetext',`${s.name} ${target} words, ${W.sections[i+1].name} ${state.targets[W.sections[i+1].id]} words`);handle.setAttribute('aria-disabled',!!(state.locks[s.id]||state.locks[W.sections[i+1].id]));}
    });
    document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===state.mode));
    $('mode-hint').textContent=state.mode==='fixed'?'Total stays fixed. Unlocked sections share the adjustment.':'Each section grows independently. The total follows your allocation.';
    $('undo').disabled=!history.length;
  }
  function renderDocument() {
    const shown=current(), counts=W.counts(shown), before=W.counts(state);
    $('draft-badge').textContent=draft?`Working preview · ${pendingChanges().length} pending`:'Accepted text';$('draft-badge').classList.toggle('pending',!!draft);
    $('document-count').textContent=`${counts.total} working words · ${before.total} accepted`;
    $('document').innerHTML=W.sections.map((s,i)=>{
      const blocks=W.blocks.filter(b=>b.section===s.id && (W.active(shown,b.id) || ($('show-changes').checked && W.active(state,b.id))));
      return `<section class="doc-section" data-drop="${s.id}" aria-label="${s.name} drop area"><div class="doc-section-head"><div class="section-title"><span class="dot" style="background:${colors[i]};border:1px solid ${s.color}"></span><h3>${s.name}</h3></div><span class="section-stats ${counts[s.id]>shown.targets[s.id]?'over':''}">${counts[s.id]} actual / ${shown.targets[s.id]} target</span></div>${blocks.map(b=>{
        const text=W.text(shown,b.id), old=W.text(state,b.id), changed=text!==old, isProtected=shown.protected[b.id];
        if(!W.active(shown,b.id))return `<div class="block removed-block"><p>${compared(old,'',b.id)}</p><div class="block-tools"><span class="block-words">${escape(b.label)} · ${W.count(old)} words removed in preview</span><button data-version="${b.id}" data-next="${state.versions[b.id]}">Restore</button></div></div>`;
        const options=W.options(b.id), position=options.findIndex(option=>option.version===shown.versions[b.id]);
        return `<div class="block ${changed?(W.count(text)>W.count(old)?'added':'shortened'):''} ${isProtected?'protected':''}"><p>${compared(old,text,b.id)}</p><div class="block-tools"><span class="block-words">${escape(b.label)} · ${W.count(text)}w${state.reviewed[b.id]?' · reviewed, kept during resizing':''}</span><button data-edit="${b.id}">Edit</button>${!Object.hasOwn(shown.edits,b.id)?`<button data-version="${b.id}" data-next="${options[Math.max(0,position-1)].version}" ${isProtected||position<=0?'disabled':''}>Shorten</button><button data-version="${b.id}" data-next="${options[Math.min(options.length-1,position+1)].version}" ${isProtected||position===options.length-1?'disabled':''}>Expand</button>`:''}<button data-shelve="${b.id}" ${isProtected?'disabled':''}>Shelve</button><button data-protect="${b.id}" class="${isProtected?'protected':''}" aria-pressed="${!!isProtected}" aria-label="${isProtected?'Unprotect':'Protect'} ${escape(b.label)}">${isProtected?'Protected':'Protect'}</button></div></div>`;
      }).join('') || '<p class="empty-section">Drop an idea here or restore one from the shelf.</p>'}</section>`;
    }).join('');
    $('document').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openEditor(b.dataset.edit));
    $('document').querySelectorAll('[data-version]').forEach(b=>b.onclick=()=>stageVersion(b.dataset.version,b.dataset.next));
    $('document').querySelectorAll('[data-shelve]').forEach(b=>b.onclick=()=>stageVersion(b.dataset.shelve,'off'));
    $('document').querySelectorAll('[data-protect]').forEach(b=>b.onclick=()=>{remember();const id=b.dataset.protect;state.protected[id]=!state.protected[id];syncConfig();render();});
    $('document').querySelectorAll('[data-drop]').forEach(zone=>{
      zone.ondragover=event=>{event.preventDefault();zone.classList.add('drop-active');};
      zone.ondragleave=()=>zone.classList.remove('drop-active');
      zone.ondrop=event=>{event.preventDefault();addIdea(event.dataTransfer.getData('text/plain'),zone.dataset.drop);};
    });
  }
  function ideaCard(block,restore) {
    const text=Object.hasOwn(current().edits,block.id)?current().edits[block.id]:block.full;
    return `<article class="idea-card" draggable="true" data-drag="${block.id}"><div class="idea-top"><h4>${escape(block.label)}</h4><span class="word-cost">+${W.count(text)} words</span></div><p>${escape(text)}</p><span class="idea-origin">${restore?'Previously in':'For'} ${sectionName(block.section)}</span><button data-add="${block.id}">${restore?'Restore to':'Add to'} ${sectionName(block.section)} <span aria-hidden="true">↗</span></button></article>`;
  }
  function renderDesk() {
    const shown=current(), changed=changedBlocks(), counts=W.counts(shown), before=W.counts(state), pending=pendingChanges();
    const library=W.blocks.filter(b=>!b.initial && shown.versions[b.id]==='off' && !shown.seen[b.id]);
    const shelf=W.blocks.filter(b=>shown.versions[b.id]==='off' && (b.initial || shown.seen[b.id]));
    $('library').innerHTML=library.map(b=>ideaCard(b,false)).join('') || '<p class="section-description">Your ideas are in the draft. Add another below.</p>';
    $('shelf-number').textContent=`${shelf.length} idea${shelf.length===1?'':'s'}`;
    $('shelf').innerHTML=shelf.map(b=>ideaCard(b,true)).join('') || '<div class="empty-shelf">Ideas you set aside will wait here.</div>';
    document.querySelectorAll('[data-drag]').forEach(card=>card.ondragstart=event=>{event.dataTransfer.setData('text/plain',card.dataset.drag);event.dataTransfer.effectAllowed='copy';});
    document.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>addIdea(b.dataset.add));
    $('exchange').hidden=!draft;
    if(!draft) { $('change-review').innerHTML='';return; }
    const net=counts.total-before.total;$('net-change').textContent=`${net>=0?'+':''}${net} words`;
    $('change-summary').innerHTML=`<p class="review-intro">${pending.length} pending fragments across ${changed.length} blocks. Select a marked phrase or decide below. Accepted text: <strong>${before.total} words</strong>.</p>`;
    const scoped=pending.filter(inReviewSection), available=scoped.filter(change=>!shown.protected[change.block.id]), position=available.findIndex(isSelected);
    $('review-section').innerHTML=`<option value="all">All sections (${pending.length})</option>`+W.sections.map(section=>`<option value="${section.id}">${section.name} (${pending.filter(change=>change.block.section===section.id).length})</option>`).join('');
    $('review-section').value=reviewSection;
    $('review-position').textContent=position>=0?`${position+1} of ${available.length} available changes`:available.length?'Protected fragment selected':scoped.length?'Unprotect a block to review its changes.':'Section reviewed. Choose another section.';
    $('review-prev').disabled=position<=0;
    $('review-next').disabled=position>=available.length-1 || !available.length;
    const scroll=$('change-review').scrollTop;
    $('change-review').innerHTML=scoped.map(change=>{const {block,index,type,text}=change,addition=type==='insert',selected=isSelected(change),locked=!!shown.protected[block.id];return `<article class="review-card ${selected?'selected':''}" data-review-id="${block.id}" data-review-index="${index}"><div class="review-card-head"><strong>${addition?'Addition':'Deletion'} <span>${addition?'+':'−'}${W.count(text)}w</span></strong><span>${sectionName(block.section)}</span></div><p class="review-block-label">${escape(block.label)}${locked?' · Protected':''}</p><p class="review-fragment-text"><${addition?'ins':'del'} class="${addition?'diff-added':'diff-removed'}">${escape(text)}</${addition?'ins':'del'}></p><div class="review-actions"><button data-decision="accept" data-block="${block.id}" data-part="${index}" aria-label="Accept ${addition?'addition':'deletion'} in ${sectionName(block.section)}: ${escape(text.trim().slice(0,90))}" ${locked?'disabled':''}>Accept</button><button data-decision="reject" data-block="${block.id}" data-part="${index}" aria-label="Reject ${addition?'addition':'deletion'} in ${sectionName(block.section)}: ${escape(text.trim().slice(0,90))}" ${locked?'disabled':''}>Reject</button></div></article>`;}).join('') || '<p class="review-empty">No pending changes in this section. Other sections may still need a decision.</p>';
    $('change-review').scrollTop=scroll;
    const candidates=W.blocks.filter(b=>state.versions[b.id]!=='off' && !shown.protected[b.id] && !Object.hasOwn(shown.edits,b.id) && W.count(b.short)<W.count(W.text(state,b.id)));
    $('cuts').innerHTML=candidates.map(b=>{
      const shelfOption=b.id==='background-example', next=shelfOption?'off':'short', saving=W.count(W.text(state,b.id))-(shelfOption?0:W.count(b.short)), checked=shown.versions[b.id]===next;
      return `<label class="cut-option"><input type="checkbox" data-cut="${b.id}" data-next="${next}" ${checked?'checked':''}><span><strong>${shelfOption?'Set aside the example':`Shorten ${b.label.toLowerCase()}`}</strong><small>${shelfOption?'Save it on the shelf. You can bring it back.':escape(b.short)}</small></span><em>−${saving}w</em></label>`;
    }).join('') || '<p class="section-description">Use Edit or Shelve in the document to make more room, or increase the total limit.</p>';
    $('cuts').querySelectorAll('[data-cut]').forEach(box=>box.onchange=()=>stageVersion(box.dataset.cut,box.checked?box.dataset.next:state.versions[box.dataset.cut]));
    const remaining=state.budget-counts.total;
    $('exchange-balance').textContent=remaining<0?`Find ${-remaining} more words, or raise the total limit.`:`Fits your budget · ${remaining} words to spare.`;
    $('exchange-balance').classList.toggle('over',remaining<0);$('apply').disabled=remaining<0 || !changed.length;
    $('apply').textContent=remaining<0?`${-remaining} words over budget`:'Accept all remaining';
  }
  function renderResize() {
    const selected=liveSection || changedBlocks()[0]?.section;
    $('resize-preview').hidden=!selected;
    if(!selected)return;
    const shown=current(), counts=W.counts(shown), before=W.counts(state);
    $('resize-delta').textContent=`${before.total} → ${counts.total} words in the document`;
    $('resize-tabs').innerHTML=W.sections.map(s=>{const delta=counts[s.id]-before[s.id];return `<button id="resize-tab-${s.id}" role="tab" tabindex="${selected===s.id?0:-1}" aria-selected="${selected===s.id}" aria-controls="resize-text" data-resize-section="${s.id}">${s.name}<span>${counts[s.id]} words <em>${delta===0?'':`(${delta>0?'+':''}${delta})`}</em></span></button>`;}).join('');
    $('resize-tabs').querySelectorAll('[data-resize-section]').forEach(button=>{
      const select=id=>{liveSection=id;reviewSection=id;selectedChange=null;render();$(`resize-tab-${id}`).focus();};
      button.onclick=()=>select(button.dataset.resizeSection);
      button.onkeydown=event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();const index=W.sections.findIndex(s=>s.id===selected);
        select(W.sections[event.key==='Home'?0:event.key==='End'?3:(index+(event.key==='ArrowRight'?1:3))%4].id);
      };
    });
    $('resize-text').setAttribute('aria-labelledby',`resize-tab-${selected}`);
    const blocks=W.blocks.filter(b=>b.section===selected && (W.active(state,b.id)||W.active(shown,b.id)));
    const comparisons=blocks.map(b=>({id:b.id,old:W.text(state,b.id),next:W.text(shown,b.id),parts:WordShiftDiff.diff(W.text(state,b.id),W.text(shown,b.id))}));
    const stats=comparisons.flatMap(item=>item.parts).reduce((sum,part)=>{if(part.type==='insert')sum.added+=W.count(part.text);if(part.type==='delete')sum.removed+=W.count(part.text);return sum;},{added:0,removed:0});
    $('resize-change-count').textContent=`+${stats.added} added · −${stats.removed} removed in ${sectionName(selected)}`;
    const original=comparisons.filter(item=>item.old).map(item=>`<p>${escape(item.old)}</p>`).join('');
    const revised=comparisons.filter(item=>item.next||($('show-changes').checked&&item.old)).map(item=>`<p>${$('show-changes').checked?marked(item.parts,item.id):escape(item.next)}</p>`).join('');
    $('resize-text').innerHTML=`<div class="comparison-column"><h4>Accepted <span>${before[selected]} words</span></h4><div class="comparison-copy comparison-before" tabindex="0" aria-label="Accepted ${sectionName(selected)} text">${original||'<p class="comparison-empty">No content accepted here yet.</p>'}</div></div><div class="comparison-column"><h4>Working preview ${$('show-changes').checked?'<small>with changes</small>':''}<span>${counts[selected]} words</span></h4><div class="comparison-copy comparison-after" tabindex="0" aria-label="Working ${sectionName(selected)} text">${revised||'<p class="comparison-empty">No content in the working preview.</p>'}</div></div>`;
    const range=W.limits(shown,selected), requested=shown.targets[selected];
    const limit=state.locks[selected]?'This section is locked.':requested>range.max?`Most detailed preset: ${range.max} words.`:counts[selected]>requested?'Minimum or protected text exceeds this request.':'';
    $('resize-note').textContent=`Select a marked phrase to accept or reject it. Reviewed blocks stay fixed during resizing. Deletions are excluded from working counts and exports. ${limit}`;
  }
  function render() {
    const scoped=pendingChanges().filter(inReviewSection);
    if(!scoped.some(isSelected))selectChange(scoped.find(change=>!current().protected[change.block.id])||scoped[0]);
    renderNumbers();renderDocument();renderDesk();renderResize();bindReviewControls();
  }
  function openEditor(id) {
    editorId=id;const block=id && W.blocks.find(b=>b.id===id);
    if(block && current().protected[id]) return notify('Unprotect this idea before editing it.');
    $('edit-title').textContent=block?'Edit this idea':'Write your own idea';
    $('idea-label').value=block?block.label:'';$('idea-section').value=block?block.section:'methods';
    $('idea-label').disabled=!!block;$('idea-section').disabled=!!block;
    $('edit-text').value=block?W.text(current(),id):'';$('edit-count').textContent=`${W.count($('edit-text').value)} words`;
    $('edit-dialog').showModal();$('edit-text').focus();
  }
  $('edit-text').oninput=()=>$('edit-count').textContent=`${W.count($('edit-text').value)} words`;
  $('edit-form').onsubmit=event=>{
    event.preventDefault();const text=$('edit-text').value.trim();
    if(!editorId && !text) return notify('Write an idea before adding it.');
    remember();liveSection=null;selectedChange=null;draft ||= W.clone(state);
    if(!editorId){editorId=`custom-${Date.now()}`;W.blocks.push({id:editorId,section:$('idea-section').value,label:$('idea-label').value.trim()||'Your idea',initial:false,full:text,short:text});state.versions[editorId]='off';draft.versions[editorId]='full';}
    reviewSection=W.blocks.find(block=>block.id===editorId).section;liveSection=reviewSection;
    draft.edits[editorId]=text;cleanDraft();$('edit-dialog').close();render();
  };
  $('close-edit').onclick=()=>$('edit-dialog').close();$('custom').onclick=()=>openEditor(null);
  $('show-changes').onchange=render;
  $('review-section').onchange=()=>{reviewSection=$('review-section').value;selectedChange=null;if(reviewSection!=='all')liveSection=reviewSection;render();};
  $('review-prev').onclick=()=>moveReview(-1);$('review-next').onclick=()=>moveReview(1);
  $('help').onclick=()=>$('help-dialog').showModal();$('close-help').onclick=()=>$('help-dialog').close();
  $('apply').onclick=()=>{
    if(!draft || W.counts(draft).total>state.budget) return;
    remember();liveSection=null;selectedChange=null;state=W.clone(draft);draft=null;W.blocks.forEach(b=>{if(W.active(state,b.id))state.seen[b.id]=true;});render();notify('Remaining changes accepted.');
  };
  $('cancel').onclick=()=>{remember();liveSection=null;selectedChange=null;draft=null;render();notify('Pending changes rejected. Accepted edits kept.');};
  $('undo').onclick=()=>{const previous=history.pop();if(!previous)return;liveSection=previous.liveSection;selectedChange=previous.selectedChange;reviewSection=previous.reviewSection;state=previous.state;draft=previous.draft;render();notify('Restored the previous editing state.');};
  $('reset').onclick=()=>{remember();liveSection=null;selectedChange=null;reviewSection='all';state=W.clone(resetState);draft=null;render();notify('Demo reset. Use Undo to bring your session back.');};
  $('export').onclick=()=>{
    const shown=current(); const body=`A better place to study\n${draft?`Working preview — ${pendingChanges().length} pending changes\n`:''}\n`+W.sections.map(s=>`${s.name}\n${W.blocks.filter(b=>b.section===s.id).map(b=>W.text(shown,b.id)).filter(Boolean).join('\n\n')}`).join('\n\n')+`\n\n${W.counts(shown).total} words · Limit ${shown.budget}\nFictional research example.\n`;
    const url=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='wordshift-abstract.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notify(draft?'Exported the current preview.':'Exported your current draft.');
  };
  $('total-range').addEventListener('pointerdown',startGesture);
  $('total-range').oninput=()=>{startGesture();allocationUpdate(s=>W.setBudget(s,Number($('total-range').value)));};$('total-range').onchange=finishGesture;
  const commitTotal=()=>{if($('total-number').value===''){render();return;}if(Number($('total-number').value)===state.budget)return;remember();allocationUpdate(s=>W.setBudget(s,Number($('total-number').value)));};
  $('total-number').onchange=commitTotal;$('total-number').onblur=commitTotal;$('total-number').onkeydown=e=>{if(e.key==='Enter')$('total-number').blur();};
  document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{remember();state.mode=b.dataset.mode;syncConfig();render();});
  buildControls();render();
})();
