(function (root) {
  'use strict';
  const review = root.WordShiftReview || (typeof module !== 'undefined' && module.exports ? require('./review.js') : null);
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  const LIMITS = { sections: 12, characters: 100000, budget: 20000 };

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
  function create() {
    return { version: 1, title: 'Untitled document', instructions: '', budget: 500, mode: 'fixed', sections: [{ id: 'section-1', title: 'Draft', text: '', target: 500, locked: false, kept: false }], draft: null };
  }
  function validate(raw) {
    object(raw);
    if (raw.version !== 1) throw new TypeError('Unsupported document version.');
    if (raw.mode !== 'fixed' && raw.mode !== 'free') throw new TypeError('Mode must be fixed or free.');
    const state = { version: 1, title: string(raw.title, 'Title', 120), instructions: string(raw.instructions, 'Instructions', 4000), budget: integer(raw.budget, 'Budget', 50, LIMITS.budget), mode: raw.mode, sections: [], draft: null };
    if (!Array.isArray(raw.sections) || !raw.sections.length || raw.sections.length > LIMITS.sections) throw new RangeError('A document needs 1–12 sections.');
    const ids = new Set();
    state.sections = raw.sections.map(section => {
      object(section);
      if (typeof section.id !== 'string' || !/^section-[1-9]\d{0,8}$/.test(section.id) || ids.has(section.id)) throw new TypeError('Invalid or duplicate section ID.');
      ids.add(section.id);
      if (typeof section.locked !== 'boolean' || typeof section.kept !== 'boolean') throw new TypeError('Section protection must be boolean.');
      return { id: section.id, title: string(section.title, 'Section title', 120), text: string(section.text, 'Section text', LIMITS.characters), target: integer(section.target, 'Section target', 0, LIMITS.budget), locked: section.locked, kept: section.kept };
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
    if (accepted > LIMITS.characters || working > LIMITS.characters) throw new RangeError('Document text must be at most 100000 characters on each side.');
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
  function setBudget(raw, budget) {
    const state = validate(raw);
    integer(budget, 'Budget', 50, LIMITS.budget);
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
    if (state.mode === 'free') state.budget = integer(state.budget + target - section.target, 'Budget', 50, LIMITS.budget);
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
    for (const key of ['title', 'locked', 'kept']) if (Object.hasOwn(patch, key)) section[key] = patch[key];
    return validate(state);
  }
  function proposal(state, id, text) {
    const sections = state.draft ? state.draft.sections.filter(item => item.id !== id) : [];
    if (text !== sectionFor(state, id).text) sections.push({ id, text });
    state.draft = sections.length ? { sections } : null;
  }
  function stage(raw, proposedSections) {
    const state = validate(raw), editable = state.sections.filter(section => !section.locked && !section.kept);
    if (!Array.isArray(proposedSections) || proposedSections.length !== editable.length) throw new TypeError('Rewrite must contain every unlocked, unkept section exactly once.');
    const ids = new Set(editable.map(section => section.id));
    for (const item of proposedSections) {
      object(item);
      if (!ids.delete(item.id)) throw new TypeError('Rewrite contains a duplicate, unknown, or protected section.');
      proposal(state, item.id, string(item.text, 'Rewrite text', LIMITS.characters));
    }
    return validate(state);
  }
  function decide(raw, id, index, decision) {
    const state = validate(raw), section = sectionFor(state, id);
    const result = review.decide(section.text, textFor(state, section), index, decision);
    section.text = result.before;
    section.kept = true;
    proposal(state, id, result.after);
    return validate(state);
  }
  function acceptAll(raw) {
    const state = validate(raw);
    if (counts(state).working > state.budget) throw new RangeError('The working draft exceeds the word budget.');
    for (const section of state.sections) {
      if (section.text !== textFor(state, section)) section.kept = true;
      section.text = textFor(state, section);
    }
    state.draft = null;
    return validate(state);
  }
  function rejectAll(raw) {
    const state = validate(raw);
    for (const proposal of state.draft?.sections || []) sectionFor(state, proposal.id).kept = true;
    state.draft = null;
    return state;
  }
  function setText(raw, id, text) {
    const state = validate(raw), section = sectionFor(state, id);
    section.text = string(text, 'Section text', LIMITS.characters);
    proposal(state, id, text);
    return validate(state);
  }
  function addSection(raw, title = 'New section') {
    const state = validate(raw);
    if (state.sections.length >= LIMITS.sections) throw new RangeError('A document can have at most 12 sections.');
    let number = 1;
    while (state.sections.some(section => section.id === `section-${number}`)) number++;
    state.sections.push({ id: `section-${number}`, title, text: '', target: 0, locked: false, kept: false });
    return validate(state);
  }
  function removeSection(raw, id) {
    const state = validate(raw), section = sectionFor(state, id);
    if (state.sections.length === 1) throw new RangeError('The last section cannot be removed.');
    if (section.locked) throw new RangeError('Unlock this section before removing it.');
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
    state.sections = sections.map((section, index) => ({ id: `section-${index + 1}`, title: section.title, text: section.text, target: 0, locked: false, kept: false }));
    distribute(state.sections, state.budget);
    return validate(state);
  }
  function serialize(raw) { return JSON.stringify(validate(raw), null, 2); }

  const api = { create, validate, count, counts, workingText, pending, setBudget, allocate, transfer, setMode, updateMeta, updateSection, stage, decide, acceptAll, rejectAll, setText, importText, addSection, removeSection, serialize };
  root.WordShiftDocument = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
