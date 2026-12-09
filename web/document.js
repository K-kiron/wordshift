(function (root) {
  'use strict';
  const review = root.WordShiftReview || (typeof module !== 'undefined' && module.exports ? require('./review.js') : null);
  const content = root.WordShiftContent || (typeof module !== 'undefined' && module.exports ? require('./content.js') : null);
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  const LIMITS = { sections: 12, characters: 300000, budget: 20000, shelf: 200, shelfCharacters: 300000 };

  function string(value, name, max) {
    if (typeof value !== 'string' || value.length > max) throw new TypeError(`${name} must be text of at most ${max} characters.`);
    return value;
  }
  function integer(value, name, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${name} must be an integer between ${min} and ${max}.`);
    return value;
  }
  function object(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid document object.');
  }
  function count(text) {
    string(text, 'Text', LIMITS.characters);
    let words = 0;
    for (const part of segmenter.segment(text)) if (part.isWordLike) words++;
    return words;
  }
  function targetStatus(target, actual) {
    const tolerance = target === 0 ? 0 : Math.max(2, Math.ceil(target * 0.05));
    return { target, actual, tolerance, met: target === 0 ? actual === 0 : actual > 0 && Math.abs(actual - target) <= tolerance, deviation: actual - target };
  }
  function create() {
    return { version: 1, title: 'Untitled document', instructions: '', budget: 500, mode: 'fixed', sections: [{ id: 'section-1', title: 'Draft', text: '', target: 500, locked: false, kept: false }], draft: null, shelf: [], units: [] };
  }
  function paperLayout(layout) {
    object(layout);
    const rows = Object.entries(layout);
    let length = 0;
    return Object.fromEntries(rows.map(([id, item]) => {
      object(item);
      if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/.test(id) || Object.hasOwn(Object.prototype, id) ||
          !['left','center'].includes(item.align)) throw new TypeError('Invalid paper layout.');
      const source = string(item.source, 'Paper text', LIMITS.characters);
      length += source.length;
      if (length > LIMITS.characters + LIMITS.sections * 120 || !Array.isArray(item.marks)) throw new RangeError('Invalid paper formatting.');
      let last = 0;
      const marks = item.marks.map(run => {
        const start = integer(run.start, 'Format start', last, source.length);
        const end = integer(run.end, 'Format end', start + 1, source.length);
        last = end;
        return {start,end,bold:run.bold === true,italic:run.italic === true};
      });
      return [id,{source,align:item.align,group:integer(item.group,'Paragraph',0,LIMITS.characters),
        section:string(item.section,'Section ID',40),marks}];
    }));
  }
  function validate(raw) {
    object(raw);
    if (raw.version !== 1) throw new TypeError('Unsupported document version.');
    if (raw.mode !== 'fixed' && raw.mode !== 'free') throw new TypeError('Mode must be fixed or free.');
    const state = { version: 1, title: string(raw.title, 'Title', 120), instructions: string(raw.instructions, 'Instructions', 4000), budget: integer(raw.budget, 'Total target', 0, LIMITS.budget), mode: raw.mode, sections: [], draft: null, shelf: [] };
    if (!Array.isArray(raw.sections) || !raw.sections.length || raw.sections.length > LIMITS.sections) throw new RangeError('A document needs 1–12 sections.');
    if (raw.paperLayout) state.paperLayout = paperLayout(raw.paperLayout);
    const ids = new Set();
    state.sections = raw.sections.map(section => {
      object(section);
      if (typeof section.id !== 'string' || !/^section-[1-9]\d{0,8}$/.test(section.id) || ids.has(section.id)) throw new TypeError('Invalid or duplicate section ID.');
      ids.add(section.id);
      if (typeof section.locked !== 'boolean' || typeof section.kept !== 'boolean') throw new TypeError('Section protection must be boolean.');
      // Old projects automatically kept reviewed sections. Only an explicit lock now blocks rewriting.
      return { id: section.id, title: string(section.title, 'Section title', 120), text: string(section.text, 'Section text', LIMITS.characters), target: integer(section.target, 'Section target', 0, LIMITS.budget), locked: section.locked, kept: false,
        ...(['problem','method','validation','impact','translation'].includes(section.fluidTheme) ? {fluidTheme:section.fluidTheme} : {}),
        ...(section.fluidHidden === true ? {fluidHidden:true} : {}) };
    });
    if (state.sections.reduce((sum, section) => sum + section.target, 0) !== state.budget) throw new RangeError('Section targets must sum to the document budget.');
    if (raw.draft !== null) {
      object(raw.draft);
      if (!Array.isArray(raw.draft.sections) || raw.draft.sections.length > state.sections.length) throw new TypeError('Invalid draft sections.');
      const seen = new Set();
      const proposed = raw.draft.sections.map(section => {
        object(section);
        if (!ids.has(section.id) || seen.has(section.id)) throw new TypeError('Unknown or duplicate draft section.');
        seen.add(section.id);
        return { id: section.id, text: string(section.text, 'Draft text', LIMITS.characters) };
      }).filter(section => section.text !== state.sections.find(item => item.id === section.id).text);
      if (proposed.length) state.draft = { sections: proposed };
    }
    const accepted = state.sections.reduce((sum, section) => sum + section.text.length, 0);
    const working = state.sections.reduce((sum, section) => sum + textFor(state, section).length, 0);
    if (accepted > LIMITS.characters || working > LIMITS.characters) throw new RangeError('Document text must be at most 300000 characters on each side.');
    if (raw.shelf !== undefined) {
      if (!Array.isArray(raw.shelf) || raw.shelf.length > LIMITS.shelf) throw new RangeError('The shelf can hold at most 200 items. Remove a shelf item before saving more.');
      const shelfIds = new Set();
      state.shelf = raw.shelf.map(item => {
        object(item);
        if (typeof item.id !== 'string' || !/^shelf-[1-9]\d{0,8}$/.test(item.id) || shelfIds.has(item.id)) throw new TypeError('Invalid or duplicate shelf ID.');
        shelfIds.add(item.id);
        if (typeof item.sectionId !== 'string' || !/^section-[1-9]\d{0,8}$/.test(item.sectionId)) throw new TypeError('Invalid shelf section ID.');
        return { id: item.id, sectionId: item.sectionId, sectionTitle: string(item.sectionTitle, 'Shelf section title', 120), text: string(item.text, 'Shelf text', LIMITS.shelfCharacters) };
      });
      if (state.shelf.reduce((sum, item) => sum + item.text.length, 0) > LIMITS.shelfCharacters) throw new RangeError('The shelf can hold at most 300000 characters. Remove a shelf item before saving more.');
    }
    state.units = content.validateUnits(raw.units, ids);
    return state;
  }
  function sectionFor(state, id) {
    const section = state.sections.find(item => item.id === id);
    if (!section) throw new RangeError('Unknown section.');
    return section;
  }
  function textFor(state, section) {
    const proposed = state.draft && state.draft.sections.find(item => item.id === section.id);
    return proposed ? proposed.text : section.text;
  }
  function workingText(raw, id) {
    const state = validate(raw);
    return textFor(state, sectionFor(state, id));
  }
  function counts(raw) {
    const state = validate(raw), result = { accepted: 0, working: 0, sections: {} };
    for (const section of state.sections) {
      const accepted = count(section.text), working = count(textFor(state, section));
      result.sections[section.id] = { accepted, working };
      result.accepted += accepted;
      result.working += working;
    }
    return result;
  }
  function pending(raw) {
    const state = validate(raw);
    return state.sections.flatMap(section => review.changes(section.text, textFor(state, section)).map(change => ({ sectionId: section.id, sectionTitle: section.title, ...change })));
  }
  function distribute(sections, total) {
    if (!sections.length) {
      if (total) throw new RangeError('Unlock another section to redistribute the budget.');
      return;
    }
    const previous = sections.reduce((sum, section) => sum + section.target, 0);
    const weights = sections.map(section => previous ? section.target : 1);
    const denominator = previous || sections.length;
    const shares = weights.map(weight => total * weight / denominator);
    sections.forEach((section, index) => { section.target = Math.floor(shares[index]); });
    let left = total - sections.reduce((sum, section) => sum + section.target, 0);
    const order = shares.map((share, index) => ({ index, fraction: share - Math.floor(share) })).sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    for (const item of order) if (left-- > 0) sections[item.index].target++;
  }
  // Soft sentence targets for preview and generation. A long description of a meaning
  // or overlapping phrases must never impose a hard minimum on a rewrite.
  function planWordBudgets(rows, target) {
    if (!rows.length) return [];
    target = Math.max(0, Math.round(target));
    const sizes = rows.map(row => count(row.text));
    let reserve = rows.map((row, i) => {
      const phrases = (row.phrases || []).map(p => count(p.text) * (p.count || 1));
      const meanings = (row.meaning || []).map(count);
      return Math.max(1, Math.min(sizes[i], Math.max(0, ...phrases, ...meanings)));
    });
    let reserved = reserve.reduce((a, b) => a + b, 0);
    if (reserved > target) {
      reserve = rows.map(() => target >= rows.length ? 1 : 0);
      reserved = reserve.reduce((a, b) => a + b, 0);
    }
    const shares = sizes.map((words, i) => ({ target: Math.max(0, words - reserve[i]) }));
    if (shares.every(s => !s.target))
      shares.forEach((s, i) => { s.target = rows[i].phrases?.some(p => p.edge === 'whole') ? 0 : 1; });
    distribute(shares, target - reserved);
    return shares.map((s, i) => s.target + reserve[i]);
  }
  function setBudget(raw, budget) {
    const state = validate(raw);
    integer(budget, 'Total target', 0, LIMITS.budget);
    const held = state.sections.filter(section => section.locked).reduce((sum, section) => sum + section.target, 0);
    if (budget < held) throw new RangeError('Budget is below locked section targets.');
    distribute(state.sections.filter(section => !section.locked), budget - held);
    state.budget = budget;
    return validate(state);
  }
  function allocate(raw, id, target) {
    const state = validate(raw), section = sectionFor(state, id);
    integer(target, 'Section target', 0, LIMITS.budget);
    if (section.locked) throw new RangeError('Unlock this section before changing its allocation.');
    if (state.mode === 'free') state.budget = integer(state.budget + target - section.target, 'Total target', 0, LIMITS.budget);
    else {
      const others = state.sections.filter(item => item.id !== id && !item.locked);
      const held = state.sections.filter(item => item.id !== id && item.locked).reduce((sum, item) => sum + item.target, 0);
      if (target + held > state.budget) throw new RangeError('Allocation exceeds the available budget.');
      distribute(others, state.budget - target - held);
    }
    section.target = target;
    return validate(state);
  }
  function transfer(raw, leftId, rightId, delta) {
    const state = validate(raw), left = sectionFor(state, leftId), right = sectionFor(state, rightId);
    integer(delta, 'Transfer', -LIMITS.budget, LIMITS.budget);
    if (left === right) throw new RangeError('Choose two different sections.');
    if (left.locked || right.locked) throw new RangeError('Unlock both sections before transferring budget.');
    integer(left.target - delta, 'Left target', 0, LIMITS.budget);
    integer(right.target + delta, 'Right target', 0, LIMITS.budget);
    left.target -= delta;
    right.target += delta;
    return validate(state);
  }
  function setMode(raw, mode) { return validate({ ...validate(raw), mode }); }
  function updateMeta(raw, patch) {
    const state = validate(raw);
    object(patch);
    for (const key of ['title', 'instructions']) if (Object.hasOwn(patch, key)) state[key] = patch[key];
    return validate(state);
  }
  function updateSection(raw, id, patch) {
    const state = validate(raw), section = sectionFor(state, id);
    object(patch);
    for (const key of ['title', 'locked']) if (Object.hasOwn(patch, key)) section[key] = patch[key];
    return validate(state);
  }
  function proposal(state, id, text) {
    const sections = state.draft ? state.draft.sections.filter(item => item.id !== id) : [];
    if (text !== sectionFor(state, id).text) sections.push({ id, text });
    state.draft = sections.length ? { sections } : null;
  }
  function uniqueStart(text, quote) {
    if (!quote) return -1;
    const start = text.indexOf(quote);
    return start >= 0 && start === text.lastIndexOf(quote) ? start : -1;
  }
  function bindRewrite(state, item, plan) {
    const { text } = item, spans = [];
    let position = 0;
    for (const wording of plan.keep) {
      const start = uniqueStart(text, wording);
      if (start < position) throw new RangeError('The rewrite changed, repeated or reordered locked wording.');
      position = start + wording.length;
      spans.push({ start, end: position });
    }
    if (plan.omit.some(wording => text.includes(wording))) throw new RangeError('The rewrite restored wording omitted from this section.');
    const supplied = item.anchors !== undefined, anchors = new Map();
    if (supplied) {
      if (!Array.isArray(item.anchors) || item.anchors.length !== plan.cards.length) throw new TypeError('The rewrite returned incomplete card evidence.');
      for (const entry of item.anchors) {
        object(entry);
        if (anchors.has(entry.id) || typeof entry.text !== 'string' || entry.text.length > 12000 ||
            (entry.text && !entry.text.trim())) throw new TypeError('The rewrite returned invalid card evidence.');
        anchors.set(entry.id, entry.text);
      }
    }
    for (const card of plan.cards) {
      const quote = supplied ? anchors.get(card.id) : card.wording;
      if (quote === undefined || (!quote && (!supplied || card.priority === 'required' || card.keepPhrase)) ||
          (!supplied && card.priority === 'required' && quote !== card.source)) {
        throw new RangeError('The rewrite is missing evidence for a packed content card.');
      }
      if (quote) {
        const start = uniqueStart(text, quote), end = start + quote.length;
        if (start < 0 || spans.some(span => start < span.end && span.start < end)) throw new RangeError('The rewrite did not identify a unique passage for a packed content card.');
        if (card.keepPhrase && !quote.includes(card.keepPhrase)) throw new RangeError('The rewrite changed a protected phrase.');
        spans.push({ start, end });
      }
      const unit = state.units.find(candidate => candidate.id === card.id);
      if (!content.protectedWordsMatch(unit, quote || '')) throw new RangeError('The rewrite changed a protected passage.');
      if (quote && unit.fluid?.protection?.facts?.length && supplied) {
        unit.fluid.extraFacts = {...unit.fluid.extraFacts,[quote]:[...unit.fluid.protection.facts]};
      }
      // Keep the accepted binding through successive generations until the writer reviews them.
      if (!Object.hasOwn(unit, 'beforeAnchor')) unit.beforeAnchor = unit.anchor ?? card.source;
      unit.anchor = quote;
      if (text === sectionFor(state, item.id).text) finishBinding(unit, quote);
    }
  }
  function finishBinding(unit, quote) {
    if (quote === unit.variants[unit.level]) delete unit.anchor;
    else unit.anchor = quote;
    delete unit.beforeAnchor;
    delete unit.beforeLevel;
  }
  function reviewBindings(state, section, working, action) {
    for (const unit of state.units) {
      if (unit.sectionId !== section.id || !Object.hasOwn(unit, 'beforeAnchor')) continue;
      const proposed = unit.anchor ?? unit.variants[unit.level], accepted = unit.beforeAnchor;
      if (action === 'accept') finishBinding(unit, proposed);
      else if (action === 'reject') {
        // A rejected manual resize restores the previous level's passage; let the writer reconnect it.
        if (!accepted || unit.beforeLevel === undefined || unit.beforeLevel === unit.level) finishBinding(unit, accepted);
      } else {
        // Individual review decisions can leave either known passage in the working or accepted text.
        // If a writer creates a third wording, it needs new evidence before it can be highlighted.
        const onSide = (text, preferred, other) => uniqueStart(text, preferred) >= 0 ? preferred :
          uniqueStart(text, other) >= 0 ? other : preferred;
        unit.anchor = onSide(working, proposed, accepted);
        unit.beforeAnchor = onSide(section.text, accepted, proposed);
        if (unit.locked && (uniqueStart(working, unit.anchor) < 0 || uniqueStart(section.text, unit.beforeAnchor) < 0)) {
          throw new RangeError('This individual change splits locked wording. Use Accept all or Reject all, or unlock the card to review it in parts.');
        }
        if (working === section.text) finishBinding(unit, unit.anchor);
      }
    }
  }
  function stage(raw, proposedSections) {
    const state = validate(raw), editable = state.sections.filter(section => !section.locked);
    if (!Array.isArray(proposedSections) || proposedSections.length !== editable.length) throw new TypeError('Rewrite must contain every unlocked section exactly once.');
    const ids = new Set(editable.map(section => section.id));
    const constraints = api.contentConstraints(state);
    for (const item of proposedSections) {
      object(item);
      if (!ids.delete(item.id)) throw new TypeError('Rewrite contains a duplicate, unknown, or protected section.');
      const text = string(item.text, 'Rewrite text', LIMITS.characters);
      bindRewrite(state, item, constraints[item.id]);
      proposal(state, item.id, text);
    }
    return validate(state);
  }
  function decide(raw, id, index, decision) {
    const state = validate(raw), section = sectionFor(state, id);
    const fragment = review.changes(section.text, textFor(state, section)).find(item => item.index === index);
    const result = review.decide(section.text, textFor(state, section), index, decision);
    if ((fragment.type === 'delete' && decision === 'accept') || (fragment.type === 'insert' && decision === 'reject')) shelve(state, section, fragment.text);
    section.text = result.before;
    reviewBindings(state, section, result.after);
    proposal(state, id, result.after);
    return validate(state);
  }
  function acceptAll(raw) {
    const state = validate(raw);
    for (const section of state.sections) {
      for (const fragment of review.changes(section.text, textFor(state, section))) if (fragment.type === 'delete') shelve(state, section, fragment.text);
      section.text = textFor(state, section);
      reviewBindings(state, section, section.text, 'accept');
    }
    for (const unit of state.units.filter(unit => !unit.sectionId)) {
      delete unit.beforeAnchor;
      delete unit.beforeLevel;
    }
    state.draft = null;
    // An approved removal no longer needs its empty review placeholder.
    for (const section of [...state.sections]) {
      if(section.fluidHidden && !section.text && state.sections.length>1 && !state.units.some(u=>u.sectionId===section.id)) {
        state.sections=state.sections.filter(s=>s!==section);
        for(const unit of state.units)unit.omissions=unit.omissions.filter(o=>o.sectionId!==section.id);
      }
    }
    return validate(state);
  }
  function rejectAll(raw) {
    const state = validate(raw);
    for (const proposal of state.draft?.sections || []) {
      const section = sectionFor(state, proposal.id);
      reviewBindings(state, section, section.text, 'reject');
      for (const fragment of review.changes(section.text, proposal.text)) if (fragment.type === 'insert') shelve(state, section, fragment.text);
    }
    state.draft = null;
    return validate(state);
  }
  function shelve(state, section, text) {
    if (!text.trim() || state.shelf.some(item => item.sectionId === section.id && item.text === text)) return;
    let number = 1;
    while (state.shelf.some(item => item.id === `shelf-${number}`)) number++;
    state.shelf.push({ id: `shelf-${number}`, sectionId: section.id, sectionTitle: section.title, text });
  }
  function restore(raw, shelfId, sectionId) {
    const state = validate(raw), item = state.shelf.find(item => item.id === shelfId);
    if (!item) throw new RangeError('This shelf item is no longer available.');
    const section = sectionFor(state, sectionId || item.sectionId);
    if (section.locked) throw new RangeError('Unlock the destination section before restoring content.');
    const current = textFor(state, section);
    proposal(state, section.id, current + (current && !/\n\n$/.test(current) ? '\n\n' : '') + item.text);
    state.shelf = state.shelf.filter(entry => entry.id !== shelfId);
    return validate(state);
  }
  function removeShelf(raw, shelfId) {
    const state = validate(raw);
    if (!state.shelf.some(item => item.id === shelfId)) throw new RangeError('This shelf item is no longer available.');
    state.shelf = state.shelf.filter(item => item.id !== shelfId);
    return state;
  }
  function setText(raw, id, text) {
    const state = validate(raw), section = sectionFor(state, id);
    section.text = string(text, 'Section text', LIMITS.characters);
    reviewBindings(state, section, text);
    proposal(state, id, text);
    return validate(state);
  }
  function nextSectionNumber(state) {
    // A shelf item's source may outlive its section. Reserve that ID while the item refers to it.
    const used=new Set();
    const reserve=id=>{
      const match=/^(?:section|sec)-([1-9]\d{0,8})$/.exec(id);
      if(match)used.add(Number(match[1]));
    };
    for(const section of state.sections) reserve(section.id);
    for(const item of state.shelf) reserve(item.sectionId);
    for(const unit of state.units) reserve(unit.fluid?.shelfOrigin?.sectionId ?? unit.fluid?.squeezedFrom?.sectionId);
    let number=Math.max(0,...used)+1;
    if(number>999999999){number=1;while(used.has(number))number++;}
    return number;
  }
  function addSection(raw, title = 'New section') {
    const state = validate(raw);
    if (state.sections.length >= LIMITS.sections) throw new RangeError('A document can have at most 12 sections.');
    const number = nextSectionNumber(state);
    state.sections.push({ id: `section-${number}`, title, text: '', target: 0, locked: false, kept: false });
    const added = state.sections.at(-1);
    if (state.mode === 'free') {
      const room = LIMITS.budget - state.budget;
      if (!room) throw new RangeError('Reduce the total target before adding a section, or use Redistribute.');
      added.target = Math.min(room, Math.max(1, Math.round(state.budget / state.sections.length)));
      state.budget += added.target;
    } else {
      const editable = state.sections.filter(section => !section.locked);
      const available = editable.reduce((sum, section) => sum + section.target, 0);
      if (!available) throw new RangeError('Unlock an existing section or use Free growth to give the new section a target.');
      added.target = Math.max(1, Math.floor(available / editable.length));
      distribute(editable.filter(section => section !== added), available - added.target);
    }
    return validate(state);
  }
  function removeSection(raw, id) {
    const state = validate(raw), section = sectionFor(state, id);
    if (state.sections.length === 1) throw new RangeError('The last section cannot be removed.');
    if (section.locked) throw new RangeError('Unlock this section before removing it.');
    if (state.units.some(unit => unit.sectionId === id && unit.locked)) throw new RangeError('Unlock the content units in this section before removing it.');
    if (state.units.some(unit => unit.sectionId === id && unit.priority === 'required')) throw new RangeError('Move required content to another section before removing this one.');
    for (const unit of state.units) {
      if (unit.sectionId === id) {
        content.recordPlacement(unit,section,null);
        unit.sectionId = null;
        delete unit.beforeAnchor;
        delete unit.beforeLevel;
        if (!unit.anchor) delete unit.anchor;
      }
      unit.omissions = unit.omissions.filter(entry => entry.sectionId !== id);
    }
    state.sections = state.sections.filter(item => item.id !== id);
    const others = state.sections.filter(item => !item.locked);
    distribute(others, others.reduce((sum, item) => sum + item.target, 0) + section.target);
    if (state.draft) state.draft.sections = state.draft.sections.filter(item => item.id !== id);
    return validate(state);
  }
  function importText(text) {
    string(text, 'Imported text', LIMITS.characters);
    const state = create(), sections = [];
    let title = 'Draft', start = 0, heading = false;
    for (const match of text.matchAll(/^#{1,6}[\t ]+([^\r\n]*)\r?$/gm)) {
      if (match.index > start || heading) sections.push({ title, text: text.slice(start, match.index) });
      heading = true;
      title = match[1].replace(/[\t ]+#+[\t ]*$/, '').trimEnd();
      start = match.index + match[0].length;
      if (text[start] === '\n') start++;
    }
    sections.push({ title, text: text.slice(start) });
    state.sections = sections.map((section, index) => ({ id: `section-${index + 1}`, title: section.title, text: section.text, target: count(section.text), locked: false, kept: false }));
    state.budget = Math.min(LIMITS.budget, state.sections.reduce((sum, section) => sum + section.target, 0));
    distribute(state.sections, state.budget);
    return validate(state);
  }
  function serialize(raw) { return JSON.stringify(validate(raw), null, 2); }

  const api = { create, validate, count, targetStatus, planWordBudgets, counts, workingText, pending, setBudget, allocate, transfer, setMode, updateMeta, updateSection, stage, decide, acceptAll, rejectAll, setText, importText, addSection, nextSectionNumber, removeSection, serialize, restore, removeShelf };
  Object.assign(api, content.buildApi({ validate, textFor, sectionFor, proposal, count }));
  root.WordShiftDocument = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
