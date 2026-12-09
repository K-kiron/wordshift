'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { chromium } = require('playwright');
const { createServer } = require('../server.cjs');
const D = require('../web/document.js');

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port;
}

async function openWorkspace(t) {
  const url = (await listen(t, createServer())) + '/editor';
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1080 } });
  page.setDefaultTimeout(8000);
  const navigations = [];
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
  await page.goto(url);
  await page.getByRole('button', { name: 'Connect a model', exact: true }).waitFor();
  return { page, url, navigations };
}

const readProject = page => page.evaluate(() => JSON.parse(localStorage.getItem('wordshift.workspace.v1')));

async function documentTool(page, name) {
  await page.getByText('Document', { exact: true }).click();
  await page.getByRole('button', { name: name + ' manuscript…', exact: true }).click();
  return page.getByRole('dialog', { name: name + ' manuscript' });
}

test('saved length preview and text decisions keep the manuscript in place and restore its state on undo', async t => {
  const { page, url, navigations } = await openWorkspace(t);
  await page.getByText('Document', { exact: true }).click();
  page.once('dialog', prompt => prompt.accept());
  await page.getByRole('button', { name: /MRI grant/ }).click();
  const sentence = page.locator('[data-sentence="grant-delay"]');
  const original = await sentence.textContent();
  const base = await readProject(page);
  const liquidFill = page.locator('[data-liquid-fill="sec-1"]');
  const fillBefore = await liquidFill.evaluate(el => parseFloat(el.style.width));
  await page.locator('[data-sentence-handle="grant-delay"]').click();
  const editor = page.getByRole('group', { name: 'Adjust one sentence' });
  const saved = editor.locator('details').filter({ has: page.getByText('Compare saved wordings', { exact: true }) });
  async function showSaved() {
    if (!await saved.evaluate(el => el.open)) await saved.locator('summary').click();
  }
  await showSaved();
  const stops = editor.getByRole('img', { name: /Saved word lengths/ });
  assert.match(await stops.getAttribute('aria-label'), /4 words available/);

  const range = editor.getByRole('slider', { name: 'Sentence word target' });
  await range.scrollIntoViewIfNeeded();
  const rect = await range.boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + 2, rect.y + rect.height / 2, { steps: 4 });
  await editor.locator('[data-sentence-preview="grant-delay"]').getByText('Closest saved wording · 4w').waitFor();
  assert.equal(await sentence.getAttribute('data-preview-wording'), 'true');
  assert.equal(D.count(await sentence.textContent()), 4);
  assert.equal(await sentence.textContent(), 'Stroke scans face delays.');
  assert.ok(await sentence.locator('[data-preview-cut]').count()>0);
  assert.ok((await sentence.locator('[data-preview-add]').allTextContents()).join(' ').includes('scans'));
  assert.equal(await sentence.evaluate(el=>{
    const range=document.createRange();range.selectNodeContents(el);return range.toString();
  }), 'Stroke scans face delays.');
  assert.ok(await liquidFill.evaluate(el => parseFloat(el.style.width)) < fillBefore);
  assert.deepEqual(await readProject(page), base);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await sentence.textContent(), original);
  assert.equal(await sentence.locator('[data-preview-cut],[data-preview-add]').count(),0);
  await page.locator('[data-sentence-handle="grant-delay"]').click();
  await showSaved();
  await saved.getByRole('button', { name: 'Use shortest saved wording' }).click();
  assert.equal(D.count(await sentence.textContent()), 4);
  await page.getByRole('button', { name: 'Resize sentence · 3D vision-graph transformer', exact: true }).click();
  await showSaved();
  await saved.getByRole('button', { name: 'Use shortest saved wording' }).click();

  const edited = await readProject(page);
  const fragments = D.pending(edited);
  assert.ok(fragments.length >= 3);
  const reviewButton = page.getByRole('button', { name: /^Review changes ·/ });
  await reviewButton.click();
  const dialog = page.getByRole('dialog', { name: 'Review changes' });
  await dialog.getByRole('combobox').selectOption(fragments[0].sectionId);
  await dialog.getByText('See wording in context').click();
  assert.ok(await dialog.locator('details del').count() > 0);
  assert.ok(await dialog.locator('details ins').count() > 0);
  await dialog.getByRole('button', { name: 'Accept change', exact: true }).click();
  const single = await readProject(page);
  assert.deepEqual(single, D.decide(edited, fragments[0].sectionId, fragments[0].index, 'accept'));
  assert.notDeepEqual(single, edited);
  await dialog.getByRole('combobox').selectOption('');
  await dialog.getByRole('button', { name: /^Reject all [0-9]+ changes/ }).click();
  await dialog.getByText('No pending text changes.').waitFor();
  assert.deepEqual(await readProject(page), D.rejectAll(single));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.deepEqual(await readProject(page), single);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.deepEqual(await readProject(page), edited);
  await page.reload();
  await reviewButton.waitFor();
  assert.deepEqual(await readProject(page), edited);
  assert.deepEqual(navigations, [url, url]);
});

test('section drag shows each saved edit in its sentence and budgets unknown wording only on editable sentences', async t=>{
  const {page}=await openWorkspace(t);
  const original=await readProject(page);
  async function dragTo(target){
    const grip=page.getByRole('slider',{name:'Background length',exact:true});
    await grip.hover();
    const box=await grip.boundingBox(), track=await page.locator('[data-track]').boundingBox();
    const domain=Number(await page.locator('[data-budget-scale]').getAttribute('data-budget-scale'));
    const start=Number(await grip.getAttribute('aria-valuenow')),x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+(target-start)*track.width/domain,y,{steps:10});
    await page.locator('[data-prose-feedback="preview"][data-for-section="sec-1"]').waitFor();
  }
  const context=page.locator('[data-sentence="context"]'), screen=page.locator('[data-sentence="screen"]');
  const shortened=structuredClone(original);
  const variants={context:'Campus libraries list study rooms by name, even when students prefer rooms near their next class.',
    screen:'On phones, readers compare room names, floors, and seat counts while remembering previously checked rooms.'};
  for(const unit of shortened.units){
    const id=unit.fluid?.id??unit.id;
    if(variants[id])unit.fluid={...unit.fluid,extraWordings:[variants[id]]};
  }
  await page.evaluate(d=>localStorage.setItem('wordshift.workspace.v1',JSON.stringify(d)),shortened);
  await page.reload();
  await dragTo(D.count(variants.context)+D.count(variants.screen));
  for(const [id,line] of [['context',context],['screen',screen]]){
    assert.equal(await line.textContent(),variants[id]);
    assert.ok(await line.locator('[data-preview-cut]').count()>0);
    assert.ok(await line.locator('[data-preview-add]').count()>0);
  }
  await page.keyboard.press('Escape');await page.mouse.up();
  await page.evaluate(d=>localStorage.setItem('wordshift.workspace.v1',JSON.stringify(d)),original);
  await page.reload();
  await screen.press('Shift+F10');
  await page.getByRole('dialog',{name:'Selected text actions'}).getByRole('button',{name:'Lock sentence',exact:true}).click();
  const protectedProject=await readProject(page),screenText=await screen.textContent();
  await dragTo(50);
  await page.locator('[data-sentence="context"] + [data-preview-estimate="8"]').waitFor();
  assert.equal(await page.locator('[data-preview-estimate]').count(),1);
  assert.equal(await screen.textContent(),screenText);
  assert.equal(await page.locator('[data-preview-cut],[data-preview-add]').count(),0);
  await page.keyboard.press('Escape');await page.mouse.up();
  assert.deepEqual(await readProject(page),protectedProject);
  assert.equal(await page.locator('[data-preview-estimate]').count(),0);
});

test('document import, export and undo share the current manuscript and its project state', async t => {
  const { page, url, navigations } = await openWorkspace(t);
  const original = await readProject(page);
  const header = page.getByRole('banner');
  assert.equal(await header.getByRole('button', { name: 'Edit word limit' }).count(), 1);
  await header.getByText('Document', { exact: true }).click();
  await header.getByRole('button', { name: 'Editing guide' }).click();
  await page.getByRole('dialog', { name: 'Editing guide' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Editing guide' }).waitFor({ state: 'hidden' });
  const importer = await documentTool(page, 'Import');
  const input = importer.getByRole('textbox');
  await input.fill('{"version":');
  await importer.getByRole('button', { name: 'Replace manuscript' }).click();
  await importer.getByText(/invalid JSON/i).waitFor();
  assert.deepEqual(await readProject(page), original);
  await input.fill('# Methods\nParticipants compared two maps.\n# Results\nFour readers chose the map.');
  await importer.getByRole('button', { name: 'Replace manuscript' }).click();
  await page.locator('[data-sentence]').filter({ hasText: 'Participants compared two maps.' }).waitFor();
  const imported = await readProject(page);
  assert.deepEqual(imported.sections.map(s => s.title), ['Methods', 'Results']);

  const exporter = await documentTool(page, 'Export');
  const nextDownload = page.waitForEvent('download');
  await exporter.getByRole('button', { name: /Project file/ }).click();
  const download = await nextDownload;
  assert.equal(download.suggestedFilename(), 'wordshift-project.json');
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), imported);
  await page.getByRole('button', { name: /Undo/ }).click();
  assert.deepEqual(await readProject(page), original);
  await page.reload();
  await page.locator('[data-sentence="context"]').waitFor();
  assert.deepEqual(await readProject(page), original);
  assert.deepEqual(navigations, [url, url]);
});

test('testing and saving a model connection keep the writer on the same page', async t => {
  const calls = [];
  const provider = await listen(t, http.createServer((req, res) => {
    calls.push({ method: req.method, path: req.url });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: [{ id: 'local-review-model' }] }));
  }));
  const { page, url, navigations } = await openWorkspace(t);
  const original = await readProject(page);
  const session = async () => (await fetch(new URL('/api/session', url))).json();
  await page.getByRole('button', { name: 'Connect a model', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Model connection' });
  await settings.getByLabel('Base URL').fill(provider + '/v1');
  await settings.getByLabel('Model ID').fill('local-review-model');
  await settings.getByRole('button', { name: 'Test connection' }).click();
  await settings.getByText(/provider lists this model/i).waitFor();
  assert.equal((await session()).connection.configured, false);
  await settings.getByRole('button', { name: 'Save connection' }).click();
  await page.getByRole('button', { name: 'local-review-model · ready' }).waitFor();
  assert.equal((await session()).connection.model, 'local-review-model');
  assert.deepEqual(calls, [{ method: 'GET', path: '/v1/models' }]);
  assert.deepEqual(await readProject(page), original);
  assert.deepEqual(navigations, [url]);
});
