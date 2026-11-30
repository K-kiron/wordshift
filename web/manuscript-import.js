(function (root) {
  'use strict';
  const sentences = new Intl.Segmenter(undefined, {granularity: 'sentence'});
  const shorten = (text, pattern, replacement) => text.replace(pattern, match =>
    /^[A-Z]/.test(match) ? replacement[0].toUpperCase() + replacement.slice(1) : replacement);

  // Only remove redundant wording. Other sentences can be shelved as a whole
  // or given shorter versions by the author in the card inspector.
  function variants(text) {
    const full = text.trim();
    let detailed = shorten(full, /\bin order to\b/gi, 'to');
    detailed = shorten(detailed, /\bdue to the fact that\b/gi, 'because');
    let concise = shorten(detailed, /\bat the present time\b/gi, 'now');
    concise = shorten(concise, /\bfor the purpose of\b/gi, 'for');
    const minimal = shorten(concise, /\bin the event that\b/gi, 'if');
    const versions = [minimal, concise, detailed, full];
    return versions.map((value, i) => versions.indexOf(value, i + 1) < 0 ? value : '');
  }

  // JSON projects retain their authored card boundaries. For a plain manuscript
  // use complete, uniquely identifiable sentences, within the project's limits.
  function prepare(raw, D) {
    const state = D.validate(raw);
    if (state.units.length) return state;
    let remaining = 300000;
    for (const section of state.sections) {
      if (section.locked) continue;
      const text = state.draft?.sections.find(s => s.id === section.id)?.text ?? section.text;
      const seen = new Set();
      for (const {segment} of sentences.segment(text)) {
        if (state.units.length >= 200 || !remaining) return D.validate(state);
        const quote = segment.trim();
        if (!quote || quote.length > 12000 || quote.length > remaining || !/[\p{L}\p{N}]/u.test(quote)) continue;
        if (seen.has(quote)) continue;
        seen.add(quote);
        if (text.indexOf(quote) !== text.lastIndexOf(quote)) continue;
        const levels = variants(quote);
        const needed = levels.reduce((sum, value) => sum + value.length, 0);
        if (needed > remaining) continue;
        state.units.push({id: 'unit-' + (state.units.length + 1), sectionId: section.id,
          priority: 'flexible', level: 3, variants: levels});
        remaining -= needed;
      }
    }
    return D.validate(state);
  }

  root.WordShiftPassages = {prepare, variants};
  if (typeof module !== 'undefined' && module.exports) module.exports = root.WordShiftPassages;
})(typeof globalThis !== 'undefined' ? globalThis : window);
