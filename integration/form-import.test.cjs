'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { createServer } = require('../server.cjs');

async function openForm(t) {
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
  const page = await browser.newPage({reducedMotion:'reduce'});
  await page.goto(base);
  await page.getByRole('heading',{name:'Import your form response'}).waitFor();
  assert.equal(await page.getByLabel('Response text').inputValue(), '');
  return {page, base};
}
const project = page => page.evaluate(() => JSON.parse(localStorage.getItem('wordshift.workspace.v1')));

test('paste keeps named sections and matches generated names to the real bar before saving', async t => {
  const {page, base} = await openForm(t);
  const first = 'Several rural clinics lose power.', named = 'We will test batteries.', last = 'Our team will publish the logs.';
  let request, release;
  const held = new Promise(r=>{release=r;});
  await page.route('**/api/section-titles', async route => {
    request = route.request().postDataJSON();
    await held;
    await route.fulfill({json:{titles:[{id:'section-3',title:'Open measurements'}, {id:'section-1',title:'Clinic outages'}]}});
  });
  await page.getByLabel('Response text').fill(first+'\n\nMethods: '+named+'\n\n'+last);
  await page.getByLabel('Form word limit').fill('12');
  await page.getByRole('button',{name:'Open in WordShift'}).click();
  await page.getByText('Naming untitled paragraphs…').waitFor();
  assert.equal(await project(page),null);
  release();
  await page.locator('[data-segment]').first().waitFor();
  assert.deepEqual(request.sections,[{id:'section-1',text:first},{id:'section-3',text:last}]);
  const saved=await project(page);
  assert.equal(saved.budget,12);
  assert.deepEqual(saved.sections.map(s=>[s.title,s.text]),[['Clinic outages',first],['Methods',named],['Open measurements',last]]);
  assert.match(await page.locator('[data-segment]').first().getAttribute('title'),/Clinic outages/);
  await page.reload();
  await page.locator('[data-segment]').first().waitFor();
  assert.deepEqual(await project(page),saved);
  await page.goto(base+'/import');
  await page.getByLabel('Response text').fill('Another form response.');
  page.once('dialog',d=>d.dismiss());
  await page.getByRole('button',{name:'Replace saved manuscript'}).click();
  assert.deepEqual(await project(page),saved);
});

test('a stale title response cannot replace edited input and file import survives a model failure', async t => {
  const {page} = await openForm(t);
  const input=page.getByLabel('Response text');
  let attempt=0, release, started;
  const held=new Promise(r=>{release=r;}), entered=new Promise(r=>{started=r;});
  await page.route('**/api/section-titles', async route=>{
    if(++attempt===1){
      started(); await held;
      await route.fulfill({json:{titles:[{id:'section-1',title:'Obsolete'}]}}).catch(()=>{});
    } else await route.fulfill({status:503,json:{error:{message:'Unavailable'}}});
  });
  await input.fill('An earlier paragraph.');
  await page.getByRole('button',{name:'Open in WordShift'}).click();
  await entered;
  await input.fill('A different paragraph.');
  release();
  assert.equal(await project(page),null);
  const text='Distinct first paragraph.\r\n\r\nSecond separate paragraph.';
  await page.locator('input[type=file]').setInputFiles({name:'Grant application.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
  await page.getByText('Grant application.txt').waitFor();
  await page.getByRole('button',{name:'Open in WordShift'}).click();
  await page.getByText(/Section naming was unavailable/).waitFor();
  const saved=await project(page);
  assert.equal(saved.title,'Grant application');
  assert.deepEqual(saved.sections.map(s=>[s.title,s.text]),[['Paragraph 1','Distinct first paragraph.'],['Paragraph 2','Second separate paragraph.']]);
});

test('explicit headings bypass naming and empty Markdown sections survive manuscript replacement', async t => {
  const {page} = await openForm(t);
  let requests=0;
  await page.route('**/api/section-titles', route=>{requests++;return route.abort();});
  await page.getByLabel('Response text').fill('## Initial heading\n## Symbols\n…');
  await page.getByRole('button',{name:'Open in WordShift'}).click();
  await page.locator('[data-segment]').first().waitFor({state:'attached'});
  assert.deepEqual((await project(page)).sections.map(s=>[s.title,s.text]),[['Initial heading',''],['Symbols','…']]);
  await page.getByText('Document',{exact:true}).click();
  await page.getByRole('button',{name:'Import manuscript…',exact:true}).click();
  const importer=page.getByRole('dialog',{name:'Import manuscript'});
  await importer.getByRole('textbox').fill('## Study\n…\n## Future work');
  await importer.getByRole('button',{name:'Replace manuscript'}).click();
  await importer.waitFor({state:'hidden'});
  assert.deepEqual((await project(page)).sections.map(s=>[s.title,s.text]),[['Study','…\n'],['Future work','']]);
  assert.equal(requests,0);
});
