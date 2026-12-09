'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { createServer } = require('../server.cjs');

test('a paper import opens in Adjust length and explicit Write edits survive copy, undo and reload', async t => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const page = await context.newPage();

  const first = 'Readers compare room names on a phone.';
  const last = 'A map shows which rooms are nearby.';
  const edited = 'Readers compare room names and floor numbers on a phone.';
  await page.goto(origin + '/import');
  await page.getByRole('link', { name: 'Write on manuscript paper' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'Room comparison.txt', mimeType: 'text/plain', buffer: Buffer.from(first + '\n\n' + last)
  });
  await page.getByRole('button', { name: 'Build section bar' }).click();
  await page.waitForURL('**/editor');
  const adjust = page.getByRole('button', { name: 'Adjust length', exact: true });
  const write = page.getByRole('button', { name: 'Write', exact: true });
  const sentences = page.locator('[data-manuscript-section] [data-sentence]');
  assert.equal(await adjust.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await sentences.allTextContents(), [first, last]);
  await sentences.first().click();
  assert.equal(await adjust.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('textbox', { name: 'Edit sentence' }).count(), 0);

  async function writeFirstSentence() {
    await write.click();
    const field = page.getByRole('textbox', { name: 'Edit sentence' }).first();
    await field.fill(edited);
    await field.press('Control+Enter');
    await adjust.click();
    assert.deepEqual(await sentences.allTextContents(), [edited, last]);
  }

  await writeFirstSentence();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await sentences.allTextContents(), [first, last]);
  await writeFirstSentence();
  await page.reload();
  await sentences.first().waitFor();
  assert.deepEqual(await sentences.allTextContents(), [edited, last]);
  await page.getByRole('button', { name: 'Copy text', exact: true }).click();
  await page.getByRole('status').filter({ hasText: /Copied \d+ words/ }).waitFor();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(clipboard.replace(/\r\n/g, '\n'), edited + '\n\n' + last);
});
