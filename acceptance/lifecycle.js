(async () => {
  const phase = 'PROBE_STAGE';
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const root = () => window.viewer?.shadowRoot;
  const $ = sel => root()?.querySelector('#arupa-pdf-tools')?.shadowRoot.querySelector(sel) ||
      root()?.querySelector('viewer-toolbar')?.shadowRoot.querySelector(sel) || root()?.querySelector(sel);
  const wait = async (fn, what) => {
    for (let i = 0; i < 140; ++i) {
      if (fn()) return;
      await sleep(50);
    }
    throw Error(phase + ' timeout ' + what + ' ' + $('#arupa-feedback')?.textContent);
  };
  const click = async sel => {
    await wait(() => $(sel) && !$(sel).disabled, sel);
    $(sel).click();
    await sleep(130);
  };
  await wait(() => window.viewer?.getLoadSucceededForTesting?.() && $('#arupa-home-button'), 'ready');
  const vp = window.viewer.viewport;
  const dirty = () => $('#arupa-unsaved')?.hidden === false;
  const thumbnailOrder = () => $('#sidenav')?.shadowRoot?.querySelector('viewer-thumbnail-bar')
      ?.readingOrder_?.join();
  const expectOrder = order => wait(() =>
    Array.from($('#grid').children, node => node.dataset.page).join() === order &&
    thumbnailOrder() === order, 'grid and native thumbnails ' + order);
  const preview = async () => {
    await click('#preview-copy');
    await wait(() => $('#copy-page')?.width && $('#copy-counter')?.textContent === '1 / 3', 'first page');
    await click('#copy-next');
    await wait(() => $('#copy-page')?.width && $('#copy-counter')?.textContent === '2 / 3', 'next page');
    await click('#copy-close');
  };
  switch (phase) {
    case 'ready':
      if (!isSecureContext || !window.showOpenFilePicker || !window.showSaveFilePicker)
        throw Error('picker unavailable');
      await sleep(350);
      break;
    case 'outside':
    case 'inside': {
      // The external link is on source page 0, now displayed second.
      const r = vp.getPageScreenRect(phase === 'outside' ? 1 : 0);
      const b = $('#scroller').getBoundingClientRect();
      return {phase, x: Math.round(b.x + r.x + r.width * 130 / 612),
        y: Math.round(b.y + r.y + r.height * (phase === 'outside' ? 192 : 292) / 792)};
    }
    case 'arrived':
      await wait(() => vp.getMostVisiblePage() === 2, 'internal link');
      break;
    case 'order':
      vp.goToPage(0);
      await sleep(230);
      await click('#arupa-pages-button');
      await wait(() => $('#grid canvas'), 'pages');
      await click('#grid [data-page="0"]');
      await click('#move-after');
      await expectOrder('1,0,2');
      await click('#undo');
      await expectOrder('0,1,2');
      await click('#redo');
      await expectOrder('1,0,2');
      break;
    case 'reader': {
      await click('#arupa-home-button');
      if ($('#arupa-copy-bar').hidden || !dirty()) throw Error('reader order indicator missing');
      await click('#arupa-find');
      const input = $('#arupa-find-input');
      for (const [number, index] of [[2, 0], [1, 1]]) {
        input.value = 'Sample page ' + number;
        input.dispatchEvent(new Event('input', {bubbles: true}));
        await wait(() => $('#arupa-find-count').textContent === '1/1' &&
          $('#arupa-pdf-find-marks .current') && vp.getMostVisiblePage() === index,
          input.value + ' at display index ' + index);
      }
      await click('#arupa-find-close');
      const outline = $('#sidenav').shadowRoot.querySelector('viewer-document-outline');
      const items = outline.shadowRoot.querySelectorAll('viewer-bookmark');
      if (items.length !== 3) throw Error('missing outline entries');
      for (const [source, position] of [[1, 0], [0, 1]]) {
        items[source].shadowRoot.querySelector('#item').click();
        await wait(() => vp.getMostVisiblePage() === position, 'outline target ' + source);
      }
      if (thumbnailOrder() !== '1,0,2') throw Error('reader lost thumbnail order');
      break;
    }
    case 'preview':
      await preview();
      break;
    case 'menu-original':
    case 'extended-save': {
      const controls = $('#downloads');
      const menu = controls.shadowRoot;
      await wait(() => !$('#arupa-save').disabled, 'ready to download');
      menu.querySelector('#save').click();
      await wait(() => controls.getMenu().open, 'Chromium download menu');
      menu.querySelector(phase === 'menu-original' ? '#save-original' : '#save-edited').click();
      await wait(() => !controls.getMenu().open, 'download selection');
      break;
    }
    case 'extended-save-cancel':
      await click('#arupa-save');
      break;
    case 'original-unchanged':
      if (!dirty()) throw Error('downloading original acknowledged the reorder');
      break;
    case 'cancelled':
      await wait(() => !$('#arupa-save').disabled, 'cancel');
      if (!dirty()) throw Error('cancel acknowledged a write');
      break;
    case 'committed':
      await wait(() => !dirty() && !$('#arupa-save').disabled, 'acknowledgement');
      if (!/已保存副本|saved copy/i.test($('#preview-copy').textContent)) throw Error('saved copy unavailable');
      await preview();
      break;
    case 'link-page':
      vp.goToPage(1);
      await wait(() => vp.getMostVisiblePage() === 1, 'external link page');
      await sleep(220);
      break;
    default: throw Error(phase);
  }
  return {phase, isSecureContext, page: vp.getMostVisiblePage() + 1, dirty: dirty(),
    thumbnails: thumbnailOrder()};
})()
