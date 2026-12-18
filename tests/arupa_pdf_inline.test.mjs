// Inline DOM and wire-layout regression tests. PDFium font embedding, actual
// page rendering and the save/reopen round trip require the native SDK tests.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(new URL('../../document_md/package.json', import.meta.url));
const {chromium} = require('playwright-core');
let browser;
before(async () => {
  browser = await chromium.launch({chromiumSandbox:true,
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'})});
});
after(async () => browser?.close());

function setup() {
  const viewer = document.querySelector('pdf-viewer');
  const root = viewer.attachShadow({mode:'open'});
  const el = (tag,id,label) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    if (label) node.textContent = label;
    return node;
  };
  const button = (id,label,action) => {
    const node = el('button',id,label);
    node.addEventListener('click',action);
    return node;
  };
  const main = el('div','main'), scroller = el('div','scroller'), sizer = el('div','sizer');
  main.style.position = 'relative';
  scroller.style.cssText = 'height:700px;overflow:auto';
  sizer.style.height = '2200px';
  scroller.append(sizer);
  main.append(scroller);
  root.append(main);
  const w = 600, h = 800;
  window.zoom = 1.3;
  window.dual = false;
  const viewport = {
    getPageScreenRect(p) {
      return {x:60+(dual ? 620*p*zoom : 0), y:(dual ? 0 : 820*p*zoom)-scroller.scrollTop,
              width:w*zoom, height:h*zoom};
    },
    getMostVisiblePage:() => 0,
  };
  // A fragmented heading with a missing space and two adjacent body lines.
  const row = (index,text,x,y,width,size,bold = false) => ({
    index,text,origin:x/w,baseline:y/h,size,font:'sans-serif',bold,color:'#232323',
    unitRect:[x/w,(y-size*.85)/h,(x+width)/w,(y+size*.1)/h],
  });
  const objects = [
    row(9,'A',45,68,13,18.7,true), row(10,'B',59,68,13,18.7,true),
    row(11,'测试',78,68,37,18.7,true),
    row(20,'Example ',45,128,55,12,true), row(21,'paragraph',100,128,60,12),
    row(22,'Second line',45,146,100,12),
    row(30,'文本：',45,220,29,12), row(31,'列表、',81,220,29,12),
    row(32,'表格。',117,220,29,12), row(33,'新段落',45,238,36,12),
    row(34,'另一栏',180,238,36,12),
    row(40,'链',45,290,400,12), row(41,'接',45,311,12,12),
  ];
  window.current = {order:[0,1],textEdits:[]};
  window.errors = [];
  window.reject = false;
  window.api = pdfInlineEditor({
    viewer,viewport,scroller,el,button,t:(zh,en) => en,hint() {},error:key => new Error(key),
    fail:e => errors.push(e.message),onDraft() {},
    state:() => ({current,active:true,visible:true,busy:false}),
    request:async () => ({objects,pageWidth:w,pageHeight:h}),
    apply:async edit => {
      if (reject) return false;
      current = {...current,textEdits:[edit]};
      api.update();
      return true;
    },
  });
  api.update();
}

async function open(t) {
  const page = await browser.newPage({viewport:{width:1200,height:740}});
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  await page.setContent('<pdf-viewer></pdf-viewer>');
  await page.addScriptTag({path:fileURLToPath(new URL('../viewer/arupa_pdf_inline.js',import.meta.url))});
  await page.evaluate(setup);
  return page;
}
const end = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
const heading = '[data-index="9"][data-page="0"]';

test('grouped glyphs, partial formatting, undo, cancel and commit-once',async t => {
  const page = await open(t);
  const text = page.locator('#inline-text');
  await page.click(heading);
  assert.equal(await text.textContent(),'AB 测试');
  await text.press(end);
  await page.keyboard.insertText(' 你好');
  await text.press('Shift+ArrowLeft');
  await text.press('Shift+ArrowLeft');
  await page.click('#inline-italic');
  assert.equal(await page.evaluate(() => api.commit() === api.commit()),true);
  const edit = await page.evaluate(() => current.textEdits[0]);
  assert.equal(edit.text,'AB 测试 你好');
  assert.deepEqual(edit.sources.map(s => s.index),[9,10,11]);
  assert.equal(edit.runs.at(-1).text,'你好');
  assert.equal(edit.runs.at(-1).italic,true);
  assert.equal(edit.runs[0].italic,false);
  assert.equal(edit.runs[0].size,18.7);
  assert.equal(edit.appendRuns.length,1);
  assert.equal(edit.appendRuns[0].text,'你好');
  assert.equal(edit.appendRuns[0].y,68/800);
  assert.ok(edit.appendRuns[0].x > 115/600);
  assert.ok(Math.abs(edit.runs[0].y*800-68) < 2);
  await page.click(heading);
  await text.press('Control+a');
  await text.press('Backspace');
  assert.equal(await text.textContent(),'');
  await text.press('Control+z');
  assert.equal(await text.textContent(),edit.text);
  await text.press('Control+y');
  assert.equal(await text.textContent(),'');
  await text.press('Escape');
  assert.deepEqual(await page.evaluate(() => current.textEdits[0]),edit);
  assert.deepEqual(await page.evaluate(() => errors),[]);
});

test('append preserves the PDF prefix on re-edit until original text is restyled',async t => {
  const page = await open(t);
  for (const value of [' test','!']) {
    await page.click(heading);
    await page.keyboard.press(end);
    await page.keyboard.insertText(value);
    await page.click('#inline-apply');
  }
  const edit = await page.evaluate(() => current.textEdits[0]);
  assert.equal(edit.text,'AB 测试 test!');
  assert.equal(edit.appendRuns.map(r => r.text).join(''),' test!');
  assert.equal(edit.appendRuns[0].x,115/600);
  await page.click(heading);
  await page.keyboard.press('Control+a');
  await page.click('#inline-bold');
  await page.click('#inline-apply');
  assert.equal(await page.evaluate(() => current.textEdits[0].appendRuns),undefined);
  assert.deepEqual(await page.evaluate(() => errors),[]);
});

test('full-width punctuation is not a space or a paragraph join',async t => {
  const page = await open(t);
  await page.click('[data-index="30"]');
  assert.equal(await page.textContent('#inline-text'),'文本：列表、表格。');
  assert.equal(await page.locator('[data-index="33"], [data-index="34"]').count(),2);
  await page.click('[data-index="40"]');
  assert.equal(await page.textContent('#inline-text'),'链\n接');
});

test('paragraph layout, trailing Enter, font size and centered runs',async t => {
  const page = await open(t);
  await page.click('[data-index="20"]');
  const text = page.locator('#inline-text');
  assert.equal(await text.textContent(),'Example paragraph\nSecond line');
  await text.press(end);
  await text.press('Enter');
  await page.keyboard.insertText('New line');
  await page.selectOption('#inline-align','center');
  await page.fill('#inline-size','15.5');
  await page.press('#inline-size','Enter');
  await page.click('#inline-apply');
  const edit = await page.evaluate(() => current.textEdits[0]);
  assert.equal(edit.text,'Example paragraph\nSecond line\nNew line');
  assert.equal(edit.align,'center');
  assert.ok(edit.runs.every(r => r.size === 15.5 && r.width > 0 && r.x+r.width <= 1));
  assert.ok(edit.runs.at(-1).y > edit.runs[0].y);
  assert.equal(edit.runs[0].bold,true);
  assert.equal(edit.runs.at(-1).bold,false);
  assert.deepEqual(await page.evaluate(() => errors),[]);
});

test('two-up zoom, IME, failed apply keeps draft, delete and click outside',async t => {
  const page = await open(t);
  await page.evaluate(() => { window.dual = true; window.zoom = .7; api.layout(); });
  const second = '[data-index="9"][data-page="1"]';
  await page.click(second);
  await page.keyboard.press('Control+a');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition',{text:'你好',selectionStart:2,selectionEnd:2});
  assert.equal(await page.evaluate(() => api.pending()),true);
  assert.equal(await page.evaluate(() => api.commit()),false);
  await cdp.send('Input.insertText',{text:'你好'});
  assert.equal(await page.textContent('#inline-text'),'你好');
  await page.evaluate(() => window.reject = true);
  assert.equal(await page.evaluate(() => api.commit()),false);
  assert.equal(await page.evaluate(() => api.isEditing()),true);
  await page.evaluate(() => window.reject = false);
  assert.equal(await page.evaluate(() => api.commit()),true);
  assert.equal(await page.evaluate(() => current.textEdits[0].page),1);
  await page.click(second);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.mouse.click(650,500);
  assert.equal(await page.evaluate(() => api.isEditing()),false);
  assert.deepEqual(await page.evaluate(() => current.textEdits[0].runs),[]);
  assert.deepEqual(await page.evaluate(() => errors),[]);
});

test('drag, resize, local undo, font and palette survive scrolling',async t => {
  const page = await open(t);
  const editor = page.locator('#inline-editor');
  const drag = async (selector,dx,dy) => {
    const b = await page.locator(selector).boundingBox();
    const x = b.x+b.width/2, y = b.y+b.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:4});
    await page.mouse.up();
  };
  await page.click(heading);
  await page.selectOption('#inline-font','monospace');
  await page.click('#inline-color');
  await page.click('#inline-palette [data-color="#ff4050"]');
  const before = await editor.boundingBox();
  await drag('#inline-move',125,240);
  const moved = await editor.boundingBox();
  assert.ok(Math.abs(moved.x-before.x-125) < 1);
  assert.ok(Math.abs(moved.y-before.y-240) < 1);
  await drag('#inline-resize',-50,0);
  const narrow = await editor.boundingBox();
  assert.ok(narrow.width < moved.width && narrow.height > moved.height);
  await page.keyboard.press('Control+z');
  assert.ok(Math.abs((await editor.boundingBox()).width-moved.width) < 1);
  await page.locator('#scroller').evaluate(e => e.scrollTop = 100);
  await page.waitForFunction(y => {
    const root = document.querySelector('pdf-viewer').shadowRoot;
    return Math.abs(root.querySelector('#inline-editor').getBoundingClientRect().y-y+100) < 1;
  },moved.y);
  await page.click('#inline-apply');
  const edit = await page.evaluate(() => current.textEdits[0]);
  assert.ok(edit.box[0] > .2 && edit.box[1] > .2);
  assert.equal(edit.runs[0].font,'monospace');
  assert.equal(edit.runs[0].color,'#ff4050');
  assert.deepEqual(await page.evaluate(() => errors),[]);
});
