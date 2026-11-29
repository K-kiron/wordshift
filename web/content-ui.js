(function (global) {
  'use strict';

  const levels = ['Minimal', 'Concise', 'Detailed', 'Full'];
  const priorities = { required: 'Must keep', flexible: 'Flexible', optional: 'Optional' };
  const coverageLabels = {
    missing: 'Wording missing', ambiguous: 'Multiple matches', displaced: 'Wording moved'
  };
  const escape = value => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const signed = value => value > 0 ? '+' + value : value < 0 ? '−' + Math.abs(value) : '0';
  const excerpt = value => value.length > 75 ? value.slice(0, 72) + '…' : value;
  const option = (value, label, selected, disabled = false) =>
    `<option value="${escape(value)}"${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}>${escape(label)}</option>`;

  function create({ root, getState, change, notify, highlight, suggest, isConnected, stageExchange }) {
    const D = global.WordShiftDocument;
    const find = id => root.querySelector(`[id="${id}"]`);
    const findAll = selector => root.querySelectorAll(selector);
    let selectedId = null, lastState = null, coverage = {}, counts;
    let operation = null, exchange = null, variantRequest = null, dragId = null;
    function wording(unit) {
      const found = coverage[unit.id];
      if (found?.status === 'omitted') return '';
      return found && ['present', 'inventory'].includes(found.status) ? found.text : unit.variants[unit.level];
    }
    function proposedWording(unit, level) {
      if (level === unit.level && coverage[unit.id]?.status !== 'omitted') return wording(unit);
      return unit.variants[level];
    }
    const selectedUnit = () => getState().units.find(unit => unit.id === selectedId);
    const sectionName = id => getState().sections.find(section => section.id === id)?.title || 'Inventory shelf';
    const locked = id => Boolean(getState().sections.find(section => section.id === id)?.locked);
    const cardButton = id => root.querySelector(`[data-content-card="${id}"]`);
    const currentLocation = unit => unit.sectionId ? sectionName(unit.sectionId) : 'Inventory shelf';
    const changed = op => {
      const unit = selectedUnit();
      return op && unit && (op.level !== unit.level || op.sectionId !== unit.sectionId || 'beforeId' in op);
    };

    root.classList.add('content-workspace');
    root.innerHTML = `
      <div class="content-heading"><div><h2 id="content-heading">Content workspace</h2>
        <p>Select a passage in the article or add a note to choose what earns space in your draft.</p></div>
        <div class="content-heading-actions"><button type="button" id="content-exchange" class="primary" aria-haspopup="dialog">Content Exchange</button>
        <button type="button" id="content-note" class="content-outline">+ Add a note</button></div></div>
      <div class="content-layout"><div class="content-board">
        <div class="content-capacity"><strong>Article capacity</strong><span id="content-count"></span></div>
        <div id="content-meter" class="content-meter" aria-hidden="true"></div>
        <div id="content-lanes" class="content-lanes"></div>
        <div id="content-inventory"></div>
      </div><aside class="content-inspector" aria-label="Content unit settings" id="content-inspector"></aside></div>
      <dialog id="content-dialog" aria-labelledby="content-dialog-title"></dialog>`;
    const dialog = find('content-dialog');
    let returnFocus = null, dialogState = null, focusAfterClose = true;
    function closeDialog() {
      variantRequest?.abort();
      variantRequest = null;
      if (dialog.open) dialog.close();
    }
    function openDialog(title, body, focus) {
      if (dialog.open) {
        variantRequest?.abort();
        variantRequest = null;
      } else returnFocus = document.activeElement;
      focusAfterClose = true;
      dialogState = getState();
      dialog.innerHTML = `<div class="dialog-head"><h2 id="content-dialog-title">${title}</h2><button type="button" id="content-close" aria-label="Close dialog">×</button></div>${body}`;
      find('content-close').onclick = closeDialog;
      if (!dialog.open) dialog.showModal();
      find(focus)?.focus();
    }
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      variantRequest?.abort();
      variantRequest = null;
      exchange = null;
      dialogState = null;
      if (!focusAfterClose) return;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      else (cardButton(selectedId) || find('content-note')).focus({ preventScroll: true });
    });
    function freshDialog() {
      if (dialogState === getState()) return true;
      closeDialog();
      notify('The document changed. Open the content unit again to use the current wording.', true);
      return false;
    }

    function makeCard(unit) {
      const status = coverage[unit.id]?.status;
      const warning = coverageLabels[status];
      return `<button type="button" class="content-card" data-content-card="${unit.id}"
        draggable="${!unit.locked && !locked(unit.sectionId) && !warning}" aria-pressed="${selectedId === unit.id}">
        <span class="content-card-text">${escape(wording(unit) || unit.variants[unit.level])}</span>
        <span class="content-card-meta"><span>${unit.locked ? 'Locked · ' : ''}${escape(warning || (status === 'omitted' ? 'Omitted in rewrite' : priorities[unit.priority]))}</span>
        <span>${levels[unit.level]} · ${D.count(wording(unit))}w</span></span></button>`;
    }
    function lane(section, index) {
      const position = unit => coverage[unit.id]?.status === 'present' ? coverage[unit.id].start : Infinity;
      const units = getState().units.filter(unit => unit.sectionId === section.id).sort((a, b) => position(a) - position(b));
      return `<section class="content-lane" data-content-lane="${section.id}">
        <div class="content-lane-head"><i aria-hidden="true" class="tone-${index % 6}"></i>
        <h3>${escape(section.title)}</h3><small>${section.locked ? 'Locked · ' : ''}${counts.sections[section.id].working}w</small></div>
        ${units.map(makeCard).join('') || '<p class="content-lane-empty">No content units</p>'}</section>`;
    }
    function renderBoard() {
      const state = getState(), over = counts.working > state.budget;
      find('content-count').textContent = `${counts.working} / ${state.budget} words${over ? ' · ' + (counts.working - state.budget) + ' over' : ''}`;
      find('content-count').classList.toggle('danger', over);
      const meterMax = Math.max(state.budget, counts.working, 1);
      const meter = find('content-meter');
      meter.innerHTML = state.sections.map((_, index) => `<i class="tone-${index % 6}"></i>`).join('');
      meter.querySelectorAll('i').forEach((segment, index) => {
        segment.style.width = (100 * counts.sections[state.sections[index].id].working / meterMax) + '%';
      });
      find('content-lanes').innerHTML = state.sections.map(lane).join('');
      const inventory = state.units.filter(unit => unit.sectionId === null);
      find('content-inventory').innerHTML = `<section class="content-shelf" data-content-lane="">
        <div class="content-lane-head"><h3>Inventory shelf</h3><small>${inventory.length} ${inventory.length === 1 ? 'unit' : 'units'}</small></div>
        ${inventory.length ? `<div class="content-shelf-list">${inventory.map(makeCard).join('')}</div>` :
          '<p class="content-lane-empty">Store notes and passages here until you need them in a section.</p>'}</section>`;
      for (const button of findAll('[data-content-card]')) {
        button.onclick = () => select(button.dataset.contentCard, false);
      }
    }
    function select(id, focus = true) {
      const unit = getState().units.find(item => item.id === id);
      if (!unit) return;
      selectedId = id;
      operation = { id, sectionId: unit.sectionId, level: unit.level };
      for (const button of findAll('[data-content-card]'))
        button.setAttribute('aria-pressed', String(button.dataset.contentCard === id));
      renderInspector();
      highlight?.(unit);
      if (focus) cardButton(id)?.focus();
    }
    function destinationOptions(unit) {
      return option('', 'Inventory shelf', operation.sectionId === null, unit.priority === 'required' && !!unit.sectionId) +
        getState().sections.map(section => option(section.id, section.title + (section.locked ? ' (locked)' : ''),
          operation.sectionId === section.id, section.locked)).join('');
    }
    function updatePosition() {
      const destination = operation.sectionId, unit = selectedUnit();
      const peers = getState().units.filter(other => other.id !== unit.id && other.sectionId === destination);
      const position = find('content-position');
      position.innerHTML = (destination === unit.sectionId ? option('keep', 'Current position', !('beforeId' in operation)) : '') +
        option('', 'End of section', destination !== unit.sectionId && !operation.beforeId || operation.beforeId === null) +
        peers.filter(other => coverage[other.id]?.status === 'present')
          .map(other => option(other.id, 'Before “' + excerpt(wording(other)) + '”', operation.beforeId === other.id)).join('');
      find('content-position-wrap').hidden = destination === null || !peers.length;
    }
    function wordingDiff(before, after) {
      return global.WordShiftDiff.diff(before, after).map(part => {
        const text = escape(part.text);
        return part.type === 'delete' ? `<del class="diff-removed">${text}</del>` :
          part.type === 'insert' ? `<ins class="diff-added">${text}</ins>` : text;
      }).join('');
    }
    function resizeFeedback() {
      const unit = selectedUnit(), level = operation.level, variant = proposedWording(unit, level);
      const losesPhrase = !!unit.keepPhrase && !variant.includes(unit.keepPhrase);
      find('content-level-name').textContent = levels[level] + (variant ? ' · ' + D.count(variant) + ' words' : ' · no wording yet');
      find('content-level').setAttribute('aria-valuetext', levels[level]);
      find('content-wording').textContent = variant || 'Add wording for this detail level in Edit detail levels.';
      const full = unit.variants[3], source = unit.variants[level];
      find('content-coverage').innerHTML = (unit.keepPhrase ? `<p class="${losesPhrase ? 'content-warning' : 'content-fact-note'}">${losesPhrase ? 'This level is missing the protected phrase' : 'Protected phrase'} “${escape(unit.keepPhrase)}”</p>` : '') +
        (variant !== source ? `<details><summary>Compare with saved ${levels[level]} wording</summary><div class="content-compare">${wordingDiff(source, variant)}</div></details>` : '') +
        (unit.coverageNotes?.[level] ?
        `<p class="content-fact-note">${escape(unit.coverageNotes[level])}</p>` : '') +
        (level !== 3 && variant && full && full !== source && full !== variant ? `<details><summary>Compare coverage with Full</summary><div class="content-compare">${wordingDiff(full, variant)}</div></details>` : '');
      const feedback = find('content-cost');
      feedback.textContent = '';
      if (changed(operation) && variant && !losesPhrase) {
        try {
          const plan = D.previewContent(getState(), [operation]);
          feedback.textContent = `${signed(plan.delta)} words · ${plan.remaining < 0 ? -plan.remaining + ' above target' : plan.remaining + ' words available'}`;
        } catch (error) { feedback.textContent = error.message; }
      }
      find('content-preview').disabled = !changed(operation) || !variant || losesPhrase || unit.locked || locked(unit.sectionId) || !!coverageLabels[coverage[unit.id]?.status];
    }
    function renderInspector() {
      const pane = find('content-inspector'), unit = selectedUnit();
      if (!unit) {
        pane.innerHTML = '<h3>Content unit</h3><p class="content-help">Choose a card to adjust its detail, move it between sections, or exchange it for other wording.</p>';
        return;
      }
      const warning = coverageLabels[coverage[unit.id]?.status];
      const omitted = coverage[unit.id]?.status === 'omitted';
      const fixed = locked(unit.sectionId), blocked = unit.locked || fixed || !!warning;
      const cardDisabled = unit.locked ? 'disabled' : '';
      pane.innerHTML = `<div class="content-inspector-head"><h3>Content unit</h3><span>${escape(currentLocation(unit))}</span></div>
        ${warning ? `<div class="content-warning"><strong>${escape(warning)}</strong><p>Reconnect this card to its current wording, or remove the card to release its content constraints.</p><button type="button" id="content-reconcile" class="content-outline" ${cardDisabled}>Reconnect to article</button></div>` : ''}
        ${omitted ? `<div class="content-warning"><strong>Omitted in this rewrite</strong><p>The saved wording is available to pack again.</p><button type="button" id="content-repack" class="content-outline" ${fixed ? 'disabled' : ''}>Preview restoring this card</button></div>` : ''}
        ${fixed ? '<p class="content-warning">Unlock the section in Your word targets to move or resize this unit.</p>' : ''}
        <div class="content-detail-top"><label for="content-level">Detail level</label><output id="content-level-name" for="content-level"></output></div>
        <input type="range" id="content-level" min="0" max="3" step="1" value="${operation.level}" ${blocked ? 'disabled' : ''}>
        <div class="content-range-labels"><span>Minimal</span><span>Full</span></div>
        <blockquote id="content-wording"></blockquote><div id="content-coverage"></div>
        <div class="content-unit-links"><button id="content-edit-wording" class="content-link" type="button" ${cardDisabled}>Edit detail levels</button>
        ${coverage[unit.id]?.status === 'present' ? '<button id="content-locate" type="button" class="content-link">Show in article</button>' : ''}
        <button id="content-remove" type="button" class="content-link" ${cardDisabled}>Remove card</button></div>
        <div class="content-unit-lock"><button id="content-lock" type="button" class="content-outline"
          ${(omitted || warning) && !unit.locked ? 'disabled' : ''} aria-describedby="content-lock-help">${unit.locked ? 'Unlock card' : 'Lock card'}</button>
          <small id="content-lock-help">${unit.locked ? 'Rewrites keep these exact words in this section.' : unit.priority === 'required' ? 'Rewrites must retain the information. Lock to keep every word.' : unit.keepPhrase ? 'Rewrites can change the wording around the protected phrase. Lock to keep every word.' : 'Rewrites can rephrase or omit this card. Lock to keep every word.'}</small></div>
        <div class="content-placement"><label>Priority<select id="content-priority" ${cardDisabled}>${Object.entries(priorities).map(([key,label]) => option(key,label,key === unit.priority)).join('')}</select></label>
        <label>Destination<select id="content-destination" ${blocked ? 'disabled' : ''}>${destinationOptions(unit)}</select></label></div>
        <label id="content-position-wrap">Place at<select id="content-position" ${blocked ? 'disabled' : ''}></select></label>
        <div class="content-plan"><span id="content-cost" role="status"></span><button type="button" class="primary" id="content-preview">Preview exchange</button></div>`;
      updatePosition();
      resizeFeedback();
      find('content-level').oninput = () => {
        operation.level = Number(find('content-level').value);
        resizeFeedback();
      };
      find('content-level').onchange = find('content-level').oninput;
      find('content-destination').onchange = () => {
        operation.sectionId = find('content-destination').value || null;
        delete operation.beforeId;
        updatePosition();
        resizeFeedback();
      };
      find('content-position').onchange = () => {
        const value = find('content-position').value;
        if (value === 'keep') delete operation.beforeId;
        else operation.beforeId = value || null;
        resizeFeedback();
      };
      find('content-priority').onchange = () => {
        const priority = find('content-priority').value;
        change(state => D.updateUnit(state, unit.id, { priority }));
        find('content-priority')?.focus({ preventScroll: true });
      };
      find('content-lock').onclick = () => {
        change(state => D.updateUnit(state, unit.id, { locked: !unit.locked }));
        find('content-lock')?.focus({ preventScroll: true });
      };
      find('content-edit-wording').onclick = () => editVariants(unit);
      if (find('content-locate')) find('content-locate').onclick = () => highlight?.(unit, { scroll: true });
      find('content-remove').onclick = () => {
        if (change(state => D.removeUnit(state, unit.id))) {
          notify('Card and its constraints removed. Article wording was preserved.');
          find('content-note').focus({ preventScroll: true });
        }
      };
      find('content-preview').onclick = () => openExchange(operation);
      if (omitted) find('content-repack').onclick = () => openExchange({...operation, beforeId:null});
      if (warning) find('content-reconcile').onclick = () => {
        if (change(state => D.reconcileUnit(state, unit.id))) notify('Card reconnected to the current project.');
      };
    }

    function addUnit(sectionId, text, priority = 'flexible') {
      let newId;
      const ok = change(state => {
        const next = D.addUnit(state, { sectionId, text, priority });
        newId = next.units.find(unit => !state.units.some(old => old.id === unit.id)).id;
        return next;
      });
      if (ok) {
        closeDialog();
        select(newId);
      }
      return ok;
    }
    function addNote(text = '', continueExchange = false) {
      openDialog('Add an inventory note', `<form id="content-note-form">
        <label for="content-note-text">Passage or note</label>
        <textarea id="content-note-text" rows="5" maxlength="12000" required></textarea>
        <p>Keep it on the shelf until you choose a place in the article.</p><p id="content-note-error" role="status"></p>
        <div class="dialog-actions"><button type="submit" class="primary" id="content-note-save">${continueExchange ? 'Add and continue to exchange' : 'Add to inventory'}</button></div></form>`, 'content-note-text');
      find('content-note-text').value = text;
      find('content-note-form').onsubmit = event => {
        event.preventDefault();
        if (!freshDialog()) return;
        const value = find('content-note-text').value.trim();
        if (!value) { find('content-note-error').textContent = 'Enter a passage or note first.'; return; }
        if (!addUnit(null, value)) find('content-note-error').textContent = 'The note could not be added. Check that the shelf has room for this text.';
        else if (continueExchange) startExchange(selectedId);
      };
    }
    find('content-note').onclick = () => addNote();
    find('content-exchange').onclick = () => startExchange();
    function capture(sectionId, text) {
      if (!text?.trim()) return notify('Select a passage within one section of the article first.', true);
      if (addUnit(sectionId, text.trim())) notify('Passage added to the content workspace.');
    }
    function editVariants(unit) {
      const rows = levels.map((name, index) => {
        const active = !!unit.sectionId && unit.level === index;
        return `<div class="content-variant"><label for="content-variant-${index}">${name}<small>${active ? 'Selected source wording' : ''}</small></label>
          <textarea rows="2" maxlength="12000" id="content-variant-${index}" ${active ? 'readonly' : ''}></textarea>
          <label class="content-annotation" for="content-note-${index}">Information covered</label><input id="content-note-${index}" maxlength="1000" value="${escape(unit.coverageNotes?.[index] || '')}" placeholder="Facts or qualifications this version keeps"></div>`;
      }).join('');
      openDialog('Edit detail levels', `<p>Write each version you want to use. Include any facts or qualifications you need to keep.</p>
        <form id="content-variants-form"><label for="content-keep-phrase">Keep this exact phrase at every level</label>
        <textarea id="content-keep-phrase" maxlength="12000" rows="2" placeholder="Optional phrase from the current and full wording"></textarea>
        ${rows}<p id="content-variant-message" role="status"></p>
        <div class="dialog-actions">${suggest ? '<button type="button" class="content-outline" id="content-suggest">Suggest wording</button>' : ''}
        <button type="submit" class="primary" id="content-variants-save">Save detail levels</button></div></form>`, 'content-keep-phrase');
      find('content-keep-phrase').value = unit.keepPhrase || '';
      levels.forEach((_, index) => { find('content-variant-' + index).value = unit.variants[index]; });
      if (suggest) find('content-suggest').onclick = async () => {
        const message = find('content-variant-message');
        if (!freshDialog()) return;
        if (isConnected && !isConnected()) { message.textContent = 'Connect a model in the workspace header to request suggestions.'; return; }
        const keepPhrase = find('content-keep-phrase').value.trim();
        const previous = levels.map((_, index) => find('content-variant-' + index).value);
        if (!previous[3].trim() || !previous[3].includes(keepPhrase)) {
          message.textContent = 'Provide full wording that includes the protected phrase first.';
          return;
        }
        const needsWording = previous.map((text, index) => index < 3 && (!text.trim() || !text.includes(keepPhrase)) && !(unit.sectionId && unit.level === index));
        if (!needsWording.some(Boolean)) { message.textContent = 'Each available field already has compatible wording. Clear a shorter level to request a new version.'; return; }
        const ticket = new AbortController();
        variantRequest = ticket;
        find('content-suggest').disabled = true;
        message.textContent = 'Requesting wording from your connected model…';
        try {
          const response = await suggest({ ...unit, variants: previous, keepPhrase }, { signal: ticket.signal });
          if (variantRequest !== ticket || !dialog.open || !freshDialog()) return;
          const variants = response.variants || response;
          if (find('content-keep-phrase').value.trim() !== keepPhrase || find('content-variant-3').value !== previous[3]) {
            message.textContent = 'Source wording or the protected phrase changed. Request suggestions again.';
            return;
          }
          let filled = 0;
          levels.forEach((_, index) => {
            const input = find('content-variant-' + index);
            if (needsWording[index] && input.value === previous[index] && variants[index]?.trim() && variants[index].includes(keepPhrase)) {
              input.value = variants[index];
              filled++;
            }
          });
          message.textContent = filled ? 'Review the suggested wording and confirm that it preserves the intended information before saving.' : 'The model returned no additional usable detail levels.';
        } catch (error) {
          if (variantRequest === ticket && error.name !== 'AbortError') message.textContent = error.message;
        } finally {
          if (variantRequest === ticket) { variantRequest = null; find('content-suggest').disabled = false; }
        }
      };
      find('content-variants-form').onsubmit = event => {
        event.preventDefault();
        if (!freshDialog()) return;
        const variants = levels.map((_, index) => unit.sectionId && index === unit.level ? unit.variants[index] : find('content-variant-' + index).value.trim());
        const coverageNotes = levels.map((_,index) => find('content-note-' + index).value.trim());
        const keepPhrase = find('content-keep-phrase').value.trim();
        try {
          const next = D.updateUnit(getState(), unit.id, { variants, coverageNotes, keepPhrase });
          closeDialog();
          change(() => next);
          find('content-edit-wording')?.focus({ preventScroll: true });
        } catch (error) { find('content-variant-message').textContent = error.message; }
      };
    }

    function reductionChoices(unit) {
      const current = D.count(wording(unit));
      const choices = unit.variants.flatMap((variant, level) => {
        if (!variant || !variant.includes(unit.keepPhrase || '') || level === unit.level || D.count(variant) >= current) return [];
        return [{ value: String(level), label: levels[level], text: variant, delta: D.count(variant) - current }];
      });
      if (unit.priority !== 'required') choices.push({ value: 'shelf', label: 'Move to inventory', text: '', delta: -current });
      return choices;
    }
    function eligibleDonors(primary) {
      return getState().units.filter(unit => unit.id !== primary.id && unit.id !== primary.beforeId &&
        unit.sectionId && !unit.locked && !locked(unit.sectionId) && coverage[unit.id]?.status === 'present').map(unit => ({
          unit, choices: reductionChoices(unit)
        })).filter(donor => donor.choices.length);
    }
    function donorRow({ unit, choices }) {
      return `<div class="content-donor"><label for="donor-${unit.id}">${escape(sectionName(unit.sectionId))}
        <small>${escape(priorities[unit.priority])}</small></label>
        <p>${escape(wording(unit))}</p><select id="donor-${unit.id}" data-content-donor="${unit.id}">
        ${option('keep', 'Keep current wording', true)}${choices.map(choice =>
          option(choice.value, choice.label + ' (' + signed(choice.delta) + 'w)', false)).join('')}</select>
        <div class="content-donor-after" id="after-${unit.id}"></div></div>`;
    }
    function donorOperation(id, value) {
      return value === 'shelf' ? { id, sectionId: null } : { id, level: Number(value) };
    }
    function fundingOption(plan, index, units) {
      const sections = [...new Set(plan.selected.map(choice => choice.sectionId))];
      const shelved = plan.selected.filter(choice => choice.value === 'shelf');
      let title;
      if (plan.kind === 'spread') {
        title = sections.length > 1 ? `Share cuts across ${sections.length} sections` : 'Share cuts across passages';
      } else if (shelved.length) {
        title = shelved.length === 1 ? `Shelve a passage from ${sectionName(shelved[0].sectionId)}` : `Shelve ${shelved.length} passages`;
      } else {
        title = sections.length === 1 ? `Compress ${sectionName(sections[0])}` : 'Compress passages in multiple sections';
      }
      const steps = plan.selected.map(choice => {
        const section = sectionName(choice.sectionId);
        const action = choice.value === 'shelf' ? 'Move to inventory' : `Shorten to ${choice.label}`;
        const passage = choice.value === 'shelf' ? wording(units.get(choice.id)) : choice.text;
        return `<span class="content-funding-step"><span><b>${escape(section)}</b> · ${escape(action)} · ${signed(choice.delta)}w</span>
          <span class="content-funding-passage">${escape(excerpt(passage))}</span></span>`;
      }).join('');
      return `<button type="button" class="content-funding-option" data-content-funding="${index}" aria-pressed="false">
        <span class="content-funding-head"><strong>Option ${String.fromCharCode(65 + index)} · ${escape(title)}</strong><b>−${plan.saved}w</b></span>
        ${steps}<span class="content-funding-total">Projected ${plan.afterWords} / ${plan.budget} words${plan.withinBudget ? '' : ` · ${plan.afterWords - plan.budget} over target`}</span></button>`;
    }
    function startExchange(cardId = selectedId, sectionId, focus = 'content-exchange-card') {
      const state = getState();
      const inventory = state.units.filter(unit => unit.sectionId === null);
      const available = inventory.filter(unit => !unit.locked && coverage[unit.id]?.status === 'inventory');
      const sections = state.sections.filter(section => !section.locked);
      if (!available.length || !sections.length) {
        const message = !sections.length ? 'Unlock a section in Your word targets to receive a passage.' :
          inventory.length ? 'Add a note or unlock a card with available wording on the inventory shelf.' : 'Add a note to the inventory shelf to start an exchange.';
        openDialog('Content Exchange', `<p>${message}</p>${sections.length ? '<button type="button" id="content-exchange-add-note" class="primary">Add an inventory note</button>' : ''}`,
          sections.length ? 'content-exchange-add-note' : 'content-close');
        if (sections.length) find('content-exchange-add-note').onclick = () => addNote('', true);
      } else {
        const unit = available.find(item => item.id === cardId) || available[0];
        const destination = sections.find(item => item.id === sectionId) || sections[0];
        select(unit.id, false);
        openExchange({ id: unit.id, sectionId: destination.id, level: unit.level }, { available, sections, focus });
      }
      returnFocus = find('content-exchange');
    }
    function openExchange(primary, picker) {
      const unit = selectedUnit();
      if (!unit || unit.locked || !changed(primary)) return;
      const controls = eligibleDonors(primary);
      const state = getState();
      let initial;
      try { initial = D.previewContent(state, [primary]); } catch { /* The projection shows the specific conflict. */ }
      const presets = initial ? global.WordShiftExchangePlans.suggest(initial, controls, selected =>
        D.previewContent(state, [primary, ...selected.map(choice => donorOperation(choice.id, choice.value))])) : [];
      const units = new Map(controls.map(({ unit }) => [unit.id, unit]));
      const target = primary.sectionId === null ? 'Move to inventory' : sectionName(primary.sectionId);
      const proposed = proposedWording(unit, primary.level);
      const selectors = picker ? `<div class="content-exchange-picker">
        <label for="content-exchange-card">Add from inventory<select id="content-exchange-card">${picker.available.map(item =>
          option(item.id, excerpt(wording(item)), item.id === unit.id)).join('')}</select></label>
        <label for="content-exchange-destination">Add to section<select id="content-exchange-destination">${picker.sections.map(section =>
          option(section.id, section.title || 'Untitled section', section.id === primary.sectionId)).join('')}</select></label></div>` : '';
      openDialog(picker ? 'Content Exchange' : 'Preview content exchange', `${selectors}<div class="content-exchange-source">
        <strong>${escape(target)}</strong><span>${levels[primary.level]} · ${initial?.delta > 0 ? 'Adds ' + initial.delta : D.count(proposed)} words</span>
        <p>${escape(proposed)}</p></div>
        <div class="content-donors"><h3 id="content-funding-heading">Choose what makes room</h3>
        ${presets.length ? `<div class="content-funding-options" role="group" aria-labelledby="content-funding-heading">${presets.map((plan, index) =>
          fundingOption(plan, index, units)).join('')}</div>` :
          initial?.remaining >= 0 ? '<p>This exchange already fits the word budget.</p>' :
          '<p>No preset is available for this exchange. A shorter saved detail level on another unlocked card can free more words.</p>'}
        ${controls.length ? `<details id="content-customize"${!presets.length && initial?.remaining < 0 ? ' open' : ''}>
          <summary>Customize reductions</summary>${controls.map(donorRow).join('')}</details>` : ''}</div>
        <div class="content-exchange-cap" id="content-projection" role="status"></div>
        <div id="content-prose"></div><div class="dialog-actions"><button id="content-stage" type="button" class="primary">Send to Review Desk</button></div>`, picker?.focus || 'content-close');
      exchange = { primary: { ...primary }, controls, presets, operations: [] };
      if (picker) {
        const card = find('content-exchange-card'), destination = find('content-exchange-destination');
        for (const input of [card, destination]) input.onchange = () => {
          if (freshDialog()) startExchange(card.value, destination.value, input.id);
        };
      }
      for (const input of findAll('[data-content-donor]')) input.onchange = renderProjection;
      for (const button of findAll('[data-content-funding]')) button.onclick = () => {
        const preset = presets[Number(button.dataset.contentFunding)];
        for (const input of findAll('[data-content-donor]')) {
          const selection = preset.selected.find(choice => choice.id === input.dataset.contentDonor);
          input.value = selection?.value || 'keep';
        }
        renderProjection();
      };
      find('content-stage').onclick = () => {
        if (!freshDialog()) return;
        try {
          const next = D.applyContent(getState(), exchange.operations);
          focusAfterClose = false;
          closeDialog();
          if (stageExchange(next)) {
            notify('Content allocation updated. Review the proposed wording in the article and Review Desk.');
          }
        } catch (error) {
          find('content-projection').textContent = error.message;
          find('content-stage').disabled = true;
        }
      };
      renderProjection();
    }
    function renderProjection() {
      if (!exchange || !freshDialog()) return;
      const ops = [{ ...exchange.primary }], choicesById = new Map();
      for (const { unit, choices } of exchange.controls) {
        const value = find('donor-' + unit.id).value;
        const choice = choices.find(item => item.value === value);
        if (!choice) { find('after-' + unit.id).innerHTML = ''; continue; }
        choicesById.set(unit.id, value);
        ops.push(donorOperation(unit.id, choice.value));
        find('after-' + unit.id).innerHTML = choice.text ?
          `<p class="content-compare">${wordingDiff(wording(unit), choice.text)}</p>` :
          '<p>Wording will move to the inventory shelf.</p>';
      }
      exchange.operations = ops;
      for (const button of findAll('[data-content-funding]')) {
        const selected = exchange.presets[Number(button.dataset.contentFunding)].selected;
        const matches = choicesById.size === selected.length && selected.every(choice => choicesById.get(choice.id) === choice.value);
        button.setAttribute('aria-pressed', String(matches));
      }
      const projection = find('content-projection'), prose = find('content-prose'), stage = find('content-stage');
      try {
        const plan = D.previewContent(getState(), ops);
        const over = plan.remaining < 0;
        projection.innerHTML = `<div><strong>Projected article</strong><span>${plan.beforeWords} → ${plan.afterWords} / ${plan.budget} words</span></div>
          <p>${signed(plan.delta)} words · ${over ? -plan.remaining + ' over the target' : plan.remaining + ' words available'}${plan.canApply ? '' : '. Choose more reductions before staging.'}</p>`;
        projection.classList.toggle('content-over', over);
        prose.innerHTML = `<h3>Proposed wording</h3>` + (plan.sections.length ? plan.sections.map(section =>
          `<details class="content-section-preview" open><summary>${escape(sectionName(section.id))}<small>${signed(D.count(section.after) - D.count(section.before))}w</small></summary>
          <div>${wordingDiff(section.before, section.after) || '<em>Empty section</em>'}</div></details>`).join('') :
          '<p>This change updates the cards only.</p>');
        stage.disabled = !plan.canApply;
      } catch (error) {
        projection.textContent = error.message;
        projection.classList.add('content-over');
        prose.innerHTML = '';
        stage.disabled = true;
      }
    }

    root.addEventListener('dragstart', event => {
      const card = event.target.closest('[data-content-card]');
      if (!card || card.getAttribute('draggable') !== 'true') return;
      dragId = card.dataset.contentCard;
      event.dataTransfer.setData('text/plain', dragId);
      event.dataTransfer.effectAllowed = 'move';
    });
    function dragTarget(event) {
      const lane = event.target.closest('[data-content-lane]');
      if (!dragId || !lane) return null;
      const sectionId = lane.dataset.contentLane || null, unit = getState().units.find(item => item.id === dragId);
      if (!unit || unit.locked || locked(sectionId) || (sectionId === null && (unit.priority === 'required' || !unit.sectionId))) return null;
      return lane;
    }
    root.addEventListener('dragover', event => {
      const lane = dragTarget(event);
      if (!lane) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      lane.classList.add('content-drop-target');
    });
    root.addEventListener('dragleave', event => {
      const lane = event.target.closest('[data-content-lane]');
      if (lane && !lane.contains(event.relatedTarget)) lane.classList.remove('content-drop-target');
    });
    function endDrag() {
      dragId = null;
      for (const lane of findAll('[data-content-lane]')) lane.classList.remove('content-drop-target');
    }
    root.addEventListener('dragend', endDrag);
    root.addEventListener('drop', event => {
      const lane = dragTarget(event), id = dragId;
      endDrag();
      if (!lane) return;
      event.preventDefault();
      const before = event.target.closest('[data-content-card]')?.dataset.contentCard;
      if (before === id) return;
      select(id, false);
      operation.sectionId = lane.dataset.contentLane || null;
      if (operation.sectionId) operation.beforeId = before || null;
      renderInspector();
      openExchange(operation);
    });

    function render() {
      const state = getState();
      if (state !== lastState) {
        coverage = D.unitCoverages(state);
        counts = D.counts(state);
        lastState = state;
        if (dialog.open && dialogState !== state) closeDialog();
        const unit = selectedUnit();
        selectedId = unit?.id || null;
        operation = unit ? { id: unit.id, level: unit.level, sectionId: unit.sectionId } : null;
      }
      renderBoard();
      renderInspector();
      highlight?.(selectedUnit() || null);
    }
    function reset() {
      closeDialog();
      selectedId = null;
      operation = null;
      lastState = null;
      render();
    }
    return { render, reset, select, capture, addNote };
  }
  global.WordShiftContentUI = { create };
})(globalThis);
