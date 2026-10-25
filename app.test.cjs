const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// This DOM stub exercises real event handlers and rendering without a browser dependency.
const decode = value => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, key) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[key]));
class Element {
  constructor(tag = 'div', attributes = {}) {
    this.tagName = tag;
    this.attributes = attributes;
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.value = attributes.value || '';
    this.checked = Object.hasOwn(attributes, 'checked');
    this.disabled = Object.hasOwn(attributes, 'disabled');
    this.hidden = Object.hasOwn(attributes, 'hidden');
    this.dataset = Object.fromEntries(Object.entries(attributes).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
    this.classList = {
      contains: value => (this.attributes.class || '').split(/\s+/).includes(value),
      toggle: (value, force) => {
        const names = new Set((this.attributes.class || '').split(/\s+/).filter(Boolean));
        if (force === undefined ? !names.has(value) : force) names.add(value); else names.delete(value);
        this.attributes.class = [...names].join(' ');
      },
      add: value => this.classList.toggle(value, true),
      remove: value => this.classList.toggle(value, false)
    };
  }
  set innerHTML(value) { this.html = value; this.children = parse(value, this); }
  get innerHTML() { return this.html || ''; }
  set textContent(value) { this.children = [String(value)]; }
  get textContent() { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener(name, handler) { (this.listeners[name] ||= []).push(handler); }
  removeEventListener(name, handler) { this.listeners[name] = (this.listeners[name] || []).filter(item => item !== handler); }
  querySelectorAll(selector) {
    const result = [];
    const visit = node => node.children.forEach(child => {
      if (typeof child === 'string') return;
      const tag = selector.match(/^[a-z]+/i)?.[0];
      const className = selector.match(/^\.([\w-]+)/)?.[1];
      const attributes = [...selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
      if ((!tag || child.tagName === tag) && (!className || child.classList.contains(className)) && attributes.every(([, key, value]) => value === undefined ? Object.hasOwn(child.attributes, key) : child.attributes[key] === value)) result.push(child);
      visit(child);
    });
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  focus() {
    if (this.disabled) return;
    let document = this;
    while (document.parentElement) document = document.parentElement;
    document.activeElement = this;
  }
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  click() { if (!this.disabled) this.fire('click'); }
  blur() { this.fire('blur'); }
  fire(name, event = {}) {
    event.preventDefault ||= () => {};
    this[`on${name}`]?.(event);
    (this.listeners[name] || []).forEach(handler => handler(event));
  }
}
function parse(html, parent) {
  const container = { children: [] }, stack = [container];
  for (const token of html.match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g) || []) {
    if (token.startsWith('<!')) continue;
    if (token.startsWith('</')) { stack.pop(); continue; }
    if (!token.startsWith('<')) { stack.at(-1).children.push(decode(token)); continue; }
    const tag = token.match(/^<([\w-]+)/)[1];
    const attributes = {};
    for (const [, key, value] of token.slice(tag.length + 1, -1).matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attributes[key] = decode(value || '');
    const node = new Element(tag, attributes);
    node.parentElement = stack.at(-1) === container ? parent : stack.at(-1);
    stack.at(-1).children.push(node);
    if (!['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'].includes(tag)) stack.push(node);
  }
  return container.children;
}
function launch() {
  const document = new Element('document');
  document.innerHTML = fs.readFileSync(path.join(__dirname, 'dist/index.html'), 'utf8');
  document.getElementById = id => document.querySelector(`[id="${id}"]`);
  document.createElement = tag => new Element(tag);
  let exported = '';
  const context = vm.createContext({
    document, console, setTimeout: () => 1, clearTimeout() {},
    Blob: class { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL(blob) { exported = blob.parts.join(''); return 'blob:test'; }, revokeObjectURL() {} }
  });
  for (const file of ['presets.js', 'model.js', 'diff.js', 'review.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, 'dist', file), 'utf8'), context, { filename: file });
  const get = id => document.getElementById(id);
  const number = (id, value) => { get(id).value = String(value); get(id).fire('change'); };
  const filter = value => { get('review-section').value = value; get('review-section').focus(); get('review-section').fire('change'); };
  const project = (node, omitted) => typeof node === 'string' ? node : node.tagName === omitted ? '' : node.children.map(child => project(child, omitted)).join('');
  const text = (id, side = 'working') => {
    const button = document.querySelector(`[data-edit="${id}"]`);
    assert.ok(button, `${id} is shown in the document`);
    return project(button.parentElement.parentElement.querySelector('p'), side === 'working' ? 'del' : 'ins');
  };
  const change = (id, type, decision) => {
    const section = context.WordShift.blocks.find(block => block.id === id).section;
    if (get('review-section').value !== 'all' && get('review-section').value !== section) filter(section);
    const card = get('change-review').querySelectorAll(`[data-review-id="${id}"]`).find(node => node.querySelector(type === 'insert' ? 'ins' : 'del'));
    assert.ok(card, `${id} has a pending ${type}`);
    const button = card.querySelector(`[data-decision="${decision}"]`);
    assert.equal(button.disabled, false);
    return button;
  };
  const counts = () => ({
    working: Number(get('usage-number').textContent.match(/^\d+/)[0]),
    accepted: Number(get('accepted-count').textContent.match(/^Accepted (\d+)/)[1]),
    pending: Number(get('accepted-count').textContent.match(/(\d+) pending/)[1])
  });
  return { context, document, get, number, filter, text, change, counts, exportText: () => { get('export').click(); return exported; } };
}

const app = launch(), W = app.context.WordShift;
assert.deepEqual(app.counts(), { working: 240, accepted: 240, pending: 0 });
app.number('number-methods', 170);
assert.ok(app.counts().pending > 2, 'redistribution creates independent pending changes');
const methodBefore = app.text('methods-design', 'accepted'), methodWorking = app.text('methods-design');
const methodChange = app.change('methods-design', 'insert', 'accept');
const methodIndex = Number(methodChange.dataset.part);
const methodFragment = app.context.WordShiftDiff.diff(methodBefore, methodWorking)[methodIndex].text;
const beforeAccept = app.counts();
methodChange.click();
assert.equal(app.text('methods-design'), methodWorking, 'accepting an addition preserves the working methods');
assert.ok(app.text('methods-design', 'accepted').includes(methodFragment), 'accepted methods include the chosen fragment');
assert.equal(app.counts().accepted, beforeAccept.accepted + W.count(methodFragment));
assert.equal(app.counts().working, beforeAccept.working);
const acceptedMethods = app.text('methods-design', 'accepted');

const backgroundBefore = app.text('background-context', 'accepted');
const backgroundWorking = app.text('background-context');
const rejectBackground = app.change('background-context', 'delete', 'reject');
const backgroundFragment = app.context.WordShiftDiff.diff(backgroundBefore, backgroundWorking)[Number(rejectBackground.dataset.part)].text;
const beforeReject = app.counts();
rejectBackground.click();
assert.ok(app.text('background-context').includes(backgroundFragment), 'rejecting a deletion restores the selected background text');
assert.equal(app.text('methods-design', 'accepted'), acceptedMethods, 'background review retains the accepted methods');
assert.equal(app.counts().accepted, beforeReject.accepted);
assert.equal(app.counts().working, beforeReject.working + W.count(backgroundFragment));
assert.ok(app.get('accepted-count').classList.contains('accepted-over'), 'accepted text over the budget is shown independently');
const afterReject = { counts: app.counts(), background: app.text('background-context') };
app.get('undo').click();
assert.deepEqual(app.counts(), beforeReject, 'undo restores both counts before the last decision');
assert.equal(app.text('background-context'), backgroundWorking);
assert.equal(app.text('methods-design', 'accepted'), acceptedMethods);
app.change('background-context', 'delete', 'reject').click();
assert.deepEqual(app.counts(), afterReject.counts);
assert.equal(app.text('background-context'), afterReject.background);

const reviewedBackground = app.text('background-context');
app.number('total-number', 50);
assert.ok(app.counts().working > 50, 'reviewed text can exceed a smaller allocation');
assert.match(app.get('usage-status').textContent, /over limit/);
assert.equal(app.get('apply').disabled, true, 'bulk acceptance cannot bypass the budget');
app.number('total-number', 1000);
assert.equal(app.text('methods-design'), methodWorking, 'later automatic fitting keeps reviewed methods');
assert.equal(app.text('methods-design', 'accepted'), acceptedMethods);
assert.equal(app.text('background-context'), reviewedBackground, 'later automatic fitting keeps reviewed background');
assert.equal(app.get('apply').disabled, false);
const beforeApply = app.counts(), previewExport = app.exportText();
app.get('apply').click();
assert.deepEqual(app.counts(), { working: beforeApply.working, accepted: beforeApply.working, pending: 0 });
assert.equal(app.text('methods-design'), methodWorking);
assert.equal(app.text('background-context'), reviewedBackground);
assert.equal(app.exportText().replace(/^A better place to study\n/, ''), previewExport.replace(/^A better place to study\nWorking preview — \d+ pending changes\n/, ''), 'bulk acceptance preserves the exact exported body');
app.get('undo').click();
assert.deepEqual(app.counts(), beforeApply, 'undo restores the pending preview after bulk acceptance');
app.get('cancel').click();
assert.equal(app.counts().working, beforeApply.accepted);
assert.equal(app.counts().pending, 0);
assert.equal(app.text('methods-design'), acceptedMethods, 'reject remaining preserves accepted fragments');
assert.equal(app.text('background-context'), backgroundBefore, 'reject remaining restores the accepted background');
app.get('undo').click();
assert.deepEqual(app.counts(), beforeApply, 'undo restores the preview after bulk rejection');

const stale = app.change('methods-procedure', 'insert', 'accept');
app.number('total-number', 50);
const beforeStale = app.counts(), staleExport = app.exportText();
stale.click();
assert.deepEqual(app.counts(), beforeStale, 'a stale decision cannot mutate a changed preview');
assert.match(app.get('toast').textContent, /preview changed/i);
assert.equal(app.exportText(), staleExport);

const literal = '<script>globalThis.injected = true</script> & "quoted" <img src=x onerror="bad()">';
app.document.querySelector('[data-edit="methods-design"]').click();
app.get('edit-text').value = literal;
app.get('edit-form').fire('submit');
app.filter('methods');
assert.equal(app.context.injected, undefined);
assert.ok(app.get('document').innerHTML.includes('&lt;script&gt;'));
assert.ok(app.get('change-review').innerHTML.includes('&lt;script&gt;'));
assert.equal(app.get('document').querySelectorAll('script').length, 0);
assert.equal(app.get('document').querySelectorAll('img').length, 0);
assert.equal(app.text('methods-design'), literal, 'literal HTML remains exact working text');
assert.ok(app.exportText().includes(literal), 'export contains literal text');

const boundary = launch();
const initialBackground = boundary.text('background-context');
boundary.document.querySelector('[data-edit="background-context"]').click();
boundary.get('edit-text').value = initialBackground.replace(/^University/, 'Campus');
boundary.get('edit-form').fire('submit');
boundary.change('background-context', 'insert', 'accept').click();
assert.equal(boundary.text('background-context', 'accepted'), initialBackground.replace(/^University/, 'University Campus'), 'accepting a first-word replacement keeps distinct word boundaries');
const acceptedBoundary = boundary.counts().accepted;
boundary.change('background-context', 'delete', 'reject').click();
assert.equal(boundary.text('background-context'), initialBackground.replace(/^University/, 'University Campus'), 'rejecting the remaining deletion cannot duplicate an already accepted first word');
assert.equal(boundary.counts().accepted, acceptedBoundary);
const cards = app => app.get('change-review').querySelectorAll('[data-review-id]');
const key = card => card && `${card.dataset.reviewId}:${card.dataset.reviewIndex}`;
const selected = app => cards(app).find(card => card.classList.contains('selected'));
const available = app => cards(app).filter(card => !card.querySelector('[data-decision="accept"]').disabled);
const sectionOf = (app, card) => app.context.WordShift.blocks.find(block => block.id === card.dataset.reviewId).section;
const assertReviewFocus = app => {
  const card = selected(app), button = card?.querySelector('[data-decision="accept"]');
  assert.ok(button && !button.disabled, 'an available change is selected');
  assert.equal(app.document.activeElement, button, 'focus follows the selected enabled Accept button');
  const enabled = available(app), position = enabled.findIndex(item => key(item) === key(card));
  assert.equal(app.get('review-position').textContent, `${position + 1} of ${enabled.length} available changes`, 'position counts only available scoped changes');
};

const navigation = launch();
navigation.number('number-methods', 170);
assert.equal(navigation.get('review-section').value, 'methods', 'resizing a section scopes its review queue');
assert.ok(cards(navigation).length > 0);
assert.ok(cards(navigation).every(card => sectionOf(navigation, card) === 'methods'));
navigation.filter('all');
assert.equal(cards(navigation).length, navigation.counts().pending, 'All sections displays every pending fragment');
for (const section of navigation.context.WordShift.sections) {
  const count = cards(navigation).filter(card => sectionOf(navigation, card) === section.id).length;
  const option = navigation.get('review-section').querySelector(`[value="${section.id}"]`);
  assert.equal(Number(option.textContent.match(/\((\d+)\)/)[1]), count, `${section.name} option reports its pending count`);
}

const firstBackground = cards(navigation).find(card => sectionOf(navigation, card) === 'background');
assert.ok(firstBackground, 'the preview contains background deletions');
navigation.document.querySelector(`[data-protect="${firstBackground.dataset.reviewId}"]`).click();
navigation.filter('methods');
const firstMethod = available(navigation)[0];
const nextMethod = available(navigation)[1];
const expectedNextMethod = { id: nextMethod.dataset.reviewId, text: nextMethod.querySelector('.review-fragment-text').textContent };
firstMethod.querySelector('[data-decision="accept"]').click();
assertReviewFocus(navigation);
assert.equal(selected(navigation).dataset.reviewId, expectedNextMethod.id, 'a decision advances to the existing next scoped fragment');
assert.equal(selected(navigation).querySelector('.review-fragment-text').textContent, expectedNextMethod.text);
assert.equal(sectionOf(navigation, selected(navigation)), 'methods', 'reviewing Methods never jumps to a protected Background fragment');
assert.equal(navigation.get('review-section').value, 'methods');

navigation.filter('all');
let enabled = available(navigation), cursor = enabled.findIndex(card => key(card) === key(selected(navigation)));
assert.ok(enabled.length > 2);
if (cursor === enabled.length - 1) {
  navigation.get('review-prev').click();
  assert.equal(key(selected(navigation)), key(enabled[cursor - 1]), 'Previous moves to the previous enabled fragment');
  assertReviewFocus(navigation);
  navigation.get('review-next').click();
  assert.equal(key(selected(navigation)), key(enabled[cursor]), 'Next returns to the same enabled fragment');
} else {
  navigation.get('review-next').click();
  assert.equal(key(selected(navigation)), key(enabled[cursor + 1]), 'Next skips protected fragments');
  assertReviewFocus(navigation);
  navigation.get('review-prev').click();
  assert.equal(key(selected(navigation)), key(enabled[cursor]), 'Previous returns to the same enabled fragment');
}
assertReviewFocus(navigation);
let moves = 0;
while (!navigation.get('review-prev').disabled) { assert.ok(++moves < 100, 'Previous terminates at the first fragment'); navigation.get('review-prev').click(); }
assert.equal(key(selected(navigation)), key(available(navigation)[0]));
assert.equal(navigation.get('review-prev').disabled, true, 'Previous stops at the first available fragment');
moves = 0;
while (!navigation.get('review-next').disabled) { assert.ok(++moves < 100, 'Next terminates at the last fragment'); navigation.get('review-next').click(); }
assert.equal(key(selected(navigation)), key(available(navigation).at(-1)));
assert.equal(navigation.get('review-next').disabled, true, 'Next stops at the last available fragment');

navigation.get('resize-tab-background').click();
assert.equal(navigation.get('review-section').value, 'background', 'comparison tabs synchronize the review scope');
assert.ok(cards(navigation).every(card => sectionOf(navigation, card) === 'background'));
const methodMarker = navigation.document.querySelector('[data-select-block="methods-procedure"]');
assert.ok(methodMarker);
methodMarker.click();
assert.equal(navigation.get('review-section').value, 'methods', 'marked phrases open their own section queue');
assert.equal(key(selected(navigation)), `${methodMarker.dataset.selectBlock}:${methodMarker.dataset.selectPart}`);
assertReviewFocus(navigation);

const cursorBeforeDecision = key(selected(navigation));
const countsBeforeDecision = navigation.counts();
selected(navigation).querySelector('[data-decision="accept"]').click();
navigation.get('undo').click();
assert.deepEqual(navigation.counts(), countsBeforeDecision);
assert.equal(navigation.get('review-section').value, 'methods', 'Undo restores the decision scope');
assert.equal(key(selected(navigation)), cursorBeforeDecision, 'Undo restores the reviewed cursor');
const cursorBeforeResize = key(selected(navigation));
navigation.number('total-number', 700);
assert.equal(navigation.get('review-section').value, 'all');
navigation.get('undo').click();
assert.equal(navigation.get('review-section').value, 'methods', 'Undo restores the scope before resizing');
assert.equal(key(selected(navigation)), cursorBeforeResize, 'Undo restores the cursor before resizing');

let scopeDecisions = 0;
while (available(navigation).length) {
  assert.ok(++scopeDecisions < 30, 'scoped review terminates');
  available(navigation)[0].querySelector('[data-decision="accept"]').click();
  if (available(navigation).length) assertReviewFocus(navigation);
}
assert.equal(navigation.get('review-section').value, 'methods', 'exhausting Methods preserves its selected filter');
assert.equal(cards(navigation).length, 0);
assert.ok(navigation.counts().pending > 0, 'other sections remain pending after Methods is complete');
assert.equal(navigation.document.activeElement, navigation.get('review-section'), 'an exhausted section returns focus to its filter');
assert.equal(navigation.get('review-prev').disabled, true);
assert.equal(navigation.get('review-next').disabled, true);
assert.match(navigation.get('review-position').textContent, /no|complete|remaining|pending/i, 'an exhausted scope has a readable status');

navigation.filter('background');
const backgroundIds = [...new Set(cards(navigation).map(card => card.dataset.reviewId))];
for (const id of backgroundIds) {
  const protect = navigation.document.querySelector(`[data-protect="${id}"]`);
  if (protect.attributes['aria-pressed'] !== 'true') protect.click();
}
assert.equal(available(navigation).length, 0);
assert.ok(cards(navigation).length > 0, 'protected pending fragments remain visible');
assert.equal(navigation.get('review-prev').disabled, true);
assert.equal(navigation.get('review-next').disabled, true);
assert.match(navigation.get('review-position').textContent, /protect/i, 'all-protected scope explains why it cannot advance');
const protectedMarker = navigation.document.querySelector(`[data-select-block="${backgroundIds[0]}"]`);
protectedMarker.click();
assert.equal(navigation.document.activeElement, navigation.get('review-section'), 'selecting a protected fragment focuses the filter instead of a disabled action');

const protectedScope = launch();
protectedScope.number('number-methods', 170);
protectedScope.document.querySelector('[data-protect="methods-design"]').click();
assert.ok(available(protectedScope).length > 0);
while (available(protectedScope).length) available(protectedScope)[0].querySelector('[data-decision="accept"]').click();
assert.ok(cards(protectedScope).length > 0);
assert.equal(protectedScope.document.activeElement, protectedScope.get('review-section'), 'finishing the last enabled fragment returns focus to the filter when protected changes remain');
assert.match(protectedScope.get('review-position').textContent, /protect/i);

const completed = launch();
completed.document.querySelector('[data-edit="background-context"]').click();
completed.get('edit-text').value = completed.get('edit-text').value + ' A useful addition.';
completed.get('edit-form').fire('submit');
completed.change('background-context', 'insert', 'accept').click();
assert.equal(completed.counts().pending, 0);
assert.equal(completed.document.activeElement, completed.get('undo'), 'finishing the final fragment returns focus to Undo');

console.log('WordShift app handler and review navigation checks passed.');
