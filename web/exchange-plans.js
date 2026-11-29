(function (root) {
  'use strict';

  const strategies = ['compress', 'shelve', 'spread'];
  const empty = { previous:null, saved:0, edits:0, sections:0, sectionCount:0, largestCut:0,
    required:0, shelved:0, flexibleShelved:0 };

  function compare(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  }

  function best(plans, score, limit) {
    return plans.map(plan => ({plan, score:score(plan)})).sort((a, b) => compare(a.score, b.score))
      .slice(0, limit).map(entry => entry.plan);
  }

  function rank(kind, plan, needed) {
    const gap = Math.abs(needed - plan.saved);
    if (kind === 'shelve') return [plan.flexibleShelved, plan.shelved, plan.required, gap, plan.edits];
    if (kind === 'spread') return [Math.max(0, plan.edits - 3), plan.largestCut, gap, plan.required, plan.edits];
    return [plan.required, plan.sectionCount, plan.edits, gap, plan.saved - plan.largestCut];
  }

  function eligible(kind, plan) {
    return kind === 'shelve' ? plan.shelved > 0 : kind !== 'spread' || plan.sectionCount >= 2;
  }

  function alternatives(kind, donors, needed) {
    let frontier = [], funded = [], partial = [];
    for (const { unit, bit, choices } of donors) {
      const next = [...frontier];
      for (const previous of [empty, ...frontier]) {
        for (const choice of choices) {
          const shelf = choice.value === 'shelf';
          if (shelf && (kind !== 'shelve' || unit.priority === 'required')) continue;
          const saved = -choice.delta;
          const plan = { previous, choice, saved:previous.saved + saved, edits:previous.edits + 1,
            sections:previous.sections | bit, sectionCount:previous.sectionCount + ((previous.sections & bit) ? 0 : 1),
            largestCut:Math.max(previous.largestCut, saved),
            required:previous.required + Number(unit.priority === 'required'), shelved:previous.shelved + Number(shelf),
            flexibleShelved:previous.flexibleShelved + Number(shelf && unit.priority !== 'optional') };
          if (plan.saved < needed) next.push(plan);
          if (eligible(kind, plan)) (plan.saved >= needed ? funded : partial).push(plan);
        }
      }
      funded = best(funded, plan => rank(kind, plan, needed), 12);
      partial = best(partial, plan => [-plan.saved, ...rank(kind, plan, needed)], 8);
      // Small inventories retain every unfinished combination. For larger ones, keep
      // paths at several funding levels, leaving room for later donors and finer edits.
      frontier = next.length <= 36 ? next : [...new Set([1, .5, .25].flatMap(fraction =>
        best(next, plan => [Math.abs(needed * fraction - plan.saved), ...rank(kind, plan, needed)], 12)))];
    }
    return [...funded, ...partial];
  }

  function selections(plan) {
    const selected = [];
    for (; plan.edits; plan = plan.previous) selected.push(plan.choice);
    return selected.reverse();
  }

  function suggest(initial, donors, preview) {
    const needed = initial.afterWords - initial.budget;
    if (needed <= 0 || !donors.length) return [];
    const sections = [...new Set(donors.map(donor => donor.unit.sectionId))];
    const inputs = donors.map(({unit, choices}) => {
      const seen = new Set();
      return {unit, bit:1 << sections.indexOf(unit.sectionId), choices:choices.filter(choice => {
        if (choice.delta >= 0 || seen.has(choice.text)) return false;
        seen.add(choice.text);
        return true;
      }).map(choice => ({id:unit.id, sectionId:unit.sectionId, ...choice}))};
    });
    const byStrategy = strategies.map(kind => alternatives(kind, inputs, needed));
    const checked = new Map(), used = new Set();
    // Validate a few best candidates per strategy with the actual staged prose.
    // A donor's word delta is an estimate when punctuation or neighboring text changes.
    function pick(withinBudget) {
      const found = [];
      for (let round = 0; round < 3 && found.length < 3; round++) {
        for (const [index, plans] of byStrategy.entries()) {
          let attempts = 0;
          for (const plan of plans) {
            const selected = selections(plan), key = selected.map(c => c.id + ':' + c.value).join(',');
            if (used.has(key)) continue;
            if (!checked.has(key)) {
              if (++attempts > 4 || checked.size >= 18) continue;
              let measured;
              try { measured = preview(selected); } catch { /* Overlapping passages cannot fund this exchange. */ }
              const saved = measured && initial.afterWords - measured.afterWords;
              checked.set(key, measured?.canApply && saved > 0 ? {selected, saved, afterWords:measured.afterWords,
                budget:initial.budget, withinBudget:measured.afterWords <= initial.budget} : null);
            }
            const option = checked.get(key);
            if (!option || option.withinBudget !== withinBudget) continue;
            found.push({kind:strategies[index], ...option});
            used.add(key);
            break;
          }
          if (found.length === 3) break;
        }
      }
      return found;
    }
    const covered = pick(true);
    return covered.length ? covered : pick(false);
  }

  root.WordShiftExchangePlans = {suggest};
  if (typeof module !== 'undefined' && module.exports) module.exports = root.WordShiftExchangePlans;
})(typeof globalThis !== 'undefined' ? globalThis : window);
