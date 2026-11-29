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
    'section-1': { keep: ['Waits varied.'], omit: ['Waiting times varied across individual study sites.'] },
    'section-2': { keep: ['Recruitment used local registries.'], omit: [] },
    'section-3': { keep: [], omit: ['Responses improved overall.'] }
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
  assert.deepEqual(D.contentConstraints(reviewed)['section-1'].keep, [state.units[0].variants[3]]);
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
  assert.deepEqual(D.contentConstraints(state)['section-1'].keep, ['Last.', 'First.']);
  state = D.applyContent(state, [{ id: 'unit-1', sectionId: 'section-2' }]);
  assert.equal(D.workingText(state, 'section-2'), 'An untouched introduction.\n\nLast.');
  assert.ok(D.workingText(state, 'section-1').includes('Bridging prose.'));
  assert.deepEqual(D.contentConstraints(state)['section-1'], { keep: ['First.'], omit: ['Last.'] });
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
  assert.deepEqual(D.contentConstraints(state), { 'section-1': { keep: ['Timing improved nonsignificantly.'], omit: ['Timing improved in the pilot, without statistical significance.'] } });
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
  assert.deepEqual(D.contentConstraints(state)['section-1'], { keep: [short], omit: [full] });
  assert.throws(() => D.stage(state, [{ id: 'section-1', text: full }]), /omitted/);
  assert.throws(() => D.stage(state, [{ id: 'section-1', text: short + ' ' + short }]), /packed/);
  assert.equal(D.unitCoverage(D.rejectAll(state), 'unit-1').status, 'displaced');
  const restored = D.reconcileUnit(D.rejectAll(state), 'unit-1');
  assert.equal(restored.units[0].level, 3);
  assert.deepEqual(D.contentConstraints(restored)['section-1'], { keep: [full], omit: [] });
});

test('an unrelated richer variant already present in the same section never becomes forbidden wording', () => {
  const full = 'Site-level delays varied widely.', compact = 'Delays varied.', other = 'Old reports varied.';
  let state = D.addUnit(D.importText(full + ' ' + other), { sectionId: 'section-1', text: full });
  state = D.updateUnit(state, 'unit-1', { variants: [compact, '', other, full] });
  state = D.applyContent(state, [{ id: 'unit-1', level: 0 }]);
  assert.deepEqual(D.contentConstraints(state)['section-1'], { keep: [compact], omit: [full] });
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
