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
