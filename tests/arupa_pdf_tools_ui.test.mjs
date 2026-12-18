// node --test document_pdf/tests/arupa_pdf_tools_ui.test.mjs
// Uses Chrome for the UI and a stand-in for the native PDF, toolbar and picker.
// C++ plugin and OS-level save/print must be tested separately in Arupa.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {viewerScript} from '../build-viewer.mjs';
const require = createRequire(new URL('../../document_md/package.json', import.meta.url));
const {chromium} = require('playwright-core');
const source = viewerScript();

let browser;
before(async () => {
  browser = await chromium.launch({
    chromiumSandbox: true,
    ...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {channel:'chrome'}),
  });
});
after(async () => browser?.close());

function simulateViewer() {
  const test = window.test;
  const {port1, port2} = new MessageChannel();
  const viewer = document.querySelector('pdf-viewer');
  const root = viewer.attachShadow({mode:'open'});
  const add = (parent, tag, id) => {
    const n = document.createElement(tag);
    n.id = id;
    parent.append(n);
    return n;
  };
  const toolbar = add(root, 'viewer-toolbar', 'toolbar');
  document.body.style.margin = '0';
  viewer.style.cssText = 'display:flex;flex-direction:column;height:100vh;width:100vw';
  const header = add(toolbar.attachShadow({mode:'open'}), 'div', 'toolbar');
  const start = add(header, 'div', 'start');
  add(start, 'cr-icon-button', 'sidenavToggle').style.cssText = 'width:32px;height:32px';
  add(start, 'span', 'title').textContent = 'Test.pdf';
  const center = add(header, 'div', 'center');
  const selector = add(center, 'viewer-page-selector', 'pageSelector');
  add(selector.attachShadow({mode:'open'}), 'input', 'pageselector');
  add(center, 'div', 'zoom-controls');
  add(center, 'cr-icon-button', 'fit');
  add(center, 'cr-icon-button', 'rotate');
  const ink = add(center, 'div', 'annotate-controls');
  const draw = add(ink, 'cr-icon-button', 'annotate');
  draw.className = 'annotate-button';
  draw.style.height = '32px';
  draw.addEventListener('click', () => draw.setAttribute('aria-pressed', String(draw.getAttribute('aria-pressed') !== 'true')));
  const end = add(header, 'div', 'end');
  if (window.arupaPdfStrings.printingEnabled) add(end, 'cr-icon-button', 'print');
  add(end, 'cr-icon-button', 'more');
  toolbar.pageNo = 1;
  toolbar.docLength = 5;
  const container = add(root, 'div', 'container');
  container.style.cssText = 'position:relative;flex:1;display:flex;background:#fafafa';
  add(root, 'style').textContent = '@media(max-width:500px){#sidenav-container{display:none}}';
  const rail = add(container, 'div', 'sidenav-container');
  rail.style.width = '216px';
  rail.hidden = true;
  start.querySelector('#sidenavToggle').addEventListener('click', () => rail.hidden = !rail.hidden);
  const main = add(container, 'div', 'main');
  main.style.cssText = 'position:relative;flex:1';
  const scroller = add(main, 'div', 'scroller');
  scroller.style.height = '100%';
  const plugin = add(scroller, 'div', 'plugin');
  const checkUnhandled = ev => {
    if (ev.data?.type === 'arupaPdfToolsReply') ++test.unhandled;
  };
  plugin.addEventListener('message', checkUnhandled);
  if (test.usePort) {
    window.addEventListener('message', ev => {
      if (ev.data?.type !== 'connect') return;
      ev.ports[0].onmessage = checkUnhandled;
    });
    window.postMessage({type:'connect', token:'private-stream'}, location.origin, [port1]);
  }
  plugin.postMessage = msg => {
    test.calls.push(msg);
    let data;
    if (msg.action === 'state') {
      data = {pageCount: 5, canAnnotate: true, canOrganize: true, canExport: true,
        liveReadingOrder:test.live, printLayout:test.live};
    } else if (test.live && ['readingOrder','printLayout'].includes(msg.action)) {
      data = {};
    } else if (msg.action === 'list') {
      data = {annotations:[{kind:'Text', text:'<script>old comment</script>', page:2, unitRect:[.1,.1,.2,.3]}]};
    } else if (msg.action === 'captureSelection') {
      data = {selectionId:++test.count, noteRegion:{page:0, unitRect:[.1,.3,.17,.38]}, regions:[{page:0, unitRect:[.2,.3,.8,.35]}]};
    } else if (msg.action === 'compose') {
      data = {data:new TextEncoder().encode('%PDF-1.7 test').buffer, mime:'application/pdf'};
    } else if (msg.action === 'exportPage') {
      data = {data:new Uint8Array([137,80,78,71,13,10,26,10,msg.page]).buffer, mime:'image/png'};
    } else throw Error('Unexpected action');
    const loading = msg.action === 'state' && test.loading > 0;
    if (loading) test.loading--;
    const failure = loading ? 'unavailable' : test.error;
    const reply = {type:'arupaPdfToolsReply', requestId:msg.requestId, ok:!failure, error:failure, ...data};
    setTimeout(() => {
      if (test.usePort) port2.postMessage(reply);
      else plugin.dispatchEvent(new MessageEvent('message',{data:reply}));
    }, 3);
  };
  viewer.viewport = {
    getMostVisiblePage:()=>0,
    getClockwiseRotations:()=>test.angle,
    getPageScreenRect:()=>({x:0,y:0,width:300,height:400}),
    goToPage:page=>test.visited=page,
    scrollBy:delta=>test.delta=delta,
  };
  viewer.currentController = {
    setBackgroundColor:argb=>test.background=argb,
    requestThumbnail: async page => {
      test.thumbnailRequests.push(page);
      return {width:2,height:1,imageData:new Uint8Array([20,page,0,255,20,page,0,255]).buffer};
    },
  };
  viewer.fileName_ = '示例.pdf';
  viewer.onPrint_ = () => test.prints++;
  viewer.onSave_ = url => {
    test.saves = (test.saves || 0) + 1;
    test.original = url;
  };
  viewer.loadState_ = test.loadState || 'success';
  viewer.maybeCommitActiveTextbox_ = async () => ++test.commits;
  toolbar.addEventListener('print', viewer.onPrint_);
  toolbar.addEventListener('save', () => ++test.downloads);
  window.showSaveFilePicker = async options => {
    if (test.cancel) throw new DOMException('Cancelled','AbortError');
    test.options = options;
    return {createWritable: async () => {
      const chunks = [];
      return {
        write: async data => {
          if (test.blockWrite) await new Promise(resolve => { test.finishWrite = resolve; });
          chunks.push(new Uint8Array(data));
        },
        abort: async () => ++test.aborts,
        close: async () => {
          const buffer = await new Blob(chunks).arrayBuffer();
          test.files.push(Array.from(new Uint8Array(buffer)));
        },
      };
    }};
  };
  if (test.early) window.__arupaPdfCommand(3);
  for (const command of test.earlyCommands || []) window.__arupaPdfCommand(command);
  setTimeout(() => window.viewer = viewer, 30);
}

async function open(t, options = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  t.after(async () => {
    const unhandled = await page.evaluate(() => test.unhandled);
    await page.close();
    assert.equal(unhandled,0);
    assert.deepEqual(errors,[]);
  });
  await page.route('https://arupa.test/**', route => {
    const name = new URL(route.request().url()).pathname;
    if (name === '/') return route.fulfill({
      headers:{'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'"},
      contentType:'text/html;charset=UTF-8',
      body:'<!doctype html><head><script src="/tools.js"></script></head><body><pdf-viewer></pdf-viewer><script src="/mock.js"></script></body>',
    });
    if (name === '/tools.js') return route.fulfill({contentType:'text/javascript', body:source});
    if (name === '/mock.js') return route.fulfill({contentType:'text/javascript', body:'('+simulateViewer+')()'});
    return route.abort();
  });
  await page.addInitScript(opts => {
    if (opts.openSidebar) localStorage.setItem('sidenavCollapsed','0');
    window.arupaPdfToolsVersion = opts.version ?? 1;
    window.arupaPdfStream = {streamUrl:'private-stream',originalUrl:'file:///sample.pdf',embedded:!!opts.embedded};
    window.arupaPdfStrings = {pdfInk2Enabled: !opts.readOnly,printingEnabled:!opts.noPrint,language:opts.lang || 'en',
      pdfRepaintsBackground:opts.pdfRepaintsBackground, pdfInlineTextEditing:opts.inline,
      pdfVerifiedObjectEditing:opts.verified !== false};
    window.test = {calls:[],files:[],thumbnailRequests:[],unhandled:0,downloads:0,prints:0,count:0,commits:0,aborts:0,angle:0,...opts};
  },options);
  await page.goto('https://arupa.test/');
  await page.waitForFunction(() => !!window.viewer);
  return page;
}

test('controls follow host capability and preserve the Chromium save and print paths',async t=>{
  for (const opts of [{readOnly:true},{embedded:true},{version:2}]) {
    const page = await open(t,opts);
    assert.equal(await page.evaluate(()=>typeof window.__arupaPdfCommand),'undefined');
    assert.equal(await page.locator('#arupa-tools-button').count(),0);
  }
  const page = await open(t);
  await page.locator('#arupa-tools-button').waitFor();
  await page.evaluate(()=>{__arupaPdfCommand(1);__arupaPdfCommand(2);});
  assert.deepEqual(await page.evaluate(()=>[test.original,test.prints,test.calls.length]),['private-stream',1,0]);
  const restricted = await open(t,{noPrint:true,error:'permission'});
  await restricted.click('#arupa-tools-button');
  await restricted.locator('#status.error').waitFor();
  assert.match(await restricted.locator('#status').innerText(),/protected/);
  const surface = el => getComputedStyle(el).backgroundColor;
  assert.equal(await restricted.locator('#status').evaluate(surface),
    await restricted.locator('#arupa-feedback').evaluate(surface));
  assert.equal(await restricted.locator('#save').isVisible(),false);
  assert.equal(await restricted.evaluate(()=>__arupaPdfCommand(2)),false);
  await restricted.click('#arupa-pages-button');
  await restricted.locator('#status.error').waitFor();
  assert.equal(await restricted.isVisible('#container'),true);
  assert.equal(await restricted.evaluate(()=>viewer.shadowRoot.getElementById('container').inert),false);
  await restricted.click('#arupa-home-button');
  assert.equal(await restricted.isVisible('#status'),false);
});

test('only dispatch early save and print once the native PDF is ready', async t => {
  const page = await open(t,{loadState:'loading',earlyCommands:[1,1,2,2]});
  await page.locator('#arupa-tools-button').waitFor();
  const received = () => page.evaluate(() => [test.saves || 0, test.prints]);
  assert.deepEqual(await received(), [0,0]);
  await page.keyboard.press('Control+p');
  await page.evaluate(() => {viewer.loadState_ = 'success';});
  await page.waitForFunction(() => test.saves && test.prints);
  assert.deepEqual(await received(), [1,1]);
  assert.equal(await page.evaluate(() => test.original), 'private-stream');
});

test('load failure and leaving a viewer cancel early PDF commands', async t => {
  for (const end of ['failed','pagehide']) {
    const page = await open(t,{loadState:'loading'});
    await page.locator('#arupa-tools-button').waitFor();
    await page.evaluate(end => {
      __arupaPdfCommand(1);
      __arupaPdfCommand(2);
      if (end === 'failed') viewer.loadState_ = 'failed';
      else dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
    }, end);
    if (end === 'failed') await page.locator('#arupa-feedback.error').waitFor();
    await page.evaluate(() => {viewer.loadState_ = 'success';});
    await page.waitForTimeout(150);
    assert.deepEqual(await page.evaluate(() => [test.saves || 0, test.prints]), [0,0]);
  }
});

test('native commands expire without a late dialog and a fresh request can still print', async t => {
  const page = await open(t,{loadState:'loading',lang:'zh-CN'});
  await page.locator('#arupa-tools-button').waitFor();
  await page.evaluate(() => {
    __arupaPdfCommand(2);
    const now = performance.now.bind(performance);
    performance.now = () => now() + 6000;
    __arupaPdfCommand(2);
  });
  await page.locator('#arupa-feedback.error').filter({hasText:'超时'}).waitFor();
  assert.equal(await page.evaluate(() => {
    viewer.loadState_ = 'success';
    return test.prints;
  }), 0);
  await page.keyboard.press('Control+p');
  assert.equal(await page.evaluate(() => test.prints), 1);
  assert.equal(await page.isVisible('#arupa-feedback'), false);
});

test('native command errors give feedback without opening annotation tools', async t => {
  const page = await open(t);
  await page.locator('#arupa-tools-button').waitFor();
  await page.evaluate(() => {
    viewer.onPrint_ = async () => {throw Error('unavailable');};
    viewer.onSave_ = () => {throw Error('io');};
    __arupaPdfCommand(2);
  });
  await page.locator('#arupa-feedback.error').filter({hasText:'Document unavailable'}).waitFor();
  await page.keyboard.press('Control+s');
  await page.locator('#arupa-feedback.error').filter({hasText:'Cannot save'}).waitFor();
  assert.equal(await page.getAttribute('#arupa-home-button','aria-pressed'), 'true');
});

test('save, cancel and print from reading mode keep the page and its toolbar in place', async t => {
  const page = await open(t,{early:true, cancel:true});
  await page.click('#highlight');
  await page.waitForSelector('#arupa-pdf-marks span');
  await page.click('#arupa-home-button');
  const reading = async () => {
    assert.equal(await page.getAttribute('#arupa-home-button','aria-pressed'), 'true');
    assert.equal(await page.isVisible('#arupa-pdf-tools'), false);
    assert.equal(await page.evaluate(() => viewer.hasAttribute('data-comments')), false);
  };
  await page.keyboard.press('Control+s');
  await reading();
  assert.equal(await page.evaluate(()=>dispatchEvent(new Event('beforeunload',{cancelable:true}))),false);
  await page.keyboard.press('Control+p');
  await page.locator('#arupa-feedback.error').filter({hasText:/print the edited document/}).waitFor();
  await reading();
  await page.evaluate(() => {test.cancel = false; test.error = 'too_large';});
  await page.click('#arupa-save');
  await page.locator('#arupa-feedback.error').filter({hasText:/too large/}).waitFor();
  await reading();
  await page.evaluate(() => {test.error = '';});
  await page.keyboard.press('Control+s');
  await page.locator('#arupa-feedback').filter({hasText:'Copy saved'}).waitFor();
  await reading();
  assert.deepEqual(await page.evaluate(() => [test.files.length, test.prints, test.aborts]), [1,0,1]);
  assert.equal(await page.evaluate(()=>dispatchEvent(new Event('beforeunload',{cancelable:true}))),true);
});

test('save copy labels and unsaved status follow the written revision across tabs',async t=>{
  for (const [lang,label,unsaved] of [['zh-CN','保存副本','未保存'],['en','Save copy','Unsaved']]) {
    const page = await open(t, {early:true, lang});
    const marker = page.locator('#arupa-unsaved');
    await page.click('#highlight');
    await marker.waitFor();
    assert.equal(await marker.textContent(), unsaved);
    assert.ok((await marker.getAttribute('title')).length);
    for (const id of ['#save','#arupa-save']) {
      const control = page.locator(id);
      assert.deepEqual(await control.evaluate(b=>[b.textContent,b.title,b.getAttribute('aria-label')]),
          [label,label,label]);
    }
    await page.click('#arupa-home-button');
    assert.ok(await marker.isVisible());
    await page.keyboard.press('Control+s');
    await page.waitForFunction(()=>test.files.length===1);
    assert.ok(await marker.isHidden());
    await page.keyboard.press('Control+p');
    await page.locator('#arupa-feedback').filter({hasText:/已保存的副本|saved copy/}).waitFor();
    assert.equal(await page.evaluate(()=>test.prints),0);
    await page.click('#arupa-tools-button');
    await page.click('#underline');
    await marker.waitFor();
    await page.click('#undo');
    assert.ok(await marker.isHidden());
    await page.click('#redo');
    assert.ok(await marker.isVisible());
  }
});

test('shared edits enable the native download choices and original never acknowledges the edits',async t=>{
  const page = await open(t, {early:true});
  await page.locator('#highlight').waitFor();
  // Chromium dispatches ORIGINAL before its menu closes. The default download
  // can also carry ORIGINAL on hosts without a menu, but is not an explicit choice.
  await page.evaluate(()=>{
    const root = viewer.shadowRoot.querySelector('viewer-toolbar').shadowRoot;
    const downloads = document.createElement('viewer-download-controls');
    downloads.id = 'downloads';
    downloads.hasEdits = false;
    downloads.getMenu = () => ({open:test.menuOpen});
    root.getElementById('end').append(downloads);
    test.download = (type,open) => {
      test.menuOpen = open;
      downloads.dispatchEvent(new CustomEvent('save',{detail:type,bubbles:true,composed:true}));
    };
  });
  await page.click('#highlight');
  await page.waitForSelector('#arupa-pdf-marks span');
  assert.equal(await page.locator('#downloads').evaluate(n=>n.hasEdits), true);
  await page.evaluate(()=>test.download('ORIGINAL',true));
  assert.deepEqual(await page.evaluate(()=>[test.downloads,test.files.length]), [1,0]);
  assert.equal(await organizerCanClose(page),false);
  await page.evaluate(()=>test.download('EDITED',true));
  await page.waitForFunction(()=>test.files.length===1);
  assert.equal(await organizerCanClose(page),true);
  await page.click('#undo');
  assert.equal(await page.locator('#downloads').evaluate(n=>n.hasEdits), false);
  await page.click('#redo');
  await page.evaluate(()=>test.download('ORIGINAL',false));
  await page.waitForFunction(()=>test.files.length===2);
  await page.evaluate(()=>viewer.shadowRoot.querySelector('viewer-toolbar').hasEdits=true);
  await page.click('#undo');
  assert.equal(await page.locator('#downloads').evaluate(n=>n.hasEdits), true);
});

test('save copy cancellation and failed file close preserve edits until a successful retry',async t=>{
  const page=await open(t,{early:true,cancel:true});
  await page.click('#highlight');
  await page.waitForSelector('#arupa-pdf-marks span');
  await page.click('#save');
  assert.equal(await organizerCanClose(page),false);
  await page.evaluate(()=>{
    const open=window.showSaveFilePicker;
    test.cancel=false;
    window.showSaveFilePicker=async options=>{
      window.showSaveFilePicker=open;
      const handle=await open(options);
      const writer=await handle.createWritable();
      writer.close=async()=>{throw Error('disk full');};
      return {createWritable:async()=>writer};
    };
  });
  await page.click('#save');
  await page.locator('#status.error').filter({hasText:'Cannot save'}).waitFor();
  assert.equal(await organizerCanClose(page),false);
  assert.equal(await page.isVisible('#arupa-unsaved'),true);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>test.files.length===1);
  assert.equal(await organizerCanClose(page),true);
  assert.equal(await page.isHidden('#arupa-unsaved'),true);
  assert.equal(await page.evaluate(()=>test.aborts),1);
});

test('two-row toolbar fits both languages and preserves the existing sidebar preference',async t=>{
  for (const lang of ['zh-CN','en']) {
    const page = await open(t,{lang,openSidebar:lang==='en'});
    await page.locator('#arupa-tabs').waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('sidenavCollapsed')),lang==='en'?'0':'1');
    assert.deepEqual(await page.locator('#arupa-tabs button').allTextContents(),lang==='en'?
        ['Home','Annotate','Edit','Pages','Convert']:['主页','批注','编辑','页面','转格式']);
    assert.equal(await page.locator('#arupa-filename').textContent(),'示例.pdf');
    for (const width of [1536,860,650,375]) {
      await page.setViewportSize({width,height:640});
      const rects = await page.locator('#arupa-tabs button').evaluateAll(buttons=>buttons.map(button=>{
        const r=button.getBoundingClientRect();
        return [r.left,r.right,r.top,r.bottom];
      }));
      for (const [i,[left,right,top,bottom]] of rects.entries()) {
        assert.ok(left>=(rects[i-1]?.[1]||0) && right<=width && right>left);
        assert.deepEqual([top,bottom],[0,44]);
      }
      assert.equal((await page.locator('viewer-toolbar').boundingBox()).height,88);
    }
    await page.click('#arupa-next');
    assert.equal(await page.evaluate(()=>test.visited),1);
    assert.ok(await page.isDisabled('#arupa-previous'));
    await page.click('#sidenavToggle');
    assert.ok(await page.isVisible('#sidenav-container'));
    assert.equal((await page.locator('#main').boundingBox()).width,375);
    await page.click('#sidenavToggle');
    await page.click('#arupa-edit-button');
    await page.click('#annotate');
    await page.click('#arupa-tools-button');
    await page.locator('#sidebar').waitFor();
    assert.equal(await page.getAttribute('#annotate','aria-pressed'),'false');
    await page.click('#close');
    assert.equal(await page.isVisible('#sidebar'),false);
    await page.click('#annotations-tab');
    assert.ok(await page.isVisible('#sidebar'));
  }
});

test('a capable viewer reads and prints the same permutation across undo and redo',async t=>{
  const page = await open(t,{live:true});
  await page.evaluate(() => {
    const side = document.createElement('div');
    side.id = 'sidenav';
    const bar = document.createElement('viewer-thumbnail-bar');
    bar.setReadingOrder = order => test.display = order;
    side.attachShadow({mode:'open'}).append(bar);
    viewer.shadowRoot.append(side);
  });
  await page.click('#arupa-pages-button');
  await page.click('#move-after');
  await page.waitForFunction(() => test.display?.[0] === 1);
  await page.click('#undo');
  await page.waitForFunction(() => test.display[0] === 0);
  await page.click('#redo');
  await page.waitForFunction(() => test.display[0] === 1);
  await page.click('#arupa-home-button');
  await page.locator('#copy-layout-label').filter({hasText:'Showing the new page order'}).waitFor();
  await page.evaluate(() => window.__arupaPdfCommand(2));
  await page.waitForFunction(() => test.calls.some(c => c.action === 'printLayout'));
  const state = await page.evaluate(() => [
    test.calls.filter(c => c.action === 'readingOrder').map(c => c.order),
    test.calls.find(c => c.action === 'printLayout').order, test.display, test.prints]);
  const destinations = await page.evaluate(() => {
    const send = (type, origin) => {
      const detail = {origin,page:0,x:25,y:50};
      viewer.shadowRoot.getElementById('sidenav').dispatchEvent(
          new CustomEvent(type, {bubbles:true,detail}));
      return [detail.page,detail.x,detail.y];
    };
    return [send('change-page','bookmark'),send('change-page-and-xy','bookmark'),
      send('change-page','thumbnail'),send('change-page','pageSelector')];
  });
  assert.deepEqual(destinations,[[1,25,50],[1,25,50],[0,25,50],[0,25,50]]);
  const order = [1,0,2,3,4];
  assert.deepEqual(state, [[order,[0,1,2,3,4],order],order,order,0]);
});

test('page management fills the reading area and keeps rotated previews in their tiles',async t=>{
  const page = await open(t);
  await page.setViewportSize({width:1536,height:694});
  await page.click('#arupa-pages-button');
  const preview = page.locator('[data-page="0"] canvas');
  await preview.waitFor();
  assert.ok(await page.isHidden('#container'));
  assert.equal((await page.locator('#organizer').boundingBox()).y,88);
  const original=await preview.boundingBox();
  const canvas=await preview.elementHandle();
  assert.equal(original.width,192);
  assert.equal(original.height,96);
  await page.click('#rotate-right');
  await preview.waitFor();
  const rotated=await preview.boundingBox();
  assert.ok(rotated.height>240 && rotated.height<250);
  assert.ok(Math.abs(rotated.width*2 - rotated.height)<1);
  await page.click('#move-after');
  assert.equal(await preview.evaluate((node,before)=>node===before,canvas),true);
  await page.click('#undo');
  assert.equal(await preview.evaluate((node,before)=>node===before,canvas),true);
  assert.equal(await page.evaluate(()=>test.thumbnailRequests.filter(p=>p===0).length),1);
  await page.click('#arupa-home-button');
  assert.ok(await page.isVisible('#container'));
  assert.ok(await page.isEnabled('#arupa-save'));
  await page.click('#arupa-undo');
  assert.ok(await page.isDisabled('#arupa-save'));
  await page.click('#arupa-pages-button');
  await page.dblclick('[data-page="1"]');
  assert.equal(await page.evaluate(()=>test.visited),1);
  assert.equal(await page.getAttribute('#arupa-home-button','aria-pressed'),'true');
});

test('early menu command, annotations, safe comments, undo/redo, save conflict and print preflight',async t=>{
  const page = await open(t,{early:true,usePort:true,lang:'zh-CN',loading:2});
  await page.locator('#list button').waitFor();
  assert.equal(await page.evaluate(()=>test.calls.filter(msg=>msg.action==='state').length),3);
  assert.match(await page.locator('#list').innerText(),/<script>old comment/);
  assert.equal(await page.locator('#list script').count(),0);
  await page.click('#list button');
  assert.equal(await page.evaluate(()=>test.visited),2);
  await page.evaluate(()=>test.error='no_selection');
  await page.click('#highlight');
  await page.locator('#status.error').waitFor();
  assert.match(await page.locator('#status').innerText(),/选中文字/);
  await page.evaluate(()=>test.error='');
  for (const id of ['highlight','underline','strikeout','note']) await page.click('#'+id);
  await page.fill('#note-text','注解 <img src=x>');
  await page.click('#add-note');
  await page.locator('#arupa-pdf-marks span').nth(3).waitFor();
  assert.equal(await page.locator('#list button').count(),5);
  assert.equal(await page.locator('#list img').count(),0);
  await page.click('#undo');
  assert.equal(await page.locator('#list button').count(),4);
  await page.click('#redo');
  await page.evaluate(()=>viewer.shadowRoot.querySelector('viewer-toolbar').dispatchEvent(new CustomEvent('print')));
  assert.match(await page.locator('#status').innerText(),/打印/);
  assert.equal(await page.evaluate(()=>test.prints),0);
  await page.evaluate(()=>test.cancel=true);
  await page.click('#save');
  assert.equal(await page.evaluate(()=>test.files.length),0);
  await page.evaluate(()=>{test.cancel=false;test.error='too_large';});
  await page.click('#save');
  await page.locator('#status.error').waitFor();
  assert.equal(await page.evaluate(()=>test.aborts),1);
  await page.evaluate(()=>{
    test.error='';
    viewer.shadowRoot.querySelector('viewer-toolbar').dispatchEvent(new CustomEvent('save'));
    // While an edited copy is being written, do not open another dialog.
    __arupaPdfCommand(1);
    __arupaPdfCommand(2);
  });
  await page.waitForFunction(()=>test.files.length===1);
  const data = await page.evaluate(()=>test);
  assert.equal(data.downloads,0);
  assert.equal(data.prints,0);
  assert.equal(data.files.length,1);
  assert.equal(data.commits,2);
  assert.equal(data.options.suggestedName,'示例-已编辑.pdf');
  const edits = data.calls.at(-1).annotations;
  assert.deepEqual(edits.map(edit=>edit.kind),['Highlight','Underline','StrikeOut','Text']);
  assert.equal(edits[3].text,'注解 <img src=x>');
  assert.equal(await page.evaluate(()=>dispatchEvent(new Event('beforeunload',{cancelable:true}))),true);
});

test('drag multi-selection, rotate by original page, single PNG, valid multi-PNG ZIP and copy',async t=>{
  const page = await open(t);
  await page.click('#arupa-tools-button');
  await page.click('#pages-tab');
  await page.locator('[data-page="3"] canvas').waitFor();
  await page.locator('[data-page="1"]').click({modifiers:['Shift']});
  assert.equal(await page.locator('#grid [aria-pressed=true]').count(),2);
  await page.click('#rotate-right');
  const tile = page.locator('[data-page="0"]');
  await tile.dragTo(page.locator('[data-page="3"]'),{targetPosition:{x:15,y:25}});
  assert.deepEqual(await page.locator('#grid button').evaluateAll(rows=>rows.map(r=>Number(r.dataset.page))),[2,0,1,3,4]);
  await page.click('#export');
  await page.waitForFunction(()=>test.files.length===1);
  let data = await page.evaluate(()=>test);
  assert.equal(data.options.suggestedName,'示例-pages.zip');
  assert.deepEqual(data.calls.filter(c=>c.action==='exportPage').map(c=>c.page),[1,2]);
  const result = execFileSync(process.platform === 'win32' ? 'python' : 'python3',['-c',[
    'from zipfile import ZipFile',
    'import io,sys',
    'z=ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
    'assert z.testzip() is None',
    'print(z.namelist(),[z.read(name)[-1] for name in z.namelist()])',
  ].join('\n')],{input:Buffer.from(data.files[0])}).toString();
  assert.equal(result.trim(),"['page-002.png', 'page-003.png'] [1, 2]");
  await page.click('[data-page="4"]');
  await page.click('#export');
  await page.waitForFunction(()=>test.files.length===2);
  data=await page.evaluate(()=>test);
  assert.equal(data.options.suggestedName,'示例-5.png');
  assert.equal(data.files[1].at(-1),4);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>test.files.length===3);
  const last=await page.evaluate(()=>test.calls.at(-1));
  assert.equal(last.action,'compose');
  assert.deepEqual(last.order,[2,0,1,3,4]);
  assert.deepEqual(last.rotations,[90,90,0,0,0]);
});

test('compact panel remains scrollable and unsaved PNG writes block navigation',async t=>{
  const page = await open(t,{early:true,blockWrite:true});
  await page.setViewportSize({width:760,height:380});
  await page.evaluate(()=>viewer.shadowRoot.getElementById('container').style.height='300px');
  await page.click('#pages-tab');
  await page.click('#export');
  await page.waitForFunction(()=>!!test.finishWrite);
  assert.equal(await page.evaluate(()=>dispatchEvent(new Event('beforeunload',{cancelable:true}))),false);
  await page.evaluate(() => {
    const bar = viewer.shadowRoot.querySelector('viewer-toolbar');
    for (const action of ['save','print']) bar.dispatchEvent(new CustomEvent(action));
  });
  assert.deepEqual(await page.evaluate(() => [test.downloads,test.prints]),[0,0]);
  await page.evaluate(()=>test.finishWrite());
  await page.waitForFunction(()=>test.files.length===1);
  assert.equal(await page.evaluate(()=>dispatchEvent(new Event('beforeunload',{cancelable:true}))),true);
});

test('cancelling a batch aborts the temporary output and does not enqueue more pages',async t=>{
  const page = await open(t,{early:true,blockWrite:true});
  await page.click('#pages-tab');
  await page.click('#select-all');
  await page.click('#export');
  await page.waitForFunction(()=>!!test.finishWrite);
  await page.click('#cancel-export');
  await page.evaluate(()=>test.finishWrite());
  await page.waitForFunction(()=>test.aborts===1);
  assert.equal(await page.evaluate(()=>test.files.length),0);
  assert.equal(await page.evaluate(()=>test.calls.filter(c=>c.action==='exportPage').length),1);
  assert.equal(await page.isEnabled('#export'),true);
  assert.equal(await page.isHidden('#cancel-export'),true);
});

// Chromium's real toolbar and real PDFium are covered separately. Install
// stand-ins before the viewer mounts, keeping the base viewer tests unchanged.
async function openReading(t, lang = 'en') {
  const page = await open(t, {lang});
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const root = document.querySelector('pdf-viewer').shadowRoot;
      const toolbar = root.getElementById('toolbar');
      const bar = toolbar.shadowRoot;
      bar.getElementById('more').style.cssText = 'width:32px;height:32px';
      test.readEvents = [];
      for (const id of ['twoPageViewButton','properties-button','show-annotations-button']) {
        const control = document.createElement('button');
        control.id = id;
        control.style.display = 'none';
        control.onclick = () => {
          test.readEvents.push(id);
          control.setAttribute('aria-checked', String(control.getAttribute('aria-checked') !== 'true'));
        };
        bar.append(control);
      }
      toolbar.addEventListener('fit-to-changed', e => test.readEvents.push(e.detail));
      toolbar.addEventListener('zoom-changed', e => test.readEvents.push(e.detail));
      const plugin = root.getElementById('plugin');
      const post = plugin.postMessage;
      plugin.postMessage = msg => {
        if (!['search','documentInfo'].includes(msg.action)) return post(msg);
        test.calls.push(msg);
        const hits = msg.term !== 'none' && msg.page < (msg.matchCase ? 1 : 3);
        const data = msg.action === 'documentInfo' ?
            {encrypted:true,signed:true,restricted:true} :
            {matches:hits ? [[{page:msg.page, unitRect:[.2,.2,.3,.4]}]] : [],truncated:false};
        const reply = () => plugin.dispatchEvent(new MessageEvent('message', {
          data:{type:'arupaPdfToolsReply', requestId:msg.requestId, ok:true, ...data},
        }));
        if (msg.term === 'pending') test.lateReadReply = reply;
        else queueMicrotask(reply);
      };
    }, {once:true});
  });
  await page.reload();
  await page.locator('#arupa-reading').waitFor();
  return page;
}

test('document search skips handled shortcuts and clears highlights on tab switch and stale replies', async t => {
  const page = await openReading(t);
  const input = page.locator('#arupa-find-input');
  const count = page.locator('#arupa-find-count');
  const marks = page.locator('#arupa-pdf-find-marks span');
  await page.keyboard.down('Control');
  await page.evaluate(() => document.addEventListener('keydown', e => e.preventDefault(), {capture:true,once:true}));
  await page.keyboard.press('f');
  await page.keyboard.up('Control');
  assert.equal(await input.isVisible(), false);
  await page.keyboard.press('Meta+f');
  await input.fill('term');
  await count.filter({hasText:'1/3'}).waitFor();
  await marks.nth(2).waitFor();
  assert.equal(await page.locator('#arupa-pdf-marks span').count(), 0);
  await input.press('Enter');
  assert.equal(await page.evaluate(() => test.visited), 1);
  await input.press('Shift+Enter');
  await page.click('#arupa-find-prev');
  assert.equal(await count.textContent(), '3/3');
  await page.click('#arupa-find-case');
  await count.filter({hasText:'1/1'}).waitFor();
  await input.fill('none');
  await count.filter({hasText:'No matches'}).waitFor();
  await input.fill('pending');
  await page.waitForFunction(() => !!test.lateReadReply);
  await page.click('#arupa-tools-button');
  await page.evaluate(() => test.lateReadReply());
  assert.equal(await input.isVisible(), false);
  assert.equal(await marks.count(), 0);
  assert.equal(await page.evaluate(() => test.calls.filter(c => c.term === 'pending').length), 1);
});

test('PDF find restores the term and match only in the same document and steps in both directions', async t => {
  const page = await openReading(t);
  const input = page.locator('#arupa-find-input');
  const count = page.locator('#arupa-find-count');
  const marks = page.locator('#arupa-pdf-find-marks span');
  await page.keyboard.press('F3');
  await input.fill('Reader');
  await count.filter({hasText:'1/3'}).waitFor();
  await page.keyboard.press('Meta+g');
  assert.equal(await count.textContent(), '2/3');
  await page.click('#arupa-tools-button');
  assert.equal(await marks.count(), 0);
  await page.click('#arupa-find');
  await count.filter({hasText:'2/3'}).waitFor();
  assert.equal(await input.inputValue(), 'Reader');
  assert.equal(await input.evaluate(el => el.selectionEnd - el.selectionStart), 6);
  assert.equal(await page.evaluate(() => test.visited), 1);
  await page.keyboard.press('Control+Shift+g');
  assert.equal(await count.textContent(), '1/3');
  await page.keyboard.press('Escape');
  assert.equal(await marks.count(), 0);
  await page.keyboard.press('Shift+F3');
  await count.filter({hasText:'3/3'}).waitFor();
  await page.click('#arupa-find-close');
  await page.keyboard.press('Control+g');
  await count.filter({hasText:'1/3'}).waitFor();
  await input.fill('');
  await page.click('#arupa-find-close');
  await page.click('#arupa-find');
  assert.equal(await input.inputValue(), '');
  await input.fill('other');
  await count.filter({hasText:'1/3'}).waitFor();
  await page.reload();
  await page.click('#arupa-find');
  assert.equal(await input.inputValue(), '');
  assert.equal(await marks.count(), 0);
});

test('PDF find defers IME composition and does not restore partial or stale input', async t => {
  const page = await openReading(t, 'zh-CN');
  const input = page.locator('#arupa-find-input');
  const count = page.locator('#arupa-find-count');
  await page.click('#arupa-find');
  await input.fill('pending');
  await page.waitForFunction(() => !!test.lateReadReply);
  await input.evaluate(el => {
    el.dispatchEvent(new CompositionEvent('compositionstart'));
    el.value = 'zhong';
    el.dispatchEvent(new InputEvent('input', {isComposing:false}));
    test.lateReadReply();
  });
  await input.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await input.isVisible(), true);
  assert.equal(await page.evaluate(() => test.calls.filter(c => c.action === 'search').length), 1);
  assert.equal(await page.locator('#arupa-pdf-find-marks span').count(), 0);
  await input.evaluate(el => {
    el.value = '中';
    el.dispatchEvent(new CompositionEvent('compositionend'));
    el.dispatchEvent(new InputEvent('input'));
  });
  await count.filter({hasText:'1/3'}).waitFor();
  assert.equal(await page.evaluate(() => test.calls.filter(c => c.term === '中' && c.page === 0).length), 1);
  await input.evaluate(el => {
    el.dispatchEvent(new CompositionEvent('compositionstart'));
    el.value = '中文拼音';
  });
  await page.click('#arupa-pages-button');
  await page.click('#arupa-find');
  assert.equal(await input.inputValue(), '中');
});

test('the five title tabs only switch toolbars and never expose popup menus', async t => {
  for (const lang of ['zh-CN', 'en']) {
    const page = await openReading(t, lang);
    const tabs = page.locator('#arupa-tabs button');
    assert.equal(await tabs.count(), 5);
    for (const width of [1280, 820, 375]) {
      await page.setViewportSize({width, height:640});
      for (const [index, mode] of ['home','annotations','edit','pages','conversion'].entries()) {
        const tab = tabs.nth(index);
        await tab.click();
        await tab.click();
        await tab.press('Enter');
        await tab.press('Space');
        assert.equal(await page.getAttribute('viewer-toolbar','data-mode'), mode);
        assert.equal(await tab.getAttribute('aria-pressed'), 'true');
        assert.equal(await tab.getAttribute('aria-haspopup'), null);
        assert.equal(await tab.getAttribute('aria-expanded'), null);
        assert.equal(await tab.evaluate(el => getComputedStyle(el,'::before').content), 'none');
        assert.equal(await tab.evaluate(el => getComputedStyle(el,'::after').height), '2px');
        assert.ok(await page.isHidden('#arupa-reading-menu'));
      }
    }
    assert.equal(await page.evaluate(() => test.calls.filter(c => c.action === 'state').length), 1);
  }
});

test('PDF More and settings menus call the original controls and expose real security status', async t => {
  const page = await openReading(t, 'zh-CN');
  await page.click('#arupa-reading');
  assert.equal(await page.getAttribute('#arupa-reading', 'aria-pressed'), 'true');
  for (const id of ['actual','width','page','two','show']) {
    await page.click('#more');
    await page.click('#arupa-read-settings');
    await page.click('#arupa-read-' + id);
  }
  await page.click('#more');
  assert.equal(await page.locator('#arupa-read-present').count(), 0);
  await page.click('#arupa-read-properties');
  await page.click('#more');
  await page.click('#arupa-read-settings');
  await page.click('#arupa-read-page');
  assert.deepEqual(await page.evaluate(() => test.readEvents), [
    'twoPageViewButton',100,'fit-to-width','fit-to-page','twoPageViewButton',
    'show-annotations-button','properties-button','fit-to-page',
  ]);
  await page.click('#more');
  await page.click('#arupa-read-password');
  const facts = await page.locator('#arupa-security-status').textContent();
  for (const label of ['已加密','含数字签名','权限受限','不支持设置']) assert.ok(facts.includes(label));
  await page.click('#arupa-security-close');
  await page.click('#more');
  await page.click('#arupa-read-annotations');
  await page.locator('#sidebar').waitFor();
  await page.click('#arupa-home-button');
  for (const width of [820,375]) {
    await page.setViewportSize({width,height:480});
    await page.click('#more');
    const menu = await page.locator('#arupa-reading-menu').boundingBox();
    assert.ok(menu.x >= 0 && menu.x + menu.width <= width && menu.y + menu.height <= 480);
    await page.keyboard.press('Escape');
    assert.equal(await page.getAttribute('#more','aria-expanded'), 'false');
  }
});

async function openOrganizer(t) {
  const page = await open(t);
  await page.evaluate(() => {
    const plugin = viewer.shadowRoot.getElementById('plugin');
    const post = plugin.postMessage;
    const png = document.createElement('canvas');
    png.width = 12;
    png.height = 18;
    const bytes = Uint8Array.from(atob(png.toDataURL().split(',')[1]), c=>c.charCodeAt(0));
    window.showOpenFilePicker = async () => [{
      getFile:async () => new File(['%PDF-1.7 test'], 'insert.pdf', {type:'application/pdf'}),
    }];
    plugin.postMessage = msg => {
      let data;
      if (msg.action === 'inspectPdf') data = {pageCount:2};
      else if (msg.action === 'objects') data = {
        objects:[{text:'Original', index:0, unitRect:[.1,.1,.7,.3]}],
      };
      else if (msg.action === 'pageText') data = {text:'Original'};
      else if (msg.action === 'previewExternal' || msg.action === 'exportPage')
        data = {data:bytes.slice().buffer, mime:'image/png'};
      else return post(msg);
      test.calls.push(msg);
      queueMicrotask(() => plugin.dispatchEvent(new MessageEvent('message', {data:{
        type:'arupaPdfToolsReply',requestId:msg.requestId,ok:!test.error,error:test.error,...data,
      }})));
    };
  });
  await page.click('#arupa-pages-button');
  await page.locator('#grid [data-page="0"] canvas').waitFor();
  return page;
}

const organizerOrder = page => page.locator('#grid button').evaluateAll(
    tiles => tiles.map(tile => Number(tile.dataset.page)));
const organizerCanClose = page => page.evaluate(() =>
    dispatchEvent(new Event('beforeunload', {cancelable:true})));

test('save copy does not clear unsaved state or dispatch a second command during file commit',async t=>{
  const page=await open(t,{early:true});
  await page.click('#highlight');
  await page.waitForSelector('#arupa-pdf-marks span');
  await page.evaluate(()=>{
    const open=window.showSaveFilePicker;
    window.showSaveFilePicker=async options=>{
      test.choosers=(test.choosers||0)+1;
      const handle=await open(options);
      const writer=await handle.createWritable();
      const close=writer.close;
      writer.close=async()=>{
        await new Promise(resolve=>test.finishClose=resolve);
        await close();
      };
      return {createWritable:async()=>writer};
    };
  });
  await page.click('#save');
  await page.waitForFunction(()=>!!test.finishClose);
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+p');
  assert.equal(await organizerCanClose(page),false);
  assert.ok(await page.isVisible('#arupa-unsaved'));
  assert.deepEqual(await page.evaluate(()=>[test.choosers,test.prints,test.files.length]),[1,0,0]);
  await page.evaluate(()=>test.finishClose());
  await page.waitForFunction(()=>test.files.length===1);
  assert.ok(await page.isHidden('#arupa-unsaved'));
  assert.equal(await organizerCanClose(page),true);
});

test('unapplied replacement text blocks stale save, print and tool switches until applied or discarded',async t=>{
  const page=await openOrganizer(t);
  await page.click('#arupa-edit-button');
  await page.click('#arupa-edit-text');
  const field=page.locator('#text-value');
  await field.fill('Replacement');
  assert.equal(await organizerCanClose(page),false);
  assert.ok(await page.isVisible('#arupa-unsaved'));
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+p');
  await page.click('#arupa-home-button');
  await page.locator('#status.error').filter({hasText:'Apply'}).waitFor();
  assert.equal(await field.inputValue(),'Replacement');
  assert.deepEqual(await page.evaluate(()=>[test.files.length,test.downloads,test.saves||0,test.prints]),[0,0,0,0]);
  await page.click('#discard-text');
  assert.equal(await field.inputValue(),'Original');
  assert.equal(await organizerCanClose(page),true);
  await field.fill('Updated');
  await page.click('#apply-text');
  await page.click('#save');
  await page.waitForFunction(()=>test.files.length===1);
  assert.equal(await page.evaluate(()=>test.calls.findLast(c=>c.action==='compose').textEdits[0].replacement),'Updated');
  await field.fill('Not applied');
  await field.press('Escape');
  assert.equal(await field.inputValue(),'Updated');
  assert.equal(await organizerCanClose(page),true);
});

test('thumbnail zoom, insertion, move, delete and undo maintain the exact copy layout', async t => {
  const page = await openOrganizer(t);
  await page.setViewportSize({width:1536,height:860});
  const tile = page.locator('#grid [data-page="1"]');
  const width = (await tile.boundingBox()).width;
  await page.click('#tiles-larger');
  assert.ok((await tile.boundingBox()).width > width);
  await page.click('#tiles-smaller');
  assert.equal((await tile.boundingBox()).width, width);
  assert.equal(await organizerCanClose(page), true);
  await tile.click();
  await page.click('#rotate-right');
  await page.click('#insert-blank');
  assert.deepEqual(await organizerOrder(page), [0,1,-1,2,3,4]);
  await page.click('#rotate-left');
  await page.click('#move-before');
  assert.deepEqual(await organizerOrder(page), [0,-1,1,2,3,4]);
  await page.click('#grid [data-page="3"]');
  await page.click('#delete-pages');
  assert.deepEqual(await organizerOrder(page), [0,-1,1,2,4]);
  await page.click('#undo');
  assert.deepEqual(await organizerOrder(page), [0,-1,1,2,3,4]);
  await page.click('#redo');
  assert.deepEqual(await organizerOrder(page), [0,-1,1,2,4]);
  await page.click('#select-all');
  assert.equal(await page.isDisabled('#delete-pages'), true);
  await page.click('#select-all');
  assert.equal(await page.isDisabled('#extract'), true);
  assert.equal(await page.isDisabled('#split'), true);
  assert.equal(await organizerCanClose(page), false);
  await page.click('#save');
  await page.waitForFunction(() => test.files.length === 1);
  const saved = await page.evaluate(() => test.calls.findLast(c => c.action === 'compose'));
  assert.deepEqual(saved.order, [0,1,2,3,4]);
  assert.deepEqual(saved.rotations, [0,90,0,0,0]);
  assert.deepEqual(saved.layout, [0,-1,1,2,4]);
  assert.deepEqual(saved.layoutRotations, [0,270,0,0,0]);
  assert.equal(Object.hasOwn(saved, 'externalPdf'), false);
  assert.equal(await organizerCanClose(page), true);
});

test('PDF import applies only after inspection; extraction and splitting preserve selection order', async t => {
  const page = await openOrganizer(t);
  await page.evaluate(() => test.error='permission');
  await page.click('#insert-pdf');
  await page.locator('#status.error').waitFor();
  assert.deepEqual(await organizerOrder(page), [0,1,2,3,4]);
  assert.equal(await organizerCanClose(page), true);
  await page.evaluate(() => test.error='');
  await page.click('#insert-pdf');
  await page.locator('#grid [data-page="-1"] canvas').waitFor();
  assert.deepEqual(await organizerOrder(page), [0,-1,-2,1,2,3,4]);
  assert.equal(await page.isDisabled('#insert-pdf'), true);
  await page.click('#rotate-right');
  await page.click('#move-after');
  assert.deepEqual(await organizerOrder(page), [0,-2,-1,1,2,3,4]);
  for (const id of [2,-2]) {
    await page.locator('#grid [data-page="' + id + '"]').click({modifiers:['ControlOrMeta']});
  }
  await page.click('#extract');
  await page.waitForFunction(() => test.files.length === 1);
  assert.equal(await page.evaluate(() => test.options.suggestedName), '示例-extracted.pdf');
  const commands = () => page.evaluate(() => test.calls.filter(c => c.action === 'compose').map(
      c => [c.layout, c.layoutRotations, !!c.externalPdf?.byteLength]));
  assert.deepEqual(await commands(), [[[-3,-2,2],[0,90,0],true]]);
  assert.equal(await organizerCanClose(page), false);
  await page.click('#split');
  await page.waitForFunction(() => test.files.length === 2);
  assert.equal(await page.evaluate(() => test.options.suggestedName), '示例-split.zip');
  assert.deepEqual((await commands()).slice(1), [[[-3],[0],true],[[-2],[90],true],[[2],[0],false]]);
  const archive = await page.evaluate(() => test.files[1]);
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', [
    'import io,sys,zipfile',
    'z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
    'assert z.testzip() is None',
    'assert z.namelist()==["page-002.pdf","page-003.pdf","page-005.pdf"]',
    'assert all(z.read(name).startswith(b"%PDF-") for name in z.namelist())',
  ].join('\n')], {input:Buffer.from(archive)});
  assert.equal(await organizerCanClose(page), false);
  await page.evaluate(() => test.error='failed');
  await page.click('#save');
  await page.waitForFunction(() => test.aborts === 1);
  assert.equal(await page.evaluate(() => test.files.length), 2);
  assert.equal(await organizerCanClose(page), false);
});

test('cancelling a split stops before the next PDF and leaves edits unsaved', async t => {
  const page = await openOrganizer(t);
  await page.click('#insert-blank');
  await page.click('#select-all');
  await page.evaluate(() => test.blockWrite = true);
  await page.click('#split');
  await page.waitForFunction(() => !!test.finishWrite);
  await page.click('#cancel-export');
  await page.evaluate(() => test.finishWrite());
  await page.waitForFunction(() => test.aborts === 1);
  assert.equal(await page.evaluate(() => test.files.length), 0);
  assert.equal(await page.evaluate(() => test.calls.filter(c=>c.action==='compose').length), 1);
  assert.equal(await organizerCanClose(page), false);
  assert.equal(await page.isEnabled('#save'), true);
});

test('deleted original page cannot silently accept new annotations or edits', async t => {
  const page = await openOrganizer(t);
  await page.click('#delete-pages');
  assert.equal(await page.locator('#grid [data-page="0"]').count(), 0);
  await page.click('#arupa-tools-button');
  await page.click('#highlight');
  const blocked = page.locator('#status.error').filter({hasText:'This page was removed'});
  await blocked.waitFor();
  assert.equal(await page.locator('#arupa-pdf-marks span').count(), 0);
  await page.click('#arupa-edit-button');
  await page.click('#annotate');
  assert.notEqual(await page.getAttribute('#annotate','aria-pressed'), 'true');
  await page.locator('#status.error').filter({hasText:'Pages removed'}).waitFor();
  await page.click('#arupa-edit-button');
  await page.click('#arupa-edit-text');
  await blocked.waitFor();
  assert.equal(await page.isDisabled('#apply-text'), true);
  assert.equal(await page.evaluate(() => test.calls.filter(c => c.action === 'objects').length), 0);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => test.files.length === 1);
  const saved = await page.evaluate(() => test.calls.findLast(c => c.action === 'compose'));
  assert.deepEqual(saved.layout, [1,2,3,4]);
  assert.deepEqual(saved.annotations, []);
  assert.deepEqual(saved.textEdits || [], []);
});

test('deleting an annotated and edited page requires confirmation, and undo restores both edits', async t => {
  const page = await openOrganizer(t);
  await page.click('#arupa-tools-button');
  await page.click('#highlight');
  const marks = page.locator('#arupa-pdf-marks span');
  await marks.waitFor();
  await page.click('#arupa-edit-button');
  await page.click('#arupa-edit-text');
  await page.fill('#text-value','Changed');
  await page.click('#apply-text');
  await page.click('#arupa-pages-button');
  const confirm = page.locator('#delete-confirm');
  await page.click('#delete-pages');
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /annotations and edits/);
  assert.equal(await page.locator('#delete-cancel').evaluate(b => b.matches(':focus')), true);
  await page.click('#delete-cancel');
  await confirm.waitFor({state:'detached'});
  assert.deepEqual(await organizerOrder(page), [0,1,2,3,4]);
  assert.equal(await marks.count(), 1);
  await page.click('#delete-pages');
  await page.click('#delete-confirmed');
  await confirm.waitFor({state:'detached'});
  await marks.waitFor({state:'detached'});
  assert.deepEqual(await organizerOrder(page), [1,2,3,4]);
  await page.click('#save');
  await page.waitForFunction(() => test.files.length === 1);
  const lastCopy = () => page.evaluate(() => test.calls.findLast(c => c.action === 'compose'));
  const removed = await lastCopy();
  assert.deepEqual(removed.layout, [1,2,3,4]);
  assert.deepEqual(removed.annotations, []);
  assert.deepEqual(removed.textEdits || [], []);
  await page.click('#undo');
  assert.deepEqual(await organizerOrder(page), [0,1,2,3,4]);
  assert.equal(await organizerCanClose(page), false);
  await page.click('#arupa-tools-button');
  await marks.waitFor();
  await page.click('#save');
  await page.waitForFunction(() => test.files.length === 2);
  const restored = await lastCopy();
  assert.deepEqual(restored.order, [0,1,2,3,4]);
  assert.equal(restored.annotations.length, 1);
  assert.equal(restored.annotations[0].kind, 'Highlight');
  assert.deepEqual(restored.textEdits, [{page:0,index:0,original:'Original',replacement:'Changed'}]);
});

test('shape tools, opacity, stamp, signature and annotation management',async t=>{
  const page = await open(t,{lang:'zh-CN'});
  await page.setViewportSize({width:1536,height:694});
  await page.click('#arupa-tools-button');
  await page.waitForSelector('#shape-tools');
  const drag = async () => {
    const r = await page.locator('#markup-plane').boundingBox();
    await page.mouse.move(r.x+38,r.y+38);
    await page.mouse.down();
    await page.mouse.move(r.x+230,r.y+155,{steps:5});
    await page.mouse.up();
  };
  for (const kind of ['square','circle','arrow','line']) {
    await page.click('#shape-tools');
    await page.click('[aria-label="红"]');
    await page.locator('#markup-weight').fill('3');
    await page.locator('#markup-alpha').fill('65');
    await page.click('#shape-'+kind);
    await drag();
  }
  await page.click('#shape-area');
  await drag();
  await page.click('#watermark-tools');
  await page.fill('#stamp-word','内部资料');
  await page.click('#place-watermark');
  await drag();
  await page.click('#signature-tools');
  const canvas=await page.locator('#markup-signature').boundingBox();
  await page.mouse.move(canvas.x+10,canvas.y+20);
  await page.mouse.down();
  await page.mouse.move(canvas.x+80,canvas.y+60,{steps:5});
  await page.mouse.up();
  await page.click('#add-signature');
  await drag();
  await page.locator('#list .markup-manage').first().click();
  await page.fill('#markup-content','Review');
  await page.click('#markup-apply');
  assert.match(await page.locator('#list').innerText(),/Review/);
  await page.locator('#list .markup-manage').first().click();
  await page.click('#markup-delete');
  assert.equal(await page.locator('#list button').count(),7);
  await page.click('#undo');
  await page.click('#save');
  await page.waitForFunction(()=>test.files.length===1);
  const shapes=await page.evaluate(()=>test.calls.at(-1).annotations.map(x=>[x.kind,x.rgb,x.alpha,x.weight,x.pixels?.byteLength]));
  assert.deepEqual(shapes.map(x=>x[0]),['Square','Circle','Arrow','Line','Area','Watermark','Signature']);
  assert.deepEqual(shapes[0].slice(1,4),[0xff4050,166,3]);
  assert.ok(shapes[5][4]>0&&shapes[6][4]>0);
});

test('local crop exports only the dragged area, preserves view rotation and adds no mark', async t => {
  const page = await openOrganizer(t);
  await page.click('#arupa-home-button');
  await page.evaluate(() => { test.angle = 1; });
  await page.click('#arupa-crop');
  const box = await page.locator('#markup-plane').boundingBox();
  await page.mouse.move(box.x+20,box.y+30);
  await page.mouse.down();
  await page.mouse.move(box.x+180,box.y+130,{steps:3});
  await page.mouse.up();
  await page.waitForFunction(() => test.files.length === 1);
  const result = await page.evaluate(async () => {
    const image = await createImageBitmap(new Blob([new Uint8Array(test.files[0])],{type:'image/png'}));
    return [image.width,image.height,test.options.suggestedName];
  });
  assert.ok(result[0] < 18 && result[0] > result[1] && result[1] > 0);
  assert.match(result[2],/-crop-1\.png$/);
  assert.equal(await page.locator('#arupa-pdf-marks span').count(), 0);
  assert.ok(await organizerCanClose(page));
});

test('fixed-size presentation fits on entry and ignores a stale fullscreen callback', async t => {
  const page = await open(t);
  await page.locator('#arupa-tabs').waitFor();
  const counts = await page.evaluate(async () => {
    const root = viewer.shadowRoot, scroller = root.getElementById('scroller');
    Object.defineProperty(root, 'fullscreenElement', {writable:true, value:null});
    let fitted = 0;
    viewer.viewport.fitToHeight = () => ++fitted;
    const set = node => {
      root.fullscreenElement = node;
      scroller.dispatchEvent(new Event('fullscreenchange'));
    };
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    set(scroller);
    await frame();
    const entry = fitted;
    set(null);
    set(scroller);
    set(null);
    await frame();
    return [entry, fitted];
  });
  assert.deepEqual(counts, [1,1]);
});

function selectedTileIds(page) {
  return page.locator('#grid [aria-pressed=true]').evaluateAll(
      tiles => tiles.map(tile => Number(tile.dataset.page)));
}

test('page range uses the current order including inserted pages, then locates the first entry', async t => {
  const page = await openOrganizer(t);
  await page.click('#insert-blank');
  await page.click('#move-after');
  assert.deepEqual(await organizerOrder(page), [0,1,-1,2,3,4]);
  const input = page.locator('#page-range-input');
  await page.click('#page-range-button');
  assert.equal(await input.inputValue(), '3');
  await input.fill('６，２－４、 3, 6');
  await input.press('Enter');
  assert.deepEqual(await selectedTileIds(page), [1,-1,2,4]);
  assert.equal(await page.evaluate(() => test.visited), 4);
  assert.equal(await page.locator('#grid [data-page="4"]').evaluate(b => b.matches(':focus')), true);
  await page.click('#page-range-button');
  assert.equal(await input.inputValue(), '2-4, 6');
  await page.keyboard.type('3');
  assert.equal(await input.inputValue(), '3');
  await page.click('#page-range-apply');
  assert.deepEqual(await selectedTileIds(page), [-1]);
  assert.equal(await page.evaluate(() => test.visited), 4);
  await page.click('#extract');
  await page.waitForFunction(() => test.files.length === 1);
  assert.deepEqual(await page.evaluate(() => test.calls.findLast(c=>c.action==='compose').layout), [-1]);
});

test('invalid page ranges and Escape preserve selection and the input keeps native shortcuts', async t => {
  const page = await openOrganizer(t);
  await page.click('#page-range-button');
  const input = page.locator('#page-range-input');
  for (const invalid of ['','0','-1','2,6','4-1','2,,3','1.5','2e2','1--2','1,','9'.repeat(9000)]) {
    await input.fill(invalid);
    await input.press('Enter');
    assert.equal(await input.isVisible(), true);
    assert.equal(await page.isDisabled('#page-range-apply'), true);
    assert.equal(await input.getAttribute('aria-invalid'), 'true');
    assert.deepEqual(await selectedTileIds(page), [0]);
  }
  await input.fill('2,4-5');
  await input.press('ControlOrMeta+a');
  assert.deepEqual(await input.evaluate(i => [i.selectionStart,i.selectionEnd]), [0,5]);
  assert.deepEqual(await selectedTileIds(page), [0]);
  await input.press('Escape');
  assert.equal(await input.isVisible(), false);
  assert.equal(await page.isVisible('#grid'), true);
  await page.locator('#page-range-button').press('ArrowDown');
  await page.keyboard.type('4');
  await page.keyboard.press('Enter');
  assert.deepEqual(await selectedTileIds(page), [3]);
  assert.equal(await organizerCanClose(page), true);
});

test('page range presets and keyboard selection work on narrow screens without editing the PDF', async t => {
  const page = await open(t,{lang:'zh-CN'});
  await page.setViewportSize({width:375,height:490});
  await page.click('#arupa-pages-button');
  await page.locator('#grid [data-page="0"] canvas').waitFor();
  for (const [id, expected] of [
    ['all',[0,1,2,3,4]], ['clear',[]], ['odd',[0,2,4]], ['invert',[1,3]], ['even',[1,3]],
  ]) {
    await page.click('#page-range-button');
    const picker = await page.locator('#page-range-popover').boundingBox();
    assert.ok(picker.x >= 0 && picker.x + picker.width <= 375 && picker.y + picker.height <= 490);
    if (id === 'odd') {
      assert.equal(await page.isVisible('#page-range-feedback[data-error]'), false);
      assert.equal(await page.isDisabled('#page-range-apply'), true);
    }
    await page.click('#page-range-' + id);
    assert.deepEqual(await selectedTileIds(page), expected);
  }
  await page.click('#grid [data-page="0"]');
  await page.keyboard.press('Shift+ArrowRight');
  assert.deepEqual(await selectedTileIds(page), [0,1]);
  await page.keyboard.press('End');
  assert.deepEqual(await selectedTileIds(page), [4]);
  await page.keyboard.press('Space');
  assert.deepEqual(await selectedTileIds(page), []);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+a');
  assert.deepEqual(await selectedTileIds(page), [0,1,2,3,4]);
  assert.equal(await page.isDisabled('#delete-pages'), true);
  assert.equal(await page.isDisabled('#save'), true);
  assert.equal(await organizerCanClose(page), true);
});

test('live watermark preview, batch placement and single-step undo on mixed page sizes', async t => {
  const page = await open(t);
  await page.setViewportSize({width:1180,height:710});
  await page.evaluate(()=>{
    viewer.viewport.getPageScreenRect = page => ({x:0,y:page*410,width:page%2 ? 550 : 300,height:400});
  });
  await page.click('#arupa-edit-button');
  await page.click('#arupa-watermark');
  await page.waitForSelector('#stamp-preview');
  assert.ok(await page.isHidden('#sidebar'));
  assert.ok(await page.isDisabled('#add-watermark'));
  await page.fill('#stamp-word','CONFIDENTIAL');
  await page.locator('#stamp-opacity').fill('45');
  const alpha = canvas => {
    const data = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let max = 0;
    for (let i=3;i<data.length;i+=4) max = Math.max(max,data[i]);
    return max;
  };
  const opacity = await page.locator('#stamp-preview').evaluate(alpha);
  assert.ok(Math.abs(opacity-115)<=1);
  await page.locator('#stamp-word').press('Enter');
  await page.waitForSelector('#arupa-pdf-marks canvas');
  assert.equal(await page.locator('#arupa-pdf-marks canvas').first().evaluate(alpha),opacity);
  assert.equal(await page.locator('#list .markup-manage').count(),5);
  await page.click('#undo');
  assert.equal(await page.locator('#list .markup-manage').count(),0);
  await page.click('#redo');
  await page.click('#save');
  await page.waitForFunction(()=>test.files.length===1);
  const items = await page.evaluate(()=>test.calls.at(-1).annotations.map(
      ({kind,page,pixelWidth,pixelHeight,bounds})=>({kind,page,pixelWidth,pixelHeight,bounds})));
  assert.deepEqual(items.map(a=>a.page),[0,1,2,3,4]);
  for (const mark of items) {
    const [l,top,r,b] = mark.bounds;
    assert.equal(mark.kind,'Watermark');
    assert.ok(l>=0 && r<=1 && top>=0 && b<=1);
    const ratio = (r-l)*(mark.page%2 ? 550 : 300)/((b-top)*400);
    assert.ok(Math.abs(ratio-mark.pixelWidth/mark.pixelHeight)<1e-6);
  }
});

test('narrow placement keeps the page accessible and Escape discards only the pending stamp',async t=>{
  const page = await open(t);
  await page.setViewportSize({width:375,height:600});
  await page.click('#arupa-tools-button');
  await page.waitForSelector('#sidebar');
  await page.click('#watermark-tools');
  await page.fill('#stamp-word','test');
  await page.click('#place-watermark');
  const stage = page.locator('#markup-plane');
  await stage.waitFor();
  assert.ok(await page.isHidden('#sidebar'));
  await page.keyboard.press('Escape');
  assert.equal(await stage.count(),0);
  assert.equal(await page.locator('#list .markup-manage').count(),0);
  await page.click('#arupa-home-button');
  // The horizontal Home toolbar keeps screenshot available in small windows.
  await page.click('#arupa-crop');
  await stage.waitFor();
  assert.ok(await page.isHidden('#sidebar'));
});

async function openBook(t) {
  const page = await openReading(t);
  await page.evaluate(() => {
    const view = document.querySelector('pdf-viewer');
    const bar = view.shadowRoot.getElementById('toolbar');
    const native = bar.shadowRoot.getElementById('twoPageViewButton');
    const vp = view.viewport;
    const plugin = view.shadowRoot.getElementById('plugin');
    const s = test.book = {two:false, current:1, zoom:1.25, fits:[]};
    Object.assign(vp, {
      fittingType:'none', position:{x:12,y:1520},
      getZoom:()=>s.zoom, getMostVisiblePage:()=>s.current,
      twoUpViewEnabled:()=>s.two,
      getPageScreenRect:i=>({x:(s.two?i%2:0)*700*s.zoom-vp.position.x,
        width:700*s.zoom,height:(i===2?500:1000)*s.zoom,
        y:(s.two?Math.floor(i/2):i)*1000*s.zoom-vp.position.y}),
      setPosition:pos=>vp.position=pos,
      goToPage:i=>{
        s.current=s.two?i-i%2:i;
        // Lit can still show the first page when PDFium restores page 2.
        // The eventual input.value change does not emit another scroll event.
        if (!s.delayPageNo) bar.pageNo=s.current+1;
        vp.position={x:0,y:(s.two?s.current/2:i)*1000*s.zoom};
        view.shadowRoot.getElementById('scroller').dispatchEvent(new Event('scroll'));
      },
      fitToPage:({page})=>{
        s.fits.push(page);
        vp.fittingType='fit-to-page';
        s.zoom=0.45;
        vp.goToPage(page);
      },
      setZoom:zoom=>{s.zoom=zoom;vp.fittingType='none';},
    });
    bar.pageNo=2;
    bar.forceFit=type=>s.fitButton=type;
    native.onclick=()=>{
      const next=!s.two;
      const old=s.current;
      bar.dispatchEvent(new CustomEvent('two-up-view-changed',{detail:next}));
      // PDFium first reports new dimensions, then resets the visible page.
      test.applyLayout=async()=>{
        s.two=next;
        native.setAttribute('aria-checked',String(next));
        await Promise.resolve();
        plugin.dispatchEvent(new MessageEvent('message',{data:{type:'goToPage',page:old}}));
        vp.goToPage(old);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      };
    };
  });
  const toggle=async()=>{
    await page.click('#arupa-reading');
    await page.evaluate(()=>test.applyLayout());
  };
  return {page,toggle};
}

test('two-page reading waits for native layout, fits the pair, turns rows and restores single-page position', async t => {
  const {page,toggle}=await openBook(t);
  await page.click('#arupa-reading');
  assert.deepEqual(await page.evaluate(()=>test.book.fits),[]);
  await page.evaluate(()=>test.applyLayout());
  assert.equal(await page.evaluate(()=>test.book.fitButton),'fit-to-page');
  assert.equal(await page.isDisabled('#arupa-previous'),true);
  await page.evaluate(()=>test.book.delayPageNo=true);
  await toggle();
  assert.ok(await page.isEnabled('#arupa-previous'));
  await page.evaluate(()=>{
    test.book.delayPageNo=false;
    document.querySelector('pdf-viewer').shadowRoot.getElementById('toolbar').pageNo=2;
  });
  assert.deepEqual(await page.evaluate(()=>[test.book.current,test.book.zoom,
    document.querySelector('pdf-viewer').viewport.position]),[1,1.25,{x:12,y:1520}]);
  await toggle();
  await page.click('#arupa-next');
  assert.equal(await page.evaluate(()=>test.book.current),2);
  assert.equal(await page.evaluate(()=>test.book.fits.at(-1)),3);
  await page.evaluate(() => {
    // Model Chromium choosing the shorter left page after a sidebar resize.
    const view = document.querySelector('pdf-viewer');
    view.viewport.size={height:600};
    test.book.zoom=.9;
    view.shadowRoot.getElementById('main').style.paddingRight='45px';
  });
  await page.waitForFunction(()=>test.book.zoom===.45);
  assert.equal(await page.evaluate(()=>test.book.fits.at(-1)),3);
  await page.click('#arupa-next');
  await page.waitForFunction(()=>document.querySelector('pdf-viewer').shadowRoot
      .getElementById('toolbar').shadowRoot.getElementById('arupa-next').disabled);
  assert.equal(await page.evaluate(()=>test.book.current),4);
  await page.evaluate(()=>document.querySelector('pdf-viewer').viewport.setZoom(.75));
  await page.click('#arupa-previous');
  assert.deepEqual(await page.evaluate(()=>[test.book.current,test.book.zoom]),[2,.75]);
  await toggle();
  assert.deepEqual(await page.evaluate(()=>[test.book.current,test.book.zoom]),[2,1.25]);
});

// Substitute only the exact viewer URL in the test bundle. The production
// code must not authorize the web origin used by the Chromium test fixture.
async function signatureViewer(t) {
  const page=await open(t,{lang:'zh-CN'});
  const viewer='chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html';
  const marker="const viewerPage = '"+viewer+"';";
  assert.equal(source.split(marker).length,2);
  const mock=source.replace(marker,"const viewerPage = 'https://arupa.test/';");
  let mode;
  await page.route('https://arupa.test/tools.js',route=>{
    const setup='window.arupaPdfStream.isOffTheRecord='+String(mode==='private')+';'+
      "window.historyOpens=0;const dbOpen=indexedDB.open.bind(indexedDB);"+
      "indexedDB.open=(...args)=>{historyOpens++;"+
      (mode==='deny'?"throw Error('disabled')":"return dbOpen(...args)")+"};"+
      (mode==='quota'?"IDBObjectStore.prototype.add=()=>{throw Error('quota')};":'');
    return route.fulfill({contentType:'text/javascript',body:setup+(mode==='wrong-origin'?source:mock)});
  });
  const load=async value=>{
    mode=value;
    await page.reload();
    await page.click('#arupa-tools-button');
    await page.click('#signature-tools');
  };
  const sign=async save=>{
    if (save) await page.check('#signature-remember');
    await page.locator('#markup-signature').evaluate(canvas=>{
      const ctx=canvas.getContext('2d');
      ctx.beginPath();ctx.moveTo(44,70);ctx.lineTo(158,99);ctx.lineTo(276,30);ctx.stroke();
    });
    await page.click('#add-signature');
    await page.waitForSelector('#markup-plane');
    await page.keyboard.press('Escape');
  };
  return {page,load,sign};
}

test('signature history requires opt-in, survives reload, places, deletes and stays private',async t=>{
  const {page,load,sign}=await signatureViewer(t);
  await load('regular');
  await page.waitForSelector('#signature-remember:enabled');
  assert.equal(await page.isChecked('#signature-remember'),false);
  await sign(false);
  await page.click('#signature-tools');
  await page.waitForSelector('#signature-remember:enabled');
  await sign(true);
  await load('private');
  await page.waitForSelector('#signature-remember:disabled');
  assert.match(await page.textContent('#signature-note'),/无痕/);
  await sign(false);
  assert.equal(await page.evaluate(()=>window.historyOpens),0);
  await load('regular');
  await page.waitForSelector('#signature-history .signature-use canvas');
  assert.match(await page.textContent('#markup-title'),/1\/10/);
  const panel=await page.locator('#markup-dialog').boundingBox();
  const button=await page.locator('#signature-tools').boundingBox();
  assert.ok(panel.x>=0 && panel.x+panel.width<=page.viewportSize().width);
  assert.ok(panel.y>=button.y+button.height && panel.y<button.y+button.height+20);
  await page.click('.signature-use');
  await page.locator('#markup-plane').click({position:{x:150,y:150}});
  assert.equal(await page.locator('#list .markup-row').count(),1);
  await page.click('#signature-tools');
  await page.click('.signature-remove');
  await page.waitForSelector('#signature-history:empty',{state:'attached'});
  assert.match(await page.textContent('#markup-title'),/0\/10/);
  await load('regular');
  await page.waitForSelector('#signature-remember:enabled');
  assert.equal(await page.locator('#signature-history').count(),0);
});

test('signature history limit and storage failures leave handwritten placement available',async t=>{
  const {page,load,sign}=await signatureViewer(t);
  await load('wrong-origin');
  await sign(false);
  assert.equal(await page.evaluate(()=>window.historyOpens),0);
  await load('deny');
  await page.waitForSelector('#signature-remember:disabled');
  await sign(false);
  await load('quota');
  await sign(true);
  await load('regular');
  for(let i=0;i<10;i++){
    if (i) {
      await page.click('#signature-tools');
      await page.click('#signature-new');
    }
    await sign(true);
  }
  await load('regular');
  await page.waitForSelector('#signature-history .signature-use');
  assert.equal(await page.locator('.signature-use').count(),10);
  await page.click('#signature-new');
  assert.equal(await page.isDisabled('#signature-remember'),true);
  await sign(false);
});

test('watermark controls preview a real page, reject invalid ranges and tile only selected pages',async t=>{
  const page=await open(t,{lang:'zh-CN'});
  await page.setViewportSize({width:1080,height:680});
  await page.click('#arupa-edit-button');
  await page.click('#arupa-watermark');
  await page.waitForSelector('#wm-original');
  assert.equal(await page.inputValue('#watermark-size'),'50');
  assert.equal(await page.inputValue('#stamp-opacity'),'50');
  assert.equal(await page.isChecked('#watermark-layout-center'),true);
  await page.fill('#stamp-word','测试');
  await page.click('#wm-color');
  await page.fill('#wm-hex','#db2317');
  await page.press('#wm-hex','Enter');
  await page.check('#watermark-rotation-down');
  await page.locator('#watermark-size').fill('80');
  await page.fill('#watermark-from','4');
  await page.fill('#watermark-to','2');
  assert.ok(await page.isDisabled('#add-watermark'));
  assert.ok(await page.isVisible('#wm-note[data-error]'));
  await page.fill('#watermark-from','2');
  await page.fill('#watermark-to','4');
  await page.click('#wm-next');
  await page.waitForSelector('#wm-original[data-page="2"]');
  assert.equal(await page.textContent('#wm-counter'),'3 / 5');
  await page.click('#wm-prev');
  await page.check('#watermark-layout-tile');
  await page.check('#watermark-rotation-flat');
  assert.ok(await page.isHidden('#place-watermark'));
  const result=await page.locator('#stamp-preview').evaluate(canvas=>{
    const {width,height}=canvas;
    const pixels=canvas.getContext('2d').getImageData(0,0,width,height).data;
    const rows=new Set();
    for(let i=3;i<pixels.length;i+=4) {
      if (pixels[i]>120 && pixels[i-3]>200 && pixels[i-1]<40)
        rows.add(Math.floor(i/(width*4)*3/height));
    }
    return rows.size;
  });
  assert.equal(result,3);
  await page.click('#add-watermark');
  await page.click('#save');
  await page.waitForFunction(()=>test.files.length===1);
  const marks=await page.evaluate(()=>test.calls.at(-1).annotations.map(({page,bounds})=>[page,bounds]));
  assert.deepEqual(marks,[1,2,3].map(page=>[page,[0,0,1,1]]));
});

test('handwritten signature keeps intermediate samples in coalesced pointer movement', async t => {
  const {page,load}=await signatureViewer(t);
  await load('private');
  const canvas=page.locator('#markup-signature');
  await canvas.evaluate(c=>c.addEventListener('pointerdown',e=>{c.dataset.pointer=String(e.pointerId);},{once:true}));
  const box=await canvas.boundingBox();
  await page.mouse.move(box.x+box.width*.1,box.y+box.height*.8);
  await page.mouse.down();
  try {
    const points=await canvas.evaluate(c=>{
      const rect=c.getBoundingClientRect();
      const pointerId=Number(c.dataset.pointer);
      if(!c.hasPointerCapture(pointerId))throw Error('signature lacks pointer capture');
      const point=(x,y)=>({clientX:rect.left+x*rect.width,clientY:rect.top+y*rect.height,pointerId});
      const samples=[point(.25,.2),point(.4,.8),point(.55,.2),point(.7,.8)];
      c.onpointermove({...samples.at(-1),getCoalescedEvents:()=>samples});
      c.onpointermove({...point(.8,.2),getCoalescedEvents:()=>[]});
      c.onpointermove(point(.9,.8));
      const ctx=c.getContext('2d');
      const hit=(x,y)=>ctx.getImageData(Math.round(c.width*x)-2,Math.round(c.height*y)-2,5,5).data
          .some((v,i)=>i%4===3 && v>0);
      return [hit(.25,.2),hit(.4,.8),hit(.55,.2),hit(.7,.8),hit(.8,.2),hit(.9,.8),hit(.25,.8)];
    });
    assert.deepEqual(points,[true,true,true,true,true,true,false]);
  } finally {
    await page.mouse.up();
  }
});
test('opening tools must not consume native save or print during read-only setup', async t => {
  for (const phase of ['state', 'list']) {
    const page = await open(t);
    await page.locator('#arupa-tools-button').waitFor();
    await page.evaluate(phase => {
      const plugin = viewer.shadowRoot.getElementById('plugin');
      const post = plugin.postMessage.bind(plugin);
      plugin.postMessage = message => {
        if (message.action === phase) {
          // Dispatch before this read completes. Native user activation cannot
          // be recreated by replaying the commands after an arbitrary delay.
          __arupaPdfCommand(1);
          __arupaPdfCommand(2);
          test.duringRead = [test.original, test.prints];
        }
        post(message);
      };
      __arupaPdfCommand(3);
    }, phase);
    await page.locator('#list button').first().waitFor();
    assert.deepEqual(await page.evaluate(() => test.duringRead), ['private-stream', 1], phase);
    assert.deepEqual(await page.evaluate(() => [test.original, test.prints, test.files.length]),
        ['private-stream', 1, 0]);
  }
});

test('search fits a mixed spread and returns to the actual hit when leaving two-page view', async t => {
  const {page,toggle}=await openBook(t);
  await page.evaluate(()=>viewer.viewport.goToPage(2));
  await toggle();
  await page.click('#arupa-find');
  const input=page.locator('#arupa-find-input');
  await input.fill('term');
  await page.locator('#arupa-find-count').filter({hasText:'1/3'}).waitFor();
  await input.press('Enter');
  await toggle();
  assert.equal(await page.evaluate(()=>test.book.current),1,'second hit is on the right');
  await toggle();
  await input.press('Enter');
  assert.equal(await page.evaluate(()=>test.book.fits.at(-1)),3,'page 4 is taller than page 3');
  assert.equal(await page.evaluate(()=>test.delta),undefined,'no extra scrolling of a fitted pair');
});

test('existing and newly created annotations use the same spread navigation as reading', async t => {
  const {page,toggle}=await openBook(t);
  await toggle();
  await page.click('#arupa-tools-button');
  await page.click('#list button');
  assert.equal(await page.evaluate(()=>test.book.fits.at(-1)),3);
  await page.click('#highlight');
  await page.locator('#list button').nth(1).waitFor();
  await page.locator('#list button').first().click();
  assert.equal(await page.evaluate(()=>test.book.fits.at(-1)),0);
  await page.click('#arupa-home-button');
  await toggle();
  assert.equal(await page.evaluate(()=>test.book.current),0);
});

test('a rotated hit respects manual zoom and cannot pull back a subsequent page turn', async t => {
  const {page}=await openBook(t);
  await page.evaluate(()=>{
    const vp=viewer.viewport;
    test.angle=3;
    vp.setZoom(4);
    vp.goToPage(0);
    vp.setPosition({x:1300,y:2700});
    vp.scrollBy=delta=>{
      vp.position.x+=delta.x;
      vp.position.y+=delta.y;
    };
  });
  await page.click('#arupa-find');
  await page.fill('#arupa-find-input','term');
  await page.locator('#arupa-find-count').filter({hasText:'1/3'}).waitFor();
  const [zoom,x,y]=await page.evaluate(()=>[test.book.zoom,viewer.viewport.position.x,viewer.viewport.position.y]);
  assert.equal(zoom,4);
  assert.ok(x>=0 && x<=560,'the hit is to the left of the panned viewport');
  assert.equal(y,2700,'vertical position already shows the rotated hit');
  await page.click('#arupa-find-next');
  await page.locator('#arupa-previous:enabled').waitFor();
  const position=await page.evaluate(async()=>{
    const root=viewer.shadowRoot;
    root.getElementById('arupa-find-next').click(); // page 3
    root.getElementById('toolbar').shadowRoot.getElementById('arupa-previous').click();
    await new Promise(r=>requestAnimationFrame(r));
    return viewer.viewport.position;
  });
  assert.deepEqual(position,{x:0,y:4000},'the page 2 turn supersedes the page 3 match');
});

test('thumbnail and page-range jumps keep the requested member of a spread', async t => {
  const {page,toggle}=await openBook(t);
  await toggle();
  await page.click('#arupa-pages-button');
  await page.click('#grid [data-page="2"]');
  assert.equal(await page.evaluate(()=>test.book.fits.at(-1)),3);
  await page.click('#page-range-button');
  await page.fill('#page-range-input','1-2');
  await page.click('#page-range-apply');
  await page.click('#arupa-home-button');
  await toggle();
  assert.equal(await page.evaluate(()=>test.book.current),0);
  await toggle();
  await page.click('#arupa-pages-button');
  await page.dblclick('#grid [data-page="3"]');
  await toggle();
  assert.equal(await page.evaluate(()=>test.book.current),3);
});

test('a native background repaint keeps the PDF viewport fixed during theme changes',async t=>{
  const page=await open(t,{pdfRepaintsBackground:true});
  const scroller=page.locator('#scroller');
  await page.waitForFunction(()=>test.background===0xfff6f7fa);
  const initial=await scroller.boundingBox();
  assert.ok(initial?.height>0);
  for (const colorScheme of ['dark','light','dark','light']) {
    await page.emulateMedia({colorScheme});
    await page.waitForFunction(argb=>test.background===argb,colorScheme==='dark'?0xff1b1d24:0xfff6f7fa);
    assert.deepEqual(await scroller.boundingBox(),initial);
    assert.equal(await page.locator('#main').evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
  }
});

test('theme and compact layout changes keep the PDF tools, marks and pending indicator in sync',async t=>{
  const page=await open(t,{early:true});
  await page.click('#highlight');
  await page.waitForSelector('#arupa-pdf-marks span');
  // ResizeObserver replaces the overlay nodes. Read the current mark and its
  // computed color in the same task so a detached span cannot report "".
  const markColor=()=>page.evaluate(()=>getComputedStyle(
    window.viewer.shadowRoot.querySelector('#arupa-pdf-marks span')).backgroundColor);
  const paint=await markColor();
  assert.equal(paint,'rgb(255, 232, 64)');
  for (const [colorScheme,width,surface,workspace] of [
    ['light',1280,'rgb(255, 255, 255)','rgb(246, 247, 250)'], ['dark',375,'rgb(37, 39, 47)','rgb(27, 29, 36)']
  ]) {
    await page.emulateMedia({colorScheme});
    await page.setViewportSize({width,height:680});
    assert.deepEqual(await page.locator('viewer-toolbar').evaluate(host=>{
      const bar=host.shadowRoot.getElementById('toolbar');
      const tabs=bar.querySelector('#arupa-tabs');
      return [getComputedStyle(bar).backgroundColor,bar.offsetHeight,
        tabs.scrollWidth<=tabs.clientWidth,host.dataset.mode];
    }),[surface,44,true,'annotations']);
    assert.ok(await page.isVisible('#arupa-unsaved'));
    assert.equal(await page.locator('#sidebar').evaluate(el=>getComputedStyle(el).backgroundColor),workspace);
    await page.waitForFunction(argb=>test.background===argb,colorScheme==='dark'?0xff1b1d24:0xfff6f7fa);
    // Older SDKs need a geometry change to repaint the outer margins.
    assert.equal(await page.locator('#main').evaluate(el=>getComputedStyle(el).borderBottomWidth),
      colorScheme==='dark'?'1px':'0px');
    assert.equal(await markColor(),paint);
  }
});

test('native copy receipts follow commit, not picker or export, and keep newer edits dirty', async t => {
  const page = await open(t, {early:true,cancel:true});
  await page.click('#highlight');
  await page.waitForSelector('#arupa-pdf-marks span');
  await page.click('#arupa-home-button');
  await page.evaluate(() => {
    test.receipts = [];
    test.rev = 1;
    viewer.showBeforeUnloadDialog_ = true;
    viewer.beginArupaCopy = () => {
      const rev = test.rev;
      test.receipts.push(['begin',rev]);
      return ok => {
        test.receipts.push([ok,rev,test.files.length]);
        if (ok && rev === test.rev) viewer.showBeforeUnloadDialog_ = false;
        viewer.dispatchEvent(new Event('arupa-pdf-dirty-changed'));
      };
    };
  });
  await page.click('#arupa-save');
  await page.waitForFunction(() => !test.options);
  assert.deepEqual(await page.evaluate(() => test.receipts), []);
  await page.evaluate(() => {test.cancel = false;test.error = 'too_large';});
  await page.click('#arupa-save');
  await page.locator('#arupa-feedback.error').waitFor();
  assert.deepEqual(await page.evaluate(() => test.receipts), [['begin',1],[false,1,0]]);
  await page.evaluate(() => {test.error = '';test.blockWrite = true;});
  await page.click('#arupa-save');
  await page.waitForFunction(() => !!test.finishWrite);
  await page.evaluate(() => {test.rev++;test.finishWrite();});
  await page.locator('#arupa-feedback').filter({hasText:'latest changes'}).waitFor();
  assert.equal(await page.isVisible('#arupa-unsaved'),true);
  await page.evaluate(() => {test.blockWrite = false;});
  await page.click('#arupa-save');
  await page.waitForFunction(() => test.files.length === 2);
  assert.deepEqual(await page.evaluate(() => test.receipts.slice(-4)),
      [['begin',1],[true,1,1],['begin',2],[true,2,2]]);
  assert.equal(await page.isHidden('#arupa-unsaved'),true);
});

test('viewer explains unavailable file picker, write failures and blocked links', async t => {
  const page = await open(t,{early:true});
  await page.click('#highlight');
  await page.waitForSelector('#arupa-pdf-marks span');
  await page.click('#arupa-home-button');
  const error = page.locator('#arupa-feedback.error');
  await page.evaluate(() => window.dispatchEvent(new Event('arupa-pdf-link-denied')));
  await error.filter({hasText:'Cannot open this link'}).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('arupa-pdf-save-error')));
  await error.filter({hasText:'Cannot save'}).waitFor();
  await page.evaluate(() => {window.showSaveFilePicker = undefined;});
  await page.click('#arupa-save');
  await error.filter({hasText:'File picker unavailable'}).waitFor();
  assert.equal(await organizerCanClose(page),false);
});
