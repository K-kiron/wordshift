'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/document.js');
const X = require('../web/exchanges.js');

const BENEFIT_BEFORE = 'We compared tools.';
const BENEFIT_AFTER = 'We compared both tools with an alternating order.';
const CUT_BEFORE = 'Historical examples provide several useful details for our readers.';
const CUT_AFTER = 'Examples help.';
const OTHER_CUT = 'Repeated background information offers many contextual details for our readers.';
function fixture() {
  const texts = [`Overview. ${CUT_BEFORE} Closing context.`, `Method starts. ${BENEFIT_BEFORE} Method ends.`, 'Results remain exactly as written.', `Conclusion starts. ${OTHER_CUT} Final message.`];
  const sections = texts.map((text, i) => ({ id: `section-${i + 1}`, title: ['Introduction', 'Method', 'Results', 'Conclusion'][i], text, target: D.count(text), locked: false, kept: false }));
  return D.validate({ ...D.create(), sections, budget: sections.reduce((sum, section) => sum + section.target, 0) });
}
function anchor(state, sectionId, value) {
  const source = state.sections.find(section => section.id === sectionId).text;
  const start = source.indexOf(value); assert.ok(start >= 0);
  return X.selectAnchor(state, sectionId, start, start + value.length);
}
function proposal(state, compensation = CUT_AFTER) {
  return X.previewCreate(state, { label: 'Explain the protocol', benefit: { anchor: anchor(state, 'section-2', BENEFIT_BEFORE), text: BENEFIT_AFTER }, compensation: { anchor: anchor(state, 'section-1', CUT_BEFORE), text: compensation } });
}
function applied(state = fixture(), compensation = CUT_AFTER) { return X.apply(state, proposal(state, compensation)); }
function body(state, id) { return state.sections.find(section => section.id === id).text; }
function replaceCompensation(state) { return X.previewReconnect(state, state.exchanges[0].id, { anchor: anchor(state, 'section-4', OTHER_CUT), text: 'Background helps.' }); }

test('a scoped exchange previews and applies both exact passages without changing other content', () => {
  const state = fixture(), before = D.serialize(state), preview = proposal(state);
  assert.equal(D.serialize(state), before);
  assert.deepEqual(preview.changes.map(item => item.sectionId), ['section-1', 'section-2']);
  const next = X.apply(state, preview);
  assert.equal(body(next, 'section-1'), body(state, 'section-1').replace(CUT_BEFORE, CUT_AFTER));
  assert.equal(body(next, 'section-2'), body(state, 'section-2').replace(BENEFIT_BEFORE, BENEFIT_AFTER));
  assert.equal(body(next, 'section-3'), body(state, 'section-3'));
  assert.equal(body(next, 'section-4'), body(state, 'section-4'));
  assert.equal(preview.afterCount, D.counts(next).accepted);
  assert.equal(next.exchanges.length, 1);
  assert.deepEqual(next.sections.map(item => item.target), state.sections.map(item => item.target));
});

test('reconnecting restores only the old cut and never regenerates the approved benefit', () => {
  const original = fixture(), state = applied(original), approved = body(state, 'section-2');
  const preview = replaceCompensation(state);
  assert.deepEqual(preview.changes.map(item => item.sectionId), ['section-1', 'section-4']);
  const next = X.apply(state, preview);
  assert.equal(body(next, 'section-1'), body(original, 'section-1'));
  assert.equal(body(next, 'section-2'), approved);
  assert.equal(body(next, 'section-3'), body(state, 'section-3'));
  assert.equal(body(next, 'section-4'), body(state, 'section-4').replace(OTHER_CUT, 'Background helps.'));
  assert.equal(next.exchanges[0].benefit.after, BENEFIT_AFTER);
  assert.equal(next.exchanges[0].history[0].before, CUT_BEFORE);
});

test('unrelated manual edits in the same sections survive reconnection and anchor shifts', () => {
  let state = applied();
  state = D.setText(state, 'section-1', body(state, 'section-1').replace('Overview.', 'Revised overview.').replace('Closing context.', 'Closing.'));
  state = D.setText(state, 'section-2', body(state, 'section-2').replace('Method starts.', 'Start.').replace('Method ends.', 'End.'));
  const approved = body(state, 'section-2');
  const next = X.apply(state, replaceCompensation(state));
  assert.equal(body(next, 'section-1'), `Revised overview. ${CUT_BEFORE} Closing.`);
  assert.equal(body(next, 'section-2'), approved);
});

test('protected exact wording cannot be changed by manual editing, staged generation, or section deletion', () => {
  const state = applied(), before = D.serialize(state);
  assert.throws(() => D.setText(state, 'section-2', body(state, 'section-2').replace(BENEFIT_AFTER, 'The model changed the finding.')), /exchange passage/);
  assert.throws(() => D.setText(state, 'section-1', body(state, 'section-1').replace(CUT_AFTER, 'Other wording.')), /exchange passage/);
  assert.throws(() => D.stage(state, state.sections.map(item => ({ id: item.id, text: item.id === 'section-2' ? 'A completely different section.' : item.text }))), /exchange passage/);
  assert.throws(() => D.removeSection(state, 'section-2'), /exchange/);
  assert.equal(D.serialize(state), before);
});

test('nonoverlapping staged edits can be accepted while protected spans stay exact', () => {
  const state = applied();
  const staged = D.stage(state, state.sections.map(item => ({ id: item.id, text: item.id === 'section-2' ? item.text.replace('Method starts.', 'Start.') : item.text })));
  const next = D.acceptAll(staged);
  assert.equal(body(next, 'section-2'), `Start. ${BENEFIT_AFTER} Method ends.`);
  assert.equal(X.locate(next, next.exchanges[0].benefit).text, BENEFIT_AFTER);
});

test('deletion compensation restores its exact original text after compatible adjacent-section edits', () => {
  let state = applied(fixture(), '');
  state = D.setText(state, 'section-1', body(state, 'section-1').replace('Overview.', 'Brief overview.'));
  const next = X.apply(state, replaceCompensation(state));
  assert.equal(body(next, 'section-1'), `Brief overview. ${CUT_BEFORE} Closing context.`);
  assert.equal(body(next, 'section-2'), body(state, 'section-2'));
});

test('inserting at a protected deletion boundary is a conflict', () => {
  const state = applied(fixture(), ''), leg = state.exchanges[0].compensation, current = body(state, leg.sectionId);
  assert.throws(() => D.setText(state, leg.sectionId, current.slice(0, leg.start) + 'Inserted words.' + current.slice(leg.start)), /exchange passage/);
});

test('a stale generated selection and a stale preview are rejected atomically', () => {
  const state = fixture(), old = proposal(state);
  const changed = D.setText(state, 'section-3', 'New results text.');
  assert.throws(() => X.apply(changed, old), /changed after this preview/);
  const options = { label: old.label, benefit: old.operation.benefit, compensation: old.operation.compensation };
  const changedSource = D.setText(state, 'section-2', 'Prefix. ' + body(state, 'section-2'));
  assert.throws(() => X.previewCreate(changedSource, options), /changed while/);
});

test('over-budget proposals remain inspectable but cannot be applied', () => {
  const state = fixture();
  const preview = X.previewCreate(state, { label: 'Too much', benefit: { anchor: anchor(state, 'section-2', BENEFIT_BEFORE), text: BENEFIT_AFTER + ' ' + Array(25).fill('extra').join(' ') }, compensation: { anchor: anchor(state, 'section-1', CUT_BEFORE), text: CUT_AFTER } });
  assert.equal(preview.overBudget, true);
  assert.ok(preview.changes.length);
  assert.throws(() => X.apply(state, preview), /word limit/);
  assert.equal(state.exchanges.length, 0);
});

test('apply recomputes scoped patches instead of trusting a modified preview state', () => {
  const state = fixture(), preview = proposal(state);
  preview.nextState.sections[2].text = 'MALICIOUS EXTRA CHANGE';
  preview.afterCount = 0; preview.overBudget = false;
  const next = X.apply(state, preview);
  assert.equal(body(next, 'section-3'), body(state, 'section-3'));
});

test('locked passages cannot be selected or restored by reconnection', () => {
  const state = D.updateSection(applied(), 'section-1', { locked: true });
  assert.throws(() => X.selectAnchor(state, 'section-1', 0, 3), /Unlock/);
  assert.throws(() => replaceCompensation(state), /Unlock/);
});

test('pending review edits block exchange selection and commit', () => {
  const state = fixture(), preview = proposal(state);
  const pending = D.stage(state, state.sections.map(item => ({ id: item.id, text: item.text + ' Updated.' })));
  assert.throws(() => X.selectAnchor(pending, 'section-1', 0, 4), /pending changes/);
  assert.throws(() => X.apply(pending, preview), /pending changes/);
});

test('duplicate text has a selected occurrence and cannot be rebound after another occurrence disappears', () => {
  let state = fixture();
  state = D.setText(state, 'section-2', `${BENEFIT_BEFORE} ${BENEFIT_AFTER} Ending.`);
  state = D.setBudget(state, D.counts(state).accepted + 20);
  state = applied(state);
  const current = body(state, 'section-2');
  assert.equal(current.split(BENEFIT_AFTER).length - 1, 2);
  assert.throws(() => D.setText(state, 'section-2', current.replace(BENEFIT_AFTER, 'Changed.')), /ambiguous/);
  assert.equal(X.locate(state, state.exchanges[0].benefit).start, 0);
});

test('unchanged duplicate counts cannot silently rebind the approved occurrence', () => {
  let state = fixture();
  state = D.setText(state, 'section-2', 'A KEY B APPROVED LONG C D\n');
  state = D.setBudget(state, D.counts(state).accepted + 10);
  const preview = X.previewCreate(state, { label: 'Duplicate identity', benefit: { anchor: anchor(state, 'section-2', 'KEY'), text: 'APPROVED LONG' }, compensation: { anchor: anchor(state, 'section-1', CUT_BEFORE), text: CUT_AFTER } });
  state = X.apply(state, preview);
  assert.throws(() => D.setText(state, 'section-2', 'A B C APPROVED LONG D APPROVED LONG\n'), /ambiguous/);
  assert.equal(X.locate(state, state.exchanges[0].benefit).start, 2);
});

test('introducing duplicates cannot relocate a protected occurrence to a different context', () => {
  let state = fixture();
  state = D.setText(state, 'section-2', 'A KEY B C D\n');
  state = D.setBudget(state, D.counts(state).accepted + 10);
  state = X.apply(state, X.previewCreate(state, { label: 'New duplicate identity', benefit: { anchor: anchor(state, 'section-2', 'KEY'), text: 'APPROVED LONG' }, compensation: { anchor: anchor(state, 'section-1', CUT_BEFORE), text: CUT_AFTER } }));
  assert.throws(() => D.setText(state, 'section-2', 'A B C APPROVED LONG D APPROVED LONG\n'), /ambiguous/);
  const compatible = D.setText(state, 'section-2', body(state, 'section-2') + 'Another occurrence: APPROVED LONG');
  assert.equal(X.locate(compatible, compatible.exchanges[0].benefit).start, 2);
});

test('same-section exchanges and reconnections shift anchors without changing approved wording', () => {
  let state = fixture();
  state = D.setText(state, 'section-2', `${CUT_BEFORE} Gap. ${BENEFIT_BEFORE} Gap. ${OTHER_CUT}`);
  state = D.setBudget(state, D.counts(state).accepted);
  const preview = X.previewCreate(state, { label: 'Within methods', benefit: { anchor: anchor(state, 'section-2', BENEFIT_BEFORE), text: BENEFIT_AFTER }, compensation: { anchor: anchor(state, 'section-2', CUT_BEFORE), text: CUT_AFTER } });
  state = X.apply(state, preview);
  const next = X.apply(state, X.previewReconnect(state, state.exchanges[0].id, { anchor: anchor(state, 'section-2', OTHER_CUT), text: 'Background helps.' }));
  assert.equal(body(next, 'section-2'), `${CUT_BEFORE} Gap. ${BENEFIT_AFTER} Gap. Background helps.`);
  assert.equal(X.locate(next, next.exchanges[0].benefit).text, BENEFIT_AFTER);
});

test('overlapping source ranges and already-protected passages are rejected', () => {
  const state = fixture(), entire = body(state, 'section-2');
  assert.throws(() => X.previewCreate(state, { label: 'Overlap', benefit: { anchor: anchor(state, 'section-2', BENEFIT_BEFORE), text: BENEFIT_AFTER }, compensation: { anchor: X.selectAnchor(state, 'section-2', 0, entire.length), text: '' } }), /overlap/);
  const active = applied();
  assert.throws(() => X.previewReconnect(active, active.exchanges[0].id, { anchor: anchor(active, 'section-2', BENEFIT_AFTER), text: 'Short.' }), /stays fixed/);
  assert.throws(() => X.previewReconnect(active, active.exchanges[0].id, { anchor: anchor(active, 'section-1', CUT_AFTER), text: '' }), /overlap/);
});

test('release keeps wording and allows deliberate later editing', () => {
  const state = applied(), next = X.release(state, state.exchanges[0].id);
  assert.deepEqual(next.sections, state.sections);
  assert.equal(next.exchanges.length, 0);
  assert.doesNotThrow(() => D.setText(next, 'section-2', 'Changed deliberately.'));
});

test('revert restores both original passages and preserves unrelated changes', () => {
  const original = fixture();
  let state = applied(original);
  state = D.setText(state, 'section-3', 'Results unchanged.');
  const next = X.apply(state, X.previewRevert(state, state.exchanges[0].id));
  assert.equal(body(next, 'section-1'), body(original, 'section-1'));
  assert.equal(body(next, 'section-2'), body(original, 'section-2'));
  assert.equal(body(next, 'section-3'), 'Results unchanged.');
  assert.equal(next.exchanges.length, 0);
});

test('old projects import and active exchanges round-trip with exact anchors and history', () => {
  const old = fixture(); delete old.exchanges;
  assert.deepEqual(D.validate(old).exchanges, []);
  let state = applied(); state = X.apply(state, replaceCompensation(state));
  assert.deepEqual(D.validate(JSON.parse(D.serialize(state))), state);
  const invalid = JSON.parse(D.serialize(state)); invalid.sections[1].text = 'Tampered approved benefit.';
  assert.throws(() => D.validate(invalid), /exchange passage/);
  const duplicate = JSON.parse(D.serialize(state)); duplicate.exchanges.push(duplicate.exchanges[0]);
  assert.throws(() => D.validate(duplicate), /duplicate/);
});

test('multiple compatible exchanges stay independent through reconnection and cannot borrow protected text', () => {
  let state = applied();
  const firstId = state.exchanges[0].id;
  state = X.apply(state, X.previewCreate(state, { label: 'A second explanation', benefit: { anchor: anchor(state, 'section-2', 'Method starts.'), text: 'Method begins with a second useful explanation.' }, compensation: { anchor: anchor(state, 'section-4', OTHER_CUT), text: 'Background helps.' } }));
  const second = state.exchanges.find(item => item.id !== firstId);
  const method = body(state, 'section-2'), conclusion = body(state, 'section-4');
  assert.throws(() => X.previewReconnect(state, firstId, { anchor: anchor(state, 'section-4', 'Background helps.'), text: '' }), /overlap/);
  const next = X.apply(state, X.previewReconnect(state, firstId, { anchor: anchor(state, 'section-3', 'Results remain exactly as written.'), text: 'Results.' }));
  assert.equal(body(next, 'section-2'), method);
  assert.equal(body(next, 'section-4'), conclusion);
  assert.deepEqual(next.exchanges.find(item => item.id === second.id), second);
  assert.equal(next.exchanges.length, 2);
});

test('word deltas include adjacent source text rather than adding isolated fragment counts', () => {
  const state = fixture(), source = body(state, 'section-2'), offset = source.indexOf('tools') + 2;
  assert.throws(() => X.previewCreate(state, { label: 'Not a new word', benefit: { anchor: X.selectAnchor(state, 'section-2', offset, offset), text: 'another' }, compensation: { anchor: anchor(state, 'section-1', CUT_BEFORE), text: CUT_AFTER } }), /must add words/);
});
