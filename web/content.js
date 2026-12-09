(function (root) {
  'use strict';

  const emptyLevels = () => ['', '', '', ''];
  const priorities = ['required', 'flexible', 'optional'];
  const maxCards = 200, maxWording = 12000, maxTotal = 300000;

  function levels(values, max) {
    if (!Array.isArray(values) || values.length !== 4 ||
        !Array.from(values).every(value => typeof value === 'string' && value.length <= max)) {
      throw new TypeError(`Provide four detail levels of up to ${max} characters each.`);
    }
    return [...values];
  }

  // Extended card metadata travels with project JSON, including through Review Desk decisions.
  function fluidFields(raw) {
    const fail = () => { throw new TypeError('Invalid manuscript card metadata.'); };
    const text = (v, n = maxWording) => typeof v === 'string' && v.length <= n ? v : fail();
    const validId = v => typeof v === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/.test(v) && !Object.hasOwn(Object.prototype, v);
    const id = v => validId(v) ? v : fail();
    const list = (values, read) => Array.isArray(values) && values.length <= 256 ? Array.from(values, read) : fail();
    const map = (values, read) => {
      if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length > 256) fail();
      return Object.fromEntries(Object.entries(values).map(([key, value]) => [text(key), read(value)]));
    };
    const natural = n => Number.isSafeInteger(n) && n >= 0 && n <= 300000 ? n : fail();
    if (!raw || typeof raw !== 'object') fail();
    const out = {id:id(raw.id), sourceText:text(raw.sourceText)};
    if (raw.shelfText !== undefined) out.shelfText = text(raw.shelfText);
    if (raw.tiers) out.tiers = list(raw.tiers, t => text(t));
    if (raw.extraWordings) out.extraWordings = list(raw.extraWordings, t => text(t));
    if (raw.extraFacts) out.extraFacts = map(raw.extraFacts, facts => list(facts, id));
    if (raw.authorFacts) out.authorFacts = list(raw.authorFacts, f => ({id:id(f.id), label:text(f.label, 2500),
      tiers:list(f.tiers, natural), ...(f.authoredText ? {authoredText:text(f.authoredText)} : {})}));
    if (raw.protection) {
      const p = raw.protection;
      out.protection = {facts:list(p.facts || [], id), phrases:list(p.phrases || [], t => text(t)), exact:text(p.exact || ''),
        reference:text(p.reference || ''), referenceFacts:list(p.referenceFacts || [], id)};
      if (p.phraseCounts) out.protection.phraseCounts = map(p.phraseCounts, natural);
      if (p.phraseEdges) out.protection.phraseEdges = map(p.phraseEdges, e => ['start','end','whole'].includes(e) ? e : fail());
    }
    if (raw.squeezedFrom) out.squeezedFrom = {sectionId:id(raw.squeezedFrom.sectionId),
      index:natural(raw.squeezedFrom.index), restoreAt:natural(raw.squeezedFrom.restoreAt),
      ...(raw.squeezedFrom.text !== undefined ? {text:text(raw.squeezedFrom.text)} : {})};
    if (raw.shelfOrigin !== undefined) {
      const origin=raw.shelfOrigin;
      if (!origin || !['manual','squeeze','displaced'].includes(origin.kind)) fail();
      out.shelfOrigin={kind:origin.kind,sectionId:id(origin.sectionId),title:text(origin.title,120)};
    }
    if (raw.position !== undefined) out.position = natural(raw.position);
    if (raw.priority !== undefined) out.priority = natural(raw.priority);
    if (raw.originSectionKey) out.originSectionKey = id(raw.originSectionKey);
    if (raw.lastSectionKey) out.lastSectionKey = id(raw.lastSectionKey);
    return out;
  }

  function protectedWordsMatch(unit, wording) {
    const p = unit.fluid?.protection;
    return (p?.phrases || []).every(phrase => {
      const edge = p.phraseEdges?.[phrase];
      return wording.split(phrase).length-1 >= (p.phraseCounts?.[phrase] || 1) &&
        (edge !== 'whole' || wording === phrase) && (edge !== 'start' || wording.startsWith(phrase)) &&
        (edge !== 'end' || wording.endsWith(phrase));
    });
  }
  function knownMeaning(unit, wording) {
    const meta = unit.fluid, p = meta?.protection;
    if (!p?.facts?.length) return true;
    const confirmed = new Set([...(Object.hasOwn(meta.extraFacts || {},wording) ? meta.extraFacts[wording] : []),...(wording===p.reference ? p.referenceFacts : [])]);
    for (const f of meta.authorFacts || []) {
      if (f.authoredText===wording || (!f.authoredText && f.tiers.some(t => meta.tiers?.[t]===wording))) confirmed.add(f.id);
    }
    return p.facts.every(id => confirmed.has(id));
  }

  function validateUnits(raw, sectionIds) {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > maxCards) throw new RangeError('The canvas can hold up to 200 content units.');
    const ids = new Set();
    let fluidTotal = 0;
    const fluidIds = new Set();
    let total = 0, anchorTotal = 0, beforeTotal = 0;
    return Array.from(raw, unit => {
      if (!unit || typeof unit.id !== 'string' || !/^unit-[1-9]\d{0,8}$/.test(unit.id) || ids.has(unit.id)) {
        throw new TypeError('Invalid or duplicate content unit ID.');
      }
      ids.add(unit.id);
      if (unit.sectionId !== null && !sectionIds.has(unit.sectionId)) throw new RangeError('Unknown content unit section.');
      if (!priorities.includes(unit.priority)) throw new TypeError('Unknown content priority.');
      const variants = levels(unit.variants, maxWording);
      if (!variants[3].trim()) throw new RangeError('Keep a Full wording for this content unit.');
      const locked = unit.locked === undefined ? false : unit.locked;
      if (typeof locked !== 'boolean') throw new TypeError('Content unit lock must be boolean.');
      if (!Number.isInteger(unit.level) || !variants[unit.level]?.trim()) throw new RangeError('Choose an available detail level.');
      const keepPhrase = unit.keepPhrase === undefined ? '' : unit.keepPhrase;
      if (typeof keepPhrase !== 'string' || keepPhrase.length > maxWording ||
          (keepPhrase && (!keepPhrase.trim() || !variants[unit.level].includes(keepPhrase) || !variants[3].includes(keepPhrase)))) {
        throw new RangeError('The protected phrase must occur verbatim in the selected wording and the Full version.');
      }
      const coverageNotes = levels(unit.coverageNotes === undefined ? emptyLevels() : unit.coverageNotes, 1000);
      const omitted = unit.omissions === undefined ? [] : unit.omissions;
      if (!Array.isArray(omitted) || omitted.length > sectionIds.size) throw new TypeError('Invalid omitted wording.');
      const seen = new Set();
      const omissions = Array.from(omitted, entry => {
        if (!entry || !sectionIds.has(entry.sectionId) || entry.sectionId === unit.sectionId || seen.has(entry.sectionId) ||
            typeof entry.text !== 'string' || !entry.text.trim() || entry.text.length > maxWording) {
          throw new TypeError('Invalid omitted wording.');
        }
        seen.add(entry.sectionId);
        return { sectionId: entry.sectionId, text: entry.text };
      });
      for (const text of [keepPhrase, ...variants, ...coverageNotes, ...omissions.map(entry => entry.text)]) total += text.length;
      if (total > maxTotal) throw new RangeError('All content units together can hold up to 300000 characters.');
      const result = { id: unit.id, sectionId: unit.sectionId, priority: unit.priority, locked, keepPhrase, level: unit.level, variants, coverageNotes, omissions };
      if (unit.fluid !== undefined) {
        result.fluid = fluidFields(unit.fluid);
        fluidTotal += JSON.stringify(result.fluid).length;
        if (fluidTotal > 2400000) throw new RangeError('Manuscript history exceeds the project size limit.');
      }
      const manuscriptId = result.fluid?.id ?? result.id;
      if (fluidIds.has(manuscriptId)) throw new RangeError('Manuscript card IDs must be unique.');
      fluidIds.add(manuscriptId);
      if (unit.solid !== undefined && typeof unit.solid !== 'boolean') throw new TypeError('The solid core setting must be boolean.');
      if (unit.solid) result.solid = true;
      if (unit.label !== undefined) {
        if (typeof unit.label !== 'string' || unit.label.length > 120) throw new TypeError('Use a card label of up to 120 characters.');
        result.label = unit.label;
      }
      for (const key of ['anchor', 'beforeAnchor']) {
        if (!Object.hasOwn(unit, key)) continue;
        const quote = unit[key];
        if (typeof quote !== 'string' || quote.length > maxWording || (quote && !quote.trim())) throw new TypeError('Invalid content card evidence.');
        result[key] = quote;
      }
      if (Object.hasOwn(unit, 'beforeLevel')) {
        if (!Object.hasOwn(result, 'beforeAnchor') || !Number.isInteger(unit.beforeLevel) ||
            !variants[unit.beforeLevel]?.trim()) throw new TypeError('Invalid previous card detail level.');
        result.beforeLevel = unit.beforeLevel;
      }
      anchorTotal += result.anchor?.length || 0;
      beforeTotal += result.beforeAnchor?.length || 0;
      if (anchorTotal > maxTotal || beforeTotal > maxTotal) throw new RangeError('Content card evidence exceeds the document size limit.');
      return result;
    });
  }

  function unitFor(state, id) {
    const unit = state.units.find(item => item.id === id);
    if (!unit) throw new RangeError('This content unit is no longer available.');
    return unit;
  }

  function recordPlacement(unit, formerSection, destination, kind='manual') {
    if (!destination && formerSection) {
      unit.fluid ??= {id:unit.id,sourceText:unit.variants[3]};
      unit.fluid.shelfOrigin={kind,sectionId:formerSection.id.replace(/^section-/,'sec-'),title:formerSection.title};
    } else if (unit.fluid) delete unit.fluid.shelfOrigin;
    if (unit.fluid) {
      delete unit.fluid.squeezedFrom;
      delete unit.fluid.shelfText;
    }
  }

  function requireUnlocked(unit) {
    if (unit.locked) throw new RangeError('Unlock this content unit before changing its wording or placement.');
  }

  function match(text, wording, sectionId, level) {
    const start = text.indexOf(wording);
    if (start < 0) return null;
    return { sectionId, start, end: start + wording.length, text: wording, level,
      status: text.indexOf(wording, start + 1) < 0 ? 'present' : 'ambiguous' };
  }

  function overlaps(a, b) {
    return a.sectionId === b.sectionId && a.start < b.end && b.start < a.end;
  }

  function touchesRepeatedPassage(located, repeated, text) {
    if (repeated.status !== 'ambiguous' || repeated.start < 0 || located.sectionId !== repeated.sectionId) return false;
    const firstPossible = Math.max(0, located.start - repeated.text.length + 1);
    const at = text.indexOf(repeated.text, firstPossible);
    return at >= 0 && at < located.end;
  }

  function coverage(unit, texts) {
    const text = unit.anchor ?? unit.variants[unit.level];
    const fallback = { sectionId: unit.sectionId, start: -1, end: -1, text, level: unit.level };
    const restored = unit.omissions.filter(entry => texts.get(entry.sectionId).includes(entry.text));
    if (unit.sectionId && text === '' && !restored.length) return { ...fallback, status: 'omitted' };
    const expected = unit.sectionId && text && match(texts.get(unit.sectionId), text, unit.sectionId, unit.level);
    if (expected) {
      if (restored.length || expected.status === 'ambiguous') return { ...expected, status: 'ambiguous' };
      if (Object.hasOwn(unit, 'anchor')) return expected;
      // A rejected contraction may leave the compact wording as a prefix of the restored passage.
      // Bind to the most detailed known form occupying this exact occurrence.
      let actual = expected;
      for (let level = unit.level + 1; level < unit.variants.length; level++) {
        const known = [unit.variants[level]];
        if (unit.beforeLevel === level) known.push(unit.beforeAnchor);
        for (const richer of known) {
          if (richer.length <= actual.text.length || !richer.includes(text)) continue;
          const candidate = match(texts.get(unit.sectionId), richer, unit.sectionId, level);
          if (candidate && candidate.start <= expected.start && expected.end <= candidate.end) actual = candidate;
        }
      }
      return actual === expected ? expected : { ...actual, status: 'displaced' };
    }
    if (unit.sectionId === null && !restored.length) return { ...fallback, status: 'inventory' };

    // After an explicit review or manual edit, locate a known wording before offering to rebind.
    // A shorter variant can be an excerpt of a longer one. At one location prefer the longest match.
    const matches = [];
    const wordings = unit.variants.map((wording, level) => ({ wording, level })).filter(v => v.wording.trim());
    if (unit.anchor && !wordings.some(v => v.wording === unit.anchor)) wordings.push({ wording: unit.anchor, level: unit.level });
    if (unit.beforeAnchor && !wordings.some(v => v.wording === unit.beforeAnchor)) wordings.push({ wording: unit.beforeAnchor, level: unit.beforeLevel ?? unit.level });
    wordings.sort((a, b) => b.wording.length - a.wording.length);
    for (const [sectionId, sectionText] of texts) {
      for (const { wording, level } of wordings) {
        const found = match(sectionText, wording, sectionId, level);
        if (!found) continue;
        if (found.status === 'ambiguous') return { ...fallback, status: 'ambiguous' };
        if (!matches.some(other => other.sectionId === sectionId && other.start <= found.start && found.end <= other.end)) matches.push(found);
      }
    }
    if (matches.length === 1) return { ...matches[0], status: 'displaced' };
    return { ...fallback, status: matches.length || restored.length ? 'ambiguous' : 'missing' };
  }

  function coverageMap(units, texts) {
    const result = Object.fromEntries(units.map(unit => [unit.id, coverage(unit, texts)]));
    const located = Object.values(result).filter(item => item.start >= 0);
    for (let index = 0; index < located.length; index++) {
      const a = located[index];
      for (let j = index + 1; j < located.length; j++) {
        const b = located[j];
        if (a.sectionId === b.sectionId &&
            (overlaps(a, b) || touchesRepeatedPassage(a, b, texts.get(a.sectionId)) || touchesRepeatedPassage(b, a, texts.get(a.sectionId)))) {
          a.status = b.status = 'ambiguous';
        }
      }
    }
    return result;
  }

  function cut(text, start, end) {
    const left = text.slice(0, start), right = text.slice(end);
    if (!left.trim()) return right.trimStart();
    if (!right.trim()) return left.trimEnd();
    // Coalesce the separators at a removed card, retaining the larger paragraph break.
    const gapLeft = left.match(/\s*$/u)[0], gapRight = right.match(/^\s*/u)[0];
    const gap = gapLeft.includes('\n') || gapLeft.length >= gapRight.length ? gapLeft : gapRight;
    return left.trimEnd() + gap + right.trimStart();
  }

  function insert(text, wording, start) {
    if (!text) return wording;
    if (start === text.length) return text + (/\s$/u.test(text) ? '' : '\n\n') + wording;
    return text.slice(0, start) + wording + (/\s$/u.test(wording) ? '' : ' ') + text.slice(start);
  }

  function buildApi({ validate, textFor, sectionFor, proposal, count }) {
    const working = state => new Map(state.sections.map(section => [section.id, textFor(state, section)]));
    const measured = texts => Array.from(texts.values()).reduce((total, text) => total + count(text), 0);

    function unitCoverages(raw) {
      const state = validate(raw);
      return coverageMap(state.units, working(state));
    }
    function unitCoverage(raw, id) {
      const result = unitCoverages(raw)[id];
      if (!Object.hasOwn(result || {}, 'status')) throw new RangeError('This content unit is no longer available.');
      return result;
    }
    function addUnit(raw, { sectionId, text, priority = 'flexible' }) {
      const state = validate(raw);
      if (typeof text !== 'string' || !text.trim() || text.length > maxWording) {
        throw new RangeError('Select or enter 1–12000 characters of content.');
      }
      let number = 1;
      while (state.units.some(unit => unit.id === `unit-${number}`)) number++;
      const unit = { id: `unit-${number}`, sectionId, level: 3, priority, variants: ['', '', '', text] };
      if (sectionId !== null) {
        const section = sectionFor(state, sectionId);
        const found = match(textFor(state, section), text, sectionId, 3);
        if (!found || found.status !== 'present') throw new RangeError('Select a unique passage from the current working text.');
        const located = Object.entries(coverageMap(state.units, working(state)));
        if (located.some(([, other]) => overlaps(found, other) || touchesRepeatedPassage(found, other, textFor(state, section)))) {
          throw new RangeError('This passage overlaps an existing content unit.');
        }
        // Place the new card next to its neighbors even if the writer captured passages out of order.
        const next = located.filter(([, other]) => other.sectionId === sectionId && other.start > found.start)
          .sort((a, b) => a[1].start - b[1].start)[0];
        const index = next ? state.units.findIndex(item => item.id === next[0]) : state.units.length;
        state.units.splice(index, 0, unit);
      } else state.units.push(unit);
      return validate(state);
    }
    function removeUnit(raw, id) {
      const state = validate(raw), unit = unitFor(state, id);
      requireUnlocked(unit);
      state.units.splice(state.units.indexOf(unit), 1);
      return state;
    }
    function updateUnit(raw, id, patch) {
      const state = validate(raw), unit = unitFor(state, id);
      if (Object.hasOwn(patch, 'variants') || Object.hasOwn(patch, 'keepPhrase')) requireUnlocked(unit);
      const protecting = patch.locked === true && !unit.locked || patch.keepPhrase && patch.keepPhrase !== unit.keepPhrase ||
        patch.priority === 'required' && unit.priority !== 'required';
      if (unit.sectionId && protecting) {
        const found = coverageMap(state.units, working(state))[id];
        if (found.status !== 'present') throw new RangeError('Restore or reconnect the current passage before protecting it.');
        if (patch.keepPhrase && !found.text.includes(patch.keepPhrase)) throw new RangeError('The protected phrase must occur in the current passage, selected wording and the Full version.');
        if (patch.locked === true) {
          const accepted = sectionFor(state, unit.sectionId).text;
          const previous = unit.beforeAnchor ?? found.text;
          const phrase = patch.keepPhrase ?? unit.keepPhrase;
          if (!previous || !previous.includes(phrase) || unit.beforeLevel !== undefined ||
              match(accepted, previous, unit.sectionId, unit.level)?.status !== 'present') {
            throw new RangeError('Accept the pending placement or detail change before locking this passage.');
          }
        }
      }
      if (patch.variants && unit.sectionId && patch.variants[unit.level] !== unit.variants[unit.level]) {
        throw new RangeError('Keep the packed wording at this level. Save another level and preview the resize.');
      }
      for (const key of ['priority', 'variants', 'coverageNotes', 'keepPhrase', 'locked', 'solid']) if (Object.hasOwn(patch, key)) unit[key] = patch[key];
      return validate(state);
    }

    function reconcileUnit(raw, id) {
      const state = validate(raw), unit = unitFor(state, id);
      requireUnlocked(unit);
      const found = coverageMap(state.units, working(state))[id];
      if (found.status === 'ambiguous') throw new RangeError('Make the passage unique in the section editor before reconnecting it.');
      if (found.status === 'missing' && unit.priority === 'required') throw new RangeError('Restore this required wording or change its priority before returning it to the Shelf.');
      if (found.status === 'missing') {
        unit.omissions.push({ sectionId: unit.sectionId, text: unit.anchor || unit.variants[unit.level] });
        recordPlacement(unit,sectionFor(state,unit.sectionId),null);
        unit.sectionId = null;
      }
      if (found.status === 'displaced') {
        if (unit.sectionId && unit.sectionId !== found.sectionId) unit.omissions.push({ sectionId: unit.sectionId, text: unit.anchor || unit.variants[unit.level] });
        recordPlacement(unit,null,found.sectionId);
        unit.sectionId = found.sectionId;
        unit.level = found.level;
        if (found.text !== unit.variants[unit.level]) unit.anchor = found.text;
        else delete unit.anchor;
        unit.omissions = unit.omissions.filter(entry => entry.sectionId !== found.sectionId);
      }
      delete unit.beforeAnchor;
      delete unit.beforeLevel;
      return validate(state);
    }

    function project(raw, operations) {
      const state = validate(raw), original = working(state), texts = new Map(original);
      if (!Array.isArray(operations) || operations.length > maxCards) throw new TypeError('Invalid content exchange.');
      const seen = new Set();
      const initial = coverageMap(state.units, original);
      for (const op of operations) {
        const unit = unitFor(state, op.id);
        requireUnlocked(unit);
        if (seen.has(unit.id)) throw new RangeError('Choose one change per content unit.');
        seen.add(unit.id);
        const level = Object.hasOwn(op, 'level') ? op.level : unit.level;
        if (!Number.isInteger(level) || !unit.variants[level]?.trim()) throw new RangeError('Choose an available detail level.');
        if (unit.keepPhrase && !unit.variants[level].includes(unit.keepPhrase)) throw new RangeError('Choose or edit a wording that includes the protected phrase.');
        const dest = Object.hasOwn(op, 'sectionId') ? op.sectionId : unit.sectionId;
        const omitted = initial[unit.id].status === 'omitted';
        const moving = dest !== unit.sectionId || Object.hasOwn(op, 'beforeId') || omitted;
        const source = unit.sectionId;
        for (const sectionId of new Set([source, dest])) {
          if (sectionId !== null && sectionFor(state, sectionId).locked) throw new RangeError('Unlock the section before changing its content.');
        }
        if (source && !dest && unit.priority === 'required') throw new RangeError('A required content unit must stay in the article.');
        if (!['inventory', 'present', 'omitted'].includes(initial[unit.id].status)) throw new RangeError('Reconnect this content unit to its current wording before changing it.');
        const old = initial[unit.id].text;
        const wording = level === unit.level && old ? old : unit.variants[level];
        if (!protectedWordsMatch(unit,wording)) throw new RangeError('This wording changes a protected phrase.');
        if (wording !== old && !knownMeaning(unit,wording)) throw new RangeError('Choose a wording confirmed to retain the protected meaning.');
        if (source && !omitted) {
          const text = texts.get(source), found = match(text, old, source, unit.level);
          if (!found || found.status !== 'present') throw new RangeError('The content units overlap or their wording changed. Rebuild this exchange.');
          texts.set(source, moving ? cut(text, found.start, found.end) : text.slice(0, found.start) + wording + text.slice(found.end));
        }
        if (source && source !== dest) {
          unit.omissions = unit.omissions.filter(entry => entry.sectionId !== source);
          unit.omissions.push({ sectionId: source, text: old || unit.variants[unit.level] });
        }
        if (moving) {
          const before = op.beforeId == null ? null : unitFor(state, op.beforeId);
          if (before && (before === unit || before.sectionId !== dest)) throw new RangeError('Choose another card in the destination.');
          if (dest) {
            const text = texts.get(dest);
            let at = text.length;
            if (before) {
              const targetWording = before.anchor ?? before.variants[before.level];
              const target = targetWording && match(text, targetWording, dest, before.level);
              if (!target || target.status !== 'present') throw new RangeError('Reconnect the destination card before placing content here.');
              at = target.start;
            }
            texts.set(dest, insert(text, wording, at));
          }
          state.units.splice(state.units.indexOf(unit), 1);
          state.units.splice(before ? state.units.indexOf(before) : state.units.length, 0, unit);
        }
        if (dest !== source) recordPlacement(unit,source && sectionFor(state,source),dest,op.shelfKind);
        unit.sectionId = dest;
        if ((omitted || level !== unit.level || dest !== source) && Object.hasOwn(unit, 'anchor') && !Object.hasOwn(unit, 'beforeAnchor')) {
          unit.beforeAnchor = unit.anchor;
        }
        if (level !== unit.level && Object.hasOwn(unit, 'beforeAnchor') && unit.beforeLevel === undefined) unit.beforeLevel = unit.level;
        if (level !== unit.level || omitted) delete unit.anchor;
        unit.level = level;
        unit.omissions = unit.omissions.filter(entry => entry.sectionId !== dest);
      }
      const validated = validateUnits(state.units, new Set(texts.keys()));
      const final = coverageMap(validated, texts);
      for (const unit of validated) {
        if ((seen.has(unit.id) || ['present', 'inventory'].includes(initial[unit.id].status)) &&
            final[unit.id].status !== (unit.sectionId ? 'present' : 'inventory')) {
          throw new RangeError('This exchange would duplicate, overlap or displace another content passage. Choose distinct wording.');
        }
      }
      const sections = [];
      for (const [id, after] of texts) {
        const before = original.get(id);
        if (before !== after) {
          sections.push({ id, before, after });
          proposal(state, id, after);
        }
      }
      const beforeWords = measured(original), afterWords = measured(texts), remaining = state.budget - afterWords;
      const canApply = state.mode === 'free' || remaining >= 0 || afterWords <= beforeWords;
      return { state: validate(state), preview: { sections, beforeWords, afterWords, delta: afterWords - beforeWords, budget: state.budget, remaining, canApply } };
    }
    function previewContent(raw, operations) { return project(raw, operations).preview; }
    function applyContent(raw, operations) {
      const { state, preview } = project(raw, operations);
      if (!preview.canApply) throw new RangeError(`Choose reductions to make room for ${-preview.remaining} more words, or change the target.`);
      return state;
    }
    function contentConstraints(raw) {
      const state = validate(raw), texts = working(state), locations = coverageMap(state.units, texts);
      const constraints = Object.fromEntries(state.sections.map(section => [section.id, { keep: [], omit: [], cards: [] }]));
      for (const unit of [...state.units].sort((a, b) => locations[a.id].start - locations[b.id].start)) {
        const found = locations[unit.id];
        const canRealign = unit.sectionId && !unit.locked && Object.hasOwn(unit, 'anchor') &&
          (found.status === 'omitted' || found.status === 'missing');
        if (found.status !== 'inventory' && found.status !== 'present' && !canRealign) throw new RangeError('Reconnect changed content cards on the canvas before generating a draft.');
        if (unit.sectionId) {
          const section = constraints[unit.sectionId];
          if (unit.locked) {
            if (!found.text.includes(unit.keepPhrase)) throw new RangeError('Restore the protected phrase or unlock the card before generating a draft.');
            section.keep.push(found.text);
            if (unit.priority === 'required') {
              (section.lockedCards ??= []).push({ id: unit.id, source: unit.variants[unit.level], wording: found.text });
            }
          }
          else {
            const p = unit.fluid?.protection;
            const meanings = (p?.facts || []).map(id => unit.fluid.authorFacts?.find(f=>f.id===id)?.label).filter(Boolean);
            const required = meanings.join(' ');
            const source = required ? [required, ...(p.phrases || []).filter(q=>!required.includes(q))].join(' ') : unit.variants[unit.level];
            section.cards.push({id:unit.id,wording:found.status==='present'?found.text:'',source,priority:unit.priority,keepPhrase:unit.keepPhrase});
          }
          // Reject a previously considered richer wording when it is absent from the reviewed
          // section. Existing unrelated prose must never become forbidden by shrinking a card.
          for (const richer of unit.variants.slice(unit.level + 1)) {
            if (richer.trim() && !texts.get(unit.sectionId).includes(richer) && !section.omit.includes(richer)) section.omit.push(richer);
          }
        }
        for (const { sectionId, text } of unit.omissions) {
          if (!constraints[sectionId].omit.includes(text)) constraints[sectionId].omit.push(text);
        }
      }
      return constraints;
    }
    return { unitCoverages, unitCoverage, addUnit, updateUnit, removeUnit, reconcileUnit, previewContent, applyContent, contentConstraints };
  }

  const api = { validateUnits, buildApi, protectedWordsMatch, knownMeaning, recordPlacement };
  root.WordShiftContent = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
