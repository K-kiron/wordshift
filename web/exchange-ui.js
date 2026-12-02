(function (root) {
  'use strict';
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const signed = value => `${value > 0 ? '+' : ''}${value}`;

  function create(host) {
    const D = root.WordShiftDocument, X = root.WordShiftExchanges, $ = id => document.getElementById(id);
    let mode = 'create', exchangeId = null, slots = {}, proposal = null, openedRevision = 0, request = null, dragged = null;
    const dialog = $('exchange-dialog');
    const message = (text, error = false) => { $('exchange-message').textContent = text; $('exchange-message').classList.toggle('danger', error); };
    const section = id => host.getState().sections.find(item => item.id === id);
    const clean = () => !host.getState().draft;
    const words = text => D.count(text || '');
    const active = () => (host.getState().exchanges || []).find(item => item.id === exchangeId);
    const candidateDelta = slot => {
      const a = slot.anchor;
      return words(a.sectionText.slice(0, a.start) + slot.text + a.sectionText.slice(a.end)) - words(a.sectionText);
    };
    const appliedDelta = leg => {
      const current = section(leg.sectionId)?.text || '';
      return words(current) - words(current.slice(0, leg.start) + leg.before + current.slice(leg.start + leg.after.length));
    };

    function cancel(reason) {
      if (request) {
        request.controller.abort(); request = null;
        if (dialog.open) message(reason || 'Request cancelled. Your document has not changed.');
      }
      renderBusy();
    }
    function renderBusy() {
      for (const kind of ['benefit', 'compensation']) {
        const fixed = mode === 'reconnect' && kind === 'benefit';
        $(`exchange-${kind}-generate`).disabled = !!request || fixed || !slots[kind]?.anchor;
        $(`exchange-${kind}-generate`).textContent = request?.kind === kind ? 'Proposing…' : kind === 'benefit' ? 'Propose improvement' : 'Propose shorter wording';
      }
      $('exchange-cancel-request').hidden = !request;
      $('exchange-apply').disabled = !!request || !proposal || proposal.overBudget > 0 || proposal.afterCount > proposal.budget;
    }
    function resetSlot(kind) {
      slots[kind] = { anchor: null, text: '', ready: false };
      $(`exchange-${kind}-selected`).textContent = 'No passage selected.';
      $(`exchange-${kind}-replacement`).value = '';
      $(`exchange-${kind}-delta`).textContent = '';
    }
    function loadSource(kind, id) {
      cancel(); resetSlot(kind);
      const current = section(id);
      $(`exchange-${kind}-section`).value = current?.id || '';
      $(`exchange-${kind}-source`).value = current?.text || '';
      $(`exchange-${kind}-select`).disabled = !current || current.locked;
      updatePreview();
    }
    function populateSections(kind, preferred) {
      const state = host.getState();
      $(`exchange-${kind}-section`).innerHTML = state.sections.map(item => `<option value="${escape(item.id)}" ${item.locked ? 'disabled' : ''}>${escape(item.title || 'Untitled section')}${item.locked ? ' (locked)' : ''}</option>`).join('');
      const chosen = state.sections.find(item => item.id === preferred && !item.locked) || state.sections.find(item => !item.locked);
      loadSource(kind, chosen?.id);
    }
    function open(id = null, donorId = null, benefitId = null) {
      if (!clean()) { host.notify('Review or reject the pending rewrite before starting a content exchange.', true); return; }
      if (!host.getState().sections.some(item => !item.locked)) { host.notify('Unlock a section before creating an exchange.', true); return; }
      cancel(); mode = id ? 'reconnect' : 'create'; exchangeId = id; proposal = null; slots = {};
      openedRevision = host.getRevision();
      $('exchange-heading').textContent = id ? 'Change the compensation' : 'Make room for an improvement';
      $('exchange-intro').textContent = id ? 'Keep your approved improvement exactly. Preview restoring the old cut and shortening only a new passage.' : 'Choose the improvement and the passage you are willing to shorten. Both changes are reviewed and applied together.';
      $('exchange-label').value = id ? active()?.label || '' : '';
      $('exchange-label').disabled = !!id;
      $('exchange-benefit-picker').hidden = !!id;
      $('exchange-benefit-instruction-wrap').hidden = !!id;
      $('exchange-benefit-replacement').readOnly = !!id;
      $('exchange-fixed-note').hidden = !id;
      $('exchange-benefit-instruction').value = 'Clarify the selected passage using only the information already provided.';
      $('exchange-compensation-instruction').value = 'Condense this passage while preserving its factual meaning. Do not add information.';
      $('exchange-preview').innerHTML = '';
      if (id) {
        const item = active();
        if (!item) return;
        resetSlot('benefit');
        slots.benefit = { fixed: true, text: item.benefit.after, ready: true };
        $('exchange-benefit-selected').textContent = item.benefit.before || '[Insertion]';
        $('exchange-benefit-replacement').value = item.benefit.after;
        $('exchange-benefit-delta').textContent = `${signed(appliedDelta(item.benefit))} document words · approved wording stays exact`;
      } else populateSections('benefit', benefitId);
      const other = host.getState().sections.find(item => !item.locked && item.id !== (benefitId || host.getState().sections[0].id));
      populateSections('compensation', donorId || other?.id);
      $('exchange-compensation-limit').value = '';
      message('Select an exact passage with your mouse or keyboard, then choose “Use selected passage”. You can write replacements yourself without connecting a model.');
      dialog.showModal();
      renderBusy();
    }
    function choose(kind) {
      cancel();
      try {
        if (openedRevision !== host.getRevision()) throw new Error('The document changed. Close this exchange and select the passages again.');
        const source = $(`exchange-${kind}-source`), id = $(`exchange-${kind}-section`).value;
        const start = Number(source.selectionStart), end = Number(source.selectionEnd);
        if (!Number.isInteger(start) || !Number.isInteger(end)) throw new Error('Select the passage in the source text first.');
        if (kind === 'compensation' && start === end) throw new Error('Select the passage you are willing to shorten.');
        const anchor = X.selectAnchor(host.getState(), id, start, end);
        slots[kind] = { anchor, text: '', ready: false, manualLimit: false };
        $(`exchange-${kind}-selected`).textContent = anchor.before || '[Insert at the selected cursor position]';
        $(`exchange-${kind}-replacement`).value = '';
        updatePreview();
        message(`${kind === 'benefit' ? 'Improvement' : 'Compensation'} passage selected. Write a replacement or request a proposal.`);
        $(`exchange-${kind}-replacement`).focus();
      } catch (error) { message(error.message, true); }
      renderBusy();
    }
    function previewMarkup(changes) {
      return changes.map(change => `<section class="exchange-preview-section"><h4>${escape(change.sectionTitle || section(change.sectionId)?.title || 'Section')}</h4><div class="exchange-text-diff">${root.WordShiftDiff.diff(change.before, change.after).map(part => part.type === 'equal' ? escape(part.text) : `<${part.type === 'insert' ? 'ins' : 'del'} class="${part.type === 'insert' ? 'diff-added' : 'diff-removed'}">${escape(part.text)}</${part.type === 'insert' ? 'ins' : 'del'}>`).join('')}</div></section>`).join('');
    }
    function updatePreview() {
      proposal = null;
      for (const kind of ['benefit', 'compensation']) {
        if (!slots[kind]) continue;
        slots[kind].text = $(`exchange-${kind}-replacement`).value;
        if (slots[kind].anchor) $(`exchange-${kind}-delta`).textContent = `${words(slots[kind].anchor.before)} → ${words(slots[kind].text)} passage words · ${signed(candidateDelta(slots[kind]))} document words`;
      }
      if (slots.compensation?.anchor && !slots.compensation.manualLimit) {
        const state = host.getState(), item = active();
        const extra = mode === 'reconnect' && item ? -appliedDelta(item.compensation) : slots.benefit?.anchor ? candidateDelta(slots.benefit) : 0;
        const needed = Math.max(1, D.counts(state).accepted + extra - state.budget);
        $('exchange-compensation-limit').value = Math.max(0, words(slots.compensation.anchor.before) - needed);
      }
      $('exchange-preview').innerHTML = '';
      $('exchange-budget').textContent = 'Your accepted document is unchanged.';
      $('exchange-budget').classList.remove('over');
      if ((!slots.benefit?.anchor && mode !== 'reconnect') || !slots.compensation?.anchor || !slots.benefit?.ready || !slots.compensation?.ready) { renderBusy(); return; }
      try {
        if (openedRevision !== host.getRevision()) throw new Error('The document changed. Close this exchange and select the passages again.');
        proposal = mode === 'reconnect' ? X.previewReconnect(host.getState(), exchangeId, slots.compensation) : X.previewCreate(host.getState(), { label: $('exchange-label').value.trim() || 'Content exchange', benefit: slots.benefit, compensation: slots.compensation });
        const over = Math.max(0, proposal.afterCount - proposal.budget);
        $('exchange-budget').textContent = `${proposal.beforeCount} → ${proposal.afterCount} words / ${proposal.budget} maximum${over ? ` · ${over} more words must be freed` : ` · ${proposal.budget - proposal.afterCount} words available`}`;
        $('exchange-budget').classList.toggle('over', over > 0);
        $('exchange-preview').innerHTML = previewMarkup(proposal.changes);
        message(over ? 'The preview exceeds the limit. Shorten the chosen compensation further or choose another passage.' : mode === 'reconnect' ? 'Preview ready. The approved improvement stays exact; the old cut is restored and the new cut is applied together.' : 'Preview ready. Check meaning and factual accuracy, then apply both changes together.', over > 0);
      } catch (error) { message(error.message, true); }
      renderBusy();
    }
    async function generate(kind) {
      if (!slots[kind]?.anchor) return;
      if (!host.getConnection().configured) { message('Connect a model from the top bar, or enter replacement wording yourself.', true); return; }
      if (openedRevision !== host.getRevision()) { message('The document changed. Close this exchange and select the passages again.', true); return; }
      const instruction = $(`exchange-${kind}-instruction`).value.trim();
      if (!instruction) { message('Describe the change you want for this passage.', true); return; }
      cancel();
      const slot = slots[kind], controller = new AbortController(), ticket = { controller, kind, revision: host.getRevision(), anchor: JSON.stringify(slot.anchor) };
      request = ticket;
      const body = { kind, instruction, passage: slot.anchor.before };
      if (kind === 'benefit') body.context = (section(slot.anchor.sectionId)?.text || '').slice(0, 20000);
      if (kind === 'compensation') {
        const value = $('exchange-compensation-limit').value;
        if (value === '' || !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) >= words(slot.anchor.before)) { request = null; message('Choose a compensation word limit smaller than the selected passage.', true); renderBusy(); return; }
        body.maxWords = Number(value);
      }
      message(`Requesting wording for the selected ${kind === 'benefit' ? 'improvement' : 'compensation'} passage only. Your accepted document is unchanged.`);
      renderBusy();
      try {
        const result = await host.api('rewrite-passage', { method: 'POST', body, signal: controller.signal });
        if (request !== ticket || ticket.revision !== host.getRevision() || JSON.stringify(slots[kind]?.anchor) !== ticket.anchor) return;
        $(`exchange-${kind}-replacement`).value = result.text;
        slots[kind].ready = true;
        request = null; updatePreview();
        if (result.warnings?.length) message(result.warnings.join(' '));
      } catch (error) {
        if (request === ticket) { request = null; message(error.name === 'AbortError' ? 'Request cancelled. Your document is unchanged.' : error.message, error.name !== 'AbortError'); }
      } finally { if (request === ticket) request = null; renderBusy(); }
    }
    function render() {
      const state = host.getState(), exchanges = state.exchanges || [];
      if (dialog.open && openedRevision !== host.getRevision()) { cancel(); proposal = null; message('The document changed. Close this exchange and select the passages again.', true); }
      $('exchange-count').textContent = `${exchanges.length} linked decision${exchanges.length === 1 ? '' : 's'}`;
      $('exchange-start').disabled = !clean() || !state.sections.some(item => !item.locked);
      $('exchange-status').textContent = state.draft ? 'Review pending suggestions before starting or reconnecting an exchange.' : 'Choose what to improve and where to make room. Approved wording stays exact when you change the compensation.';
      $('exchange-list').innerHTML = exchanges.map(item => `<article class="exchange-card" id="card-${escape(item.id)}"><div class="exchange-card-title"><h3>${escape(item.label)}</h3><span>Applied together</span></div><div class="exchange-bridge"><div class="exchange-end benefit"><span class="exchange-end-label">KEEP THIS IMPROVEMENT</span><strong>${escape(section(item.benefit.sectionId)?.title || 'Removed section')} <small>${signed(appliedDelta(item.benefit))} words</small></strong><p>${escape(item.benefit.after)}</p><span class="exchange-exact">Approved wording protected</span></div><span class="exchange-link" aria-hidden="true">↔</span><div class="exchange-end compensation"><span class="exchange-end-label">MAKE ROOM HERE</span><strong>${escape(section(item.compensation.sectionId)?.title || 'Removed section')} <small>${signed(appliedDelta(item.compensation))} words</small></strong><p>${escape(item.compensation.after || '[Passage removed]')}</p><button class="exchange-handle" draggable="true" data-reconnect="${escape(item.id)}" ${!clean() ? 'disabled' : ''} aria-label="Change compensation for ${escape(item.label)}">⠿ Change compensation</button></div></div><div class="exchange-card-foot"><span>Drag the compensation handle onto a section, or click it to choose a passage.</span><button data-exchange-revert="${escape(item.id)}">Undo this exchange</button><button data-exchange-release="${escape(item.id)}">Release protection</button></div></article>`).join('') || '<div class="exchange-empty"><span class="exchange-empty-symbol" aria-hidden="true">↔</span><p><strong>Keep the improvement. Change the sacrifice.</strong><br>Create a linked decision that you can revisit without regenerating what you approved.</p></div>';
      document.querySelectorAll('[data-reconnect]').forEach(button => {
        button.onclick = () => open(button.dataset.reconnect);
        button.ondragstart = event => { if (!clean()) { event.preventDefault(); return; } dragged = button.dataset.reconnect; event.dataTransfer?.setData('text/plain', dragged); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'link'; };
        button.ondragend = () => { dragged = null; document.querySelectorAll('[data-preview-section]').forEach(node => node.classList.remove('exchange-drop')); };
      });
      document.querySelectorAll('[data-preview-section]').forEach(node => {
        node.ondragover = event => { if (!dragged || section(node.dataset.previewSection)?.locked) return; event.preventDefault(); node.classList.add('exchange-drop'); if (event.dataTransfer) event.dataTransfer.dropEffect = 'link'; };
        node.ondragleave = () => node.classList.remove('exchange-drop');
        node.ondrop = event => { if (!dragged) return; event.preventDefault(); const id = dragged; dragged = null; node.classList.remove('exchange-drop'); open(id, node.dataset.previewSection); };
      });
      document.querySelectorAll('[data-exchange-start]').forEach(button => { button.disabled = !clean() || !!section(button.dataset.exchangeStart)?.locked; button.onclick = () => open(null, null, button.dataset.exchangeStart); });
      document.querySelectorAll('[data-exchange-release]').forEach(button => button.onclick = () => host.confirm('Release this exchange?', 'The current wording will stay. Its linked passages will become editable by ordinary rewrites. Undo can restore the protection.', () => { if (host.change(doc => X.release(doc, button.dataset.exchangeRelease))) host.notify('Protection released. The current wording has not changed.'); }));
      document.querySelectorAll('[data-exchange-revert]').forEach(button => button.onclick = () => {
        try {
          const next = X.previewRevert(host.getState(), button.dataset.exchangeRevert);
          if (next.afterCount > next.budget) throw new Error(`Restoring both original passages would exceed the limit by ${next.afterCount - next.budget} words. Change the compensation or increase the budget first.`);
          host.confirm('Undo this exchange?', 'Both linked passages will return to their earlier wording. Other compatible edits will remain.', () => host.change(doc => X.apply(doc, next)));
        } catch (error) { host.notify(error.message, true); }
      });
      renderBusy();
    }
    function decorate(currentSection, text) {
      const state = host.getState(), ranges = [];
      for (const item of state.exchanges || []) for (const kind of ['benefit', 'compensation']) {
        const leg = item[kind];
        if (leg.sectionId !== currentSection.id || !leg.after) continue;
        try { const found = X.locate(state, leg); ranges.push({ ...found, kind, label: item.label }); } catch { /* Invalidated content is reported by the model layer. */ }
      }
      ranges.sort((a, b) => a.start - b.start);
      let result = '', cursor = 0;
      for (const range of ranges) {
        if (range.start < cursor) continue;
        result += escape(text.slice(cursor, range.start)) + `<mark class="exchange-mark ${range.kind}" title="${escape(range.label)} · linked ${range.kind}">${escape(text.slice(range.start, range.end))}</mark>`;
        cursor = range.end;
      }
      return result + escape(text.slice(cursor));
    }
    $('exchange-start').onclick = () => open();
    $('exchange-close').onclick = () => dialog.close();
    dialog.addEventListener('close', () => { cancel(); proposal = null; });
    $('exchange-cancel-request').onclick = () => cancel();
    $('exchange-label').oninput = () => { cancel(); updatePreview(); };
    for (const kind of ['benefit', 'compensation']) {
      $(`exchange-${kind}-section`).onchange = () => loadSource(kind, $(`exchange-${kind}-section`).value);
      $(`exchange-${kind}-select`).onclick = () => choose(kind);
      $(`exchange-${kind}-replacement`).oninput = () => { cancel(); if (slots[kind]) slots[kind].ready = true; updatePreview(); };
      $(`exchange-${kind}-instruction`).oninput = () => cancel();
      $(`exchange-${kind}-generate`).onclick = () => generate(kind);
    }
    $('exchange-compensation-limit').oninput = () => { cancel(); if (slots.compensation) slots.compensation.manualLimit = true; };
    $('exchange-compensation-remove').onclick = () => {
      if (!slots.compensation?.anchor) { message('Select the passage to remove first.', true); return; }
      cancel(); $('exchange-compensation-replacement').value = ''; slots.compensation.ready = true; updatePreview();
      if (proposal) message('Previewing complete removal of the selected compensation passage. Review the full exchange before applying.');
    };
    $('exchange-apply').onclick = () => {
      if (!proposal) return;
      const planned = proposal;
      if (host.change(doc => X.apply(doc, planned))) { dialog.close(); host.notify(mode === 'reconnect' ? 'Compensation changed. Your approved improvement stayed exactly the same.' : 'Both changes applied. You can now change the compensation without rewriting the improvement.'); }
    };
    return { render, cancel, decorate, open };
  }
  root.WordShiftExchangeUI = { create };
})(typeof globalThis !== 'undefined' ? globalThis : window);
