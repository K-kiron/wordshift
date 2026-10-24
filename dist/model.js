(function (root) {
  'use strict';
  const presets = root.WordShiftPresets || (typeof module !== 'undefined' && module.exports ? require('./presets.js') : {});
  const sections = [
    { id: 'background', name: 'Background', color: '#3c7865' },
    { id: 'methods', name: 'Methods', color: '#587caa' },
    { id: 'results', name: 'Results', color: '#bd8240' },
    { id: 'conclusion', name: 'Conclusion', color: '#91749f' }
  ];
  const blocks = [
    { id: 'background-context', section: 'background', label: 'Research context', initial: true,
      full: 'University students often struggle to find suitable places to study because campus maps show buildings but rarely describe noise, seating, accessibility, or the availability of power outlets.',
      short: 'Campus maps rarely describe the conditions students need when choosing a place to study.' },
    { id: 'background-gap', section: 'background', label: 'Research question', initial: true,
      full: 'We explored whether a map organized around study preferences could help students make more confident choices while navigating an unfamiliar campus.',
      short: 'We explored whether a study preference map could support more confident choices.' },
    { id: 'background-example', section: 'background', label: 'Motivating example', initial: true,
      full: 'For example, a student preparing for an online seminar might need a quiet room with reliable connectivity rather than the nearest library.',
      short: 'An online seminar may require quiet space and reliable connectivity.' },
    { id: 'methods-design', section: 'methods', label: 'Study design', initial: true,
      full: 'In a fictional formative study, twenty four students used an interactive campus map to locate study spaces for three everyday scenarios. Scenarios covered individual reading, a small group project, and an online seminar, representing different combinations of social and environmental needs.',
      short: 'Twenty four students tested a campus map across three study scenarios in this fictional study.' },
    { id: 'methods-procedure', section: 'methods', label: 'Procedure', initial: true,
      full: 'Participants selected preferences, inspected space descriptions, and explained their choices during moderated sessions; researchers recorded task completion, confidence ratings, and comments about missing information. Sessions ended with a discussion of expected real campus use.',
      short: 'Moderated sessions recorded task completion, confidence ratings, and comments as participants selected preferences and inspected spaces.' },
    { id: 'methods-comparison', section: 'methods', label: 'Comparison detail', initial: false,
      full: 'Each participant also completed a matched search using a conventional building map, with presentation order alternated to reduce the influence of familiarity.',
      short: 'Participants compared both maps in alternating order.' },
    { id: 'results-main', section: 'results', label: 'Main finding', initial: true,
      full: 'Students completed most searches and reported that visible information about noise and seating helped them explain why a particular space suited their needs. Their explanations emphasized practical fit over proximity to buildings.',
      short: 'Students reported that noise and seating information helped them choose suitable spaces.' },
    { id: 'results-detail', section: 'results', label: 'Secondary detail', initial: true,
      full: 'Several participants nevertheless questioned whether descriptions reflected current conditions, especially during busy periods, and requested clearer indications of when information had last been updated.',
      short: 'Participants questioned information freshness and requested visible update times.' },
    { id: 'conclusion-implication', section: 'conclusion', label: 'Design implication', initial: true,
      full: 'These observations suggest that preference based maps may support campus orientation when descriptions make practical conditions and information freshness visible.',
      short: 'Preference based maps may help when practical conditions and information freshness are visible.' },
    { id: 'conclusion-limit', section: 'conclusion', label: 'Study limitation', initial: true,
      full: 'The small fictional sample motivates further evaluation across campuses and does not establish improvements in long term study outcomes.',
      short: 'This small fictional study cannot establish long term learning benefits.' }
  ];
  const ids = sections.map(section => section.id);
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const sum = (state, keys = ids) => keys.reduce((total, id) => total + state.targets[id], 0);
  const clamp = (value, low, high) => Math.min(high, Math.max(low, Math.round(value)));
  const clone = state => JSON.parse(JSON.stringify(state));
  const count = value => String(value).trim().split(/\s+/).filter(word => /[A-Za-z0-9]/.test(word)).length;
  const prepared = new Map();
  const active = (state, blockId) => !!state.versions[blockId] && state.versions[blockId] !== 'off';

  function options(blockId) {
    if (prepared.has(blockId)) return prepared.get(blockId);
    const block = blocks.find(item => item.id === blockId);
    if (!block) return [];
    const preset = presets[blockId] || {};
    const result = [{version:'tiny', text:preset.tiny}, {version:'short', text:block.short}, {version:'full', text:block.full}];
    let expanded = block.full;
    (preset.details || []).forEach((sentence, index) => {
      expanded += ' ' + sentence;
      result.push({version:`detail-${index + 1}`, text:expanded});
    });
    const unique = [...new Map(result.filter(item => item.text).map(item => [item.text, {...item, words:count(item.text)}])).values()].sort((a,b) => a.words - b.words);
    prepared.set(blockId, unique);
    return unique;
  }

  function initial() {
    return {
      budget: 300, mode: 'fixed',
      targets: { background: 85, methods: 95, results: 65, conclusion: 55 },
      locks: {}, versions: Object.fromEntries(blocks.map(block => [block.id, block.initial ? 'full' : 'off'])), edits: {}
    };
  }
  function text(state, blockId) {
    if (!active(state, blockId)) return '';
    if (own(state.edits, blockId)) return state.edits[blockId];
    const block = blocks.find(item => item.id === blockId);
    return block ? block[state.versions[blockId]] || options(blockId).find(item => item.version === state.versions[blockId])?.text || '' : '';
  }
  function counts(state) {
    const result = { total: 0, background: 0, methods: 0, results: 0, conclusion: 0 };
    blocks.forEach(block => {
      const words = count(text(state, block.id));
      result[block.section] += words;
      result.total += words;
    });
    return result;
  }
  // Largest remainders preserve integer totals, including when every weight is zero.
  function distribute(state, keys, total) {
    if (!keys.length) return;
    const weight = sum(state, keys);
    const parts = keys.map(id => {
      const exact = total * (weight ? state.targets[id] / weight : 1 / keys.length);
      return { id, value: Math.floor(exact), remainder: exact - Math.floor(exact) };
    });
    let remaining = total - parts.reduce((result, part) => result + part.value, 0);
    parts.sort((a, b) => b.remainder - a.remainder);
    parts.forEach(part => { state.targets[part.id] = part.value + (remaining-- > 0 ? 1 : 0); });
  }
  function allocate(state, sectionId, value) {
    if (!ids.includes(sectionId) || state.locks[sectionId] || !Number.isFinite(value)) return state;
    const others = ids.filter(id => id !== sectionId);
    if (state.mode === 'free') {
      const otherTotal = sum(state, others);
      state.targets[sectionId] = clamp(value, Math.max(0, 50 - otherTotal), 2000 - otherTotal);
      state.budget = sum(state);
    } else {
      const unlocked = others.filter(id => !state.locks[id]);
      if (!unlocked.length) return state;
      const lockedTotal = sum(state, others.filter(id => state.locks[id]));
      state.targets[sectionId] = clamp(value, 0, state.budget - lockedTotal);
      distribute(state, unlocked, state.budget - lockedTotal - state.targets[sectionId]);
    }
    return state;
  }
  function setBudget(state, value) {
    if (!Number.isFinite(value)) return state;
    const unlocked = ids.filter(id => !state.locks[id]);
    const lockedTotal = sum(state, ids.filter(id => state.locks[id]));
    if (!unlocked.length) { state.budget = sum(state); return state; }
    state.budget = clamp(value, Math.max(50, lockedTotal), 2000);
    distribute(state, unlocked, state.budget - lockedTotal);
    return state;
  }
  function transfer(state, leftId, rightId, delta) {
    if (!ids.includes(leftId) || !ids.includes(rightId) || leftId === rightId || state.locks[leftId] || state.locks[rightId] || !Number.isFinite(delta)) return state;
    const amount = clamp(delta, -state.targets[rightId], state.targets[leftId]);
    state.targets[leftId] -= amount;
    state.targets[rightId] += amount;
    return state;
  }
  function fit(state) {
    const next = clone(state);
    ids.forEach(id => {
      if (next.locks[id]) return;
      const included = blocks.filter(block => block.section === id && active(state, block.id));
      const growing = next.targets[id] >= included.reduce((sum, block) => sum + count(own(next.edits, block.id) || (next.protected || {})[block.id] ? text(next, block.id) : block.full), 0);
      const choices = included.map(block => own(next.edits, block.id) || (next.protected || {})[block.id]
        ? [{version:next.versions[block.id], words:count(text(next,block.id))}]
        : options(block.id).filter(option => growing ? option.words >= count(block.full) : option.words <= count(block.full)));
      const minimum = choices.reduce((sum, list) => sum + list[0].words, 0);
      const maximum = choices.reduce((sum, list) => sum + list[list.length-1].words, 0);
      const target = Math.min(maximum, Math.max(minimum, next.targets[id]));
      const weights = included.map(block => count(block.full));
      const weight = weights.reduce((sum, words) => sum + words, 0) || 1;
      let combinations = new Map([[0, {versions:[], penalty:0}]]);
      choices.forEach((list, index) => {
        const available = new Map(), share = target * weights[index] / weight;
        for (const [used, candidate] of combinations) for (const option of list) {
          const words = used + option.words;
          if (words > target) continue;
          const penalty = candidate.penalty + (option.words - share) ** 2 / Math.max(1, share);
          if (!available.has(words) || available.get(words).penalty > penalty) available.set(words, {versions:[...candidate.versions, option.version], penalty});
        }
        combinations = available;
      });
      const best = combinations.get(Math.max(...combinations.keys()));
      included.forEach((block, index) => { next.versions[block.id] = best.versions[index]; });
    });
    return next;
  }
  function limits(state, sectionId) {
    return blocks.filter(block => block.section === sectionId && active(state, block.id)).reduce((range, block) => {
      const fixed = own(state.edits, block.id) || (state.protected || {})[block.id];
      const list = options(block.id);
      range.min += fixed ? count(text(state, block.id)) : list[0].words;
      range.max += fixed ? count(text(state, block.id)) : list[list.length-1].words;
      return range;
    }, {min:0, max:0});
  }
  const api = { sections, blocks, count, initial, text, counts, clone, allocate, setBudget, transfer, fit, active, options, limits };
  root.WordShift = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
