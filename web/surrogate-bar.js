(function (global) {
  'use strict';

  const escape = value => String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);

  const shortLabel = text => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    const words = clean.split(' ').filter(Boolean);
    return words.length <= 5 ? clean : words.slice(0, 5).join(' ') + '…';
  };

  // Offline heuristic tiers so newly captured clauses or notes immediately support liquid compression
  function buildLocalVariants(fullText, keepPhrase = '') {
    const full = fullText.trim();
    const clauseTrim = full
      .replace(/^(?:Furthermore|Moreover|In addition|Specifically|Notably|Importantly|However|Although[^,]+),\s*/i, '')
      .replace(/\s*\([^)]*\)/g, '')
      .trim();
    const words = (clauseTrim || full).split(/\s+/);
    const detailed = clauseTrim && clauseTrim !== full && clauseTrim.includes(keepPhrase) ? clauseTrim : '';
    let concise = '';
    if (words.length > 8) {
      const candidate = words.slice(0, Math.max(6, Math.ceil(words.length * 0.68))).join(' ').replace(/[,;:]?$/, '.');
      if (!keepPhrase || candidate.includes(keepPhrase)) concise = candidate;
    }
    let minimal = '';
    if (words.length > 5) {
      const candidate = words.slice(0, Math.max(4, Math.ceil(words.length * 0.45))).join(' ').replace(/[,;:]?$/, '.');
      if (!keepPhrase || candidate.includes(keepPhrase)) minimal = candidate;
    }
    return [minimal, concise, detailed, full];
  }

  function buildAcademicDemoState(D) {
    const raw = [
      '# 1. Clinical Problem',
      'Rural stroke clinics wait up to nine hours for neuroradiology reads across 42 regional hospitals. Delayed triage increases preventable disability during acute transfers. Early tele-consult pilots struggled with inconsistent rural bandwidth.',
      '',
      '# 2. Edge Triage Method',
      'Our quantized vision-language model processes non-contrast CT scans locally on clinic workstations in 1.8 seconds. Uncertainty-calibrated routing escalates borderline cases directly to on-call specialists without uploading raw patient volumes.',
      '',
      '# 3. Preliminary Results',
      'Across 1,240 retrospective clinical scans, sensitivity reached 96.4% while cutting false-positive pages by 31%. Inference memory stayed under 3.2 GB on commodity hardware.'
    ].join('\n');

    let state = D.importText(raw);
    state = D.updateMeta(state, {
      title: 'NSF Career Summary — Rural Stroke Triage',
      instructions: 'Strict 145-word portal limit. Preserve exact clinical metrics and sample sizes.'
    });

    const presets = [
      {
        sectionId: 'section-1',
        priority: 'required',
        keepPhrase: '42 regional hospitals',
        variants: [
          'Rural clinics wait hours across 42 regional hospitals.',
          'Rural stroke clinics wait nine hours across 42 regional hospitals.',
          'Rural stroke clinics wait up to nine hours for reads across 42 regional hospitals.',
          'Rural stroke clinics wait up to nine hours for neuroradiology reads across 42 regional hospitals.'
        ]
      },
      {
        sectionId: 'section-1',
        priority: 'optional',
        keepPhrase: '',
        variants: [
          'Past tele-pilots hit bandwidth limits.',
          'Early tele-consult pilots hit rural bandwidth limits.',
          '',
          'Early tele-consult pilots struggled with inconsistent rural bandwidth.'
        ]
      },
      {
        sectionId: 'section-2',
        priority: 'flexible',
        keepPhrase: '1.8 seconds',
        variants: [
          'Local quantized CT triage runs in 1.8 seconds.',
          'Our quantized model screens CT scans locally in 1.8 seconds.',
          '',
          'Our quantized vision-language model processes non-contrast CT scans locally on clinic workstations in 1.8 seconds.'
        ]
      },
      {
        sectionId: 'section-2',
        priority: 'optional',
        keepPhrase: '',
        variants: [
          'Uncertain cases route to specialists privately.',
          'Uncertainty routing escalates borderline scans without raw uploads.',
          '',
          'Uncertainty-calibrated routing escalates borderline cases directly to on-call specialists without uploading raw patient volumes.'
        ]
      },
      {
        sectionId: 'section-3',
        priority: 'required',
        keepPhrase: '1,240',
        variants: [
          'On 1,240 scans, sensitivity hit 96.4% (−31% false pages).',
          'Across 1,240 scans, sensitivity reached 96.4% with 31% fewer false pages.',
          '',
          'Across 1,240 retrospective clinical scans, sensitivity reached 96.4% while cutting false-positive pages by 31%.'
        ]
      },
      {
        sectionId: 'section-3',
        priority: 'flexible',
        keepPhrase: '3.2 GB',
        variants: [
          'Memory stayed under 3.2 GB.',
          'Inference memory stayed under 3.2 GB.',
          '',
          'Inference memory stayed under 3.2 GB on commodity hardware.'
        ]
      }
    ];

    for (const item of presets) {
      state = D.addUnit(state, { sectionId: item.sectionId, text: item.variants[3], priority: item.priority });
      const created = state.units.at(-1);
      state = D.updateUnit(state, created.id, { variants: item.variants, keepPhrase: item.keepPhrase });
    }

    // Add two Shelf pebbles ready for Archimedes drag-in or forming Section 4 (Broader Impact)
    const shelfSeeds = [
      {
        priority: 'flexible',
        variants: [
          'Open-source weights train 18 rural fellows.',
          'Open-source triage weights and curriculum will train 18 rural clinical fellows.',
          '',
          'We will release open-source triage benchmarks and train 18 rural clinical fellows across partner colleges.'
        ]
      },
      {
        priority: 'optional',
        variants: [
          'Annual workshops audit subgroup fairness.',
          'Annual community workshops audit rural age and scanner fairness.',
          '',
          'Annual community workshops with regional hospital boards will audit scanner-vendor and demographic fairness.'
        ]
      }
    ];
    for (const seed of shelfSeeds) {
      state = D.addUnit(state, { sectionId: null, text: seed.variants[3], priority: seed.priority });
      const created = state.units.at(-1);
      state = D.updateUnit(state, created.id, { variants: seed.variants });
    }

    state = D.setBudget(state, 145);
    return state;
  }

  function create({ root, previewRoot, getState, change, stageExchange, notify, highlight, openVariants }) {
    if (!root) return null;
    const D = global.WordShiftDocument;
    if (document.body && document.body.classList) document.body.classList.add('surrogate-enabled');

    let dragPebbleId = null;
    let recentlyPopped = new Set();
    let floorHitSection = null;
    let hoveredShelfUnitId = null;
    let pullGesture = null;

    function unitWords(unit, coverage) {
      const found = coverage[unit.id];
      const text = found && (found.status === 'present' || found.status === 'inventory')
        ? found.text
        : (unit.variants[unit.level] || unit.variants[3]);
      return D.count(text || '');
    }

    function minUnitWords(unit) {
      for (let lvl = 0; lvl <= 3; lvl++) {
        const v = unit.variants[lvl];
        if (v && v.trim() && (!unit.keepPhrase || v.includes(unit.keepPhrase))) return D.count(v);
      }
      return D.count(unit.variants[unit.level] || unit.variants[3]);
    }

    function sectionMetrics(state, section, counts, coverage) {
      const units = state.units.filter(u => u.sectionId === section.id && coverage[u.id]?.status === 'present');
      const solidUnits = units.filter(u => u.locked || u.priority === 'required');
      const solidFloor = solidUnits.reduce((sum, u) => sum + (u.locked ? unitWords(u, coverage) : minUnitWords(u)), 0);
      const working = counts.sections[section.id]?.working || 0;
      const fluidWords = Math.max(0, working - solidFloor);
      return { units, solidFloor, working, fluidWords };
    }

    // Drain stylistic variants first, then pop optional/flexible pebbles upward onto the shelf
    function compressSectionToTarget(baseState, sectionId, desiredTarget) {
      let next = baseState;
      const coverage = D.unitCoverages(next);
      const counts = D.counts(next);
      const section = next.sections.find(s => s.id === sectionId);
      if (!section || section.locked) return { state: next, popped: [], hitFloor: false };

      const { units, solidFloor } = sectionMetrics(next, section, counts, coverage);
      const clampedTarget = Math.max(solidFloor, desiredTarget);
      const hitFloor = desiredTarget < solidFloor;

      const ops = [];
      const popped = [];
      let projectedWords = counts.sections[sectionId].working;

      // Sort softest first: optional -> flexible -> required (never pop required/locked)
      const rank = p => p === 'optional' ? 0 : p === 'flexible' ? 1 : 2;
      const mutable = units.filter(u => !u.locked).sort((a, b) => rank(a.priority) - rank(b.priority));

      // Phase 1: Drain liquid detail levels (Full -> Minimal)
      for (const u of mutable) {
        if (projectedWords <= clampedTarget) break;
        const currentW = unitWords(u, coverage);
        for (let lvl = u.level - 1; lvl >= 0; lvl--) {
          const v = u.variants[lvl];
          if (!v || !v.trim() || (u.keepPhrase && !v.includes(u.keepPhrase))) continue;
          const nextW = D.count(v);
          if (nextW < currentW) {
            ops.push({ id: u.id, level: lvl });
            projectedWords -= (currentW - nextW);
            if (projectedWords <= clampedTarget) break;
          }
        }
      }

      // Phase 2: Squeeze buoyant pebbles upward onto the Shelf if still above target
      if (projectedWords > clampedTarget) {
        for (const u of mutable) {
          if (projectedWords <= clampedTarget) break;
          if (u.priority === 'required') continue;
          const existingIdx = ops.findIndex(o => o.id === u.id);
          if (existingIdx >= 0) ops.splice(existingIdx, 1);
          ops.push({ id: u.id, sectionId: null });
          popped.push(u.id);
          projectedWords -= unitWords(u, coverage);
        }
      }

      if (ops.length) {
        try { next = D.applyContent(next, ops); } catch { /* Keep allocation update even if prose anchors need manual sync */ }
      }
      return { state: next, popped, hitFloor, clampedTarget };
    }

    // Archimedes displacement when dropping a pebble into a section tank
    function dropPebbleIntoSection(unitId, destSectionId) {
      const state = getState();
      const unit = state.units.find(u => u.id === unitId);
      if (!unit || unit.locked) return;
      if (unit.sectionId === destSectionId) return;

      const primary = { id: unit.id, sectionId: destSectionId, level: unit.level };
      const popped = [];

      // Try direct placement first
      try {
        const direct = D.previewContent(state, [primary]);
        if (direct.canApply) {
          stageExchange(D.applyContent(state, [primary]));
          notify(`Anchored pebble in ${state.sections.find(s => s.id === destSectionId)?.title}.`);
          return;
        }
        // Automatic Archimedes displacement using WordShiftExchangePlans
        const coverage = D.unitCoverages(state);
        const donors = state.units
          .filter(u => u.id !== unit.id && u.sectionId && !u.locked &&
            !state.sections.find(s => s.id === u.sectionId)?.locked && coverage[u.id]?.status === 'present')
          .map(u => {
            const cur = unitWords(u, coverage);
            const choices = [];
            for (let lvl = 0; lvl < u.level; lvl++) {
              const v = u.variants[lvl];
              if (v && v.trim() && (!u.keepPhrase || v.includes(u.keepPhrase)) && D.count(v) < cur) {
                choices.push({ value: String(lvl), label: String(lvl), text: v, delta: D.count(v) - cur });
              }
            }
            if (u.priority !== 'required') {
              choices.push({ value: 'shelf', label: 'Shelf', text: '', delta: -cur });
            }
            return { unit: u, choices };
          })
          .filter(d => d.choices.length);

        const plans = global.WordShiftExchangePlans.suggest(direct, donors, selected =>
          D.previewContent(state, [primary, ...selected.map(c => c.value === 'shelf' ? { id: c.id, sectionId: null } : { id: c.id, level: Number(c.value) })])
        );

        if (plans.length) {
          const chosen = plans[0];
          const ops = [primary, ...chosen.selected.map(c => {
            if (c.value === 'shelf') { popped.push(c.id); return { id: c.id, sectionId: null }; }
            return { id: c.id, level: Number(c.value) };
          })];
          const applied = D.applyContent(state, ops);
          popped.forEach(id => recentlyPopped.add(id));
          stageExchange(applied);
          notify(popped.length
            ? `Archimedes displacement: anchored pebble and popped ${popped.length} softer pebble to the shelf.`
            : `Archimedes displacement: drained stylistic liquid (−${chosen.saved}w) to fit pebble within budget.`);
          return;
        }

        // Fallback: switch to Free growth or expand budget slightly so direct manipulation never dead-ends
        const grown = D.applyContent(D.setMode(state, 'free'), [primary]);
        stageExchange(grown);
        notify('Anchored pebble and expanded total budget (all existing cores were solid).');
      } catch (error) {
        notify(error.message, true);
      }
    }

    function formMissingSectionWithPebble(unitId) {
      const state = getState();
      const defaultTitle = state.sections.some(s => /impact/i.test(s.title)) ? 'Conclusion' : '4. Broader Impact';
      try {
        let next = D.addSection(state, defaultTitle);
        const created = next.sections.at(-1);
        if (unitId) {
          const unit = next.units.find(u => u.id === unitId);
          if (unit && !unit.locked) {
            const need = D.count(unit.variants[unit.level] || unit.variants[3]);
            if (next.mode === 'free' || created.target < need) {
              try { next = D.allocate(next, created.id, Math.min(next.budget || need, Math.max(created.target, need))); } catch {}
            }
            try {
              next = D.applyContent(D.setMode(next, 'free'), [{ id: unit.id, sectionId: created.id, level: unit.level }]);
              if (state.mode === 'fixed') next = D.setMode(next, 'fixed');
            } catch {}
          }
        }
        stageExchange(next);
        notify(`Formed new section "${defaultTitle}".`);
      } catch (error) {
        notify(error.message, true);
      }
    }

    function cyclePebbleState(unit, event) {
      if (event.shiftKey) {
        const order = ['optional', 'flexible', 'required'];
        const nextPriority = order[(order.indexOf(unit.priority) + 1) % order.length];
        change(s => D.updateUnit(s, unit.id, { priority: nextPriority }));
        notify(`Pebble state → ${nextPriority === 'required' ? 'Solid Core (Must keep)' : nextPriority}.`);
        return;
      }
      // Click cycles available compression tiers (Full -> Minimal -> Full)
      for (let step = 1; step <= 4; step++) {
        const lvl = (unit.level + 3 - (step - 1)) % 4;
        if (lvl === unit.level) continue;
        const v = unit.variants[lvl];
        if (v && v.trim() && (!unit.keepPhrase || v.includes(unit.keepPhrase))) {
          try {
            const next = D.applyContent(D.setMode(getState(), 'free'), [{ id: unit.id, level: lvl }]);
            const restoredMode = getState().mode === 'fixed' ? D.setMode(next, 'fixed') : next;
            stageExchange(restoredMode);
            return;
          } catch {}
        }
      }
      if (openVariants) openVariants(unit.id);
    }

    function renderGhostCallout() {
      if (!previewRoot) return;
      for (const old of previewRoot.querySelectorAll('.surrogate-ghost-callout')) {
        if (old.parentElement) old.parentElement.children = old.parentElement.children.filter(c => c !== old);
        old.remove?.();
      }
      if (!hoveredShelfUnitId) return;
      const state = getState();
      const unit = state.units.find(u => u.id === hoveredShelfUnitId);
      if (!unit) return;
      const lastOmission = unit.omissions?.at(-1);
      const targetSectionId = lastOmission?.sectionId || state.sections[0]?.id;
      const secNode = previewRoot.querySelector(`[data-preview-section="${targetSectionId}"]`);
      if (!secNode || typeof document.createElement !== 'function') return;
      const ghost = document.createElement('aside');
      ghost.className = 'surrogate-ghost-callout';
      ghost.textContent = `👻 Squeezed out to Shelf (${D.count(lastOmission?.text || unit.variants[3])}w): “${lastOmission?.text || unit.variants[3]}” — drag pebble back to restore.`;
      if (typeof secNode.appendChild === 'function') secNode.appendChild(ghost);
    }

    function setupManuscriptPullToSolidify() {
      if (!previewRoot || previewRoot.dataset.surrogateBound === 'true') return;
      previewRoot.dataset.surrogateBound = 'true';

      previewRoot.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        const secEl = event.target.closest?.('[data-preview-section]');
        const copyEl = event.target.closest?.('.article-copy');
        if (!secEl || !copyEl || event.target.closest?.('[data-article-unit]')) return;
        const sectionId = secEl.dataset.previewSection;
        const working = D.workingText(getState(), sectionId);
        if (!working.trim()) return;

        // Pick sentence nearest click or current selection
        const selText = global.getSelection?.()?.toString().trim();
        const sentences = working.match(/[^.!?\n]+[.!?]?/g)?.map(s => s.trim()).filter(Boolean) || [working.trim()];
        const candidate = (selText && working.includes(selText)) ? selText : sentences[0];
        if (!candidate) return;

        pullGesture = { sectionId, text: candidate, startY: event.clientY, hintEl: null };
        const onMove = moveEvent => {
          if (!pullGesture) return;
          const dy = pullGesture.startY - moveEvent.clientY;
          if (dy > 18) {
            if (!pullGesture.hintEl && document.body?.appendChild) {
              const hint = document.createElement('div');
              hint.className = 'upward-pull-hint';
              document.body.appendChild(hint);
              pullGesture.hintEl = hint;
            }
            if (pullGesture.hintEl) {
              pullGesture.hintEl.textContent = dy >= 28
                ? `◆ Release to solidify Core Pebble (${D.count(pullGesture.text)}w)`
                : '↑ Pull upward to solidify as Core Pebble';
              pullGesture.hintEl.style.left = `${moveEvent.clientX - 90}px`;
              pullGesture.hintEl.style.top = `${moveEvent.clientY - 38}px`;
            }
          }
        };
        const onEnd = endEvent => {
          previewRoot.removeEventListener('pointermove', onMove);
          previewRoot.removeEventListener('pointerup', onEnd);
          previewRoot.removeEventListener('pointercancel', onEnd);
          if (!pullGesture) return;
          const dy = pullGesture.startY - endEvent.clientY;
          pullGesture.hintEl?.remove?.();
          const { sectionId: sid, text } = pullGesture;
          pullGesture = null;
          if (dy >= 28) {
            change(s => {
              let next = D.addUnit(s, { sectionId: sid, text, priority: 'required' });
              const created = next.units.at(-1);
              next = D.updateUnit(next, created.id, { variants: buildLocalVariants(text) });
              return next;
            });
            notify('Solidified sentence into a Solid Core pebble (Shift+Click pebble to soften).');
          }
        };
        previewRoot.addEventListener('pointermove', onMove);
        previewRoot.addEventListener('pointerup', onEnd);
        previewRoot.addEventListener('pointercancel', onEnd);
      });
    }

    function pebbleMarkup(unit, coverage) {
      const isSolid = unit.locked || unit.priority === 'required';
      const cls = isSolid ? 'pebble-solid' : unit.priority === 'optional' ? 'pebble-optional' : 'pebble-flexible';
      const poppedCls = recentlyPopped.has(unit.id) ? 'pebble-popped' : '';
      const icon = unit.locked ? '🔒' : isSolid ? '◆' : unit.priority === 'optional' ? '◌' : '●';
      const w = unitWords(unit, coverage);
      return `<button type="button" class="surrogate-pebble ${cls} ${poppedCls}" data-pebble-id="${unit.id}" draggable="${!unit.locked}" title="Click: cycle compression · Shift+Click: toggle Solid/Buoyant · Drag: move or shelve"><span aria-hidden="true">${icon}</span><span class="pebble-label">${escape(shortLabel(unit.variants[unit.level] || unit.variants[3]))}</span><span class="pebble-words">${w}w</span></button>`;
    }

    function render(counts = D.counts(getState())) {
      const state = getState();
      const coverage = D.unitCoverages(state);
      const shelfUnits = state.units.filter(u => u.sectionId === null);
      const scaleMax = Math.max(state.budget, counts.working, 1);

      const tanksHtml = state.sections.map((section, idx) => {
        const metrics = sectionMetrics(state, section, counts, coverage);
        const overSection = section.target > 0 && metrics.working > section.target;
        const hitCls = floorHitSection === section.id ? 'floor-hit' : '';
        const dividerHtml = idx < state.sections.length - 1
          ? `<button type="button" class="surrogate-divider" data-surrogate-divider="${idx}" aria-label="Squeeze or transfer between ${escape(section.title)} and ${escape(state.sections[idx + 1].title)}"><span class="surrogate-divider-grip">‖</span></button>`
          : '';
        return `<div class="surrogate-tank tank-tone-${idx % 6} ${overSection ? 'over-budget' : ''} ${hitCls}" data-surrogate-tank="${section.id}">
          <div class="tank-solid-floor" data-floor-for="${section.id}"></div>
          <div class="tank-liquid-fill" data-liquid-for="${section.id}"></div>
          <div class="tank-head">
            <span class="tank-title">${section.locked ? '🔒 ' : ''}${escape(section.title || 'Untitled')}</span>
            <span class="tank-metrics">${metrics.working}w / ${section.target}w</span>
          </div>
          <div class="tank-pebbles">${metrics.units.map(u => pebbleMarkup(u, coverage)).join('')}</div>
          <div class="tank-submeta">
            <span>◆ Core floor ${metrics.solidFloor}w</span>
            <span>≈ Fluid ${metrics.fluidWords}w</span>
          </div>
        </div>${dividerHtml}`;
      }).join('');

      root.innerHTML = `
        <div class="surrogate-toolbar">
          <div class="surrogate-legend">
            <span class="surrogate-legend-item"><i class="swatch-solid"></i> Solid Core (un-squeezable floor)</span>
            <span class="surrogate-legend-item"><i class="swatch-fluid"></i> Stylistic Liquid (drains first)</span>
            <span class="surrogate-legend-item"><i class="swatch-pebble"></i> Buoyant Pebble (pops up when squeezed · pull prose ↑ to solidify)</span>
          </div>
          <button type="button" class="surrogate-demo-btn" id="surrogate-load-demo">Load NSF 145w Grant Demo</button>
        </div>
        <div class="surrogate-shelf" id="surrogate-shelf" data-surrogate-shelf="true">
          <span class="surrogate-shelf-label">Buoyant Shelf (${shelfUnits.length})</span>
          ${shelfUnits.length
            ? shelfUnits.map(u => pebbleMarkup(u, coverage)).join('')
            : '<span class="surrogate-shelf-empty">Squeezed-out pebbles pop up here · or type a seed idea →</span>'}
          <span class="surrogate-seed-form">
            <input type="text" id="surrogate-seed-input" class="surrogate-seed-input" maxlength="400" placeholder="+ Type idea &amp; Enter to drop pebble">
          </span>
        </div>
        <div class="surrogate-track-wrap">
          <div class="surrogate-limit-marker" id="surrogate-limit-marker"><span class="surrogate-limit-badge">LIMIT ${state.budget}w</span></div>
          <div class="surrogate-track" id="surrogate-track">
            ${tanksHtml}
            <button type="button" class="surrogate-tail" id="surrogate-tail" title="Drop any pebble here or click to form a missing section">
              <strong>+ Form Section</strong>
              <span>Drop pebble or click</span>
            </button>
          </div>
        </div>`;

      recentlyPopped.clear();

      // Apply dynamic geometry via CSSOM (CSP style-src 'self' safe)
      const limitMarker = root.querySelector('[id="surrogate-limit-marker"]');
      if (limitMarker) {
        const pct = Math.min(100, Math.max(4, (state.budget / scaleMax) * 100));
        limitMarker.style.left = `${pct}%`;
      }

      state.sections.forEach(section => {
        const tank = root.querySelector(`[data-surrogate-tank="${section.id}"]`);
        const floorEl = root.querySelector(`[data-floor-for="${section.id}"]`);
        const liquidEl = root.querySelector(`[data-liquid-for="${section.id}"]`);
        if (!tank) return;
        const metrics = sectionMetrics(state, section, counts, coverage);
        const share = Math.max(8, (Math.max(section.target, metrics.working, 4) / scaleMax) * 100);
        tank.style.flex = `${share} 1 0%`;
        const denom = Math.max(section.target, metrics.working, 1);
        if (floorEl) floorEl.style.width = `${Math.min(100, (metrics.solidFloor / denom) * 100)}%`;
        if (liquidEl) liquidEl.style.height = `${Math.min(100, Math.max(14, (metrics.fluidWords / denom) * 100))}%`;
      });

      // Demo loader
      const demoBtn = root.querySelector('[id="surrogate-load-demo"]');
      if (demoBtn) {
        demoBtn.onclick = () => {
          change(() => buildAcademicDemoState(D));
          notify('Loaded NSF 145w Grant Demo (currently 164w). Drag ‖ handles left to drain liquid & pop soft pebbles!');
        };
      }

      // Seed input on shelf
      const seedInput = root.querySelector('[id="surrogate-seed-input"]');
      if (seedInput) {
        seedInput.onkeydown = e => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const val = seedInput.value.trim();
          if (!val) return;
          change(s => {
            let next = D.addUnit(s, { sectionId: null, text: val, priority: 'flexible' });
            const created = next.units.at(-1);
            next = D.updateUnit(next, created.id, { variants: buildLocalVariants(val) });
            return next;
          });
          notify('Added buoyant pebble to shelf — drag it into any section tank or onto + Form Section.');
        };
      }

      // Tail click / drop
      const tail = root.querySelector('[id="surrogate-tail"]');
      if (tail) {
        tail.onclick = () => formMissingSectionWithPebble(null);
        tail.addEventListener('dragover', e => { if (dragPebbleId) { e.preventDefault(); tail.classList.add('drop-active'); } });
        tail.addEventListener('dragleave', () => tail.classList.remove('drop-active'));
        tail.addEventListener('drop', e => {
          e.preventDefault();
          tail.classList.remove('drop-active');
          const id = dragPebbleId;
          dragPebbleId = null;
          if (id) formMissingSectionWithPebble(id);
        });
      }

      // Shelf drop (manual un-pack to shelf)
      const shelfEl = root.querySelector('[id="surrogate-shelf"]');
      if (shelfEl) {
        shelfEl.addEventListener('dragover', e => {
          if (!dragPebbleId) return;
          const u = getState().units.find(item => item.id === dragPebbleId);
          if (u && u.sectionId && u.priority !== 'required' && !u.locked) {
            e.preventDefault();
            shelfEl.classList.add('drop-active');
          }
        });
        shelfEl.addEventListener('dragleave', () => shelfEl.classList.remove('drop-active'));
        shelfEl.addEventListener('drop', e => {
          e.preventDefault();
          shelfEl.classList.remove('drop-active');
          const id = dragPebbleId;
          dragPebbleId = null;
          if (!id) return;
          try {
            const next = D.applyContent(getState(), [{ id, sectionId: null }]);
            recentlyPopped.add(id);
            stageExchange(next);
            notify('Moved pebble to Buoyant Shelf.');
          } catch (err) { notify(err.message, true); }
        });
      }

      // Section tank drops
      for (const tank of root.querySelectorAll('[data-surrogate-tank]')) {
        const sid = tank.dataset.surrogateTank;
        tank.addEventListener('dragover', e => {
          if (!dragPebbleId) return;
          e.preventDefault();
          tank.classList.add('drop-active');
        });
        tank.addEventListener('dragleave', () => tank.classList.remove('drop-active'));
        tank.addEventListener('drop', e => {
          e.preventDefault();
          tank.classList.remove('drop-active');
          const id = dragPebbleId;
          dragPebbleId = null;
          if (id) dropPebbleIntoSection(id, sid);
        });
      }

      // Pebble interactions (hover brushing, ghost callout, drag, click compression)
      for (const btn of root.querySelectorAll('[data-pebble-id]')) {
        const uid = btn.dataset.pebbleId;
        const unit = state.units.find(u => u.id === uid);
        if (!unit) continue;
        btn.onclick = e => cyclePebbleState(unit, e);
        btn.addEventListener('mouseenter', () => {
          if (unit.sectionId) highlight?.(unit, { scroll: false });
          else { hoveredShelfUnitId = uid; renderGhostCallout(); }
        });
        btn.addEventListener('mouseleave', () => {
          if (unit.sectionId) highlight?.(null);
          else { hoveredShelfUnitId = null; renderGhostCallout(); }
        });
        btn.addEventListener('dragstart', e => {
          dragPebbleId = uid;
          e.dataTransfer?.setData('text/plain', uid);
        });
        btn.addEventListener('dragend', () => { dragPebbleId = null; });
      }

      // Fluid Squeeze Handle dragging (`||`)
      for (const handle of root.querySelectorAll('[data-surrogate-divider]')) {
        const idx = Number(handle.dataset.surrogateDivider);
        handle.onpointerdown = e => {
          const current = getState();
          const leftSec = current.sections[idx];
          const rightSec = current.sections[idx + 1];
          if (!leftSec || !rightSec || leftSec.locked || rightSec.locked) return;
          e.preventDefault();
          handle.setPointerCapture?.(e.pointerId);
          const trackWidth = root.querySelector('[id="surrogate-track"]')?.getBoundingClientRect?.().width || 600;
          const startX = e.clientX;
          const snapshotState = JSON.parse(JSON.stringify(current));

          const onMove = ev => {
            const rawDelta = Math.round(((startX - ev.clientX) / trackWidth) * Math.max(snapshotState.budget, 100));
            const desiredLeft = Math.max(0, leftSec.target - rawDelta);
            const compressed = compressSectionToTarget(snapshotState, leftSec.id, desiredLeft);
            floorHitSection = compressed.hitFloor ? leftSec.id : null;
            compressed.popped.forEach(id => recentlyPopped.add(id));
            const actualDelta = Math.min(leftSec.target - compressed.clampedTarget, leftSec.target);
            const boundedDelta = Math.max(-rightSec.target, actualDelta);
            change(() => D.transfer(compressed.state, leftSec.id, rightSec.id, boundedDelta), { record: false });
          };
          const onFinish = () => {
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onFinish);
            handle.removeEventListener('pointercancel', onFinish);
            floorHitSection = null;
            render();
          };
          handle.addEventListener('pointermove', onMove);
          handle.addEventListener('pointerup', onFinish);
          handle.addEventListener('pointercancel', onFinish);
        };
      }

      setupManuscriptPullToSolidify();
    }

    function reset() {
      dragPebbleId = null;
      recentlyPopped.clear();
      floorHitSection = null;
      hoveredShelfUnitId = null;
    }

    return { render, reset };
  }

  global.WordShiftSurrogateBar = { create };
})(typeof globalThis !== 'undefined' ? globalThis : window);
