'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { createServer } = require('../server.cjs');

async function openEditor(t, model) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  if (model) {
    const { csrfToken } = await fetch(base + '/api/session').then(response => response.json());
    const response = await fetch(base + '/api/connection', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-WordShift-Token': csrfToken },
      body: JSON.stringify({ baseUrl: base + '/v1', model, apiKey: '' })
    });
    assert.equal(response.status, 200);
  }
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  await page.goto(base + '/editor');
  await page.locator('[data-section-heading="sec-1"]').waitFor();
  return page;
}

const saved = page => page.evaluate(() => localStorage.getItem('wordshift.workspace.v1'));
const ids = (items, attribute) => items.evaluateAll((els, attr) => els.map(el => el.getAttribute(attr)), attribute);
const segment = (page, id) => page.locator('[data-track] [data-segment="' + id + '"]');

async function press(page, control) {
  const box = await control.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  return { x, y };
}

test('a section opens a full-width gap before release and commits the previewed order', async t => {
  const page = await openEditor(t);
  const segments = page.locator('[data-track] [data-segment]');
  const prose = page.locator('[data-manuscript-section]');
  const original = await ids(segments, 'data-segment');
  const [background, methods, results, conclusion] = original;
  const expected = [methods, results, background, conclusion];
  const [source, neighbor, destination] = await Promise.all(
    [background, methods, results].map(id => segment(page, id).boundingBox()));
  const heading = segment(page, background).locator('[data-section-heading]');
  const documentBefore = await saved(page);
  const movePastResults = () => page.mouse.move(destination.x + destination.width * .8, destination.y + destination.height / 2, { steps: 5 });
  const slot = page.locator('[data-section-slot]');

  const start = await press(page, heading);
  await movePastResults();
  await slot.waitFor();
  const gap = await slot.boundingBox();
  assert.ok(Math.abs(gap.width - source.width) < 2, 'the destination gap fits the entire source');
  assert.ok(Math.abs(gap.x + gap.width - destination.x - destination.width) < 2);
  const shifted = await segment(page, methods).boundingBox();
  assert.ok(Math.abs(neighbor.x - shifted.x - source.width) < 2, 'crossed neighbors move while the pointer is down');
  assert.deepEqual(await ids(prose, 'data-manuscript-section'), original);
  assert.equal(await saved(page), documentBefore);

  await page.mouse.move(start.x, start.y);
  await page.mouse.up();
  await slot.waitFor({ state: 'detached' });
  assert.equal(await saved(page), documentBefore);
  assert.deepEqual(await ids(segments, 'data-segment'), original);
  await press(page, heading);
  await movePastResults();
  await slot.waitFor();
  await page.mouse.up();
  await slot.waitFor({ state: 'detached' });
  assert.deepEqual(await ids(segments, 'data-segment'), expected);
  assert.deepEqual(await ids(prose, 'data-manuscript-section'), expected);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await ids(prose, 'data-manuscript-section'), original);
});

test('shelf insertion previews the actual sentence in place and saves only the released position', async t => {
  const page = await openEditor(t);
  await page.getByLabel('Document tools').click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /Study-room abstract/ }).click();
  // Reload the saved example so the insertion is the first edit in this session.
  await page.reload();
  const methods = segment(page, 'sec-2');
  const shelfCard = page.locator('.fusion-shelf [data-idea="order"]');
  await shelfCard.waitFor();
  const cards = methods.locator('.segment-cards [data-idea]');
  const sentences = page.locator('[data-manuscript-section="sec-2"] [data-sentence]');
  const before = await sentences.allTextContents();
  const [upper, lower] = await Promise.all([cards.first().boundingBox(), cards.last().boundingBox()]);
  const x = lower.x + lower.width / 2, y = (upper.y + upper.height + lower.y) / 2;
  const expected = ['cohort', 'order', 'task'];
  const slot = methods.locator('[data-card-slot="order"]');
  const documentBefore = await saved(page);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });

  async function preview() {
    const start = await press(page, shelfCard);
    await page.mouse.move(x, y, { steps: 4 });
    await page.locator('[data-sentence="order"][data-insert-preview]').waitFor();
    const gap = await slot.boundingBox();
    const [first, last] = await Promise.all([cards.first().boundingBox(), cards.last().boundingBox()]);
    assert.ok(gap.height > 0 && first.y + first.height <= gap.y + 1 && last.y >= gap.y + gap.height - 1);
    assert.ok(last.y - first.y > lower.y - upper.y + gap.height / 2, 'the existing cards visibly make room');
    await page.mouse.move(x, gap.y + gap.height - 2);
    assert.deepEqual(await ids(sentences, 'data-sentence'), expected);
    assert.match(await sentences.nth(1).textContent(), /Twelve participants tried the list first/i);
    assert.equal(await saved(page), documentBefore);
    return start;
  }

  const start = await preview();
  await page.mouse.move(start.x, start.y);
  await page.mouse.up();
  await slot.waitFor({ state: 'detached' });
  assert.deepEqual(await sentences.allTextContents(), before);
  assert.equal(await saved(page), documentBefore);
  assert.ok(await undo.isDisabled());

  await preview();
  const previewText = await sentences.allTextContents();
  await page.mouse.up();
  await slot.waitFor({ state: 'detached' });
  assert.deepEqual(await ids(cards, 'data-idea'), expected);
  assert.deepEqual(await sentences.allTextContents(), previewText);
  assert.notEqual(await saved(page), documentBefore);
  await undo.click();
  assert.deepEqual(await sentences.allTextContents(), before);
  await shelfCard.waitFor();
});

test('dragging a shelf card can exceed the limit with every sentence intact and no model request', async t => {
  const page = await openEditor(t, 'placement-test');
  await page.getByRole('button', { name: 'placement-test · ready' }).waitFor();
  const methods = segment(page, 'sec-2');
  const shelf = page.getByRole('region', { name: 'Shelf' });
  const shelfCard = shelf.locator('[data-idea="order"]');
  const budget = page.getByRole('button', { name: 'Edit word limit' });
  const sentences = page.locator('[data-manuscript-section="sec-2"] [data-sentence]');
  const added = sentences.and(page.locator('[data-sentence="order"]'));
  const residents = sentences.and(page.locator('[data-sentence]:not([data-sentence="order"])'));
  const before = await residents.allTextContents();
  assert.equal(await budget.getAttribute('data-over'), 'false');
  const shelvedDraft = await saved(page);
  const modelRequests = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && request.method() === 'POST') modelRequests.push(pathname);
  });

  const destination = await methods.boundingBox();
  await press(page, shelfCard);
  await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 12 });
  await added.and(page.locator('[data-insert-preview]')).waitFor();
  assert.equal(await budget.getAttribute('data-over'), 'true');
  assert.deepEqual(await residents.allTextContents(), before);
  assert.equal(await saved(page), shelvedDraft);
  const wording = await added.textContent();

  await page.mouse.up();
  await shelfCard.waitFor({ state: 'detached' });
  await page.reload();
  assert.equal(await added.textContent(), wording);
  assert.deepEqual(await residents.allTextContents(), before);
  assert.equal(await shelf.locator('[data-idea]').count(), 0);
  assert.equal(await budget.getAttribute('data-over'), 'true');
  assert.deepEqual(modelRequests, []);
});

test('a shelved sentence can be dragged back onto its manuscript section', async t => {
  const page = await openEditor(t);
  const background = segment(page, 'sec-1');
  const paper = page.locator('[data-manuscript-section="sec-1"]');
  const shelf = page.getByRole('region', { name: 'Shelf' });
  const firstCard = background.locator('[data-idea]').first();
  const id = await firstCard.getAttribute('data-idea');
  const sentence = paper.locator('[data-sentence="' + id + '"]');
  const wording = await sentence.textContent();

  await firstCard.locator('.card-sentence-link').dragTo(shelf, { steps: 12 });
  const shelved = shelf.locator('[data-idea="' + id + '"]');
  await shelved.waitFor();
  assert.equal(await sentence.count(), 0);
  const shelvedDraft = await saved(page);

  const destination = await paper.boundingBox();
  await press(page, shelved);
  await page.mouse.move(destination.x + destination.width / 2, destination.y + 8, { steps: 12 });
  await sentence.and(page.locator('[data-insert-preview]')).waitFor({ timeout: 3000 });
  assert.equal(await sentence.textContent(), wording);
  assert.equal(await saved(page), shelvedDraft);

  await page.mouse.up();
  await shelved.waitFor({ state: 'detached' });
  await page.reload();
  assert.equal(await sentence.textContent(), wording);
});
