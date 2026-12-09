(function (global) {
  'use strict';

  const D = global.WordShiftDocument || (typeof require === 'function' && require('./document.js'));
  const escape = value => String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
  const rank = unit => unit.priority === 'optional' ? 0 : unit.priority === 'flexible' ? 1 : 2;
  const exact = unit => unit.locked;
  const core = unit => exact(unit) || unit.solid || unit.priority === 'required';
  const mayPop = unit => !core(unit) && !unit.keepPhrase && !unit.fluid?.protection?.phrases?.length;
  const words = text => D.count(text);
  const summarize = text => {
    const parts = text.trim().split(/\s+/);
    return parts.length <= 6 ? parts.join(' ') : parts.slice(0, 6).join(' ') + '…';
  };
  const label = (unit, passage) => unit.label || summarize(passage || unit.variants[3]);
  const present = (unit, range) => unit.sectionId === null ? range?.status === 'inventory' : range?.status === 'present';

  function wordOptions(unit, range) {
    return unit.variants.flatMap((text, level) => {
      if (level === unit.level) text = range.text;
      if (!text?.trim() || (unit.keepPhrase && !text.includes(unit.keepPhrase))) return [];
      const C = global.WordShiftContent;
      if (C && (!C.protectedWordsMatch(unit,text) || !C.knownMeaning(unit,text))) return [];
      return [{level, words:words(text)}];
    });
  }

  function measure(state, section, coverage = D.unitCoverages(state), counts = D.counts(state)) {
    const cards = state.units.filter(unit => unit.sectionId === section.id && present(unit, coverage[unit.id]))
      .map(unit => {
        const range = coverage[unit.id];
        const current = words(range.text);
        const options = section.locked || exact(unit) ? [{level:unit.level, words:current}] : wordOptions(unit, range);
        const minimum = Math.min(current, ...options.filter(o => o.level <= unit.level).map(o => o.words));
        return {unit, current, minimum, options, start:range.start};
      }).sort((a,b) => a.start - b.start);
    const working = counts.sections[section.id].working;
    const uncaptured = Math.max(0, working - cards.reduce((sum, card) => sum + card.current, 0));
    const compact = uncaptured + cards.reduce((sum, card) => sum + card.minimum, 0);
    const coreWords = cards.reduce((sum, card) => sum + (core(card.unit) ? card.minimum : 0), 0);
    const fluid = Math.max(0, working - compact);
    const resizable = cards.filter(card => card.options.some(option => option.words !== card.current));
    let densityLabel = '';
    if (resizable.length) {
      // The prototype divides five tiers into low, middle and high bands;
      // normalizing the workspace's four saved levels keeps the same bands.
      const average = resizable.reduce((sum, card) => sum + card.unit.level / 3, 0) / resizable.length;
      densityLabel = average <= 0.15 ? 'Telegraphic density' : average >= 0.775 ? 'Verbose framing' : 'Balanced prose';
    }
    let floor = section.locked ? working : uncaptured + cards.reduce((sum, card) => sum + (mayPop(card.unit) ? 0 : card.minimum), 0);
    const keepLast = cards.length > 0 && floor === 0 && counts.working === working;
    if (keepLast) floor = Math.min(...cards.map(c => c.minimum));
    const highDensity = resizable.length > 0 && fluid <= 3;
    return {cards, working, uncaptured, compact, floor, keepLast, fluid, coreWords, densityLabel, highDensity};
  }

  // Temporary overage is visible on the ruler. The author's allocation and model rewrite mode stay independent.
  function directEdit(state, ops) {
    if (!ops.length) return state;
    const next = D.applyContent({...state, mode:'free'}, ops);
    return {...next, mode:state.mode};
  }

  // Select one saved wording per card. Never issue two operations against the same anchor.
  function planResize(metrics, desired, {fit = false, ejectAt = 4} = {}) {
    const shrinking = desired < metrics.working;
    const ordered = metrics.cards.filter(c => !exact(c.unit))
      .sort((a,b) => (shrinking ? rank(a.unit) - rank(b.unit) : rank(b.unit) - rank(a.unit)) || a.start - b.start);
    let total = metrics.working;
    const changes = new Map();
    const selected = new Map(ordered.map(c => [c.unit.id, {level:c.unit.level, words:c.current}]));
    // Take a single detail step at a time across the section so all eligible cards
    // can shed framing before any idea is ejected.
    for (let step = 0; step < 3; step++) {
      for (const card of ordered) {
        const from = selected.get(card.unit.id);
        const choices = card.options.filter(o => shrinking ? o.level < from.level && o.words < from.words : o.level > from.level && o.words > from.words);
        const next = shrinking ? choices.at(-1) : choices[0];
        if (!next) continue;
        const proposed = total + next.words - from.words;
        const closer = Math.abs(proposed - desired) < Math.abs(total - desired);
        if (fit ? (shrinking ? total <= desired : proposed > desired) : !closer) continue;
        total = proposed;
        changes.set(card.unit.id, {id:card.unit.id, level:next.level});
        selected.set(card.unit.id, next);
      }
    }
    if (shrinking) {
      const min = metrics.working - ordered.reduce((n,c) => n + c.current - c.minimum, 0);
      let remaining = metrics.cards.length;
      if (!fit && desired < min - ejectAt) {
        for (const card of ordered) {
          if (total <= desired || !mayPop(card.unit) || (metrics.keepLast && remaining === 1)) continue;
          const chosen = selected.get(card.unit.id);
          total -= chosen.words;
          changes.set(card.unit.id, {id:card.unit.id, sectionId:null, level:chosen.level, shelfKind:'squeeze'});
          remaining--;
        }
      }
    }
    return [...changes.values()];
  }

  function resize(state, sectionId, desired, metrics) {
    const section = state.sections.find(s => s.id === sectionId);
    if (!section || section.locked) return state;
    return directEdit(state, planResize(metrics || measure(state, section), desired));
  }

  function move(state, id, destination) {
    const unit = state.units.find(u => u.id === id);
    if (!unit || unit.locked) throw new Error('Unlock the card before moving it.');
    const from = unit.sectionId;
    if (destination === from) return state;
    if (destination === null) {
      return D.applyContent(state, [{id, sectionId:null}]);
    }
    let next = state;
    const forming = destination === 'new';
    if (forming) {
      next = D.addSection(next);
      destination = next.sections.at(-1).id;
    }
    const section = next.sections.find(s => s.id === destination);
    if (!section || section.locked) throw new Error('Choose an unlocked destination section.');
    const capacity = words(D.workingText(next,destination));
    next = directEdit(next, [{id, sectionId:destination}]);
    if (from !== null && !forming) return next;
    if (forming || !capacity) return next;
    // Fit the incoming card and its neighbors together, including the incoming
    // card's shorter valid levels, before displacing a single resident idea.
    let metrics = measure(next, section);
    let compact = metrics.compact;
    const displaced = [];
    for (const card of metrics.cards.filter(c=>c.unit.id!==id && mayPop(c.unit)).sort((a,b)=>rank(a.unit)-rank(b.unit))) {
      if (compact <= capacity) break;
      displaced.push({id:card.unit.id, sectionId:null, shelfKind:'displaced'});
      compact -= card.minimum;
    }
    next = directEdit(next,displaced);
    if (displaced.length) metrics = measure(next,section);
    next = directEdit(next,planResize(metrics,capacity,{fit:true}));
    metrics = measure(next,section);
    if (metrics.working < capacity) next = directEdit(next,planResize(metrics,capacity,{fit:true}));
    return next;
  }

  function create({root, previewRoot, getState, change, startGesture, endGesture, cancelGesture,
      getRevision, notify, highlight, openVariants, isConnected, draftIdea, requestSectionTitle}) {
    if (!root) return null;
    document.body.classList.add('surrogate-enabled');
    let pointer = null, hovered = null, touched = new Set(), latest = null, suppressClick = false;
    let removeListeners = null, hint = null, targetNode = null, ideaRequest = null;
    const lookup = id => getState().units.find(u => u.id === id);
    const box = id => root.querySelector('[id="' + id + '"]');
    const guide = name => document.getElementById('guide-'+name)?.classList.add('is-done');

    function shelfSource(unit) {
      if (unit.sectionId) return null;
      const origin=unit.fluid?.shelfOrigin;
      const fluidId=origin?.sectionId ?? unit.fluid?.squeezedFrom?.sectionId;
      if (!fluidId) return null;
      const sectionId=fluidId.replace(/^sec-/,'section-');
      const title=getState().sections.find(s=>s.id===sectionId)?.title ?? origin?.title;
      if (title===undefined) return null;
      const verb=origin?.kind==='manual' ? 'Moved from' : origin?.kind==='displaced' ? 'Displaced from' : 'Squeezed from';
      return {sectionId,label:verb+' '+title};
    }

    function pebble(unit, coverage) {
      const range = coverage[unit.id];
      const text = range.text || unit.variants[unit.level];
      const solid = Boolean(unit.solid);
      const cls = solid ? 'pebble-solid' : unit.priority === 'optional' ? 'pebble-optional' : 'pebble-flexible';
      const icon = exact(unit) ? '▣' : solid ? '◆' : '⠿';
      const title = (exact(unit) ? 'Wording locked' : solid ? 'Solid core' : mayPop(unit) ? 'Soft pebble' : 'Protected content') + ' · ' + text + '\nF2: inspect wording and move this card.';
      const source=shelfSource(unit);
      const provenance = source ? `<span class="pebble-source">${escape(source.label)}</span>` : '';
      return `<button type="button" class="surrogate-pebble ${cls} ${touched.has(unit.id) ? 'pebble-popped' : ''}" data-pebble-id="${unit.id}" aria-keyshortcuts="F2" title="${escape(title)}"><span aria-hidden="true">${icon}</span><span class="pebble-label">${escape(label(unit,text))}</span><span class="pebble-words">${words(text)}w</span>${provenance}</button>`;
    }

    function scaleFor(counts, budget) {
      const base = Math.max(1, counts.working, budget);
      return Math.ceil(base + Math.max(12, base * .18));
    }

    function render(counts = D.counts(getState()), coverage, info) {
      const state = getState();
      coverage ??= D.unitCoverages(state);
      info ??= state.sections.map(s => measure(state,s,coverage,counts));
      const scale = pointer?.kind === 'divider' ? pointer.scale : scaleFor(counts,state.budget);
      const shelves = state.units.filter(u => u.sectionId === null && present(u,coverage[u.id]));
      const activeFocus = root.contains?.(document.activeElement) ? document.activeElement.dataset : null;
      const previousScroll = root.querySelector('.surrogate-chart-scroll')?.scrollLeft || 0;
      const previousSeed = box('surrogate-seed-input');
      const capturedSeed = previousSeed?.value || '';
      const seedFocused = previousSeed && document.activeElement === previousSeed;
      latest = {coverage,info,scale};
      const tank = (s,i) => {
        const m = info[i];
        if (!m.working) return '';
        const meter = m.densityLabel
          ? `<span class="tank-fluid" title="Words above the shortest available wording of the current blocks">Liquid fluff: +${m.fluid}w</span><span class="tank-high-density" title="The available wording is at or near its shortest length">High syntactic density</span>`
          : `<span>${s.locked ? 'Section locked' : m.cards.length ? 'No alternate lengths' : 'No detail levels'}</span>`;
        return `<div class="surrogate-tank tank-tone-${i%6}${m.highDensity ? ' is-dense' : ''}" data-surrogate-tank="${s.id}">
          <div class="tank-solid-floor" data-floor-for="${s.id}"></div><div class="tank-liquid-fill" data-liquid-for="${s.id}"></div>
          <div class="tank-head"><span class="tank-title">${i+1}. ${escape(s.title)}</span><span class="tank-metrics">${m.working}w</span></div>
          <div class="tank-pebbles">${m.cards.map(c=>pebble(c.unit,coverage)).join('')}</div>
          <div class="tank-submeta" id="tank-meter-${s.id}">${meter}${m.coreWords ? `<span class="tank-core" title="Minimum wording of the solid, required and wording-locked blocks">Core: ${m.coreWords}w</span>` : ''}</div>
          <button type="button" class="surrogate-divider" data-surrogate-divider="${s.id}" aria-label="Resize ${escape(s.title)} wording" aria-describedby="tank-meter-${s.id}" title="Drag left to compress or right to expand. Arrow keys change wording."${s.locked ? ' disabled' : ''}><span class="surrogate-divider-grip">‖</span></button></div>`;
      };
      const empty = state.sections.filter((s,i) => !info[i].working);
      const magnitude = 10 ** Math.floor(Math.log10(scale / 4));
      const interval = ([1,2,5,10].find(n => magnitude*n >= scale/5) || 10)*magnitude;
      const ticks = [];
      for (let n=0; n<scale; n+=interval) ticks.push(n);
      root.innerHTML = `<div class="surrogate-shelf" id="surrogate-shelf" data-surrogate-shelf="true">
        <div class="surrogate-shelf-head"><span class="surrogate-shelf-label">Squeezed-out &amp; scratchpad shelf</span><span class="surrogate-shelf-empty">Drag an idea into the manuscript</span></div>
        ${shelves.map(u=>pebble(u,coverage)).join('')}
        <span class="surrogate-seed-form"><input type="text" id="surrogate-seed-input" class="surrogate-seed-input" maxlength="400" aria-label="New shelf idea" title="Enter drafts a sentence with your model. Shift+Enter adds your wording as written." placeholder="+ Add idea · Enter"></span></div>
        <div class="surrogate-chart ${counts.working > state.budget ? 'is-over' : ''}"><div class="surrogate-toolbar"><span class="surrogate-section-label">Solid-fluid stacked bar</span>
        <span class="surrogate-legend"><span class="surrogate-legend-item"><i class="swatch-pebble"></i>Soft pebble</span><span class="surrogate-legend-item"><i class="swatch-solid"></i>Solid core</span></span></div>
        <div class="surrogate-chart-scroll surrogate-scroll"><div class="surrogate-track-wrap">
        <div class="surrogate-limit-marker" id="surrogate-limit-marker"><span class="surrogate-limit-badge">${state.budget} words limit</span></div>
        <div class="surrogate-track" id="surrogate-track">${state.sections.map(tank).join('')}<button type="button" class="surrogate-tail" id="surrogate-tail" aria-label="Form a new section"><strong>+ New section</strong><span>Drop a block here</span></button>${counts.working > state.budget ? '<div class="surrogate-overage" id="surrogate-overage"><span>Over budget +'+(counts.working-state.budget)+'w</span></div>' : ''}</div>
        <div class="surrogate-ruler" aria-hidden="true">${ticks.map(n=>`<span>${n}w</span>`).join('')}</div></div></div>
        ${empty.length ? `<div class="surrogate-empty-targets">${empty.map(s=>`<span class="surrogate-empty-tank" data-surrogate-tank="${s.id}">${escape(s.title)} · 0w</span>`).join('')}</div>` : ''}</div>`;
      const wrap = root.querySelector('.surrogate-track-wrap');
      const scroll = root.querySelector('.surrogate-chart-scroll');
      if (wrap) wrap.style.minWidth = Math.max(620, 138 * (state.sections.length - empty.length) + 110) + 'px';
      if (scroll) scroll.scrollLeft = previousScroll;
      const marker = box('surrogate-limit-marker');
      if (marker) marker.style.left = Math.min(100,state.budget/scale*100) + '%';
      const overage = box('surrogate-overage');
      if (overage) overage.style.left = marker.style.left;
      state.sections.forEach((s,i) => {
        const el = root.querySelector('[data-surrogate-tank="'+s.id+'"]');
        if (!el || !info[i].working) return;
        el.style.flex = '0 0 ' + (info[i].working/scale*100) + '%';
        const floor = root.querySelector('[data-floor-for="'+s.id+'"]');
        if (floor) floor.style.width = info[i].coreWords/info[i].working*100 + '%';
        const liquid = root.querySelector('[data-liquid-for="'+s.id+'"]');
        if (liquid) liquid.style.height = Math.max(8,info[i].fluid/info[i].working*100) + '%';
      });
      [...root.querySelectorAll('.surrogate-ruler span')].forEach((node,i) => {node.style.left=ticks[i]/scale*100+'%';});
      const seed = box('surrogate-seed-input');
      if (seed) {
        seed.value = capturedSeed;
        syncIdeaInput();
        if (seedFocused) seed.focus({preventScroll:true});
      }
      if (activeFocus?.surrogateDivider) root.querySelector('[data-surrogate-divider="'+activeFocus.surrogateDivider+'"]')?.focus({preventScroll:true});
      if (activeFocus?.pebbleId) root.querySelector('[data-pebble-id="'+activeFocus.pebbleId+'"]')?.focus({preventScroll:true});
      brush(hovered);
      touched.clear();
    }

    function brush(id) {
      hovered = id || null;
      if (!previewRoot) return;
      previewRoot.querySelectorAll('.surrogate-ghost-callout').forEach(node => node.remove());
      root.querySelectorAll('[data-pebble-id]').forEach(chip => chip.classList.toggle('is-highlighted', chip.dataset.pebbleId === id));
      const unit = id && lookup(id);
      highlight?.(unit?.sectionId ? unit : null);
      if (!unit || unit.sectionId) return;
      const origin = shelfSource(unit);
      const section = origin && previewRoot.querySelector('[data-preview-section="'+origin.sectionId+'"]');
      const ghost = document.createElement('aside');
      ghost.className = 'surrogate-ghost-callout';
      const quote = unit.anchor ?? unit.variants[unit.level];
      ghost.setAttribute('aria-label', origin?.label || 'Shelf idea');
      ghost.textContent = (origin?.label || 'Shelf idea') + ' · ' + words(quote) + ' words — ' + quote;
      (section || previewRoot).appendChild(ghost);
    }

    function watchBrush(node) {
      function cardAt(el) { return el?.closest?.('[data-pebble-id], [data-article-unit]'); }
      function fromEvent(e, entering) {
        if (pointer || (e.pointerType && e.pointerType === 'touch')) return;
        const el = cardAt(e.target);
        if (!el || el === cardAt(e.relatedTarget)) return;
        if (entering) {
          brush(el.dataset.pebbleId || el.dataset.articleUnit);
          guide('inspect');
        }
        else brush(null);
      }
      for (const name of ['pointerover','focusin']) node.addEventListener(name,e=>fromEvent(e,true));
      for (const name of ['pointerout','focusout']) node.addEventListener(name,e=>fromEvent(e,false));
    }

    function addWording(state, sectionId, text, solid, variants = global.WordShiftPassages?.variants(text)) {
      const next = D.addUnit(state, {sectionId, text});
      const id = next.units.find(u => !state.units.some(old => old.id === u.id)).id;
      return D.updateUnit(next,id,{solid,...(variants ? {variants} : {})});
    }

    function perform(operation, message) {
      const succeeded = change(operation);
      if (succeeded && message) notify(message);
      return succeeded;
    }

    function syncIdeaInput() {
      const field = box('surrogate-seed-input');
      field.readOnly = Boolean(ideaRequest);
      field.setAttribute('aria-busy', String(field.readOnly));
    }

    function addIdea(text, message, variants) {
      if (perform(state=>addWording(state,null,text,false,variants), message)) box('surrogate-seed-input').value = '';
    }

    async function generateIdea(idea) {
      if (!isConnected()) {
        notify('Connect a model to draft a sentence, or press Shift+Enter to add your wording as written.', true);
        return;
      }
      const controller = new AbortController();
      ideaRequest = controller;
      syncIdeaInput();
      notify('Drafting a sentence for the shelf…');
      let variants;
      try {
        variants = await draftIdea(idea, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) notify(error.message, true);
      } finally {
        if (ideaRequest === controller) {
          ideaRequest = null;
          syncIdeaInput();
        }
      }
      if (variants && !controller.signal.aborted) addIdea(variants[3], 'Added a drafted sentence to the shelf.', variants);
    }

    function cancelIdea() {
      if (!ideaRequest) return;
      ideaRequest.abort();
      ideaRequest = null;
      syncIdeaInput();
      notify('Idea draft cancelled. Press Enter to try again.');
    }

    function cycle(id, toggle) {
      const unit = lookup(id);
      if (!unit) return;
      if (unit.locked || getState().sections.find(s=>s.id===unit.sectionId)?.locked) {
        notify('Unlock the card or section to change its wording.');
        return;
      }
      if (toggle) {
        if (unit.priority === 'required') {notify('Must keep protects this core.');return;}
        if (!unit.sectionId) {notify('Place the card in a section to anchor it.');return;}
        perform(s => D.updateUnit(s,id,{solid:!unit.solid}), unit.solid ? 'Changed to a soft pebble.' : 'Anchored as a solid core.');
        return;
      }
      for (let i=1;i<4;i++) {
        const level = (unit.level + 4 - i) % 4;
        const text = unit.variants[level];
        if (text?.trim() && text.includes(unit.keepPhrase) && text !== latest.coverage[id]?.text) {
          perform(s=>directEdit(s,[{id,level}]));
          return;
        }
      }
      openVariants?.(id);
    }

    function nextWording(state, sectionId, direction) {
      const section = state.sections.find(s=>s.id===sectionId);
      if (!section || section.locked) return;
      const m = measure(state,section);
      const options = m.cards.filter(c=>!exact(c.unit)).flatMap(c=>c.options
        .filter(o=>direction < 0 ? o.level<c.unit.level && o.words<c.current : o.level>c.unit.level && o.words>c.current)
        .map(o=>({card:c,option:o,delta:Math.abs(o.words-c.current)})))
        .sort((a,b)=>a.delta-b.delta || rank(a.card.unit)-rank(b.card.unit));
      if (options.length) {
        const {card,option} = options[0];
        if (perform(s=>directEdit(s,[{id:card.unit.id,level:option.level}]))) guide('squeeze');
      } else if (direction < 0) {
        const soft = m.cards.filter(c=>mayPop(c.unit)).sort((a,b)=>rank(a.unit)-rank(b.unit))[0];
        if (soft && !(m.keepLast && m.cards.length===1)) {
          touched.add(soft.unit.id);
          if (perform(s=>directEdit(s,[{id:soft.unit.id,sectionId:null,shelfKind:'squeeze'}]),'Squeezed the softest remaining block onto the shelf.')) guide('squeeze');
        }
        else notify('Section minimum reached · '+m.working+' words.');
      } else notify('Full saved wording reached.');
    }

    root.addEventListener('keydown', e => {
      const focusedCard=e.target.closest?.('[data-pebble-id]');
      if (e.key==='F2' && focusedCard) {
        e.preventDefault();
        openVariants?.(focusedCard.dataset.pebbleId);
        return;
      }
      if (e.target.id === 'surrogate-seed-input' && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const text = e.target.value.trim();
        if (text && !ideaRequest) {
          if (e.shiftKey) addIdea(text, 'Added your wording to the shelf.');
          else generateIdea(text);
        }
        return;
      }
      const divider = e.target.closest?.('[data-surrogate-divider]');
      if (divider && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        nextWording(getState(),divider.dataset.surrogateDivider,e.key === 'ArrowLeft' ? -1 : 1);
      }
    });

    root.addEventListener('click', e => {
      if (suppressClick) return;
      const chip = e.target.closest?.('[data-pebble-id]');
      if (chip) cycle(chip.dataset.pebbleId, e.shiftKey);
      else if (e.target.closest?.('#surrogate-tail')) perform(s=>D.addSection(s,'New section'));
    });

    function sentenceAt(e, node, sectionId) {
      const source = D.workingText(getState(),sectionId);
      const caret = document.caretPositionFromPoint?.(e.clientX,e.clientY);
      const range = !caret && document.caretRangeFromPoint?.(e.clientX,e.clientY);
      const textNode = caret?.offsetNode || range?.startContainer;
      const copy = node.closest('[data-prose-offset]');
      if (!copy || !textNode || !copy.contains(textNode)) return '';
      const local = document.createRange();
      local.selectNodeContents(copy);
      local.setEnd(textNode,caret?.offset ?? range.startOffset);
      const offset = Number(copy.dataset.proseOffset) + local.toString().length;
      const segments = new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(source);
      const sentence = segments.containing(Math.max(0,Math.min(source.length-1,offset)));
      if (!sentence) return '';
      let start=sentence.index, end=start+sentence.segment.length;
      for (const range of Object.values(latest.coverage)) {
        if (range.sectionId!==sectionId || range.start<0) continue;
        if (range.end<=offset) start=Math.max(start,range.end);
        else if (range.start>=offset) end=Math.min(end,range.start);
        else return '';
      }
      return source.slice(start,end).trim();
    }

    function destinationAt(x,y) {
      const el = document.elementFromPoint(x,y)?.closest('[data-surrogate-tank], [data-surrogate-shelf], #surrogate-tail, [data-preview-section]');
      if (!el || (!root.contains(el) && !previewRoot?.contains(el))) return null;
      return {node:el, id:el.dataset.surrogateTank || el.dataset.previewSection || (el.id === 'surrogate-tail' ? 'new' : null)};
    }

    function showHint(x,y,text) {
      if (!hint) {
        hint=document.createElement('div');
        hint.className='upward-pull-hint surrogate-drop-hint';
        hint.style.pointerEvents='none';
        document.body.appendChild(hint);
      }
      hint.textContent=text;
      hint.style.left=Math.max(8,Math.min(global.innerWidth-180,x+12))+'px';
      hint.style.top=Math.max(4,y-36)+'px';
    }

    function departingChips(before, after) {
      const sources = [];
      touched = new Set();
      for (const unit of after.units) {
        if (unit.sectionId || !before.units.some(old=>old.id===unit.id && old.sectionId)) continue;
        touched.add(unit.id);
        const chip = root.querySelector('[data-pebble-id="'+unit.id+'"]');
        if (chip) sources.push({id:unit.id, rect:chip.getBoundingClientRect()});
      }
      return sources;
    }

    function animateArrivals(sources) {
      if (global.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      for (const {id,rect} of sources) {
        const destination = root.querySelector('[data-pebble-id="'+id+'"]');
        if (!destination?.animate) continue;
        const end = destination.getBoundingClientRect();
        const dx = rect.left-end.left, dy = rect.top-end.top;
        destination.animate([
          {transform:'translate('+dx+'px,'+dy+'px) scale(.9)', opacity:.75},
          {transform:'translate('+dx*.45+'px,'+(dy*.35-15)+'px)', opacity:1, offset:.55},
          {transform:'translate(0,0)'}
        ],{duration:340,easing:'ease-out'});
      }
    }

    function clearPointer() {
      removeListeners?.();
      removeListeners = null;
      if (pointer?.capture?.hasPointerCapture?.(pointer.pointerId)) pointer.capture.releasePointerCapture(pointer.pointerId);
      hint?.remove();
      hint = null;
      targetNode?.classList.remove('drop-active');
      targetNode = null;
      root.querySelector('.floor-hit')?.classList.remove('floor-hit');
      document.body.classList.remove('surrogate-dragging');
      pointer = null;
    }

    function bindPointer(p) {
      pointer = p;
      // The app redraws the manuscript and replaces the handle as wording changes.
      // The window, unlike those nodes, survives every redraw.
      const moveHandler = e => {
        if (e.pointerId !== p.pointerId) return;
        if (getRevision && p.revision !== getRevision()) {clearPointer(); return;}
        const dx=e.clientX-p.x, dy=e.clientY-p.y;
        if (!p.active && Math.hypot(dx,dy)<5) return;
        if (!p.active) {
          if (p.kind==='prose' && (dy>=0 || Math.abs(dx)>-dy)) {clearPointer();return;}
          p.active=true;
          brush(null);
          document.body.classList.add('surrogate-dragging');
          p.capture = p.source === 'bar' ? root : previewRoot;
          p.capture.setPointerCapture?.(p.pointerId);
          if (p.kind === 'divider') {
            p.base = getState();
            startGesture();
          }
        }
        e.preventDefault();
        if (p.kind === 'divider') {
          const desired=p.metrics.working+Math.round(dx/p.width*p.scale);
          if (p.last === desired) return;
          p.last=desired;
          try {
            const ops=planResize(p.metrics,desired);
            const key=JSON.stringify(ops);
            if (key!==p.operationKey) {
              const next=directEdit(p.base,ops);
              const departing=departingChips(getState(),next);
              change(()=>next,{record:false});
              animateArrivals(departing);
              p.operationKey=key;
            }
            p.revision=getRevision?.();
            const hit=desired < p.metrics.floor;
            const tank=root.querySelector('[data-surrogate-tank="'+p.section+'"]');
            tank?.classList.toggle('floor-hit',hit);
            if (tank?.classList.contains('surrogate-tank')) {
              const max=p.metrics.working+p.metrics.cards.reduce((extra,c)=>extra+Math.max(0,...c.options.map(o=>o.words-c.current)),0);
              const span=Math.max(p.metrics.floor,Math.min(desired,max));
              tank.style.flexBasis=span/p.scale*100+'%';
            }
            const actual=words(D.workingText(getState(),p.section));
            const popped=ops.filter(op=>op.sectionId===null).length;
            showHint(e.clientX,e.clientY,hit ? 'Section minimum · '+actual+' words' : actual+' words'+(popped ? ' · '+popped+' on shelf' : ''));
          } catch(error) {
            clearPointer();
            cancelGesture();
            notify(error.message,true);
          }
        } else {
          targetNode?.classList.remove('drop-active');
          const dest=destinationAt(e.clientX,e.clientY);
          targetNode=dest?.node || null;
          targetNode?.classList.add('drop-active');
          const solidify=p.source==='article' && dy < -27 && !dest?.node.closest('.surrogate-track, .surrogate-shelf');
          const text=solidify ? 'Release to anchor this passage' : p.text || (p.unit && label(p.unit));
          showHint(e.clientX,e.clientY,text);
        }
      };
      const finish = e => {
        if (e.pointerId !== p.pointerId) return;
        if (!p.active) {clearPointer();return;}
        if (p.kind==='divider' && p.last !== p.metrics.working+Math.round((e.clientX-p.x)/p.width*p.scale)) {
          moveHandler(e);
          if (!pointer) return;
        }
        const dy=e.clientY-p.y;
        const dest=p.kind==='divider' ? null : destinationAt(e.clientX,e.clientY);
        clearPointer();
        suppressClick=true;
        global.setTimeout(()=>{suppressClick=false;},0);
        if (getRevision && p.revision !== getRevision()) return;
        if (p.kind==='divider') {
          if (words(D.workingText(getState(),p.section)) !== p.metrics.working) guide('squeeze');
          endGesture();
          render();
          return;
        }
        if (p.kind==='prose') {
          if (dy <= -28 && !getState().sections.find(s=>s.id===p.section)?.locked) {
            if (perform(s=>addWording(s,p.section,p.text,true),'Anchored this passage as a solid core.')) guide('inspect');
          }
          return;
        }
        if (p.source === 'article' && dy <= -28 && !dest) {
          if (perform(s=>D.updateUnit(s,p.unit.id,{solid:true}),'Anchored this passage as a solid core.')) guide('inspect');
        } else if (dest && p.unit.sectionId !== dest.id) {
          const message = dest.id === null ? 'Moved the block to the shelf.' : 'Moved the block to its destination.';
          let departing=[];
          if (perform(s=>{
            const next=move(s,p.unit.id,dest.id);
            departing=departingChips(s,next);
            return next;
          },message)) {
            animateArrivals(departing);
            guide('move');
            if (dest.id === 'new') requestSectionTitle?.(getState().sections.at(-1).id);
          }
        }
      };
      const cancel = () => {
        clearPointer();
        if (p.active && p.kind==='divider' && (!getRevision || p.revision===getRevision())) cancelGesture();
      };
      const cancelEvent = e => {if(e.pointerId===p.pointerId) cancel();};
      const keyEvent = e => {if(e.key==='Escape'){e.preventDefault();cancel();}};
      global.addEventListener('pointermove',moveHandler,{passive:false});
      global.addEventListener('pointerup',finish);
      global.addEventListener('pointercancel',cancelEvent);
      global.addEventListener('blur',cancel);
      global.addEventListener('keydown',keyEvent);
      removeListeners=()=>{
        global.removeEventListener('pointermove',moveHandler);
        global.removeEventListener('pointerup',finish);
        global.removeEventListener('pointercancel',cancelEvent);
        global.removeEventListener('blur',cancel);
        global.removeEventListener('keydown',keyEvent);
      };
    }

    function begin(e,source) {
      if (e.button!==0 || e.isPrimary===false || pointer || (source==='article' && e.target.closest('del'))) return;
      const base=getState();
      const p={source,base,x:e.clientX,y:e.clientY,pointerId:e.pointerId,active:false,revision:getRevision?.()};
      const divider=e.target.closest('[data-surrogate-divider]');
      if (divider) {
        const id=divider.dataset.surrogateDivider;
        const section=base.sections.find(s=>s.id===id);
        const track=box('surrogate-track');
        if (!section || section.locked || !track?.getBoundingClientRect().width) return;
        e.preventDefault();
        divider.focus({preventScroll:true});
        bindPointer({...p,kind:'divider',section:id,metrics:measure(base,section),scale:latest.scale,width:track.getBoundingClientRect().width});
        return;
      }
      const chip=e.target.closest('[data-pebble-id], [data-article-unit]');
      if (chip) {
        const unit=lookup(chip.dataset.pebbleId || chip.dataset.articleUnit);
        if (unit && !unit.locked && !base.sections.find(s=>s.id===unit.sectionId)?.locked) bindPointer({...p,kind:'block',unit});
        return;
      }
      if (source==='article') {
        const section=e.target.closest('[data-preview-section]')?.dataset.previewSection;
        if (!section || base.sections.find(s=>s.id===section)?.locked || !e.target.closest('[data-prose-offset]')) return;
        const text=sentenceAt(e,e.target,section);
        if (text) bindPointer({...p,kind:'prose',section,text});
      }
    }

    for (const [node,source] of [[root,'bar'],[previewRoot,'article']]) {
      if (!node) continue;
      watchBrush(node);
      node.addEventListener('pointerdown',e=>begin(e,source));
      node.addEventListener('click',e=>{if(suppressClick){e.preventDefault();e.stopPropagation();}},true);
      node.addEventListener('dragstart',e=>{if(pointer) e.preventDefault();});
    }

    function reset() {
      clearPointer();
      cancelIdea();
      touched.clear();
      hovered=null;
      for (const name of ['squeeze','move','inspect']) document.getElementById('guide-'+name)?.classList.remove('is-done');
    }
    return {render,reset,cancelIdea};
  }

  const api={create,measure,resize,move};
  global.WordShiftSurrogateBar=api;
  if (typeof module!=='undefined' && module.exports) module.exports=api;
})(typeof globalThis!=='undefined' ? globalThis : window);
