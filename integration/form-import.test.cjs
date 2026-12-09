'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { createServer } = require('../server.cjs');

async function openPaper(t) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const session = await fetch(base+'/api/session').then(r => r.json());
  await fetch(base+'/api/connection', {
    method:'PUT', headers:{'Content-Type':'application/json','X-WordShift-Token':session.csrfToken},
    body:JSON.stringify({baseUrl:base+'/v1',model:'import-test',apiKey:''})
  });
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage({reducedMotion:'reduce', permissions:['clipboard-read','clipboard-write']});
  await page.goto(base);
  const body = page.getByRole('textbox',{name:'Manuscript text'});
  await body.waitFor();
  assert.equal(await body.innerText(), '');
  assert.ok(await page.getByRole('button',{name:'Build section bar'}).isDisabled());
  assert.equal(await page.getByRole('button',{name:'Resume manuscript'}).count(),0);
  return {page, base};
}
const project = page => page.evaluate(() => JSON.parse(localStorage.getItem('wordshift.workspace.v1')));
async function paste(page, text) {
  await page.evaluate(value=>navigator.clipboard.writeText(value),text);
  await page.getByRole('textbox',{name:'Manuscript text'}).press('Control+v');
}

test('freshly pasted prose previews shorter and longer wording before the first resize is released', async t => {
  const {page, base} = await openPaper(t);
  const source = 'We will record the peak memory used during each training run.';
  const shorter = 'We log peak memory per run.';
  const longer = 'For each training run, we will record the highest amount of memory used while the model is being trained.';
  let prepares = 0, rewrites = 0;
  await page.route('**/api/section-titles', route => route.fulfill({json:{titles:[{id:'section-1',title:'Measurements'}]}}));
  await page.route('**/api/preview-wordings', route => {
    const {sentences} = route.request().postDataJSON();
    prepares++;
    assert.deepEqual(sentences.map(s=>s.text),[source]);
    return route.fulfill({json:{wordings:[{id:sentences[0].id,shorter:[shorter],longer:[longer]}]}});
  });
  page.on('request', request => { if (request.url().endsWith('/api/fluid-rewrite')) rewrites++; });
  await paste(page,source);
  await page.getByRole('button',{name:'Build section bar'}).click();
  await page.waitForURL(base+'/editor');
  const initial = await project(page);
  const line = page.locator('[data-manuscript-section] [data-sentence]');
  for (const wording of [shorter,longer]) {
    // Exercise the other direction as a first gesture on the reopened draft too.
    if (wording === longer) await page.reload();
    await line.waitFor();
    assert.equal(await line.textContent(),source);
    const grip = page.locator('[data-track] [data-segment]').getByRole('slider');
    await grip.hover();
    const box = await grip.boundingBox(), track = await page.locator('[data-track]').boundingBox();
    const scale = Number(await page.locator('[data-budget-scale]').getAttribute('data-budget-scale'));
    const start = Number(await grip.getAttribute('aria-valuenow'));
    const x = box.x + box.width/2, y = box.y + box.height/2;
    const target = wording.split(' ').length;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x + (target-start)*track.width/scale,y,{steps:10});
    await line.locator('[data-preview-cut]').first().waitFor({state:'attached'});
    assert.ok(await line.locator('[data-preview-add]').count());
    assert.equal(await line.textContent(),wording);
    assert.deepEqual(await project(page),initial);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await line.locator('[data-preview-add]').first().waitFor({state:'detached'});
    assert.equal(await line.textContent(),source);
    assert.deepEqual(await project(page),initial);
  }
  assert.equal(prepares,1);
  assert.equal(rewrites,0);
});

test('opting out builds the original pasted manuscript without sending it for names or wordings', async t => {
  const {page,base} = await openPaper(t);
  const requests = [];
  page.on('request', r=>{if (/\/api\/(section-titles|preview-wordings)$/.test(r.url())) requests.push(r.url());});
  const text = 'Each method will run with three random seeds.';
  await paste(page,text);
  await page.getByRole('checkbox').uncheck();
  await page.getByRole('button',{name:'Build section bar'}).click();
  await page.waitForURL(base+'/editor');
  assert.deepEqual(requests,[]);
  assert.equal((await project(page)).sections[0].text,text);
  assert.equal(await page.locator('[data-manuscript-section] [data-sentence]').textContent(),text);
});

test('opening while previews are pending keeps completed titles and the original prose', async t => {
  const {page,base} = await openPaper(t);
  const text = 'We will record peak memory during every training run.';
  let release;
  const held = new Promise(resolve=>{release=resolve;});
  await page.route('**/api/section-titles', route => route.fulfill({json:{titles:[{id:'section-1',title:'Memory use'}]}}));
  await page.route('**/api/preview-wordings', async route => {
    await held;
    await route.fulfill({json:{wordings:[]}}).catch(()=>{});
  });
  try {
    await paste(page,text);
    await Promise.all([
      page.waitForRequest('**/api/preview-wordings'),
      page.getByRole('button',{name:'Build section bar'}).click()
    ]);
    await page.getByRole('status').filter({hasText:/Preparing shorter and longer wordings/}).waitFor();
    assert.equal(await project(page),null);
    await page.getByRole('button',{name:'Open without previews'}).click();
    await page.waitForURL(base+'/editor');
    const doc=await project(page);
    assert.deepEqual(doc.sections.map(s=>[s.title,s.text]),[['Memory use',text]]);
  } finally { release(); }
});

test('the paper homepage builds the pasted sections and lets a returning writer resume without replacing their document', async t => {
  const {page, base} = await openPaper(t);
  const first = 'Several rural clinics lose power.', named = 'We will test batteries.', last = 'Our team will publish the logs.';
  let request, release;
  const held = new Promise(r=>{release=r;});
  await page.route('**/api/section-titles', async route => {
    request = route.request().postDataJSON();
    await held;
    await route.fulfill({json:{titles:[{id:'section-3',title:'Open measurements'}, {id:'section-1',title:'Clinic outages'}]}});
  });
  await paste(page,first+'\n\nMethods: '+named+'\n\n'+last);
  await page.getByRole('spinbutton',{name:'Word limit'}).fill('12');
  await page.getByRole('button',{name:'Build section bar'}).click();
  await page.getByRole('status').filter({hasText:/Naming untitled paragraphs/}).waitFor();
  assert.equal(await project(page),null);
  release();
  await page.waitForURL(base+'/editor');
  assert.deepEqual(request.sections,[{id:'section-1',text:first},{id:'section-3',text:last}]);
  const saved=await project(page);
  assert.equal(saved.budget,12);
  assert.deepEqual(saved.sections.map(s=>[s.title,s.text]),[['Clinic outages',first],['Methods',named],['Open measurements',last]]);
  assert.match(await page.locator('[data-segment]').first().getAttribute('title'),/Clinic outages/);
  await page.reload();
  await page.locator('[data-segment]').first().waitFor();
  assert.deepEqual(await project(page),saved);
  await page.goto(base);
  await page.getByRole('textbox',{name:'Manuscript text'}).waitFor();
  await page.getByRole('button',{name:'Resume manuscript'}).click();
  await page.waitForURL(base+'/editor');
  assert.deepEqual(await project(page),saved);

  await page.goto(base+'/import?view=paper');
  await page.getByRole('textbox',{name:'Manuscript text'}).fill('Another form response.');
  page.once('dialog',d=>d.dismiss());
  await page.getByRole('button',{name:'Build section bar'}).click();
  assert.equal(await page.getByRole('textbox',{name:'Manuscript text'}).innerText(),'Another form response.');
  assert.deepEqual(await project(page),saved);
});

test('canceling title generation leaves the paper editable and file import survives a model failure', async t => {
  const {page} = await openPaper(t);
  const input=page.getByRole('textbox',{name:'Manuscript text'});
  let attempt=0, release, started;
  const held=new Promise(r=>{release=r;}), entered=new Promise(r=>{started=r;});
  await page.route('**/api/section-titles', async route=>{
    if(++attempt===1){
      started(); await held;
      await route.fulfill({json:{titles:[{id:'section-1',title:'Obsolete'}]}}).catch(()=>{});
    } else await route.fulfill({status:503,json:{error:{message:'Unavailable'}}});
  });
  await input.fill('An earlier paragraph.');
  await page.getByRole('button',{name:'Build section bar'}).click();
  await entered;
  await page.getByRole('button',{name:'Cancel import'}).click();
  await input.fill('A different paragraph.');
  release();
  assert.equal(await project(page),null);
  const text='Distinct first paragraph.\r\n\r\nSecond separate paragraph.';
  await page.locator('input[type=file]').setInputFiles({name:'Grant application.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
  await page.getByText('Grant application',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Build section bar'}).click();
  await page.getByText(/Section naming was unavailable/).waitFor();
  const saved=await project(page);
  assert.equal(saved.title,'Grant application');
  assert.deepEqual(saved.sections.map(s=>[s.title,s.text]),[['Paragraph 1','Distinct first paragraph.'],['Paragraph 2','Second separate paragraph.']]);
});

test('explicit headings bypass naming and empty Markdown sections survive manuscript replacement', async t => {
  const {page} = await openPaper(t);
  let requests=0;
  await page.route('**/api/section-titles', route=>{requests++;return route.abort();});
  await paste(page,'## Initial heading\n## Symbols\nData are pending.');
  await page.getByRole('button',{name:'Build section bar'}).click();
  await page.locator('[data-segment]').first().waitFor({state:'attached'});
  assert.deepEqual((await project(page)).sections.map(s=>[s.title,s.text]),[['Initial heading',''],['Symbols','Data are pending.']]);
  await page.getByText('Document',{exact:true}).click();
  await page.getByRole('button',{name:'Import manuscript…',exact:true}).click();
  const importer=page.getByRole('dialog',{name:'Import manuscript'});
  await importer.getByRole('textbox').fill('## Study\n…\n## Future work');
  await importer.getByRole('button',{name:'Replace manuscript'}).click();
  await importer.waitFor({state:'hidden'});
  assert.deepEqual((await project(page)).sections.map(s=>[s.title,s.text]),[['Study','…\n'],['Future work','']]);
  assert.equal(requests,0);
});
