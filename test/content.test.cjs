const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');

function example() {
  let state = D.importText('# Background\nWaiting times varied across individual study sites.\n\n# Methods\nWe surveyed adults.\n\n# Results\nResponses improved overall.');
  state = D.addUnit(state, { sectionId: 'section-1', text: 'Waiting times varied across individual study sites.' });
  state = D.updateUnit(state, 'unit-1', { variants: ['Waits varied.', '', '', state.units[0].variants[3]], coverageNotes: ['Drops the comparison across study sites.', '', '', ''] });
  state = D.addUnit(state, { sectionId: 'section-3', text: 'Responses improved overall.', priority: 'optional' });
  state = D.addUnit(state, { sectionId: null, text: 'Recruitment used local registries.' });
  return state;
}
const pack = { id: 'unit-3', sectionId: 'section-2' };
const shorten = { id: 'unit-1', level: 0 };
const shelve = { id: 'unit-2', sectionId: null };
const card = (id, source, priority = 'flexible') => ({ id, wording: source, source, priority, keepPhrase: '' });

test('card locks persist and protect placement, wording and annotations independently of priority', () => {
  const state = D.updateUnit(example(), 'unit-1', { locked: true });
  assert.equal(state.units[0].priority, 'flexible');
  assert.equal(D.validate(JSON.parse(D.serialize(state))).units[0].locked, true);
  for (const op of [shorten, { id: 'unit-1', sectionId: null }, { id: 'unit-1', sectionId: 'section-2' }, { id: 'unit-1', beforeId: null }]) {
    assert.throws(() => D.previewContent(state, [op]), /Unlock this content unit/);
    assert.throws(() => D.applyContent(state, [op]), /Unlock this content unit/);
  }
  assert.throws(() => D.removeSection(state, 'section-1'), /Unlock the content units/);
  assert.throws(() => D.removeUnit(state, 'unit-1'), /Unlock this content unit/);
  assert.throws(() => D.updateUnit(state, 'unit-1', { variants: state.units[0].variants }), /Unlock this content unit/);
  const edited = D.setText(state, 'section-1', 'Author changed the source directly.');
  assert.equal(D.unitCoverage(edited, 'unit-1').status, 'missing');
  assert.throws(() => D.reconcileUnit(edited, 'unit-1'), /Unlock this content unit/);
  assert.equal(D.unitCoverage(D.reconcileUnit(D.updateUnit(edited, 'unit-1', { locked: false }), 'unit-1'), 'unit-1').status, 'inventory');
  assert.ok(D.applyContent(D.updateUnit(state, 'unit-1', { locked: false }), [shorten]));
  assert.throws(() => D.updateUnit(state, 'unit-1', { locked: 'true' }), /boolean/);
  const legacy = JSON.parse(D.serialize(state));
  delete legacy.units[0].locked;
  assert.equal(D.validate(legacy).units[0].locked, false);
  const condensed = D.applyContent(example(), [shorten]);
  assert.throws(() => D.updateUnit(condensed, 'unit-1', { variants: ['Waits varied.', '', '', '  '] }), /Full wording/);
});

test('exchange measures the actual combined candidate and stages all selected changes for review', () => {
  const state = example(), saved = D.serialize(state);
  const addition = D.previewContent(state, [pack]);
  assert.equal(addition.delta, 4);
  assert.equal(addition.remaining, -4);
  assert.equal(addition.canApply, false);
  assert.throws(() => D.applyContent(state, [pack]), /make room/);
  const plan = [pack, shorten, shelve], preview = D.previewContent(state, plan);
  assert.deepEqual(preview.sections.map(s => s.id), ['section-1', 'section-2', 'section-3']);
  assert.equal(preview.canApply, true);
  assert.equal(preview.delta, 4 - 5 - 3);
  assert.equal(D.serialize(state), saved, 'candidate exploration never mutates the document');
  const staged = D.applyContent(state, plan);
  assert.deepEqual(staged.sections, state.sections, 'accepted text and section targets survive a staged plan');
  for (const { id, after } of preview.sections) assert.equal(D.workingText(staged, id), after);
  assert.equal(D.counts(staged).working, preview.afterWords);
  assert.equal(D.counts(D.acceptAll(staged)).accepted, preview.afterWords);
  assert.deepEqual(D.validate(JSON.parse(D.serialize(staged))), staged);
  assert.deepEqual(D.contentConstraints(staged), {
    'section-1': { keep: [], omit: ['Waiting times varied across individual study sites.'], cards: [card('unit-1', 'Waits varied.')] },
    'section-2': { keep: [], omit: [], cards: [card('unit-3', 'Recruitment used local registries.')] },
    'section-3': { keep: [], omit: ['Responses improved overall.'], cards: [] }
  });
  assert.equal(D.workingText(D.applyContent(D.setMode(state, 'free'), [pack]), 'section-2').includes('Recruitment'), true);
});

test('coverage explains a rejected resize, pack and omission, then can reconnect each to the reviewed wording', () => {
  const state = example();
  let reviewed = D.rejectAll(D.applyContent(state, [pack, shorten, shelve]));
  assert.deepEqual(reviewed.sections, state.sections);
  assert.equal(D.unitCoverage(reviewed, 'unit-1').status, 'displaced');
  assert.equal(D.unitCoverage(reviewed, 'unit-2').status, 'displaced');
  assert.equal(D.unitCoverage(reviewed, 'unit-3').status, 'missing');
  assert.throws(() => D.contentConstraints(reviewed), /Reconnect/);
  assert.throws(() => D.applyContent(reviewed, [shorten]), /Reconnect/);
  for (const id of ['unit-1', 'unit-2', 'unit-3']) reviewed = D.reconcileUnit(reviewed, id);
  assert.equal(D.unitCoverage(reviewed, 'unit-3').status, 'inventory');
  assert.equal(D.unitCoverage(reviewed, 'unit-2').sectionId, 'section-3');
  assert.equal(D.unitCoverage(reviewed, 'unit-1').level, 3);
  assert.deepEqual(D.contentConstraints(reviewed)['section-1'].cards, [card('unit-1', state.units[0].variants[3])]);
});

test('manual edits surface ambiguous and missing cards without replacing unrelated passages', () => {
  let state = example();
  const first = state.units[0].variants[3];
  state = D.setText(state, 'section-1', first + ' ' + first);
  assert.equal(D.unitCoverage(state, 'unit-1').status, 'ambiguous');
  assert.throws(() => D.reconcileUnit(state, 'unit-1'), /unique/);
  assert.throws(() => D.applyContent(state, [shorten]), /Reconnect/);
  state = D.setText(state, 'section-1', 'A different introduction.');
  assert.equal(D.unitCoverage(state, 'unit-1').status, 'missing');
  state = D.reconcileUnit(state, 'unit-1');
  assert.equal(D.unitCoverage(state, 'unit-1').status, 'inventory');
  assert.equal(D.workingText(state, 'section-1'), 'A different introduction.');
});

test('packing respects passage order, untracked prose, section locks and required wording', () => {
  let state = D.importText('# A\nFirst. Bridging prose. Last.\n\n# B\nAn untouched introduction.');
  state = D.addUnit(state, { sectionId: 'section-1', text: 'Last.', priority: 'required' });
  state = D.addUnit(state, { sectionId: 'section-1', text: 'First.' });
  assert.deepEqual(state.units.map(u => u.id), ['unit-2', 'unit-1'], 'capture order may differ from article order');
  assert.throws(() => D.applyContent(state, [{ id: 'unit-1', sectionId: null }]), /required/);
  assert.throws(() => D.removeSection(state, 'section-1'), /required/);
  assert.throws(() => D.applyContent(D.updateSection(state, 'section-2', { locked: true }), [{ id: 'unit-1', sectionId: 'section-2' }]), /Unlock/);
  assert.throws(() => D.applyContent(D.updateSection(state, 'section-1', { locked: true }), [{ id: 'unit-1', sectionId: 'section-2' }]), /Unlock/);
  state = D.applyContent(state, [{ id: 'unit-1', sectionId: 'section-1', beforeId: 'unit-2' }]);
  assert.equal(D.workingText(state, 'section-1'), 'Last. First. Bridging prose.');
  assert.deepEqual(D.contentConstraints(state)['section-1'].cards, [card('unit-1', 'Last.', 'required'), card('unit-2', 'First.')]);
  state = D.applyContent(state, [{ id: 'unit-1', sectionId: 'section-2' }]);
  assert.equal(D.workingText(state, 'section-2'), 'An untouched introduction.\n\nLast.');
  assert.ok(D.workingText(state, 'section-1').includes('Bridging prose.'));
  assert.deepEqual(D.contentConstraints(state)['section-1'], { keep: [], omit: ['Last.'], cards: [card('unit-2', 'First.')] });
  const removed = D.removeSection(state, 'section-1');
  assert.equal(removed.units.find(u => u.id === 'unit-2').sectionId, null);
  assert.deepEqual(removed.units.find(u => u.id === 'unit-1').omissions, []);
});

test('required content can be condensed with explicitly supplied wording; alternate ideas remain local', () => {
  let state = D.importText('Timing improved in the pilot, without statistical significance.');
  state = D.addUnit(state, { sectionId: 'section-1', text: state.sections[0].text, priority: 'required' });
  state = D.updateUnit(state, 'unit-1', { variants: ['Timing improved nonsignificantly.', '', '', state.sections[0].text] });
  state = D.addUnit(state, { sectionId: null, text: 'Personal note for a future version.' });
  state = D.applyContent(state, [{ id: 'unit-1', level: 0 }]);
  assert.deepEqual(D.contentConstraints(state), { 'section-1': { keep: [], omit: ['Timing improved in the pilot, without statistical significance.'], cards: [card('unit-1', 'Timing improved nonsignificantly.', 'required')] } });
  assert.equal(state.units[0].priority, 'required');
  assert.equal(state.sections[0].text, 'Timing improved in the pilot, without statistical significance.');
});

test('a protected qualification can survive a resize in a shorter author-approved sentence', () => {
  const source = 'Response time fell in the pilot, without statistical significance.';
  let state = D.addUnit(D.importText(source), { sectionId: 'section-1', text: source });
  state = D.updateUnit(state, 'unit-1', { keepPhrase: 'without statistical significance', variants: [
    'Response time fell.', 'Faster, without statistical significance.', '', source
  ] });
  assert.throws(() => D.applyContent(state, [{ id: 'unit-1', level: 0 }]), /protected phrase/);
  const condensed = D.applyContent(state, [{ id: 'unit-1', level: 1 }]);
  assert.equal(D.workingText(condensed, 'section-1'), 'Faster, without statistical significance.');
  assert.equal(D.validate(JSON.parse(D.serialize(condensed))).units[0].keepPhrase, 'without statistical significance');
  assert.throws(() => D.updateUnit(condensed, 'unit-1', { keepPhrase: 'the pilot' }), /selected wording and the Full/);
});

test('a rejected prefix contraction and an incompatible rewrite cannot masquerade as the compact level', () => {
  const full = 'Main finding. Limitation.', short = 'Main finding.';
  let state = D.addUnit(D.importText(full), { sectionId: 'section-1', text: full });
  state = D.updateUnit(state, 'unit-1', { variants: [short, '', '', full] });
  state = D.applyContent(state, [{ id: 'unit-1', level: 0 }]);
  assert.deepEqual(D.contentConstraints(state)['section-1'], { keep: [], omit: [full], cards: [card('unit-1', short)] });
  assert.throws(() => D.stage(state, [{ id: 'section-1', text: full }]), /omitted/);
  assert.throws(() => D.stage(state, [{ id: 'section-1', text: short + ' ' + short }]), /packed/);
  assert.equal(D.unitCoverage(D.rejectAll(state), 'unit-1').status, 'displaced');
  const restored = D.reconcileUnit(D.rejectAll(state), 'unit-1');
  assert.equal(restored.units[0].level, 3);
  assert.deepEqual(D.contentConstraints(restored)['section-1'], { keep: [], omit: [], cards: [card('unit-1', full)] });
});

test('an unrelated richer variant already present in the same section never becomes forbidden wording', () => {
  const full = 'Site-level delays varied widely.', compact = 'Delays varied.', other = 'Old reports varied.';
  let state = D.addUnit(D.importText(full + ' ' + other), { sectionId: 'section-1', text: full });
  state = D.updateUnit(state, 'unit-1', { variants: [compact, '', other, full] });
  state = D.applyContent(state, [{ id: 'unit-1', level: 0 }]);
  assert.deepEqual(D.contentConstraints(state)['section-1'], { keep: [], omit: [full], cards: [card('unit-1', compact)] });
  const staged = D.stage(state, [{ id: 'section-1', text: compact + ' Sources agree. ' + other }]);
  assert.equal(D.unitCoverage(staged, 'unit-1').status, 'present');
});

test('an ambiguous annotation can be removed without touching the accepted draft or pending text', () => {
  let state = example();
  const full = state.units[0].variants[3];
  state = D.setText(state, 'section-1', full + ' Again: ' + full);
  state = D.applyContent(state, [shelve]);
  assert.equal(D.unitCoverage(state, 'unit-1').status, 'ambiguous');
  assert.throws(() => D.addUnit(state, { sectionId: 'section-1', text: 'Again: ' + full }), /overlaps/);
  const removed = D.removeUnit(state, 'unit-1');
  assert.deepEqual(removed.sections, state.sections);
  assert.deepEqual(removed.draft, state.draft);
  assert.deepEqual(removed.units, state.units.filter(unit => unit.id !== 'unit-1'));
  assert.ok(D.contentConstraints(removed));
  assert.throws(() => D.removeUnit(removed, 'unit-1'), /no longer/);
});

test('stale, overlapping, conflicting and invalid inputs fail atomically', () => {
  const state = example(), saved = D.serialize(state);
  assert.throws(() => D.addUnit(state, { sectionId: 'section-1', text: 'study' }), /overlaps/);
  assert.throws(() => D.addUnit(state, { sectionId: 'section-2', text: 'not in draft' }), /unique/);
  assert.throws(() => D.applyContent(state, [shorten, shorten]), /one change/);
  assert.throws(() => D.applyContent(state, [{ id: 'unit-1', level: 1 }]), /available/);
  assert.throws(() => D.applyContent(state, [{ id: 'unit-1', beforeId: 'unit-1' }]), /another card/);
  const collision = D.updateUnit(state, 'unit-1', { variants: ['Intro.', '', '', state.units[0].variants[3]] });
  const duplicate = D.setText(collision, 'section-1', 'Intro. ' + collision.sections[0].text);
  assert.throws(() => D.applyContent(duplicate, [shorten]), /duplicate/);
  assert.throws(() => D.updateUnit(state, 'unit-1', { variants: ['Hi', '', '', 'changed in place'] }), /packed wording/);
  assert.throws(() => D.validate({ ...state, units: [state.units[0], state.units[0]] }), /duplicate/);
  assert.throws(() => D.validate({ ...state, units: [{ ...state.units[0], id: '__proto__' }] }), /ID/);
  assert.throws(() => D.validate({ ...state, units: [{ ...state.units[0], variants: ['x'.repeat(12001), '', '', 'x'] }] }), /12000/);
  assert.equal(D.serialize(state), saved);
  const legacy = { ...state };
  delete legacy.units;
  assert.deepEqual(D.validate(legacy).units, []);
});

test('rewrite evidence keeps semantic sources independent of the actual passages used for the next exchange', () => {
  const source = 'Eighteen students chose the room.', flexible = 'The interface shows floors.', locked = 'Exactly 24 participated.';
  let state = D.setMode(D.importText('# Results\n' + [source, flexible, locked].join(' ') + '\n\n# Discussion\nNext steps.'), 'free');
  state = D.addUnit(state, { sectionId: 'section-1', text: source, priority: 'required' });
  state = D.updateUnit(state, 'unit-1', { variants: ['18 chose it.', '', '', source] });
  state = D.addUnit(state, { sectionId: 'section-1', text: flexible });
  state = D.updateUnit(state, 'unit-2', { keepPhrase: 'floors' });
  state = D.addUnit(state, { sectionId: 'section-1', text: locked });
  state = D.updateUnit(state, 'unit-3', { locked: true });
  const result = 'The room was selected by 18 students.', context = 'Users can compare floors.';
  const text = [context, locked, result, 'Two floors were available.'].join(' ');
  const anchors = [{ id: 'unit-1', text: result }, { id: 'unit-2', text: context }];
  const rewrite = (doc, first) => D.stage(doc, [{ id: 'section-1', ...first }, { id: 'section-2', text: 'Next steps.' }]);
  const saved = D.serialize(state);
  assert.throws(() => rewrite(state, { text }), /packed content card/);
  assert.throws(() => rewrite(state, { text: text.replace(locked, 'We had 24 participants.'), anchors }), /locked/);
  assert.throws(() => rewrite(state, { text, anchors: [{ ...anchors[0], text: '' }, anchors[1]] }), /missing evidence/);
  assert.throws(() => rewrite(state, { text, anchors: [anchors[0], { ...anchors[1], text: 'Users' }] }), /protected phrase/);
  assert.throws(() => rewrite(state, { text, anchors: [anchors[0], { ...anchors[1], text: 'floors' }] }), /unique passage/);
  assert.throws(() => rewrite(state, { text, anchors: [anchors[0], anchors[0]] }), /invalid card evidence/);
  assert.throws(() => rewrite(state, { text, anchors: [{ ...anchors[0], text: locked }, anchors[1]] }), /unique passage/);
  assert.equal(D.serialize(state), saved);
  state = D.validate(JSON.parse(D.serialize(rewrite(state, { text, anchors }))));
  assert.deepEqual(D.unitCoverage(state, 'unit-1'), {
    status: 'present', sectionId: 'section-1', level: 3, start: text.indexOf(result), end: text.indexOf(result) + result.length, text: result
  });
  const plan = D.contentConstraints(state)['section-1'];
  assert.deepEqual(plan.keep, [locked]);
  assert.deepEqual(plan.cards.map(c => [c.wording, c.source, c.keepPhrase]), [[context, flexible, 'floors'], [result, source, '']]);
  assert.deepEqual(state.units[0].variants, ['18 chose it.', '', '', source]);
  const pinned = D.updateUnit(state, 'unit-1', { locked: true });
  assert.deepEqual(D.contentConstraints(pinned)['section-1'].keep, [locked, result]);
  assert.deepEqual(D.contentConstraints(pinned)['section-1'].lockedCards, [{ id: 'unit-1', source, wording: result }]);
  assert.throws(() => rewrite(pinned, { text: text.replace(result, source), anchors: [anchors[1]] }), /locked/);
  const rejectedLock = D.contentConstraints(D.rejectAll(pinned))['section-1'];
  assert.deepEqual(rejectedLock.keep, [source, locked]);
  assert.deepEqual(rejectedLock.lockedCards, [{ id: 'unit-1', source, wording: source }]);
  const reviewed = D.acceptAll(state);
  const contracted = D.applyContent(reviewed, [{ id: 'unit-1', level: 0 }]);
  const undoSize = D.rejectAll(D.validate(JSON.parse(D.serialize(contracted))));
  assert.equal(D.unitCoverage(undoSize, 'unit-1').status, 'displaced');
  const rebound = D.reconcileUnit(undoSize, 'unit-1');
  assert.equal(D.unitCoverage(rebound, 'unit-1').text, result);
  assert.equal(D.unitCoverage(rebound, 'unit-1').level, 3);
  const moved = D.applyContent(reviewed, [{ id: 'unit-1', sectionId: 'section-2' }]);
  assert.ok(D.workingText(moved, 'section-2').endsWith(result));
  assert.equal(D.workingText(moved, 'section-1').includes(result), false);
  assert.deepEqual(D.contentConstraints(moved)['section-1'].omit, [result]);
  const resized = D.applyContent(moved, [{ id: 'unit-1', level: 0 }]);
  assert.equal(D.unitCoverage(resized, 'unit-1').text, '18 chose it.');
  assert.equal(D.contentConstraints(resized)['section-2'].cards[0].source, '18 chose it.');
});

test('repeat generations and individual reviews preserve the correct accepted and working card wording', () => {
  const original = 'Many readers compared floors.', rewrite = 'Readers checked floor numbers.', next = 'Readers reviewed each floor.';
  let state = D.addUnit(D.importText(original + ' A separate note.'), { sectionId: 'section-1', text: original });
  function rewriteTo(doc, quote, suffix) {
    return D.stage(doc, [{ id: 'section-1', text: quote + ' ' + suffix, anchors: [{ id: 'unit-1', text: quote }] }]);
  }
  state = rewriteTo(state, rewrite, 'A separate note.');
  const pinned = D.updateUnit(state, 'unit-1', { locked: true });
  const lockingChange = D.pending(pinned).find(change => change.type === 'insert' && change.text.includes('checked'));
  assert.throws(() => D.decide(pinned, 'section-1', lockingChange.index, 'reject'), /splits locked wording/);
  assert.deepEqual(D.contentConstraints(D.rejectAll(pinned))['section-1'].keep, [original]);
  const twice = rewriteTo(state, next, 'A separate note.');
  assert.equal(D.unitCoverage(D.rejectAll(twice), 'unit-1').text, original);
  state = D.acceptAll(state);
  const revised = rewriteTo(state, next, 'A separate note. New conclusion.');
  const suffix = D.pending(revised).find(change => change.type === 'insert' && change.text.includes('conclusion'));
  const partial = D.decide(revised, 'section-1', suffix.index, 'accept');
  assert.equal(D.unitCoverage(partial, 'unit-1').text, next);
  const rollback = D.rejectAll(D.validate(JSON.parse(D.serialize(partial))));
  assert.equal(D.unitCoverage(rollback, 'unit-1').text, rewrite);
  assert.ok(rollback.sections[0].text.includes('New conclusion.'));
  assert.equal(D.unitCoverage(D.acceptAll(partial), 'unit-1').text, next);
  assert.equal(D.contentConstraints(rollback)['section-1'].cards[0].source, original);
});

test('omitted soft cards can return through generation, review, move, resizing or packing', () => {
  const source = 'Readers compare rooms on small screens.';
  let state = D.setMode(D.importText('# Background\n' + source + '\n\n# Conclusion\nOther text.'), 'free');
  state = D.addUnit(state, { sectionId: 'section-1', text: source, priority: 'optional' });
  state = D.updateUnit(state, 'unit-1', { variants: ['Readers compare rooms.', '', '', source] });
  const write = (doc, text, quote) => D.stage(doc, [{ id: 'section-1', text, anchors: [{ id: 'unit-1', text: quote }] }, { id: 'section-2', text: 'Other text.' }]);
  const removed = write(state, '', '');
  assert.equal(D.unitCoverage(removed, 'unit-1').status, 'omitted');
  assert.deepEqual(D.contentConstraints(removed)['section-1'].cards, [{ ...card('unit-1', source, 'optional'), wording: '' }]);
  assert.equal(D.unitCoverage(D.rejectAll(removed), 'unit-1').text, source);
  const accepted = D.acceptAll(removed);
  assert.equal(D.unitCoverage(D.rejectAll(write(accepted, 'Rooms are compared.', 'Rooms are compared.')), 'unit-1').status, 'omitted');
  for (const operation of [{ beforeId: null }, { level: 0 }, { sectionId: 'section-2' }]) {
    const restored = D.applyContent(accepted, [{ id: 'unit-1', ...operation }]);
    assert.equal(D.unitCoverage(restored, 'unit-1').status, 'present');
    assert.equal(D.unitCoverage(restored, 'unit-1').text, operation.level === 0 ? 'Readers compare rooms.' : source);
    assert.equal(D.unitCoverage(D.rejectAll(restored), 'unit-1').status, 'omitted');
  }
  const shelved = D.applyContent(accepted, [{ id: 'unit-1', sectionId: null }]);
  assert.equal(D.unitCoverage(shelved, 'unit-1').status, 'inventory');
  assert.deepEqual(D.contentConstraints(shelved)['section-1'].omit, [source]);
  assert.throws(() => D.updateUnit(accepted, 'unit-1', { locked: true }), /Restore or reconnect/);
});
