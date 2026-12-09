'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once, EventEmitter } = require('node:events');
const { chromium } = require('playwright');
const { createServer } = require('../server.cjs');
const { count } = require('../web/document.js');

const model = 'wordshift-integration';
const phrase = 'Campus libraries often list study rooms';
const rewrite = 'Campus libraries often list study rooms by name while students prefer a room near their next class.';
const draft = page => page.evaluate(() => JSON.parse(localStorage.getItem('wordshift.workspace.v1')));
const shelf = page => page.locator('section').filter({ has: page.getByRole('textbox', { name: 'New idea' }) }).first();
const sentence = (page, id) => page.locator('[data-sentence="' + id + '"]');

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port;
}

async function connectProvider(appUrl, providerUrl) {
  const session = await fetch(appUrl + '/api/session').then(res => res.json());
  const connection = await fetch(appUrl + '/api/connection', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-WordShift-Token': session.csrfToken },
    body: JSON.stringify({ baseUrl: providerUrl + '/v1', model, apiKey: '' })
  });
  assert.equal(connection.status, 200);
  return session;
}

async function openPage(t, appUrl, viewport = { width: 1440, height: 1080 }) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(appUrl + '/editor');
  return page;
}

async function selectWords(page, id, words) {
  const line = sentence(page, id);
  await line.scrollIntoViewIfNeeded();
  // Exercise the native drag selection on the initially unmarked sentence.
  const [start, end] = await line.evaluate((element, words) => {
    const text = element.firstChild;
    const index = text.textContent.indexOf(words);
    const range = document.createRange();
    range.setStart(text, index);
    range.setEnd(text, index + words.length);
    const rects = range.getClientRects();
    const a = rects[0], b = rects[rects.length - 1];
    return [[a.left + 0.1, a.top + a.height / 2], [b.right - 0.1, b.top + b.height / 2]];
  }, words);
  await page.mouse.move(...start);
  await page.mouse.down();
  await page.mouse.move(...end, { steps: 10 });
  await page.mouse.up();
}

async function startSectionDrag(page, sectionId = 'sec-1', title = 'Background') {
  const grip = page.locator('[data-segment="' + sectionId + '"]').getByRole('slider', { name: title + ' length', exact: true });
  // On Escape or Undo the grip slides back. Measure it after that width transition.
  await grip.evaluate(async el => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(el.closest('[data-segment]').getAnimations().map(animation => animation.finished));
  });
  await grip.hover();
  const gripBox = await grip.boundingBox(), trackBox = await page.locator('[data-track]').boundingBox();
  const scale = Number(await page.locator('[data-budget-scale]').getAttribute('data-budget-scale'));
  const words = Number(await grip.getAttribute('aria-valuenow'));
  const min = Number(await grip.getAttribute('aria-valuemin')), max = Number(await grip.getAttribute('aria-valuemax'));
  const x = gripBox.x + gripBox.width / 2, y = gripBox.y + gripBox.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  return async target => {
    await page.mouse.move(x + (target - words) * trackBox.width / scale, y, { steps: 12 });
    const bounded = Math.max(min, Math.min(max, target));
    await page.locator('[data-resize-feedback="'+sectionId+'"][data-state="preview"] [data-boundary="target"][data-words="'+bounded+'"]').waitFor({state:'attached'});
  };
}

async function expectSectionFeedback(page, id, phase) {
  const bar = page.locator('[data-resize-feedback="' + id + '"][data-state="' + phase + '"]');
  await bar.waitFor({ state: 'attached' });
  await page.locator('[data-prose-feedback="' + phase + '"][data-for-section="' + id + '"]').waitFor();
  return bar;
}

test('an incomplete meaning check reports the measurable candidate and keeps the wording', async t => {
  const appUrl = await listen(t,createServer());
  await connectProvider(appUrl,await listen(t,http.createServer((_req,res)=>res.writeHead(503).end())));
  const page = await openPage(t,appUrl);
  await page.getByRole('button',{name:model+' · ready',exact:true}).waitFor();
  await selectWords(page,'context',phrase);
  await page.getByRole('dialog',{name:'Selected text actions'}).getByRole('button',{name:'Keep meaning',exact:true}).click();
  const original = await sentence(page,'context').textContent();
  let candidateWords;
  await page.route('**/api/fluid-rewrite',async route=>{
    const input=route.request().postDataJSON();
    assert.deepEqual(input.sentences.find(s=>s.id==='context').meaning,[phrase]);
    const sentences=input.sentences.map(s=>({id:s.id,text:s.id==='context'?rewrite:s.text}));
    candidateWords=sentences.reduce((sum,s)=>sum+count(s.text),0);
    await route.fulfill({json:{model,targetWords:input.targetWords,sentences,actualWords:candidateWords,verifiedMeanings:0}});
  });
  await page.getByRole('slider',{name:'Background length',exact:true}).press('ArrowLeft');
  const error=page.locator('[data-luna-status="error"]');
  const details=error.getByRole('button',{name:/Rewrite details/});
  await details.click();
  const message=await error.innerText();
  assert.match(message,/did not confirm the selected meaning/);
  assert.match(message,new RegExp('Closest candidate: '+candidateWords+' words'));
  assert.equal(await sentence(page,'context').textContent(),original);
});

test('one-click meaning protection survives squeeze preview, model rewrite, undo and workspace round trip', async t => {
  const upstreamCalls = [];
  let release;
  const holdGeneration = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  let rejectGeneration = false;
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    const data = JSON.parse(body.messages.find(m => m.role === 'user').content);
    upstreamCalls.push({ model: body.model, data });
    let result;
    if (data.checks) {
      result = {
        checks: data.checks.map(c => ({ index: c.index, entailed: true })),
        wordings: data.wordings.map(w => ({ id: w.id, valid: true, issue: '' }))
      };
    } else {
      await holdGeneration;
      if (rejectGeneration) { res.writeHead(503); res.end('{}'); return; }
      result = { sentences: [{ id: 'context', text: rewrite }] };
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  const providerUrl = await listen(t, upstream);
  const appUrl = await listen(t, createServer());
  const session = await connectProvider(appUrl, providerUrl);
  const page = await openPage(t, appUrl);
  await page.getByRole('button', { name: model + ' · ready', exact: true }).waitFor();
  const requests = [];
  page.on('request', req => { if (new URL(req.url()).pathname === '/api/fluid-rewrite') requests.push(req); });
  const original = await sentence(page, 'context').textContent();
  await selectWords(page, 'context', phrase);
  const menu = page.getByRole('dialog', { name: 'Selected text actions' });
  await menu.getByRole('button', { name: 'Keep meaning', exact: true }).click();
  await menu.waitFor({ state: 'hidden' });
  await page.locator('[data-protections-for="context"]').waitFor();
  assert.equal(await page.locator('[data-idea="context"]').getByRole('checkbox').isChecked(), false);
  await page.locator('[data-idea="context"] [aria-label="Wording protection"]').waitFor();
  const protectedDraft = await draft(page);

  let move = await startSectionDrag(page);
  await move(28);
  const preview = await expectSectionFeedback(page, 'sec-1', 'preview');
  assert.equal(await preview.locator('[data-boundary="reference"]').getAttribute('data-words'), '42');
  assert.equal(await preview.locator('[data-boundary="target"]').getAttribute('data-words'), '28');
  assert.match(await page.locator('.readout').innerText(), /High syntactic density/);
  assert.equal(await shelf(page).locator('[data-idea]').count(), 1);
  await move(18);
  await shelf(page).locator('[data-idea="screen"]').waitFor();
  assert.equal(await sentence(page, 'screen').count(), 0);
  assert.deepEqual(await draft(page), protectedDraft);
  assert.equal(requests.length, 0);
  await move(42);
  await sentence(page, 'screen').waitFor();
  await page.mouse.up();
  await preview.waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-prose-feedback="preview"]').count(), 0);
  assert.equal(requests.length, 0);

  move = await startSectionDrag(page);
  await move(18);
  const previewText = await sentence(page, 'context').textContent();
  await page.mouse.up();
  await page.locator('[data-luna-status="working"][data-section-id="sec-1"]').waitFor();
  await expectSectionFeedback(page, 'sec-1', 'working');
  assert.equal((await draft(page)).units.find(unit => unit.id === 'screen' || unit.fluid?.id === 'screen').sectionId, null);
  assert.equal(await sentence(page, 'context').textContent(), previewText);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers()['x-wordshift-token'], session.csrfToken);
  assert.deepEqual(requests[0].postDataJSON().sentences.map(s => [s.id, s.meaning]), [['context', [phrase]]]);
  release();
  await page.locator('[data-luna-status="done"]').waitFor();
  await expectSectionFeedback(page, 'sec-1', 'done');
  assert.equal(await sentence(page, 'context').textContent(), rewrite);
  assert.equal(upstreamCalls.length, 2);
  assert(upstreamCalls.every(call => call.model === model));
  assert.deepEqual(upstreamCalls[0].data.editable.map(row => row.id), ['context']);
  assert.equal(upstreamCalls[1].data.checks[0].meaning, phrase);

  await page.getByRole('button', { name: /Undo/ }).click();
  assert.equal(await sentence(page, 'context').textContent(), original);
  assert.equal(await sentence(page, 'screen').count(), 1);
  assert.equal(await shelf(page).locator('[data-idea]').count(), 1);
  rejectGeneration = true;
  move = await startSectionDrag(page);
  await move(18);
  await page.mouse.up();
  const failure = page.locator('[data-luna-status="error"][data-section-id="sec-1"]');
  await failure.waitFor();
  await expectSectionFeedback(page, 'sec-1', 'error');
  assert.equal(await sentence(page, 'context').textContent(), previewText);
  assert.equal(await sentence(page, 'screen').count(), 0);
  const onShelf = shelf(page).locator('[data-idea="screen"]');
  assert.match(await onShelf.innerText(), /squeezed out of Background/i);
  // Reopen the saved draft independently so the original tab can also exercise Undo.
  const reopened = await page.context().newPage();
  await reopened.goto(appUrl);
  await reopened.getByRole('button', { name: 'Resume manuscript' }).click();
  assert.match(await shelf(reopened).locator('[data-idea="screen"]').innerText(), /squeezed out of Background/i);
  assert.equal(await sentence(reopened, 'context').textContent(), previewText);
  assert.deepEqual(await draft(reopened), await draft(page));
  await reopened.close();
  // A failed model call still leaves one undoable placement gesture.
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.equal(await sentence(page, 'context').textContent(), original);
  await sentence(page, 'screen').waitFor();
  rejectGeneration = false;
  move = await startSectionDrag(page);
  await move(18);
  await page.mouse.up();
  await page.locator('[data-luna-status="done"]').waitFor();
  await page.goto(appUrl + '/workspace');
  await page.locator('#article-preview').getByText(rewrite, { exact: false }).first().waitFor();
  await page.getByRole('link', { name: 'Fluid manuscript', exact: true }).click();
  assert.equal(await sentence(page, 'context').textContent(), rewrite);
  assert.equal(await sentence(page, 'screen').count(), 0);
  assert.equal(await shelf(page).locator('[data-idea="screen"]').count(), 1);
  await page.locator('[data-protections-for="context"]').waitFor();

  await selectWords(page, 'cohort', '24 students');
  await menu.getByRole('button', { name: 'Lock sentence', exact: true }).click();
  if (await menu.isVisible()) await menu.getByRole('button', { name: 'Close selected text actions' }).click();
  await selectWords(page, 'task', 'four seats');
  await menu.getByRole('button', { name: 'Keep exact words', exact: true }).click();
  if (await menu.isVisible()) await menu.getByRole('button', { name: 'Close selected text actions' }).click();
  const beforeDrag = requests.length;
  move = await startSectionDrag(page, 'sec-2', 'Methods');
  await move(0);
  assert.equal(await sentence(page, 'cohort').getAttribute('data-verbatim'), 'true');
  assert.equal(await sentence(page, 'task').locator('mark').textContent(), 'four seats');
  assert.equal(await shelf(page).locator('[data-idea="cohort"],[data-idea="task"]').count(), 0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(requests.length, beforeDrag);
});

test('offline squeeze can be cancelled, committed and reversed from the compact section grip', async t => {
  const base = await listen(t, createServer());
  const page = await openPage(t, base);
  await page.getByRole('button', { name: 'Connect a model', exact: true }).waitFor();
  const original = await draft(page);
  let move = await startSectionDrag(page);
  await move(18);
  await shelf(page).locator('[data-idea="context"]').waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await shelf(page).locator('[data-idea]').count(), 1);
  assert.deepEqual(await draft(page), original);

  move = await startSectionDrag(page);
  await move(18);
  await page.mouse.up();
  assert.equal(await shelf(page).locator('[data-idea]').count(), 2);
  const squeezed = shelf(page).locator('[data-idea="context"]');
  assert.match(await squeezed.innerText(), /squeezed out of Background/i);
  await page.reload();
  assert.match(await squeezed.innerText(), /squeezed out of Background/i);
  const grip = page.getByRole('slider', { name: /^Background (detail )?length$/ }).first();
  await grip.press('ArrowRight');
  await sentence(page, 'context').waitFor();
  assert.equal(await shelf(page).locator('[data-idea]').count(), 1);
});

test('moving cards keeps pin state and records the last actual section on the shelf', async t => {
  const page = await openPage(t, await listen(t, createServer()), { width: 1280, height: 720 });
  await page.getByText('Document', { exact: true }).click();
  page.once('dialog', prompt => prompt.accept());
  await page.getByRole('button', { name: /MRI grant/ }).click();
  const validation = page.locator('[data-segment="sec-3"]');
  const method = page.locator('[data-segment="sec-2"]');
  const card = '[data-idea="unit-9"]'; // The grant's open-source toolkit starts on the shelf.
  const onShelf = shelf(page).locator(card);
  const inValidation = validation.locator(card);
  const inMethod = method.locator(card);
  const visibleCard = page.getByRole('button', { name: 'Show sentence · Open-source toolkit for 12 rural hospitals', exact: true });

  await onShelf.dragTo(validation, { steps: 12 });
  await inValidation.waitFor({ state: 'attached' });
  assert.equal(await inValidation.getByRole('checkbox').isChecked(), false);
  const before = await draft(page);
  await visibleCard.dragTo(validation, { steps: 12 });
  assert.deepEqual(await draft(page), before);
  await visibleCard.dragTo(shelf(page), { steps: 12 });
  assert.match(await onShelf.innerText(), /moved from Validation/i);
  await page.reload();
  assert.match(await onShelf.innerText(), /moved from Validation/i);

  const validationSentences = page.locator('[data-manuscript-section="sec-3"] [data-sentence]:not([data-sentence="unit-9"])');
  const residentWording = await validationSentences.allTextContents();
  const otherShelfCards = shelf(page).locator('[data-idea]:not(' + card + ')');
  const shelfBeforeReturn = await otherShelfCards.allTextContents();
  await onShelf.dragTo(validation, { steps: 12 });
  await inValidation.waitFor({ state: 'attached' });
  await onShelf.waitFor({ state: 'detached' });
  assert.deepEqual(await validationSentences.allTextContents(), residentWording);
  assert.deepEqual(await otherShelfCards.allTextContents(), shelfBeforeReturn);
  await inValidation.getByRole('checkbox').check();
  await visibleCard.dragTo(method, { steps: 12 });
  assert.equal(await inMethod.getByRole('checkbox').isChecked(), true);
  await visibleCard.dragTo(shelf(page), { steps: 12 });
  assert.match(await onShelf.innerText(), /moved from Graph Method/i);
  assert.equal((await draft(page)).units.find(unit => unit.id === 'unit-9').solid, true);
  await page.reload();
  assert.match(await onShelf.innerText(), /moved from Graph Method/i);
  await onShelf.dragTo(method, { steps: 12 });
  assert.equal(await inMethod.getByRole('checkbox').isChecked(), true);
});

test('a bar card locates its manuscript sentence while its separate anchor control only changes placement protection', async t => {
  const page = await openPage(t, await listen(t, createServer()), { width: 1280, height: 600 });
  const label = 'Name-based room listings';
  const card = page.getByRole('button', { name: 'Show sentence · ' + label, exact: true });
  const pin = page.getByRole('checkbox', { name: 'Solid Core · ' + label, exact: true });
  const line = sentence(page, 'context');
  const length = page.getByRole('group', { name: 'Adjust one sentence' });
  const text = await line.textContent();
  const original = await draft(page);
  await card.click();
  async function assertSentenceLocated() {
    await page.waitForFunction(() => {
      const el = document.activeElement;
      const rect = el.getBoundingClientRect();
      return el.dataset.sentence === 'context' && el.dataset.located === 'true' &&
        rect.top >= 0 && rect.bottom <= window.innerHeight;
    });
    assert.equal(await length.count(), 0);
    assert.equal(await page.getByText('Keep during rewriting', { exact: true }).count(), 0);
    assert.equal(await line.textContent(), text);
  }
  await assertSentenceLocated();
  assert.deepEqual(await draft(page), original);
  await pin.focus();
  await pin.press('Space');
  assert.equal(await pin.isChecked(), true);
  assert.equal(await pin.evaluate(el => el === document.activeElement), true);
  assert.equal(await line.getAttribute('data-verbatim'), null);
  assert.equal(await page.locator('[data-protections-for="context"]').count(), 0);
  assert.equal(await length.count(), 0);
  await card.press('Enter');
  await assertSentenceLocated();
  assert.equal(await pin.isChecked(), true);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.equal(await pin.isChecked(), false);
  assert.equal(await line.textContent(), text);
  assert.equal(await line.getAttribute('data-verbatim'), null);
  assert.equal(await page.locator('[data-protections-for="context"]').count(), 0);
  await card.press('Shift+F10');
  await page.getByLabel('Move idea', { exact: true }).selectOption('shelf');
  const shelved = shelf(page).getByRole('button', { name: 'Move idea · ' + label, exact: true });
  await shelved.waitFor();
  await shelved.and(page.locator(':focus')).waitFor();
  assert.equal(await line.count(), 0);
  await shelved.click();
  await page.getByLabel('Move idea', { exact: true }).selectOption('sec-1');
  await card.and(page.locator(':focus')).waitFor();
  assert.equal(await line.textContent(), text);
  assert.equal(await pin.isChecked(), false);
  await page.getByRole('button', { name: /Undo/ }).click();
  await shelved.waitFor();
  assert.equal(await line.count(), 0);
});

test('unprotected rewrites explain rejections and offer an out-of-range alternative for explicit use', async t => {
  let generation = 0;
  let mode = 'longer';
  const counts = [];
  const closer = [
    { id: 'context', text: 'Libraries list study rooms by name, although students may prefer one near their next class on campus.' },
    { id: 'screen', text: 'Mobile readers compare room names, floors, and seat counts while remembering which options they have already checked.' }
  ];
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    const input = JSON.parse(body.messages.find(m => m.role === 'user').content);
    let result;
    if (input.checks) {
      result = { checks: [], wordings: input.wordings.map(s => ({ id: s.id, valid: true, issue: '' })) };
    } else if (mode === 'closer') {
      result = {
        sentences: [{ id: 'context', text: closer[0].text.replace('Libraries list', 'Campus libraries often list') }, closer[1]],
        alternatives: [{ sentences: closer }]
      };
    } else if (mode === 'missing') {
      result = { sentences: [] };
    } else {
      // Each new attempt expands farther, although the user asked to compress.
      generation++;
      const sentences = input.editable.map(s => ({ id: s.id, text: Array(generation + 1).fill(s.text).join(' ') }));
      counts.push(sentences.reduce((sum, s) => sum + count(s.text), 0));
      result = { sentences };
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  const providerUrl = await listen(t, upstream);
  const base = await listen(t, createServer());
  await connectProvider(base, providerUrl);
  const page = await openPage(t, base);
  await page.getByRole('button', { name: model + ' · ready', exact: true }).waitFor();
  const original = await draft(page);
  const wording = await page.locator('[data-sentence]').allTextContents();
  async function compress() {
    const requested = page.waitForRequest(req => new URL(req.url()).pathname === '/api/fluid-rewrite');
    const finished = page.waitForResponse(res => new URL(res.url()).pathname === '/api/fluid-rewrite');
    const move = await startSectionDrag(page);
    await move(28);
    await page.mouse.up();
    const body = (await requested).postDataJSON();
    assert(body.sentences.every(s => !s.exact && !s.phrases.length && !s.meaning.length));
    await finished;
    return body.targetWords;
  }
  async function rejectedRewrite() {
    const target = await compress();
    const status = page.locator('[data-luna-status="error"]');
    await status.waitFor();
    assert.deepEqual(await draft(page), original);
    assert.deepEqual(await page.locator('[data-sentence]').allTextContents(), wording);
    const details = status.getByRole('button', { name: /Rewrite details/ });
    if (await details.getAttribute('aria-expanded') === 'false') await details.click();
    const message = await status.innerText();
    assert.doesNotMatch(await page.getByRole('banner').innerText(), /closest candidate|shorten|rewrite failed/i);
    assert.match(message, new RegExp('target: ' + target + ' words', 'i'));
    return message;
  }
  let message = await rejectedRewrite();
  assert(counts.length > 1 && counts[0] < counts.at(-1));
  assert.match(message, new RegExp('closest candidate: ' + Math.min(...counts) + ' words', 'i'));
  assert.match(message, /direction|shorten|compress|longer/i);
  assert.doesNotMatch(message, /keeping the sentence protections/i);
  mode = 'missing';
  message = await rejectedRewrite();
  assert.match(message, /closest candidate: unavailable/i);
  assert.match(message, /missing|set of.*sentences|incomplete|number of sentences/i);
  mode = 'closer';
  const target = await compress();
  const delta = closer.reduce((sum, s) => sum + count(s.text), 0) - target;
  assert(delta > 5); // Outside both the normal tolerance and the former five-word fallback.
  const offer = page.locator('[data-luna-status="offered"]');
  await offer.waitFor();
  assert.deepEqual(await page.locator('[data-sentence]').allTextContents(), wording);
  assert.deepEqual(await draft(page), original);
  assert.equal(await page.getByRole('button', {name:'Undo',exact:true}).isEnabled(),false);
  const details = offer.getByRole('button', { name: /Rewrite details/ });
  if (await details.getAttribute('aria-expanded') === 'false') await details.click();
  const length=target+delta;
  assert.match(await offer.innerText(),new RegExp('closest verified wording is '+length+' words','i'));
  await offer.getByRole('button', {name:'Use '+length+'-word alternative'}).click();
  await page.locator('[data-luna-status="done"]').waitFor();
  for (const row of closer) assert.equal(await sentence(page, row.id).textContent(), row.text);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.deepEqual(await page.locator('[data-sentence]').allTextContents(), wording);
});

test('independent rewrites finish out of order and undo follows gesture order', async t => {
  const url = await listen(t, createServer());
  await connectProvider(url, await listen(t, http.createServer((req, res) => res.writeHead(503).end())));
  const page = await openPage(t, url);
  await page.getByRole('button', { name: model + ' · ready', exact: true }).waitFor();
  const received = new EventEmitter();
  await page.route('**/api/fluid-rewrite', route => { received.emit('rewrite', route); });
  async function resize(name, key) {
    const waiting = once(received, 'rewrite', { signal: AbortSignal.timeout(8000) });
    await page.getByRole('slider', { name: name + ' length', exact: true }).press(key);
    const [route] = await waiting;
    assert.equal(route.request().postDataJSON().sectionTitle, name);
    return route;
  }
  async function finish(route, text) {
    const input = route.request().postDataJSON();
    const sentences = input.sentences.map((row, i) => ({ id: row.id, text: text[i] }));
    const actualWords = sentences.reduce((sum, row) => sum + count(row.text), 0);
    await route.fulfill({ json: { model, targetWords: input.targetWords, actualWords, sentences, verifiedMeanings: 0 } });
    await sentence(page, sentences[0].id).filter({ hasText: sentences[0].text }).waitFor();
  }
  const bg = sentence(page, 'context'), result = sentence(page, 'outcome');
  const originalBackground = await bg.textContent(), originalResults = await result.textContent();
  const background = await resize('Background', 'Shift+ArrowLeft');
  const results = await resize('Results', 'Shift+ArrowLeft');
  await page.locator('[data-luna-status="working"][data-section-id="sec-1"]').waitFor();
  await page.locator('[data-luna-status="working"][data-section-id="sec-3"]').waitFor();
  await expectSectionFeedback(page, 'sec-1', 'working');
  await expectSectionFeedback(page, 'sec-3', 'working');
  await page.getByRole('button',{name:model+' · Generating (2)',exact:true}).waitFor();
  const pendingHint=id=>page.locator('[data-sentence="'+id+'"] + [data-pending-wording]');
  await pendingHint('context').waitFor();
  await pendingHint('outcome').waitFor();
  assert.equal(await bg.textContent(),originalBackground);
  const newResults = ['With the map eighteen students found their intended room on their first attempt, versus twelve with the list in this simulation.', 'Students could scan seats with the list and judge distance using the map.'];
  const newBackground = ['Campus libraries often list study rooms by name, while students prefer rooms near their next class.', 'Phone users compare room names, floors and seat counts while remembering the rooms they have checked.'];
  await finish(results, newResults);
  await page.locator('[data-luna-status="working"][data-section-id="sec-1"]').waitFor();
  await expectSectionFeedback(page, 'sec-3', 'done');
  assert.equal(await pendingHint('outcome').count(),0);
  await pendingHint('context').waitFor();
  assert.equal(await result.getAttribute('data-wording-updated'),'true');
  const resultsStatus=page.locator('[data-luna-status="done"][data-section-id="sec-3"]');
  const firstCut=result.locator('[data-rewrite-cut]').first();
  assert.equal(await firstCut.isVisible(),false);
  await resultsStatus.getByRole('button',{name:/Rewrite details/}).click();
  await resultsStatus.getByText('Compare this rewrite',{exact:true}).click();
  await firstCut.waitFor();
  assert.ok(await result.locator('[data-rewrite-add]').count()>0);
  assert.equal(await result.textContent(),newResults[0]);
  await page.getByRole('button',{name:model+' · Generating',exact:true}).waitFor();
  await expectSectionFeedback(page, 'sec-1', 'working');
  await finish(background, newBackground);
  assert.equal(await result.textContent(), newResults[0]);
  const undo = page.getByRole('button', { name: /Undo/ });
  await undo.click();
  assert.equal(await result.textContent(), originalResults);
  assert.equal(await bg.textContent(), newBackground[0]);
  await undo.click();
  assert.equal(await bg.textContent(), originalBackground);

  const unavailable = await resize('Background', 'Shift+ArrowLeft');
  const unaffected = await resize('Results', 'Shift+ArrowLeft');
  await unavailable.fulfill({ status: 503, json: { error: { message: 'The model is unavailable.' } } });
  await page.locator('[data-luna-status="error"][data-section-id="sec-1"]').waitFor();
  await expectSectionFeedback(page, 'sec-1', 'error');
  await expectSectionFeedback(page, 'sec-3', 'working');
  assert.equal(await pendingHint('context').count(),0);
  assert.equal(await bg.locator('[data-rewrite-cut],[data-rewrite-add]').count(),0);
  await pendingHint('outcome').waitFor();
  await finish(unaffected, newResults);
  assert.equal(await bg.textContent(), originalBackground);
  await undo.click();
  assert.equal(await result.textContent(), originalResults);

  // A later drag in the same section owns its wording even if an older reply arrives last.
  const older = await resize('Background', 'Shift+ArrowLeft');
  const current = await resize('Background', 'Shift+ArrowRight');
  const expanded = ['Campus libraries often list study rooms by their names, although students choosing rooms may care much more about finding one near the classroom where their next class takes place.', 'On a small phone screen they must compare room names, floors, and numbers of seats while remembering which rooms they have already checked.'];
  await finish(current, expanded);
  await older.fulfill({ json: { error: { message: 'Superseded response' } }, status: 503 });
  await page.locator('[data-luna-status="done"][data-section-id="sec-1"]').waitFor();
  assert.equal(await bg.textContent(), expanded[0]);
  assert.equal(await page.getByText('Superseded response', { exact: true }).count(), 0);
  await page.reload();
  assert.equal(await bg.textContent(), expanded[0]);

  const pending = await resize('Results', 'Shift+ArrowLeft');
  await undo.click();
  await page.locator('[data-luna-status="working"][data-section-id="sec-3"]').waitFor({ state: 'hidden' });
  await pending.fulfill({ status: 503, json: { error: { message: 'Late response after Undo' } } });
  assert.equal(await result.textContent(), originalResults);
  assert.equal(await page.locator('[data-luna-status="error"][data-section-id="sec-3"]').count(), 0);
  assert.equal(await page.locator('[data-resize-feedback="sec-3"],[data-prose-feedback][data-for-section="sec-3"]').count(), 0);
});

test('changing the ruler and inserting a shelf idea between sections preserve the manuscript', async t => {
  const base = await listen(t, createServer());
  const page = await openPage(t, base);
  await page.getByRole('button', { name: 'Connect a model', exact: true }).waitFor();
  const originalLines = await page.locator('[data-sentence]').allTextContents();
  const requests = [];
  page.on('request', req => { if (new URL(req.url()).pathname === '/api/fluid-rewrite') requests.push(req); });

  const flag = page.getByRole('button', { name: 'Adjust ruler word limit' });
  await flag.click();
  const budgetEditor = page.getByRole('dialog', { name: 'Edit word limit' });
  await budgetEditor.getByLabel('Document word limit').fill('500');
  await budgetEditor.getByRole('button', { name: 'Apply limit' }).click();
  assert.equal((await draft(page)).budget, 500);
  const track = await page.locator('[data-track]').boundingBox();
  const box = await flag.boundingBox();
  assert(box.x >= track.x - 1 && box.x + box.width <= track.x + track.width + 1, '500-word flag fits on the rescaled ruler');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.locator('[data-budget-handle][data-phase="holding"] circle').waitFor();
  await page.locator('[data-budget-handle][data-phase="dragging"]').waitFor();
  await page.mouse.move(x - track.width / 6, y, { steps: 12 });
  assert.equal((await draft(page)).budget, 500);
  await page.mouse.up();
  const resizedBudget = (await draft(page)).budget;
  assert(resizedBudget < 500 && resizedBudget > 170);
  assert.deepEqual(await page.locator('[data-sentence]').allTextContents(), originalLines);

  const orderCard = shelf(page).locator('[data-idea="order"]');
  await orderCard.scrollIntoViewIfNeeded();
  const card = await orderCard.boundingBox();
  const startX = card.x + card.width / 2, startY = card.y + card.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 8, startY + 8, { steps: 4 });
  const gap = page.locator('[data-insert-before="sec-3"]');
  await gap.waitFor();
  const gapBox = await gap.boundingBox();
  await page.mouse.move(gapBox.x + gapBox.width / 2, gapBox.y + gapBox.height / 2, { steps: 12 });
  await page.locator('[data-insert-before="sec-3"][data-active="true"]').waitFor();
  await page.mouse.up();
  await sentence(page, 'order').waitFor();
  assert.equal(await shelf(page).locator('[data-idea="order"]').count(), 0);
  const inserted = await draft(page);
  assert.equal(inserted.sections.length, 5);
  const titles = inserted.sections.map(section => section.title);
  assert.deepEqual(titles.filter((_, i) => i !== 2), ['Background', 'Methods', 'Results', 'Conclusion']);
  const title = titles[2];
  await page.locator('[data-section-heading]').filter({ hasText: title }).press('ArrowLeft');
  const reordered = (await draft(page)).sections.map(section => section.title);
  assert.deepEqual(reordered, ['Background', title, 'Methods', 'Results', 'Conclusion']);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.deepEqual((await draft(page)).sections.map(section => section.title), titles);
  const allLines = await page.locator('[data-sentence]').allTextContents();
  assert.equal(allLines.length, originalLines.length + 1);
  assert.deepEqual(allLines.filter((_, i) => i !== 4), originalLines);
  await page.reload();
  await sentence(page, 'order').waitFor();
  assert.deepEqual(await page.locator('[data-sentence]').allTextContents(), allLines);
  assert.equal((await draft(page)).budget, resizedBudget);
  assert.deepEqual((await draft(page)).sections.map(section => section.title), titles);
  assert.equal(requests.length, 0);
});

test('dragging a section heading reorders its sentences only on a valid bar drop', async t => {
  const page = await openPage(t, await listen(t, createServer()));
  const first = page.locator('[data-section-heading="sec-1"]');
  const lastSegment = page.locator('[data-segment="sec-4"]');
  await first.waitFor();
  const original = await draft(page);
  const sentenceOrder = () => page.locator('[data-sentence]').evaluateAll(nodes => nodes.map(el => el.dataset.sentence));
  const firstIdeas = await page.locator('[data-segment="sec-1"] [data-idea]').evaluateAll(nodes => nodes.map(el => el.dataset.idea));
  const before = await sentenceOrder();
  const moved = before.slice(firstIdeas.length).concat(firstIdeas);
  const initialShelf = await shelf(page).locator('[data-idea]').allInnerTexts();
  const targetBox = await lastSegment.boundingBox();
  const dropAfter = { x: Math.round(targetBox.width * 0.75), y: Math.round(targetBox.height * 0.5) };
  await first.dragTo(shelf(page), { steps: 12 });
  assert.deepEqual(await draft(page), original);
  await first.dragTo(lastSegment, { targetPosition: dropAfter, steps: 12 });
  assert.deepEqual((await draft(page)).sections.map(s => s.title), ['Methods', 'Results', 'Conclusion', 'Background']);
  assert.deepEqual(await sentenceOrder(), moved);
  assert.deepEqual(await shelf(page).locator('[data-idea]').allInnerTexts(), initialShelf);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.deepEqual((await draft(page)).sections.map(s => s.title), original.sections.map(s => s.title));
  assert.deepEqual(await shelf(page).locator('[data-idea]').allInnerTexts(), initialShelf);
  assert.deepEqual(await sentenceOrder(), before);
});

test('a small fifth section exposes its card and length where the writer dropped it', async t => {
  const url = await listen(t, createServer());
  const page = await openPage(t, url);
  const onShelf = shelf(page).locator('[data-idea="order"]');
  await onShelf.dragTo(page.locator('[data-tail]'), { steps: 12 });
  const fifth = (await draft(page)).sections.at(-1);
  assert.equal(fifth.title, 'Discussion');
  const id = fifth.id.replace(/^section-/, 'sec-');
  const segment = page.locator('[data-segment="' + id + '"]');
  await segment.getByRole('button', { name: 'Show sentence · Interface order' }).waitFor();
  assert.match(await segment.innerText(), /Discussion|Discu/);
  const grip = segment.getByRole('slider', { name: 'Discussion length', exact: true });
  assert.equal(await grip.getAttribute('aria-valuenow'), '14');
  await page.setViewportSize({ width: 390, height: 844 });
  const open = segment.getByRole('button', { name: 'Inspect section 5: Discussion', exact: true });
  await open.click();
  const detail = page.getByRole('region', { name: 'Discussion details' });
  const card = detail.getByRole('button', { name: 'Show sentence · Interface order' });
  await card.waitFor();
  assert.equal(await detail.getByRole('slider', { name: 'Discussion detail length' }).getAttribute('aria-valuenow'), '14');
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'hidden' });
  await open.press('Enter');
  await card.dragTo(shelf(page), { steps: 12 });
  assert.match(await onShelf.innerText(), /Moved from Discussion/);
  assert.equal((await draft(page)).sections.length, 4);
});

test('the manuscript grip locks direction and anchors an idea without locking its wording', async t => {
  const base = await listen(t, createServer());
  const page = await openPage(t, base);
  await page.getByRole('button', { name: 'Connect a model', exact: true }).waitFor();
  const handle = page.locator('[data-sentence-handle="context"]');
  const pin = page.getByRole('checkbox', { name: 'Solid Core · Name-based room listings' });
  const line = sentence(page, 'context');
  const original = await line.textContent();
  const initial = await draft(page);
  const requests = [];
  page.on('request', req => { if (new URL(req.url()).pathname === '/api/fluid-rewrite') requests.push(req); });

  async function grab() {
    await handle.scrollIntoViewIfNeeded();
    const b = await handle.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    return (dx, dy) => page.mouse.move(x + dx, y + dy, { steps: 5 });
  }
  let move = await grab();
  await move(1, -12);
  await page.getByText('↑ Pull farther to anchor').waitFor();
  await move(6, -36);
  await page.getByText('↑ Release to anchor').waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await draft(page), initial);
  assert.equal(await pin.isChecked(), false);

  move = await grab();
  await move(1, -15);
  await move(-72, -34);
  await page.mouse.up();
  assert.equal(await pin.isChecked(), true);
  assert.equal(await line.textContent(), original);
  assert.equal(await page.getByRole('group', { name: 'Adjust one sentence' }).count(), 0);
  await page.reload();
  assert.equal(await pin.isChecked(), true);
  await handle.click();
  await page.getByRole('button', { name: /Add a longer wording/ }).click();
  const editor = page.getByRole('dialog', { name: 'Add a longer wording' });
  const longer = original + ' Some students also compare walking distances before booking.';
  await editor.getByRole('textbox').fill(longer);
  await editor.getByRole('button', { name: 'Apply longer wording' }).click();
  assert.equal(await line.textContent(), longer);
  move = await grab();
  await move(-12, -1);
  await move(-90, -64);
  await page.mouse.up();
  await page.waitForFunction(old => document.querySelector('[data-sentence="context"]').textContent === old, original);
  assert.equal(await pin.isChecked(), true);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.equal(await line.textContent(), longer);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.equal(await line.textContent(), original);
  assert.equal(await pin.isChecked(), true);

  await pin.uncheck();
  assert.equal(await pin.isChecked(), false);
  await handle.press('ArrowUp');
  assert.equal(await pin.isChecked(), true);
  const anchoredDraft = await draft(page);
  const squeeze = await startSectionDrag(page);
  await squeeze(5);
  await shelf(page).locator('[data-idea="screen"]').waitFor();
  assert.equal(await line.count(), 1);
  await page.keyboard.press('Escape');
  await shelf(page).locator('[data-idea="screen"]').waitFor({state:'detached'});
  await page.mouse.up();
  assert.deepEqual(await draft(page),anchoredDraft);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.equal(await pin.isChecked(), false);
  assert.equal(await line.textContent(), original);
  assert.equal(requests.length, 0);
});
