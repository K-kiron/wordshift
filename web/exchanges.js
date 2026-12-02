(function (root) {
  'use strict';
  const diff = root.WordShiftDiff || (typeof module !== 'undefined' && module.exports ? require('./diff.js') : null);
  const MAX_TEXT = 300000, MAX_EXCHANGES = 50, MAX_HISTORY = 10;
  const documentModel = () => root.WordShiftDocument || require('./document.js');
  const clone = value => JSON.parse(JSON.stringify(value));
  function fail(message) { throw new Error(message); }
  function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
  function text(value, name, max = MAX_TEXT) {
    if (typeof value !== 'string' || value.length > max) fail(`${name} must be text of at most ${max} characters.`);
    return value;
  }
  function section(state, id) {
    const found = state.sections.find(item => item.id === id);
    if (!found) fail('An exchange passage no longer has its original section. Release the exchange before removing that section.');
    return found;
  }
  function clean(raw) {
    const state = documentModel().validate(raw);
    if (state.draft) fail('Accept or reject the pending changes before preparing a content exchange.');
    return state;
  }
  function count(state) { return state.sections.reduce((total, item) => total + documentModel().count(item.text), 0); }
  function editDelta(state, edit) {
    const source = section(state, edit.sectionId).text;
    return documentModel().count(source.slice(0, edit.start) + edit.after + source.slice(edit.end)) - documentModel().count(source);
  }
  function range(leg) { return { start: leg.start, end: leg.start + leg.after.length }; }
  function intersects(a, b) {
    if (a.start === a.end) return b.start <= a.start && a.start <= b.end;
    if (b.start === b.end) return a.start <= b.start && b.start <= a.end;
    return a.start < b.end && b.start < a.end;
  }
  function legs(records) { return records.flatMap(record => [record.benefit, record.compensation]); }
  function validateLeg(raw, sections, checkCurrent = true) {
    if (!object(raw) || typeof raw.sectionId !== 'string' || !/^section-[1-9]\d{0,8}$/.test(raw.sectionId) || !Number.isInteger(raw.start) || raw.start < 0 || raw.start > MAX_TEXT) fail('Invalid exchange passage.');
    const leg = { sectionId: raw.sectionId, start: raw.start, before: text(raw.before, 'Original exchange passage'), after: text(raw.after, 'Approved exchange passage') };
    if (leg.before === leg.after) fail('An exchange passage must contain a change.');
    if (checkCurrent) {
      const current = sections.find(item => item.id === leg.sectionId);
      if (!current || leg.start > current.text.length || current.text.slice(leg.start, leg.start + leg.after.length) !== leg.after) fail('An approved exchange passage has changed. Restore its exact wording or release the exchange first.');
    }
    return leg;
  }
  function occurrenceCount(source, needle) {
    if (!needle) return 0;
    let amount = 0, offset = 0;
    while ((offset = source.indexOf(needle, offset)) !== -1) { amount++; offset += needle.length; }
    return amount;
  }
  // Locate an unchanged exact span in the diff. Ambiguous duplicates and edits
  // crossing a protected span are conflicts; there is no fuzzy relocation.
  function mapLeg(before, after, leg) {
    if (before === after) return { ...leg };
    if (before.slice(leg.start, leg.start + leg.after.length) !== leg.after) fail('The stored exchange passage is stale.');
    if (leg.after && occurrenceCount(before, leg.after) > 1 && occurrenceCount(before, leg.after) !== occurrenceCount(after, leg.after)) fail('This edit changes an ambiguous repeated exchange passage. Release the exchange before changing it.');
    let oldOffset = 0, newOffset = 0, mapped = null;
    const parts = diff.diff(before, after);
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      if (part.type === 'equal') {
        const end = oldOffset + part.text.length;
        const inside = leg.after.length
          ? leg.start >= oldOffset && leg.start + leg.after.length <= end
          : (leg.start > oldOffset && leg.start < end) || (leg.start === 0 && oldOffset === 0 && newOffset === 0) || (leg.start === before.length && end === before.length && index === parts.length - 1);
        if (inside) mapped = { ...leg, start: newOffset + leg.start - oldOffset };
        oldOffset = end; newOffset += part.text.length;
      } else if (part.type === 'delete') oldOffset += part.text.length;
      else newOffset += part.text.length;
    }
    if (!mapped || after.slice(mapped.start, mapped.start + leg.after.length) !== leg.after) fail('This edit would change an approved exchange passage. Use the exchange to change its compensation, or release it first.');
    if (leg.after && (occurrenceCount(before, leg.after) > 1 || occurrenceCount(after, leg.after) > 1)) {
      const left = before.slice(Math.max(0, leg.start - 32), leg.start), right = before.slice(leg.start + leg.after.length, leg.start + leg.after.length + 32);
      const context = left + leg.after + right;
      if (occurrenceCount(before, context) !== 1 || occurrenceCount(after, context) !== 1 || after.slice(mapped.start - left.length, mapped.start + leg.after.length + right.length) !== context) fail('This edit makes a repeated exchange passage ambiguous. Keep its surrounding text unchanged or release the exchange first.');
    }
    return mapped;
  }
  function validateRecords(raw, sections, draft) {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > MAX_EXCHANGES) fail('A document can hold at most 50 active exchanges.');
    const ids = new Set();
    const result = raw.map(record => {
      if (!object(record) || typeof record.id !== 'string' || !/^exchange-[1-9]\d{0,8}$/.test(record.id) || ids.has(record.id)) fail('Invalid or duplicate content exchange ID.');
      ids.add(record.id);
      const history = record.history === undefined ? [] : record.history;
      if (!Array.isArray(history) || history.length > MAX_HISTORY) fail('Invalid compensation history.');
      return { id: record.id, label: text(record.label, 'Exchange label', 240), benefit: validateLeg(record.benefit, sections), compensation: validateLeg(record.compensation, sections), history: history.map(item => validateLeg(item, sections, false)) };
    });
    if (JSON.stringify(result).length > 1200000) fail('The exchange history is full. Release an exchange before saving more.');
    const protectedLegs = legs(result);
    protectedLegs.forEach((leg, index) => {
      for (const other of protectedLegs.slice(index + 1)) if (leg.sectionId === other.sectionId && intersects(range(leg), range(other))) fail('Approved exchange passages must not overlap.');
      const proposal = draft?.sections.find(item => item.id === leg.sectionId);
      if (proposal) mapLeg(section({ sections }, leg.sectionId).text, proposal.text, leg);
    });
    return result;
  }
  function rebaseRecords(before, after) {
    return (before.exchanges || []).map(record => ({
      ...clone(record),
      benefit: mapLeg(section(before, record.benefit.sectionId).text, section(after, record.benefit.sectionId).text, record.benefit),
      compensation: mapLeg(section(before, record.compensation.sectionId).text, section(after, record.compensation.sectionId).text, record.compensation)
    }));
  }
  function locate(raw, leg) {
    const state = documentModel().validate(raw), current = section(state, leg.sectionId);
    validateLeg(leg, state.sections);
    return { sectionId: leg.sectionId, start: leg.start, end: leg.start + leg.after.length, text: current.text.slice(leg.start, leg.start + leg.after.length) };
  }
  function selectAnchor(raw, sectionId, start, end) {
    const state = clean(raw), current = section(state, sectionId);
    if (current.locked) fail('Unlock this section before selecting an exchange passage.');
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > current.text.length) fail('Select a valid passage in the section.');
    return { sectionId, start, end, before: current.text.slice(start, end), sectionText: current.text };
  }
  function editFrom(raw, state) {
    if (!object(raw) || !object(raw.anchor)) fail('Choose the source passage for the exchange.');
    const a = raw.anchor, current = section(state, a.sectionId);
    if (current.locked) fail('Unlock the selected section before changing this exchange.');
    if (!Number.isInteger(a.start) || !Number.isInteger(a.end) || a.start < 0 || a.end < a.start || a.end > current.text.length || a.sectionText !== current.text || current.text.slice(a.start, a.end) !== a.before) fail('The selected passage changed while the suggestion was being prepared. Select it again.');
    return { sectionId: a.sectionId, start: a.start, end: a.end, before: a.before, after: text(raw.text, 'Replacement passage') };
  }
  function storedEdit(state, leg, replacement) {
    const current = section(state, leg.sectionId);
    if (current.locked) fail('Unlock the exchange section before restoring its original passage.');
    validateLeg(leg, state.sections);
    return { sectionId: leg.sectionId, ...range(leg), before: leg.after, after: replacement };
  }
  function assertEdits(state, edits, protectedRecords) {
    for (let i = 0; i < edits.length; i++) {
      const edit = edits[i];
      for (const other of edits.slice(i + 1)) if (edit.sectionId === other.sectionId && intersects(edit, other)) fail('The benefit and compensation passages overlap. Choose separate passages.');
      for (const leg of legs(protectedRecords)) if (edit.sectionId === leg.sectionId && intersects(edit, range(leg))) fail('The selected passage overlaps an approved exchange. Choose another passage or release that exchange first.');
      if (section(state, edit.sectionId).text.slice(edit.start, edit.end) !== edit.before) fail('The selected passage is stale.');
    }
  }
  function shiftedStart(start, sectionId, edits, self) {
    return start + edits.filter(edit => edit !== self && edit.sectionId === sectionId && edit.end <= start).reduce((sum, edit) => sum + edit.after.length - edit.before.length, 0);
  }
  function transformRecords(records, edits) {
    return records.map(record => ({ ...clone(record), benefit: { ...record.benefit, start: shiftedStart(record.benefit.start, record.benefit.sectionId, edits) }, compensation: { ...record.compensation, start: shiftedStart(record.compensation.start, record.compensation.sectionId, edits) } }));
  }
  function perform(state, edits) {
    const next = clone(state);
    for (const item of next.sections) for (const edit of edits.filter(edit => edit.sectionId === item.id).sort((a, b) => b.start - a.start)) item.text = item.text.slice(0, edit.start) + edit.after + item.text.slice(edit.end);
    return next;
  }
  function recordLeg(edit, edits) { return { sectionId: edit.sectionId, start: shiftedStart(edit.start, edit.sectionId, edits, edit), before: edit.before, after: edit.after }; }
  function nextId(state) { let number = 1; while (state.exchanges.some(item => item.id === `exchange-${number}`)) number++; return `exchange-${number}`; }
  function find(state, id) { const record = state.exchanges.find(item => item.id === id); if (!record) fail('This content exchange is no longer available.'); return record; }
  function build(raw, operation) {
    const state = clean(raw), D = documentModel();
    let edits, next, exchange, benefitDelta = 0, compensationDelta = 0;
    if (operation.kind === 'create') {
      const benefit = editFrom(operation.benefit, state), compensation = editFrom(operation.compensation, state);
      benefitDelta = editDelta(state, benefit);
      compensationDelta = editDelta(state, compensation);
      if (benefitDelta <= 0) fail('The benefit must add words to the selected passage.');
      if (compensationDelta >= 0) fail('The compensation must remove words from the selected passage.');
      if (state.exchanges.length >= MAX_EXCHANGES) fail('Release an exchange before creating another.');
      edits = [benefit, compensation]; assertEdits(state, edits, state.exchanges);
      next = perform(state, edits); next.exchanges = transformRecords(state.exchanges, edits);
      exchange = { id: nextId(state), label: text(operation.label, 'Exchange label', 240), benefit: recordLeg(benefit, edits), compensation: recordLeg(compensation, edits), history: [] };
      next.exchanges.push(exchange);
    } else if (operation.kind === 'reconnect') {
      const current = find(state, operation.id), compensation = editFrom(operation.compensation, state), restore = storedEdit(state, current.compensation, current.compensation.before);
      benefitDelta = -editDelta(state, { sectionId: current.benefit.sectionId, ...range(current.benefit), before: current.benefit.after, after: current.benefit.before });
      compensationDelta = editDelta(state, compensation);
      if (compensationDelta >= 0) fail('The new compensation must remove words from the selected passage.');
      edits = [restore, compensation];
      const remaining = state.exchanges.filter(item => item.id !== current.id);
      assertEdits(state, edits, remaining);
      for (const edit of edits) if (edit.sectionId === current.benefit.sectionId && intersects(edit, range(current.benefit))) fail('The approved benefit stays fixed. Choose a compensation outside it.');
      next = perform(state, edits); next.exchanges = transformRecords(remaining, edits);
      exchange = { ...clone(current), benefit: { ...current.benefit, start: shiftedStart(current.benefit.start, current.benefit.sectionId, edits) }, compensation: recordLeg(compensation, edits), history: [...current.history, clone(current.compensation)].slice(-MAX_HISTORY) };
      next.exchanges.push(exchange);
    } else if (operation.kind === 'revert') {
      const current = find(state, operation.id), remaining = state.exchanges.filter(item => item.id !== current.id);
      edits = [storedEdit(state, current.benefit, current.benefit.before), storedEdit(state, current.compensation, current.compensation.before)];
      assertEdits(state, edits, remaining); next = perform(state, edits); next.exchanges = transformRecords(remaining, edits); exchange = clone(current);
    } else fail('Unknown exchange operation.');
    next = D.validate(next);
    const beforeCount = count(state), afterCount = count(next);
    const changes = next.sections.filter(item => item.text !== section(state, item.id).text).map(item => ({ sectionId: item.id, sectionTitle: item.title, before: section(state, item.id).text, after: item.text }));
    return { kind: operation.kind, id: exchange.id, label: exchange.label, baseFingerprint: JSON.stringify(state), operation: clone(operation), changes, beforeCount, afterCount, budget: state.budget, overBudget: afterCount > state.budget, benefitDelta, compensationDelta, exchange, nextState: next };
  }
  function previewCreate(raw, options) { return build(raw, { ...options, kind: 'create' }); }
  function previewReconnect(raw, id, compensation) { return build(raw, { kind: 'reconnect', id, compensation }); }
  function previewRevert(raw, id) { return build(raw, { kind: 'revert', id }); }
  function apply(raw, proposal) {
    const state = clean(raw);
    if (!object(proposal) || JSON.stringify(state) !== proposal.baseFingerprint) fail('The document changed after this preview. Prepare a fresh exchange before applying it.');
    // Rebuild from scoped operations, never trust a caller-supplied document.
    const current = build(state, proposal.operation);
    if (current.overBudget) fail(`This exchange would leave ${current.afterCount} words, exceeding the ${current.budget}-word limit by ${current.afterCount - current.budget}. Choose a larger compensation.`);
    return current.nextState;
  }
  function release(raw, id) {
    const state = documentModel().validate(raw); find(state, id);
    state.exchanges = state.exchanges.filter(record => record.id !== id);
    return documentModel().validate(state);
  }
  const api = { validateRecords, rebaseRecords, selectAnchor, locate, previewCreate, previewReconnect, previewRevert, apply, release };
  root.WordShiftExchanges = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
