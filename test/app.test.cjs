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
  const requests = [], exports = [];
  let rewriteResponse = async options => response({ sections: JSON.parse(options.body).sections.filter(s => !s.locked).map(s => ({ id: s.id, text: s.text + ' Carefully revised.' })) });
  let connection = { configured: false, hasKey: false };
  class BrowserURL extends URL {
    static createObjectURL(blob) { exports.push(blob.parts.join('')); return 'blob:test'; }
    static revokeObjectURL() {}
  }
  const context = vm.createContext({
    document, console, URL: BrowserURL, AbortController,
    setTimeout: () => 1, clearTimeout() {},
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
  return { get, document, storage, requests, exports, context, project, importText, edit, configure, respond: fn => { rewriteResponse = fn; } };
}

async function populated() {
  const app = await launch();
  app.importText('# My research\nCafé evidence supports this claim.\n\n## Findings\n独自の原稿を保存します。');
  await app.configure();
  return app;
}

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
  assert.equal(decided.sections[0].kept, true, 'reviewed wording is protected');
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
