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
  // Descendant replacement can reset a scroll container during layout.
  set innerHTML(value) { this.html = value; this.children = parse(value, this); this.scrollTop = 0; }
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
      const tag = selector.match(/^[a-z][a-z0-9-]*/i)?.[0];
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
  scrollIntoView() { this.scrollCalls = (this.scrollCalls || 0) + 1; }
  showModal() { this.open = true; }
  close() { this.open = false; this.fire('close'); }
  click() { if (!this.disabled) return this.fire('click'); }
  blur() { this.fire('blur'); }
  fire(name, event = {}) {
    event.preventDefault ||= () => {};
    const result = this[`on${name}`]?.(event);
    (this.listeners[name] || []).forEach(handler => handler(event));
    return result;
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

const test = require('node:test');
const STORAGE = 'wordshift.workspace.v1';
const flush = () => new Promise(resolve => setImmediate(resolve));
const response = (data, ok = true) => ({ ok, status: ok ? 200 : 502, json: async () => data });

async function launch(storage = new Map()) {
  const document = new Element('document');
  document.innerHTML = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  document.getElementById = id => document.querySelector(`[id="${id}"]`);
  document.createElement = tag => new Element(tag);
  const requests = [], exports = [], timers = new Map();
  let clock = 0, timerId = 0;
  let rewriteResponse = async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: s.text + ' Carefully revised.' })) });
  let passageResponse = async options => {
    const input = JSON.parse(options.body);
    return response({ text: input.passage, originalWords: 0, words: 0, delta: 0, warnings: [] });
  };
  let connection = { configured: false, hasKey: false };
  class BrowserURL extends URL {
    static createObjectURL(blob) { exports.push(blob.parts.join('')); return 'blob:test'; }
    static revokeObjectURL() {}
  }
  const context = vm.createContext({
    document, console, URL: BrowserURL, AbortController,
    setTimeout: (callback, delay) => { const id = ++timerId; timers.set(id, { callback, due: clock + delay }); return id; },
    clearTimeout: id => timers.delete(id),
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    Blob: class { constructor(parts) { this.parts = parts; } },
    fetch: async (url, options) => {
      requests.push({ url, ...options });
      if (url === '/api/session') return response({ csrfToken: 'fake-session-token', connection });
      if (url === '/api/connection' && options.method === 'PUT') {
        const body = JSON.parse(options.body);
        connection = { configured: true, hasKey: Boolean(body.apiKey), baseUrl: body.baseUrl, model: body.model };
        return response({ connection });
      }
      if (url === '/api/connection/test') return response({ modelFound: true });
      if (url === '/api/rewrite') return rewriteResponse(options);
      if (url === '/api/rewrite-passage') return passageResponse(options);
      throw new Error(`Unexpected request ${url}`);
    }
  });
  const scripts = [...document.querySelectorAll('script')].map(node => node.attributes.src.slice(1));
  for (const file of scripts) vm.runInContext(fs.readFileSync(path.join(__dirname, '../web', file), 'utf8'), context, { filename: file });
  await flush();
  const get = id => document.getElementById(id);
  const project = () => {
    document.querySelector('[data-export="project"]').click();
    return JSON.parse(exports.at(-1));
  };
  const importText = text => { get('import-text').value = text; return get('import-form').fire('submit'); };
  const edit = text => {
    document.querySelector('[data-edit="section-1"]').click();
    get('edit-text').value = text;
    get('edit-form').fire('submit');
  };
  const configure = async () => {
    get('connection-open').click();
    get('base-url').value = 'http://127.0.0.1:9999/v1';
    get('model-id').value = 'fake-compatible-model';
    get('api-key').value = 'secret-test-key';
    await get('connection-form').fire('submit');
  };
  const advance = async milliseconds => {
    clock += milliseconds;
    for (const [id, timer] of timers) if (timer.due <= clock) { timers.delete(id); timer.callback(); }
    await flush();
  };
  return { get, document, storage, requests, exports, context, project, importText, edit, configure, advance, respond: fn => { rewriteResponse = fn; }, respondPassage: fn => { passageResponse = fn; } };
}

async function populated() {
  const app = await launch();
  app.importText('# My research\nCafé evidence supports this claim.\n\n## Findings\n独自の原稿を保存します。');
  await app.configure();
  return app;
}

async function previewFixture() {
  const D = require('../web/document.js');
  const source = { ...D.create(), budget: 40, sections: [
    { id: 'section-1', title: 'Overview', text: 'Opening unchanged. obsolete detail. Closing unchanged.', target: 20, locked: false, kept: false },
    { id: 'section-2', title: 'Findings', text: 'Methods unchanged. prior account. Results unchanged.', target: 20, locked: false, kept: false }
  ] };
  const state = D.stage(source, [
    { id: 'section-1', text: 'Opening unchanged. revised insight. Closing unchanged.' },
    { id: 'section-2', text: 'Methods unchanged. updated analysis. Results unchanged.' }
  ]);
  return launch(new Map([[STORAGE, JSON.stringify(state)]]));
}

const exchangeExample = JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/exchange-demo-candidates.json'), 'utf8'));
const exchangeSource = JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/exchange-demo-project.json'), 'utf8'));
async function exchangeFixture() {
  return launch(new Map([[STORAGE, JSON.stringify(exchangeSource)]]));
}
function pickPassage(app, kind, sectionId, source) {
  const section = app.get(`exchange-${kind}-section`);
  section.value = sectionId;
  section.fire('change');
  const area = app.get(`exchange-${kind}-source`), start = area.value.indexOf(source);
  assert.ok(start >= 0, 'the desired source passage is present');
  area.selectionStart = start;
  area.selectionEnd = start + source.length;
  app.get(`exchange-${kind}-select`).click();
}
function replacePassage(app, kind, text) {
  const area = app.get(`exchange-${kind}-replacement`);
  area.value = text;
  area.fire('input');
}
function prepareExampleExchange(app) {
  app.get('exchange-start').click();
  app.get('exchange-label').value = exchangeExample.label;
  app.get('exchange-label').fire('input');
  pickPassage(app, 'benefit', 'section-2', exchangeExample.benefit.source);
  replacePassage(app, 'benefit', exchangeExample.benefit.replacement);
  pickPassage(app, 'compensation', 'section-1', exchangeExample.firstCompensation.source);
  replacePassage(app, 'compensation', exchangeExample.firstCompensation.replacement);
}

test('content exchange UI applies exact prepared passages and reconnects only the compensation', async () => {
  const D = require('../web/document.js'), app = await exchangeFixture();
  prepareExampleExchange(app);
  assert.match(app.get('exchange-budget').textContent, /343.*342.*343/);
  assert.equal(app.get('exchange-apply').disabled, false);
  assert.equal(D.counts(app.project()).accepted, 343, 'a preview does not mutate accepted text');
  app.get('exchange-apply').click();
  const first = app.project();
  assert.equal(first.exchanges.length, 1);
  assert.equal(D.counts(first).accepted, 342);
  assert.ok(first.sections[1].text.includes(exchangeExample.benefit.replacement));
  assert.equal(first.sections[2].text, exchangeSource.sections[2].text);
  app.document.querySelector('[data-reconnect]').click();
  assert.equal(app.get('exchange-benefit-replacement').readOnly, true);
  assert.equal(app.get('exchange-benefit-replacement').value, exchangeExample.benefit.replacement);
  pickPassage(app, 'compensation', 'section-4', exchangeExample.alternativeCompensation.source);
  replacePassage(app, 'compensation', exchangeExample.alternativeCompensation.replacement);
  assert.match(app.get('exchange-budget').textContent, /342.*338.*343/);
  app.get('exchange-apply').click();
  const reconnected = app.project();
  assert.equal(reconnected.sections[0].text, exchangeSource.sections[0].text, 'the old cut is restored exactly');
  assert.equal(reconnected.sections[1].text, first.sections[1].text, 'the entire approved method remains byte-identical');
  assert.equal(reconnected.sections[2].text, first.sections[2].text, 'unrelated results stay exact');
  assert.equal(D.counts(reconnected).accepted, 338);
  assert.equal(app.requests.filter(r => r.url.includes('rewrite')).length, 0, 'manual candidates need no provider');
  app.get('undo').click();
  assert.deepEqual(app.project(), first, 'one Undo restores the complete preceding exchange');
});

test('exchange compensation handle drops onto a new section and remains available by keyboard button', async () => {
  const app = await exchangeFixture();
  prepareExampleExchange(app); app.get('exchange-apply').click();
  const handle = app.document.querySelector('[data-reconnect]'), transfer = { setData() {} };
  handle.fire('dragstart', { dataTransfer: transfer });
  articleSection(app, 'section-4').fire('dragover', { dataTransfer: transfer });
  articleSection(app, 'section-4').fire('drop', { dataTransfer: transfer });
  assert.equal(app.get('exchange-dialog').open, true);
  assert.equal(app.get('exchange-compensation-section').value, 'section-4');
  assert.equal(app.get('exchange-benefit-replacement').readOnly, true);
  app.get('exchange-close').click();
  app.document.querySelector('[data-reconnect]').click();
  assert.equal(app.get('exchange-dialog').open, true, 'the equivalent click action does not require dragging');
});

test('changing a compensation sends only its selected passage and never invokes full rewriting', async () => {
  const app = await exchangeFixture();
  await app.configure();
  prepareExampleExchange(app); app.get('exchange-apply').click();
  const fixed = app.project().sections[1].text;
  app.document.querySelector('[data-reconnect]').click();
  pickPassage(app, 'compensation', 'section-4', exchangeExample.alternativeCompensation.source);
  app.get('exchange-compensation-limit').value = 16;
  app.respondPassage(async options => {
    const input = JSON.parse(options.body);
    assert.equal(input.kind, 'compensation');
    assert.equal(input.passage, exchangeExample.alternativeCompensation.source);
    assert.equal(input.maxWords, 16);
    assert.equal(Object.hasOwn(input, 'sections'), false);
    assert.ok(!JSON.stringify(input).includes(exchangeExample.benefit.replacement));
    return response({ text: exchangeExample.alternativeCompensation.replacement, originalWords: 45, words: 16, delta: -29, warnings: [] });
  });
  await app.get('exchange-compensation-generate').click();
  app.get('exchange-apply').click();
  assert.equal(app.project().sections[1].text, fixed);
  assert.equal(app.requests.filter(r => r.url === '/api/rewrite-passage').length, 1);
  assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 0);
});

test('exchange previews cannot commit an over-budget pair or overwrite newer candidate input', async () => {
  const app = await exchangeFixture();
  await app.configure();
  prepareExampleExchange(app);
  replacePassage(app, 'compensation', exchangeExample.firstCompensation.source.replace('Earlier ', ''));
  assert.equal(app.get('exchange-apply').disabled, true);
  assert.match(app.get('exchange-budget').textContent, /more words must be freed/);
  assert.equal(app.project().exchanges.length, 0);
  let finish;
  app.respondPassage(() => new Promise(resolve => { finish = resolve; }));
  const pending = app.get('exchange-compensation-generate').click();
  replacePassage(app, 'compensation', exchangeExample.firstCompensation.replacement);
  finish(response({ text: 'Late candidate that must not overwrite newer text.', warnings: [] }));
  await pending;
  assert.equal(app.get('exchange-compensation-replacement').value, exchangeExample.firstCompensation.replacement);
  assert.equal(app.get('exchange-apply').disabled, false);
});

test('active exchanges survive reload and release protection without changing accepted wording', async () => {
  const app = await exchangeFixture();
  prepareExampleExchange(app); app.get('exchange-apply').click();
  const applied = app.project(), reopened = await launch(app.storage);
  assert.deepEqual(reopened.project(), applied);
  assert.equal(reopened.document.querySelectorAll('[data-reconnect]').length, 1);
  reopened.document.querySelector('[data-exchange-release]').click();
  reopened.get('confirm-action').click();
  const released = reopened.project();
  assert.equal(released.exchanges.length, 0);
  assert.deepEqual(released.sections, applied.sections);
  reopened.get('undo').click();
  assert.deepEqual(reopened.project(), applied);
});

test('exchange replacement preserves an unrelated manual edit in the old compensation section', async () => {
  const app = await exchangeFixture();
  prepareExampleExchange(app); app.get('exchange-apply').click();
  const applied = app.project();
  app.edit('Unrelated note. ' + applied.sections[0].text);
  assert.ok(app.project().sections[0].text.startsWith('Unrelated note. '));
  app.document.querySelector('[data-reconnect]').click();
  pickPassage(app, 'compensation', 'section-4', exchangeExample.alternativeCompensation.source);
  replacePassage(app, 'compensation', exchangeExample.alternativeCompensation.replacement);
  app.get('exchange-apply').click();
  assert.equal(app.project().sections[0].text, 'Unrelated note. ' + exchangeSource.sections[0].text);
  assert.equal(app.project().sections[1].text, applied.sections[1].text);
});

test('ordinary rewriting cannot overwrite an active approved exchange and pending work blocks a new exchange', async () => {
  const app = await exchangeFixture();
  await app.configure();
  prepareExampleExchange(app); app.get('exchange-apply').click();
  const applied = app.project();
  app.respond(async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: s.id === 'section-2' ? s.text.replace(exchangeExample.benefit.replacement, 'The model changed your approved explanation.') : s.text })) }));
  await app.get('rewrite').click();
  assert.deepEqual(app.project(), applied);
  assert.match(app.get('notice-text').textContent, /approved exchange|ambiguous|protected/i);

  const plain = await exchangeFixture();
  await plain.configure();
  await plain.get('rewrite').click();
  assert.ok(plain.project().draft);
  assert.equal(plain.get('exchange-start').disabled, true);
});

test('selecting a compensation does not silently propose deletion', async () => {
  const app = await exchangeFixture();
  app.get('exchange-start').click();
  pickPassage(app, 'benefit', 'section-2', exchangeExample.benefit.source);
  replacePassage(app, 'benefit', exchangeExample.benefit.replacement);
  pickPassage(app, 'compensation', 'section-1', exchangeExample.firstCompensation.source);
  assert.equal(app.get('exchange-apply').disabled, true, 'selection alone is not consent to remove a passage');
  app.get('exchange-compensation-remove').click();
  assert.equal(app.get('exchange-apply').disabled, false, 'explicit deletion can be previewed');
  assert.equal(app.project().sections[0].text, exchangeSource.sections[0].text);
});

test('exchange badges count changes in document context even at partial-word boundaries', async () => {
  const D = require('../web/document.js');
  const state = D.importText('# Method\nxy\n# Background\none two three four five');
  const app = await launch(new Map([[STORAGE, D.serialize(state)]]));
  app.get('exchange-start').click();
  pickPassage(app, 'benefit', 'section-1', 'x');
  replacePassage(app, 'benefit', 'two words ');
  assert.match(app.get('exchange-benefit-delta').textContent, /\+2 document words/);
  pickPassage(app, 'compensation', 'section-2', 'one two three four five');
  replacePassage(app, 'compensation', 'one two three');
  assert.equal(app.get('exchange-apply').disabled, false);
  app.get('exchange-apply').click();
  assert.equal(D.counts(app.project()).accepted, 6);
  assert.match(app.get('exchange-list').textContent, /\+2 words/);
});

function articleSection(app, id) {
  assert.ok(app.get('article-preview'), 'the full article has its own preview');
  const section = app.get('article-preview').querySelector(`[data-preview-section="${id}"]`);
  assert.ok(section, `the full article includes ${id}`);
  return section;
}

function reviewDecision(app, id, type, decision) {
  const card = app.get('change-review').querySelectorAll(`[data-review-id="${id}"]`).find(item => item.querySelector(type === 'insert' ? 'ins' : 'del'));
  assert.ok(card, `a ${type} review card is available for ${id}`);
  card.querySelector(`[data-decision="${decision}"]`).click();
}

test('a dedicated full article preview shows all unchanged prose and pending marks beside collapsed editors', async () => {
  const app = await previewFixture();
  const preview = app.get('article-preview');
  assert.ok(preview, 'a dedicated full article preview is present');
  assert.equal(preview.querySelectorAll('[data-preview-section]').length, 2);
  for (const [id, title, unchanged] of [['section-1', 'Overview', 'Closing unchanged.'], ['section-2', 'Findings', 'Results unchanged.']]) {
    const section = articleSection(app, id);
    const headings = ['h2', 'h3', 'h4', 'h5', 'h6'].flatMap(tag => section.querySelectorAll(tag));
    assert.ok(headings.some(heading => heading.textContent === title), 'section titles use real headings');
    assert.ok(section.textContent.includes(unchanged), 'unchanged prose remains visible around changes');
    assert.equal(section.querySelectorAll('ins').length, 1);
    assert.equal(section.querySelectorAll('del').length, 1);
  }
  assert.ok(articleSection(app, 'section-1').querySelector('ins').textContent.includes('revised insight.'));
  assert.ok(articleSection(app, 'section-1').querySelector('del').textContent.includes('obsolete detail.'));
  const summary = app.get('preview-summary').textContent;
  assert.match(summary, /working/i);
  assert.match(summary, /accepted/i);
  assert.match(summary, /2\s+(?:pending\s+)?additions?/i);
  assert.match(summary, /2\s+(?:pending\s+)?deletions?/i);
  const editor = app.get('section-editor');
  assert.equal(editor.tagName, 'details');
  assert.equal(Object.hasOwn(editor.attributes, 'open'), false, 'manual section editing starts collapsed');
  assert.ok(editor.querySelector('[id="sections"]'));
  assert.ok(editor.querySelector('[data-edit="section-1"]'));
});

test('individual review decisions immediately update full article marks and preserve other sections', async () => {
  const app = await previewFixture();
  reviewDecision(app, 'section-1', 'insert', 'accept');
  let first = articleSection(app, 'section-1'), second = articleSection(app, 'section-2');
  assert.equal(first.querySelectorAll('ins').length, 0, 'accepted additions become ordinary prose');
  assert.ok(first.textContent.includes('revised insight.'));
  assert.ok(first.querySelector('del').textContent.includes('obsolete detail.'));
  assert.ok(second.querySelector('ins').textContent.includes('updated analysis.'));
  assert.ok(second.querySelector('del').textContent.includes('prior account.'));
  assert.match(app.get('preview-summary').textContent, /12\s+working/i);
  assert.match(app.get('preview-summary').textContent, /14\s+accepted/i);
  reviewDecision(app, 'section-2', 'delete', 'reject');
  first = articleSection(app, 'section-1');second = articleSection(app, 'section-2');
  assert.equal(second.querySelectorAll('del').length, 0, 'rejected deletions remain ordinary prose');
  assert.ok(second.textContent.includes('prior account.'));
  assert.ok(second.querySelector('ins').textContent.includes('updated analysis.'));
  assert.ok(first.textContent.includes('Opening unchanged.'));
  assert.ok(first.querySelector('del').textContent.includes('obsolete detail.'));
  assert.equal(app.get('article-preview').querySelectorAll('[data-preview-section]').length, 2);
  assert.match(app.get('preview-summary').textContent, /1\s+(?:pending\s+)?addition/i);
  assert.match(app.get('preview-summary').textContent, /1\s+(?:pending\s+)?deletion/i);
});

test('accepting a deletion or rejecting an addition removes only that fragment from the full article', async () => {
  for (const [type, decision, absent, remainingTag, remainingText] of [
    ['delete', 'accept', 'obsolete detail.', 'ins', 'revised insight.'],
    ['insert', 'reject', 'revised insight.', 'del', 'obsolete detail.']
  ]) {
    const app = await previewFixture();
    reviewDecision(app, 'section-1', type, decision);
    const first = articleSection(app, 'section-1');
    assert.equal(first.textContent.includes(absent), false);
    assert.ok(first.querySelector(remainingTag).textContent.includes(remainingText));
    assert.ok(first.textContent.includes('Opening unchanged.'));
    assert.ok(first.textContent.includes('Closing unchanged.'));
    assert.equal(articleSection(app, 'section-2').querySelectorAll('ins').length, 1);
    assert.equal(articleSection(app, 'section-2').querySelectorAll('del').length, 1);
  }
});

test('clean preview excludes pending deletions and inline selection never narrows the whole article', async () => {
  const app = await previewFixture();
  const inline = articleSection(app, 'section-2').querySelector('[data-select-section]');
  const selectedPart = inline.dataset.selectPart;
  inline.click();
  const selected = app.get('change-review').querySelector('.selected');
  assert.equal(selected.dataset.reviewId, 'section-2');
  assert.equal(selected.dataset.reviewIndex, selectedPart);
  assert.equal(app.get('review-section').value, 'section-2');
  assert.equal(app.get('article-preview').querySelectorAll('[data-preview-section]').length, 2);
  assert.ok(articleSection(app, 'section-1').textContent.includes('Closing unchanged.'));
  app.get('show-changes').checked = false;app.get('show-changes').fire('change');
  assert.equal(app.get('article-preview').querySelectorAll('ins').length, 0);
  assert.equal(app.get('article-preview').querySelectorAll('del').length, 0);
  assert.equal(app.get('article-preview').textContent.includes('obsolete detail.'), false);
  assert.equal(app.get('article-preview').textContent.includes('prior account.'), false);
  assert.ok(articleSection(app, 'section-1').textContent.includes('Opening unchanged. revised insight. Closing unchanged.'));
  assert.ok(articleSection(app, 'section-2').textContent.includes('Methods unchanged. updated analysis. Results unchanged.'));
  app.get('show-changes').checked = true;app.get('show-changes').fire('change');
  assert.equal(app.get('article-preview').querySelectorAll('ins').length, 2);
  assert.equal(app.get('article-preview').querySelectorAll('del').length, 2);
});

test('full article scroll survives individual decisions, bulk decisions, Undo, filtering, and rewrite', async () => {
  const app = await previewFixture();
  await app.configure();
  assert.ok(app.get('article-preview'));
  const check = async action => {
    app.get('article-preview').scrollTop = 237;
    await action();
    assert.equal(app.get('article-preview').scrollTop, 237, 'reviewing preserves the full article reading position');
  };
  await check(() => reviewDecision(app, 'section-1', 'insert', 'accept'));
  await check(() => app.get('undo').click());
  await check(() => reviewDecision(app, 'section-1', 'delete', 'reject'));
  await check(() => app.get('undo').click());
  await check(() => app.get('accept-all').click());
  assert.equal(app.get('article-preview').querySelectorAll('ins').length, 0);
  assert.equal(app.get('article-preview').querySelectorAll('del').length, 0);
  assert.equal(app.get('article-preview').textContent.includes('obsolete detail.'), false);
  assert.ok(app.get('article-preview').textContent.includes('revised insight.'));
  await check(() => app.get('undo').click());
  assert.equal(app.get('article-preview').querySelectorAll('ins').length, 2);
  await check(() => app.get('reject-all').click());
  assert.equal(app.get('article-preview').querySelectorAll('ins').length, 0);
  assert.equal(app.get('article-preview').querySelectorAll('del').length, 0);
  assert.ok(app.get('article-preview').textContent.includes('obsolete detail.'));
  assert.equal(app.get('article-preview').textContent.includes('revised insight.'), false);
  await check(() => app.get('undo').click());
  await check(() => { app.get('review-section').value = 'section-2';app.get('review-section').fire('change'); });
  assert.equal(app.get('article-preview').querySelectorAll('[data-preview-section]').length, 2);
  await check(() => app.get('rewrite').click());
  assert.ok(articleSection(app, 'section-1').textContent.includes('Carefully revised.'));
  assert.ok(articleSection(app, 'section-2').textContent.includes('Carefully revised.'));
});

test('shelf restore and manual section changes immediately synchronize the full article', async () => {
  const app = await previewFixture();
  app.get('accept-all').click();
  const item = app.project().shelf.find(entry => entry.sectionId === 'section-1');
  app.document.querySelector(`[data-restore="${item.id}"]`).click();
  assert.ok(articleSection(app, 'section-1').querySelector('ins').textContent.includes(item.text.trim()));
  app.document.querySelector('[data-edit="section-2"]').click();
  app.get('edit-text').value = 'Methods edited manually. Results unchanged.';
  app.get('edit-form').fire('submit');
  assert.ok(articleSection(app, 'section-2').textContent.includes('Methods edited manually. Results unchanged.'));
  const title = app.document.querySelector('[data-section-title="section-2"]');
  title.value = 'Renamed findings';title.fire('change');
  assert.ok(articleSection(app, 'section-2').textContent.includes('Renamed findings'));
  app.document.querySelector('[data-remove="section-2"]').click();
  app.get('confirm-action').click();
  assert.equal(app.get('article-preview').querySelectorAll('[data-preview-section]').length, 1);
  assert.equal(app.get('article-preview').textContent.includes('Renamed findings'), false);
  app.get('undo').click();
  assert.ok(articleSection(app, 'section-2').textContent.includes('Methods edited manually. Results unchanged.'));
});

test('full article headings and pending prose render hostile markup as text', async () => {
  const D = require('../web/document.js'), source = D.create();
  source.sections[0].title = '<script>Heading</script>';
  source.sections[0].text = '<img src=x onerror=alert(1)> Original sentence.';
  const state = D.stage(source, [{ id: 'section-1', text: '<script>alert(1)</script> Revised sentence.' }]);
  const app = await launch(new Map([[STORAGE, JSON.stringify(state)]])), preview = app.get('article-preview');
  assert.equal(preview.querySelector('script'), null);
  assert.equal(preview.querySelector('img'), null);
  assert.ok(preview.textContent.includes('<script>Heading</script>'));
  assert.ok(preview.textContent.includes('<img src=x onerror=alert(1)>'));
  assert.ok(preview.textContent.includes('<script>alert(1)</script>'));
});

test('imports arbitrary prose; connection secrets stay out of saved projects and browser storage', async () => {
  const app = await populated();
  assert.equal(app.project().sections[0].text, 'Café evidence supports this claim.\n\n');
  assert.equal(app.project().sections[1].text, '独自の原稿を保存します。');
  assert.equal(app.get('api-key').value, '');
  assert.equal(app.get('connection-dialog').open, false);
  const sent = app.requests.find(r => r.url === '/api/connection');
  assert.equal(sent.headers['X-WordShift-Token'], 'fake-session-token');
  assert.equal(JSON.parse(sent.body).apiKey, 'secret-test-key');
  assert.ok([...app.storage.values()].every(value => !value.includes('secret-test-key')));
  assert.ok(app.exports.every(value => !value.includes('secret-test-key')));
  app.get('connection-open').click();
  app.get('api-key').value = 'another-unsaved-key';
  app.document.querySelector('[data-close="connection-dialog"]').click();
  assert.equal(app.get('api-key').value, '', 'closing settings clears an unsaved key');
});

test('rewrite suggestions stage for review, survive reload, and errors preserve accepted and pending drafts', async () => {
  const app = await populated(), before = app.project();
  await app.get('rewrite').click();
  const staged = app.project();
  assert.deepEqual(staged.sections, before.sections, 'model success leaves accepted text unchanged');
  assert.ok(staged.draft.sections[0].text.includes('Carefully revised.'));
  assert.ok(app.document.querySelector('[data-decision="accept"]'));
  const restored = await launch(new Map(app.storage));
  assert.deepEqual(restored.project(), staged, 'autosave restores the complete pending review');
  assert.ok(restored.document.querySelector('[data-decision="accept"]'));
  app.respond(async () => response({ error: { message: 'Provider is unavailable' } }, false));
  await app.get('rewrite').click();
  assert.deepEqual(app.project(), staged, 'failed provider request preserves both sides');
  assert.match(app.get('rewrite-status').textContent, /failed.*unchanged/i);
  assert.match(app.get('notice-text').textContent, /Provider is unavailable/);
  app.document.querySelector('[data-decision="accept"]').click();
  const decided = app.project();
  assert.equal(decided.sections[0].kept, false, 'a review decision does not lock the section');
  assert.notDeepEqual(decided, staged);
});

test('cancelled and superseded results cannot overwrite edited text or allocations', async () => {
  for (const mutation of ['cancel', 'budget', 'text']) {
    const app = await populated();
    let complete;
    app.respond(options => new Promise(resolve => { complete = () => resolve(response({ sections: JSON.parse(options.body).sections.map(s => ({ id: s.id, text: 'Late stale result.' })) })); }));
    const running = app.get('rewrite').click();
    await flush();
    const sent = app.requests.at(-1);
    if (mutation === 'cancel') app.get('cancel-rewrite').click();
    if (mutation === 'budget') { app.get('total-number').value = '750'; app.get('total-number').fire('change'); }
    if (mutation === 'text') app.edit('My later edit must remain exact.');
    const afterEdit = app.project();
    assert.equal(sent.signal.aborted, true, `${mutation} aborts the in-flight request`);
    complete();
    await running;
    assert.deepEqual(app.project(), afterEdit, `${mutation} rejects a late response even if transport ignores abort`);
    assert.equal(app.get('rewrite').disabled, false);
  }
});

test('corrupt saved work remains recoverable until explicitly replaced', async () => {
  const corrupt = '{ broken private draft';
  const app = await launch(new Map([[STORAGE, corrupt]]));
  assert.equal(app.storage.get(STORAGE), corrupt, 'initial rendering must not overwrite corrupt saved prose');
  assert.equal(app.get('storage-notice').hidden, false);
  app.get('recovery').click();
  assert.equal(app.exports.at(-1), corrupt);
  app.get('document-title').value = 'Temporary blank workspace';
  app.get('document-title').fire('input');
  assert.equal(app.storage.get(STORAGE), corrupt, 'ordinary edits cannot silently destroy the recovery copy');
  app.get('recovery').click();
  assert.equal(app.exports.at(-1), corrupt);
});

test('saving an unchanged section editor preserves pending suggestions and accepted wording', async () => {
  const app = await populated();
  await app.get('rewrite').click();
  const staged = app.project();
  app.document.querySelector('[data-edit="section-1"]').click();
  assert.equal(app.get('edit-text').value, staged.sections[0].text, 'manual editor shows the accepted baseline');
  app.get('edit-form').fire('submit');
  assert.deepEqual(app.project(), staged, 'opening and saving without editing is not an acceptance or rejection');
  assert.ok(app.document.querySelector('[data-decision="accept"]'));
});

test('plain prose beginning with a brace imports as text', async () => {
  const app = await launch();
  const prose = '{A note to the reader} This is ordinary writing, not a project file.';
  app.importText(prose);
  assert.equal(app.project().sections[0].text, prose);
  assert.equal(app.get('import-dialog').open, false);
});

test('file selection uses English page controls and resets its filename after import', async () => {
  const app = await launch(), input = app.get('import-file');
  assert.equal(input.hidden, true, 'browser-localized file control is not displayed');
  assert.equal(app.get('import-file-open').textContent, 'Choose file');
  assert.equal(app.get('import-file-name').textContent, 'No file selected');
  let opened = 0;
  input.onclick = () => opened++;
  app.get('import-file-open').click();
  assert.equal(opened, 1, 'the visible button activates the native chooser');
  input.files = [{ name: '<My draft>.md', size: 50, text: async () => '# Notes\nMy original writing.' }];
  await input.fire('change');
  assert.equal(app.get('import-file-name').textContent, '<My draft>.md');
  assert.equal(app.get('import-file-name').children.length, 1, 'filename is text, not interpreted markup');
  app.get('import-form').fire('submit');
  assert.equal(app.project().sections[0].text, 'My original writing.');
  assert.equal(app.get('import-file-name').textContent, 'No file selected');
  input.files = [];
  await input.fire('change');
  assert.equal(app.get('import-file-name').textContent, 'No file selected');
});

test('equivalent endpoint spelling with a blank key keeps the server-held credential', async () => {
  const app = await populated();
  app.get('connection-open').click();
  app.get('base-url').value = ' http://127.0.0.1:9999/unused/../v1/// ';
  assert.equal(app.get('api-key').value, '');
  await app.get('connection-form').fire('submit');
  const latest = app.requests.filter(r => r.url === '/api/connection').at(-1);
  assert.equal(Object.hasOwn(JSON.parse(latest.body), 'apiKey'), false, 'canonical-equivalent URLs must not replace an existing key with an empty string');
});

test('shelf omissions survive reload, restore as reviewable suggestions, and Undo restores the shelf', async () => {
  const app = await populated();
  app.respond(async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: s.id === 'section-1' ? 'Café evidence.' : s.text })) }));
  await app.get('rewrite').click();
  app.get('accept-all').click();
  const omitted = app.project();
  assert.equal(omitted.shelf.length, 1);
  assert.match(app.get('shelf-summary').textContent, /Shelf \(1\)/);
  const restoredApp = await launch(new Map(app.storage));
  const accepted = restoredApp.project().sections[0].text;
  restoredApp.document.querySelector('[data-restore]').click();
  const restored = restoredApp.project();
  assert.equal(restored.sections[0].text, accepted, 'restoration cannot silently accept text');
  assert.equal(restored.shelf.length, 0);
  assert.ok(restored.draft.sections[0].text.includes(omitted.shelf[0].text));
  assert.ok(restoredApp.document.querySelectorAll('[data-select-section]').every(button => !/[\r\n]/.test(button.textContent)), 'paragraph breaks belong to document flow rather than inside inline buttons');
  assert.ok(restoredApp.document.querySelector('.section-copy').textContent.includes('\n\n'), 'the restored paragraph break is preserved');
  assert.ok(restoredApp.document.querySelector('[data-decision="accept"]'));
  restoredApp.get('undo').click();
  assert.deepEqual(restoredApp.project(), omitted);
  restoredApp.document.querySelector('[data-shelf-remove]').click();
  assert.equal(restoredApp.project().shelf.length, 0);
  restoredApp.get('undo').click();
  assert.deepEqual(restoredApp.project(), omitted);
});

test('shelf renders prose safely and disables restore while every destination is locked', async () => {
  const project = { ...require('../web/document.js').create(), shelf: [{ id: 'shelf-1', sectionId: 'section-1', sectionTitle: '<script>title</script>', text: '<img src=x onerror=alert(1)>' }] };
  project.sections[0].locked = true;
  const app = await launch(new Map([[STORAGE, JSON.stringify(project)]]));
  assert.equal(app.get('shelf-items').querySelector('img'), null);
  assert.equal(app.get('shelf-items').querySelector('script'), null);
  assert.ok(app.get('shelf-items').textContent.includes(project.shelf[0].text));
  assert.equal(app.document.querySelector('[data-restore]').disabled, true);
});

test('range gestures cannot make Undo discard intervening prose', async () => {
  for (const end of ['pointerup', 'pointercancel', 'blur', 'unrelated-edit']) {
    const app = await launch(), range = app.get('total-range');
    range.fire('pointerdown');
    if (end !== 'unrelated-edit') range.fire(end);
    app.edit('Manual writing must survive budget Undo.');
    range.value = '750'; range.fire('input'); range.fire('change');
    app.get('undo').click();
    assert.equal(app.project().budget, 500, end);
    assert.equal(app.project().sections[0].text, 'Manual writing must survive budget Undo.', end);
  }
  const app = await launch(), range = app.get('total-range');
  range.value = '600'; range.fire('input');
  app.edit('An edit before the range change event.');
  range.value = '700'; range.fire('input'); range.fire('change');
  app.get('undo').click();
  assert.equal(app.project().budget, 600);
  assert.equal(app.project().sections[0].text, 'An edit before the range change event.');
});

test('candidate checks never save settings, including failed checks', async () => {
  const app = await populated(), original = app.context.fetch;
  const puts = () => app.requests.filter(r => r.url === '/api/connection' && r.method === 'PUT');
  const savedCount = puts().length;
  app.get('connection-open').click(); app.get('model-id').value = 'candidate-model';
  await app.get('test-connection').click();
  const sent = app.requests.find(r => r.url === '/api/connection/test');
  assert.equal(JSON.parse(sent.body).model, 'candidate-model');
  assert.equal(Object.hasOwn(JSON.parse(sent.body), 'apiKey'), false);
  assert.equal(puts().length, savedCount);
  assert.equal(app.get('connection-label').textContent, 'fake-compatible-model');
  app.context.fetch = async (url, options) => url === '/api/connection/test' ? response({ error: { message: 'Candidate unavailable' } }, false) : original(url, options);
  await app.get('test-connection').click();
  assert.match(app.get('connection-message').textContent, /Candidate unavailable/);
  app.document.querySelector('[data-close="connection-dialog"]').click();
  assert.equal(app.get('connection-label').textContent, 'fake-compatible-model');
  assert.equal(puts().length, savedCount);
});

test('late connection checks cannot update closed or edited settings', async () => {
  for (const action of ['close', 'edit']) {
    const app = await populated(), original = app.context.fetch;
    let complete, sent;
    app.context.fetch = (url, options) => {
      if (url !== '/api/connection/test') return original(url, options);
      sent = options;
      return new Promise(resolve => { complete = () => resolve(response({ modelFound: true })); });
    };
    app.get('connection-open').click();
    const running = app.get('test-connection').click(); await flush();
    if (action === 'close') app.document.querySelector('[data-close="connection-dialog"]').click();
    else { app.get('model-id').value = 'newer-candidate'; app.get('model-id').fire('input'); }
    const message = app.get('connection-message').textContent;
    assert.equal(sent.signal.aborted, true);
    complete(); await running;
    assert.equal(app.get('connection-message').textContent, message);
    assert.equal(app.get('test-connection').disabled, false);
  }
});

test('file reads cannot overwrite newer files, typed prose, or a closed import', async () => {
  for (const action of ['new-file', 'clear', 'typing', 'close']) {
    const app = await launch(), input = app.get('import-file');
    let complete;
    input.files = [{ name: 'old.md', size: 50, text: () => new Promise(resolve => { complete = resolve; }) }];
    const reading = input.fire('change');
    if (action === 'new-file') {
      input.files = [{ name: 'new.md', size: 50, text: async () => 'Latest writing.' }];
      await input.fire('change');
    } else if (action === 'clear') { input.files = []; await input.fire('change'); }
    else if (action === 'typing') { app.get('import-text').value = 'Typed writing.'; app.get('import-text').fire('input'); }
    else app.document.querySelector('[data-close="import-dialog"]').click();
    const text = app.get('import-text').value, message = app.get('import-message').textContent;
    complete('Stale file contents.'); await reading;
    assert.equal(app.get('import-text').value, text, action);
    assert.equal(app.get('import-message').textContent, message, action);
  }
});

test('connection saves are serialized while a response is pending', async () => {
  const app = await populated(), original = app.context.fetch;
  let complete, writes = 0;
  app.context.fetch = (url, options) => {
    if (url !== '/api/connection' || options.method !== 'PUT') return original(url, options);
    writes++;
    return new Promise(resolve => { complete = () => original(url, options).then(resolve); });
  };
  app.get('connection-open').click(); app.get('model-id').value = 'next-model';
  const saving = app.get('connection-form').fire('submit'); await flush();
  assert.equal(app.get('disconnect').disabled, true);
  assert.equal(app.get('test-connection').disabled, true);
  assert.equal(app.get('model-id').disabled, true);
  await app.get('connection-form').fire('submit');
  assert.equal(writes, 1);
  complete(); await saving;
  assert.equal(app.get('connection-label').textContent, 'next-model');
  assert.equal(app.get('disconnect').disabled, false);
});

test('import cannot submit the previous text while a selected file is loading', async () => {
  const app = await launch(), input = app.get('import-file');
  app.get('import-text').value = 'Previous text';
  let complete;
  input.files = [{ name: 'next.md', size: 30, text: () => new Promise(resolve => { complete = resolve; }) }];
  const reading = input.fire('change');
  app.get('import-form').fire('submit');
  assert.equal(app.project().sections[0].text, '');
  assert.match(app.get('import-message').textContent, /finish loading/);
  complete('Selected file text'); await reading;
  app.get('import-form').fire('submit');
  assert.equal(app.project().sections[0].text, 'Selected file text');
});

test('legacy reviewed sections remain unlocked and automatically generate toward changed total and section targets', async () => {
  const D = require('../web/document.js');
  const source = D.importText('# Background\nOriginal background.\n\n# Methods\nOriginal methods.');
  source.sections.forEach(section => { section.kept = true; });
  const app = await launch(new Map([[STORAGE, JSON.stringify(source)]]));
  await app.configure();
  app.get('auto-rewrite').checked = true; app.get('auto-rewrite').fire('change');
  app.respond(async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: 'expanded '.repeat(s.target) })) }));
  app.get('total-number').value = '7475'; app.get('total-number').fire('change');
  await app.advance(650);
  const request = app.requests.find(r => r.url === '/api/rewrite');
  assert.ok(request, 'unlocked legacy sections must not block generation');
  const payload = JSON.parse(request.body);
  assert.ok(payload.sections.every(section => section.locked === false));
  assert.equal(D.counts(app.project()).working, 7475);
  assert.equal(D.counts(app.project()).accepted, D.counts(source).accepted, 'the generated text remains a reviewable proposal');
  assert.equal(app.get('rewrite-protection').hidden, true);
  assert.doesNotMatch(app.get('section-controls').textContent, /Wording kept|Release wording/);
  const range = app.get('target-section-1'); range.value = '3160'; range.fire('input'); range.fire('change');
  await app.advance(650);
  assert.deepEqual(app.project().sections.map(s => s.target), [3160, 4315]);
  assert.deepEqual(Object.values(D.counts(app.project()).sections).map(s => s.working), [3160, 4315]);
});

test('reviewing every suggestion never silently prevents the next target rewrite', async () => {
  for (const decision of ['accept', 'reject', 'accept-all', 'reject-all']) {
    const app = await previewFixture();
    await app.configure();
    if (decision.endsWith('-all')) app.get(decision).click();
    else {
      while (app.document.querySelector('[data-decision]')) app.document.querySelector(`[data-decision="${decision}"]`).click();
    }
    const baseline = app.project().sections.map(s => s.text);
    assert.ok(app.project().sections.every(s => !s.locked && !s.kept), `${decision} leaves sections eligible`);
    app.respond(async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: 'next '.repeat(s.target) })) }));
    await app.get('rewrite').click();
    assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 1);
    assert.deepEqual(app.project().sections.map(s => s.text), baseline);
    assert.equal(require('../web/document.js').counts(app.project()).working, 40);
  }
});

async function lockedReview() {
  const D = require('../web/document.js');
  const state = D.importText('# Background\nOriginal background.\n\n# Methods\nOriginal methods.');
  state.sections[0].locked = true;
  state.draft = { sections: [{ id: 'section-1', text: 'Original background. Previously restored wording.' }] };
  const app = await launch(new Map([[STORAGE, JSON.stringify(state)]]));
  await app.configure();
  app.get('review-section').value = 'section-1'; app.get('review-section').fire('change');
  app.get('auto-rewrite').checked = true; app.get('auto-rewrite').fire('change');
  return app;
}

test('automatic drag rewrites expose fresh sections instead of leaving a locked section filter selected', async () => {
  for (const order of [['pointerup', 'change'], ['change', 'pointerup']]) {
    const app = await lockedReview(), before = app.project();
    app.respond(async () => response({ sections: [{ id: 'section-2', text: 'Updated methods for the new allocation.' }] }));
    const range = app.get('total-range');
    range.value = '700'; range.fire('input');
    await app.advance(700);
    assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 0, 'moving the control does not spend on every input');
    for (const event of order) range.fire(event);
    await app.advance(649);
    assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 0);
    await app.advance(1);
    const requests = app.requests.filter(r => r.url === '/api/rewrite');
    assert.equal(requests.length, 1, 'both browser event orders send exactly one settled rewrite');
    assert.equal(JSON.parse(requests[0].body).sections[0].locked, true);
    assert.equal(app.project().draft.sections.find(s => s.id === 'section-1').text, before.draft.sections[0].text);
    assert.equal(app.get('review-section').value, 'all', 'fresh edits cannot stay hidden by the previous protected-section filter');
    assert.match(app.get('change-review').textContent, /Updated methods/);
    assert.equal(app.document.querySelector('.selected').dataset.reviewId, 'section-2', 'the first refreshed change is selected');
    assert.equal(app.document.querySelector('.selected').scrollCalls, 1, 'the refreshed card becomes visible even if the previous scroll position hid it');
    assert.match(app.get('rewrite-protection').textContent, /Background/);
  }
});

test('rapid allocation changes debounce and unchanged model output does not announce stale suggestions as new', async () => {
  const app = await lockedReview(), range = app.get('total-range');
  app.respond(async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: s.text })) }));
  range.value = '600'; range.fire('input'); range.fire('change');
  await app.advance(400);
  range.value = '750'; range.fire('input'); range.fire('change');
  await app.advance(649);
  assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 0);
  await app.advance(1);
  assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 1);
  assert.match(app.get('rewrite-status').textContent, /no new wording/i);
  assert.equal(app.project().draft.sections[0].text, 'Original background. Previously restored wording.');
});

test('only explicitly locked sections block generation and disable target controls', async () => {
  const app = await lockedReview();
  app.document.querySelector('[data-lock="section-2"]').click();
  assert.equal(app.get('total-range').disabled, true);
  assert.equal(app.get('target-section-1').disabled, true);
  assert.equal(app.get('target-section-2').disabled, true);
  await app.get('rewrite').click();
  await app.advance(650);
  assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 0);
  assert.match(app.get('rewrite-status').textContent, /all sections.*locked/i);
  assert.doesNotMatch(app.get('rewrite-status').textContent, /will start|requesting/i);
  await app.get('rewrite').click();
  assert.match(app.get('rewrite-status').textContent, /all sections.*locked/i);
});

test('unlocking beside a slider enables the next target rewrite without accepting its pending text', async () => {
  const app = await lockedReview();
  const before = app.project();
  app.document.querySelector('[data-lock="section-1"]').click();
  const released = app.project();
  assert.equal(released.sections[0].locked, false);
  assert.equal(released.sections[0].text, before.sections[0].text);
  assert.deepEqual(released.draft, before.draft);
  app.get('total-number').value = '700'; app.get('total-number').fire('change');
  await app.advance(650);
  const request = app.requests.find(r => r.url === '/api/rewrite');
  assert.equal(JSON.parse(request.body).sections[0].locked, false);
});

test('both below-target and above-target previews report the deviation and remain editorially acceptable', async () => {
  for (const words of [80, 120]) {
    const app = await launch();
    app.importText('source '.repeat(100)); await app.configure();
    app.respond(async () => response({ sections: [{ id: 'section-1', text: 'draft '.repeat(words) }] }));
    await app.get('rewrite').click();
    assert.match(app.get('budget-status').textContent, new RegExp(`20 ${words < 100 ? 'below' : 'above'} target`));
    assert.match(app.get('rewrite-status').textContent, /Target not reached/);
    assert.equal(app.get('accept-all').disabled, false);
    app.get('accept-all').click();
    assert.equal(app.project().draft, null);
    assert.equal(require('../web/document.js').counts(app.project()).accepted, words);
  }
});

test('matching the total still exposes incorrect section proportions and protected target gaps', async () => {
  const app = await launch();
  app.importText('# Background\n' + 'background '.repeat(50) + '\n# Methods\n' + 'method '.repeat(50));
  await app.configure();
  app.respond(async () => response({ sections: [{ id: 'section-1', text: 'background '.repeat(90) }, { id: 'section-2', text: 'method '.repeat(10) }] }));
  await app.get('rewrite').click();
  assert.match(app.get('working-count').textContent, /100 \/ 100/);
  assert.match(app.get('budget-status').textContent, /2 sections off target/);
  assert.match(app.get('meta-section-1').textContent, /50.0% target \/ 90.0% actual/);
  const protectedApp = await lockedReview();
  const protectedBefore = protectedApp.project().draft.sections[0].text;
  protectedApp.respond(async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: 'method '.repeat(s.target) })) }));
  await protectedApp.get('rewrite').click();
  assert.match(protectedApp.get('rewrite-status').textContent, /Target not reached in 1 section/);
  assert.match(protectedApp.get('rewrite-protection').textContent, /Background.*actual.*target/);
  assert.equal(protectedApp.project().draft.sections.find(s => s.id === 'section-1').text, protectedBefore);
});

test('a custom empty Conclusion section gets a positive target and generates from the imported document', async () => {
  const app = await populated();
  app.get('total-number').value = '100'; app.get('total-number').fire('change');
  app.get('add-section').click();
  assert.equal(app.get('add-section-dialog').open, true);
  assert.ok(Number(app.get('add-section-target').value) > 0);
  app.get('add-section-title').value = 'Conclusion';
  app.get('add-section-target').value = '30';
  app.get('add-section-form').fire('submit');
  assert.equal(app.project().sections[2].title, 'Conclusion');
  assert.equal(app.project().sections[2].text, '');
  assert.equal(app.project().sections[2].target, 30);
  assert.ok(articleSection(app, 'section-3').textContent.includes('Conclusion'));
  app.respond(async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: 'conclusion '.repeat(s.target) })) }));
  await app.get('rewrite').click();
  const payload = JSON.parse(app.requests.filter(r => r.url === '/api/rewrite').at(-1).body);
  assert.ok(payload.sections[0].text.includes('Café evidence'), 'the imported material remains context');
  assert.equal(payload.sections[2].title, 'Conclusion');
  assert.equal(payload.sections[2].text, '');
  assert.equal(app.project().sections[2].text, '', 'new text remains a proposal');
  assert.equal(require('../web/document.js').count(app.project().draft.sections.find(s => s.id === 'section-3').text), 30);
  assert.equal(require('../web/document.js').count(articleSection(app, 'section-3').querySelector('ins').textContent), 30);
  assert.match(app.get('rewrite-status').textContent, /Section targets reached/);
});

test('a blank draft requires source or an explicit writing brief before model generation', async () => {
  const app = await launch(); await app.configure();
  await app.get('rewrite').click();
  assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 0);
  assert.match(app.get('rewrite-status').textContent, /source text or.*writing brief/i);
  app.get('instructions').value = 'Draft an explanatory article about library room bookings.';
  app.get('instructions').fire('input');
  await app.get('rewrite').click();
  assert.equal(app.requests.filter(r => r.url === '/api/rewrite').length, 1);
});

test('a zero total renders finite controls and stages omission without altering accepted prose', async () => {
  const app = await populated();
  const before = app.project().sections.map(section => section.text);
  app.get('total-number').value = '0'; app.get('total-number').fire('change');
  assert.equal(app.project().budget, 0);
  assert.ok(app.project().sections.every(section => section.target === 0));
  assert.equal(app.get('boundary-0').disabled, true);
  for (const id of ['segment-section-1', 'segment-section-2', 'boundary-0']) {
    assert.ok(Object.values(app.get(id).style).every(value => !/NaN|Infinity/.test(value)));
  }
  app.respond(async options => response({ sections: JSON.parse(options.body).sections.map(section => ({ id: section.id, text: '' })) }));
  await app.get('rewrite').click();
  assert.deepEqual(app.project().sections.map(section => section.text), before);
  assert.equal(app.get('article-preview').querySelectorAll('[data-preview-section]').length, 2);
  assert.equal(app.get('article-preview').querySelectorAll('del').length, 2);
  assert.match(app.get('rewrite-status').textContent, /Section targets reached.*0 actual \/ 0 target/);
  app.get('accept-all').click();
  assert.ok(app.project().sections.every(section => section.text === ''));
  assert.equal(app.project().shelf.length, 2);
  assert.equal(app.get('article-preview').querySelectorAll('del').length, 0);
  assert.equal(app.get('article-preview').textContent.includes(before[0].trim()), false);
});

test('a large exported project can be read back through the file picker with both text sides and shelf intact', async () => {
  const D = require('../web/document.js');
  const state = D.create();
  state.sections[0].text = '\u0001'.repeat(299000);
  state.draft = { sections: [{ id: 'section-1', text: '\u0002'.repeat(299000) }] };
  state.shelf = [{ id: 'shelf-1', sectionId: 'section-1', sectionTitle: 'Draft', text: '\u0003'.repeat(299000) }];
  const app = await launch(new Map([[STORAGE, D.serialize(state)]]));
  const exported = JSON.stringify(app.project());
  const size = Buffer.byteLength(exported);
  assert.ok(size > 4 * 1024 * 1024 && size < 6 * 1024 * 1024, 'exercise the full escaped-project envelope');
  const imported = await launch();
  imported.get('import-file').files = [{ name: 'wordshift-project.json', size, text: async () => exported }];
  await imported.get('import-file').fire('change');
  assert.match(imported.get('import-message').textContent, /Loaded/);
  imported.get('import-form').fire('submit');
  assert.deepEqual(imported.project(), D.validate(state));
});
