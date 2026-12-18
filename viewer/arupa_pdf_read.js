// Full-page viewer only. Keep search results separate from the editable marks
// so they are never saved, printed or inserted in the undo history.
const pdfReading = ({viewer, viewport, toolbar, overlay, button, el, tool, t, request,
                     transformed, native, activeMode, switchTo, syncToolbar}) => {
  const root = viewer.shadowRoot;
  // A fixed-size OSR surface may enter presentation without resizing the
  // host window. Chromium normally applies this fit from a resize observer.
  const scroller = root.getElementById('scroller');
  scroller.addEventListener('fullscreenchange', () => {
    if (root.fullscreenElement !== scroller) return;
    requestAnimationFrame(() => {
      if (root.fullscreenElement === scroller && scroller.isConnected)
        viewport.fitToHeight();
    });
  });
  const findLabel = t('查找文档内容', 'Find in document');
  const readLabel = t('双页视图', 'Two-page view');
  const settingsLabel = t('PDF设置', 'PDF settings');
  const passwordLabel = t('文档密码', 'Document password');
  const marks = el('div', 'arupa-pdf-find-marks');
  marks.setAttribute('aria-hidden', 'true');
  overlay.after(marks);

  function style(target, css) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    target.adoptedStyleSheets.push(sheet);
  }
  style(toolbar.shadowRoot, `
    #arupa-find {order:-2; flex:none}
    #arupa-reading {order:7}
    #arupa-word {order:9}
    #arupa-find[aria-expanded=true], #arupa-reading[aria-pressed=true], #more[aria-expanded=true] {
      color:var(--accent); background:var(--doc-selection)}
    #more {transform:rotate(90deg)}
    @media(max-width:900px) {
      #arupa-tabs button {padding:0 10px!important}
      #arupa-word span,#arupa-export span {display:none}
      #end {gap:1px}
    }
    @media(max-width:610px) {
      #arupa-tabs button {padding:0 5px!important}
      #arupa-word,#arupa-export {display:none}
    }
    @media(max-width:510px) {
      #arupa-find,#arupa-reading {min-width:26px; width:26px; padding:0}
      #center {gap:1px}
      #arupa-tabs button {padding:0 3px!important}
    }
    @media(max-width:460px) {
      #arupa-tabs {min-width:0; overflow:auto; scrollbar-width:none}
      #arupa-tabs button {padding:0 2px!important}
      #center {scrollbar-width:thin}
      #center #fit,#center #rotate {--cr-icon-button-size:26px}
      #arupa-previous,#arupa-next {min-width:26px; width:26px}
      #zoom-controls cr-icon-button {--cr-icon-button-size:26px}
    }
  `);
  style(root, `
    #arupa-pdf-find-marks {position:absolute; inset:0; pointer-events:none; overflow:hidden}
    #arupa-pdf-find-marks span {position:absolute; background:rgba(255,220,25,.48)}
    #arupa-pdf-find-marks .current {background:rgba(255,133,16,.6); outline:1px solid #f68c20}
    :is(#arupa-reading-menu,#arupa-find-box) {position:absolute; z-index:5; top:calc(var(--strip)*2 + 8px);
      right:10px; background:var(--doc-surface); border:1px solid var(--edge); border-radius:12px;
      box-shadow:0 3px 18px #151e391a; color:var(--ink); font:var(--ui-font);
      color-scheme:inherit; box-sizing:border-box; max-width:calc(100% - 20px); padding:6px}
    :is(#arupa-reading-menu,#arupa-find-box)[hidden] {display:none}
    :is(#arupa-reading-menu,#arupa-find-box) button {display:flex; border:0;
      align-items:center; height:32px; border-radius:7px; font:inherit; color:var(--icon);
      background:transparent; cursor:pointer}
    :is(#arupa-reading-menu,#arupa-find-box) button:is(:enabled:hover,[aria-pressed=true],[aria-checked=true]) {
      background:var(--doc-selection); color:var(--accent)}
    :is(#arupa-reading-menu,#arupa-find-box) button:focus-visible {outline:2px solid var(--accent)}
    #arupa-reading-menu {width:188px; overflow:auto; max-height:calc(100% - var(--strip) - 16px)}
    #arupa-reading-menu button {width:100%; justify-content:flex-start; padding:0 10px; gap:8px; height:36px}
    #arupa-reading-menu button[aria-checked=true]::after {content:"✓"; margin-left:auto}
    #arupa-reading-menu button:disabled {opacity:.45; cursor:default}
    #arupa-reading-menu button svg {width:16px; height:16px}
    #arupa-reading-menu h3 {font-size:13px; margin:7px 10px 5px}
    #arupa-document-security {border:solid 1px var(--edge); border-radius:15px; padding:22px;
      width:min(340px,calc(100% - 56px)); box-sizing:border-box; color:var(--ink);
      box-shadow:0 8px 25px #151e3920; font:var(--ui-font); background:var(--doc-surface); color-scheme:inherit}
    #arupa-document-security::backdrop {background:#0a11352b}
    #arupa-document-security h2 {font-size:16px; margin:0 0 12px}
    #arupa-document-security p {line-height:1.6; margin:8px 0}
    #arupa-document-security p:last-child {color:var(--muted)}
    #arupa-document-security button {display:block; margin:18px 0 0 auto; border:0; padding:7px 21px;
      font:inherit; background:var(--doc-primary); border-radius:7px; color:white; cursor:pointer}
    #arupa-find-box {display:flex; align-items:center; gap:2px; width:400px}
    #arupa-find-box input {min-width:0; width:100%; height:30px; padding:0 6px; border:0;
      color:inherit; background:transparent; font:inherit; outline:none; border-bottom:2px solid transparent}
    #arupa-find-box input:focus {border-color:var(--accent)}
    #arupa-find-box button {justify-content:center; flex:none; width:30px; padding:0}
    #arupa-find-box button:disabled {opacity:.35; cursor:default}
    #arupa-find-box svg {width:17px; height:17px}
    #arupa-find-count {font-size:12px; color:var(--muted); padding:0 4px; white-space:nowrap}
    #arupa-find-count[data-error] {color:var(--doc-error)}
    @media(max-width:350px) {#arupa-find-box button {width:24px}}
  `);

  const find = tool('arupa-find', 'find', findLabel, () => {
    if (box.hidden) openFind();
    else reset();
  });
  const read = tool('arupa-reading', 'list', readLabel, () => native('twoPageViewButton')?.click());
  read.querySelector('path').setAttribute('d', 'M3 4h18a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM12 4v16M5 9h4M5 12h3m7-3h4m-4 3h3');
  const twoPage = native('twoPageViewButton');
  const spread = () => viewport.twoUpViewEnabled?.() === true;
  const row = page => page - page % 2;
  let single, preferred, transition;

  // PDFium lays out 1+2, 3+4, etc. Chromium's fitToPage uses the width of
  // the whole document but the height of just one page. Use the taller page
  // for mixed portrait / landscape pairs. Chromium owns resize and zoom.
  function fitSpread(page) {
    const first = row(page);
    const taller = first+1 < toolbar.docLength &&
        viewport.getPageScreenRect(first+1).height > viewport.getPageScreenRect(first).height;
    viewport.fitToPage({page:taller ? first+1 : first});
    toolbar.forceFit?.('fit-to-page');
  }
  function checkSpreadHeight() {
    if (!spread() || viewport.fittingType !== 'fit-to-page' || !viewport.size?.height ||
        !viewer.isConnected || root.fullscreenElement) return;
    // Chromium can pick the shorter half of a mixed spread when resizing
    // #main (also when opening the sidebar). Leave normal fits, user pan
    // and manual zoom alone.
    const first = row(viewport.getMostVisiblePage());
    if (first+1 < toolbar.docLength && [first, first+1].some(page =>
        viewport.getPageScreenRect(page).height > viewport.size.height+1)) fitSpread(first);
  }
  new ResizeObserver(checkSpreadHeight).observe(scroller.parentElement);
  toolbar.addEventListener('fit-to-changed', event => {
    if (event.detail === 'fit-to-page' && spread()) requestAnimationFrame(checkSpreadHeight);
  });
  // Chromium updates its viewport coordinates synchronously, including for
  // remote scrolling. A deferred correction could move a newer destination.
  function reveal(page, unitRect) {
    if (!unitRect) return;
    const rect = viewport.getPageScreenRect(page);
    const [left, top, right, bottom] = transformed(unitRect);
    const width = scroller.clientWidth, height = scroller.clientHeight;
    if (!width || !height) return;
    // Leave visible hits in place. For a region larger than the viewport,
    // keep the start of the region in view.
    const offset = (start, end, size) => start >= 0 && end <= size ? 0 :
        start - Math.max(0, Math.min(size / 3, (size - (end - start)) / 2));
    const x = offset(rect.x + rect.width * left, rect.x + rect.width * right, width);
    const y = offset(rect.y + rect.height * top, rect.y + rect.height * bottom, height);
    if (x || y) viewport.scrollBy({x, y});
  }
  function navigate(page, unitRect) {
    transition = undefined;
    preferred = {page, unitRect};
    if (spread() && viewport.fittingType === 'fit-to-page') fitSpread(page);
    else {
      if (!unitRect || viewport.getMostVisiblePage() !== page) viewport.goToPage(page);
      reveal(page, unitRect);
    }
  }
  function layoutChange(enable) {
    if (!toolbar.docLength || !viewport.fitToPage) return;
    let page = viewport.getMostVisiblePage();
    if (enable) {
      const rect = viewport.getPageScreenRect(page);
      single = {page, fit:viewport.fittingType, zoom:viewport.getZoom(),
        top:rect.y / rect.height, x:viewport.position.x, angle:viewport.getClockwiseRotations()};
      preferred = {page};
    } else if (preferred && row(preferred.page) === row(page)) {
      // The two pages can be equally visible. Keep the requested member of
      // the pair, especially when toggling twice from an even page number.
      page = preferred.page;
    }
    transition = {enable, page};
  }
  toolbar.addEventListener('two-up-view-changed', event => layoutChange(event.detail), true);
  toolbar.addEventListener('rotate-left', () => {
    if (spread() && viewport.fittingType === 'fit-to-page')
      transition = {enable:true, page:viewport.getMostVisiblePage(), rotation:true};
  }, true);
  viewer.addEventListener('change-page', event => {
    const page = event.detail?.page;
    if (!spread() || !Number.isInteger(page) || page < 0 || page >= toolbar.docLength) return;
    transition = undefined;
    preferred = {page};
    if (viewport.fittingType === 'fit-to-page') fitSpread(page);
  });
  for (const name of ['zoom-in', 'zoom-out', 'zoom-changed', 'fit-to-changed'])
    toolbar.addEventListener(name, () => { transition = undefined; });

  function applyLayout(change) {
    const {enable, page} = change;
    if (!viewer.isConnected || spread() !== enable || page >= toolbar.docLength) return;
    if (enable) {
      fitSpread(page);
    } else if (single) {
      const {fit, zoom, top, x, angle} = single;
      if (['fit-to-width','fit-to-height','fit-to-page'].includes(fit)) {
        viewport.setFittingType(fit, {page});
        toolbar.forceFit?.(fit);
      } else {
        viewport.setZoom(zoom);
        toolbar.forceFit?.('fit-to-width');
        viewport.goToPage(page);
      }
      if (page === single.page && angle === viewport.getClockwiseRotations()) {
        const rect = viewport.getPageScreenRect(page);
        viewport.setPosition({x, y:viewport.position.y + rect.y - top*rect.height});
      }
      if (page === preferred?.page) reveal(page, preferred.unitRect);
    }
    syncToolbar();
  }

  // A native layout change is asynchronous. PDFium sends a goToPage after
  // applying the new dimensions, which can reset the saved page or offset.
  // Let Chromium process it first. Never consume or synthesize plugin events.
  function pageRestored() {
    const change = transition;
    if (!change) return;
    requestAnimationFrame(() => {
      if (transition !== change || spread() !== change.enable) return;
      transition = undefined;
      applyLayout(change);
      if (!change.enable) single = undefined;
    });
  }
  function syncView() {
    read.hidden = !twoPage || twoPage.hidden;
    read.disabled = !!twoPage?.disabled;
    read.setAttribute('aria-pressed', String(twoPage?.getAttribute('aria-checked') === 'true'));
    if (transition && !transition.rotation && transition.enable === spread())
      applyLayout(transition);
  }
  syncView();
  if (twoPage) new MutationObserver(syncView).observe(twoPage, {
    attributes:true, attributeFilter:['aria-checked','disabled','hidden'],
  });
  native('end').prepend(find);
  native('center').append(read);
  const menu = el('div', 'arupa-reading-menu');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', settingsLabel);
  const security = el('dialog', 'arupa-document-security');
  security.setAttribute('aria-label', passwordLabel);
  const facts = el('div', 'arupa-security-status');
  facts.setAttribute('role', 'status');
  security.append(el('h2', '', passwordLabel), facts,
      button('arupa-security-close', t('关闭', 'Close'), () => security.close()));
  let checking;
  security.addEventListener('close', () => checking?.abort());
  async function documentSecurity() {
    checking?.abort();
    checking = new AbortController();
    const {signal} = checking;
    facts.textContent = t('正在读取文档信息…', 'Reading document information…');
    security.showModal();
    try {
      const info = await request('documentInfo', {}, signal);
      signal.throwIfAborted();
      const {encrypted, signed, restricted} = info;
      if (![encrypted, signed, restricted].every(value => typeof value === 'boolean')) throw Error();
      facts.replaceChildren(
          el('p', '', encrypted ? t('文档已加密', 'Encrypted') : t('文档未加密', 'Not encrypted')),
          el('p', '', signed ? t('含数字签名', 'Digitally signed') : t('无数字签名', 'No digital signature')),
          el('p', '', restricted ? t('文档权限受限', 'Restricted permissions') : t('文档权限未受限', 'No permission restrictions')),
          el('p', '', t('当前查看器不支持设置、更改或移除文档密码。',
                        'This viewer cannot set, change or remove document passwords.')));
    } catch {
      if (!signal.aborted) facts.textContent = t('暂时无法读取文档安全信息。', 'Security information unavailable.');
    }
  }
  const box = el('div', 'arupa-find-box');
  box.setAttribute('role', 'search');
  box.setAttribute('aria-label', findLabel);
  const query = el('input', 'arupa-find-input');
  query.placeholder = findLabel;
  query.setAttribute('aria-label', findLabel);
  query.autocomplete = 'off';
  query.spellcheck = false;
  // PDFium accepts at most 512 bytes for a UTF-8 search term.
  query.maxLength = 512;
  const count = el('span', 'arupa-find-count');
  count.setAttribute('role', 'status');
  const sensitive = button('arupa-find-case', 'Aa', () => {
    sensitive.setAttribute('aria-pressed', String(!matchCase()));
    search();
  });
  sensitive.title = t('区分大小写', 'Match case');
  sensitive.setAttribute('aria-label', sensitive.title);
  sensitive.setAttribute('aria-pressed', 'false');
  const matchCase = () => sensitive.getAttribute('aria-pressed') === 'true';
  const prev = tool('arupa-find-prev', 'back', t('上一个', 'Previous match'), () => step(-1));
  const next = tool('arupa-find-next', 'next', t('下一个', 'Next match'), () => step(1));
  const close = tool('arupa-find-close', 'close', t('关闭查找', 'Close find'), reset);
  box.append(query, count, sensitive, prev, next, close);
  root.append(menu, box, security);

  let timer, task, frame, cursor = -1, limited = false;
  // Only remember committed input and the match index in this viewer. Closing
  // the bar always releases search results, marks and in-flight requests.
  let composing = false, lastTerm = '', lastIndex = -1;
  const hits = [];
  const pages = new Map();
  function clearSearch() {
    clearTimeout(timer);
    task?.abort();
    task = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    pages.clear();
    hits.length = 0;
    cursor = -1;
    limited = false;
    marks.replaceChildren();
    status('');
  }
  function reset() {
    closeMenu();
    box.hidden = true;
    find.setAttribute('aria-expanded', 'false');
    clearSearch();
    composing = false;
    query.value = '';
  }
  function openFind(delta = 0) {
    closeMenu();
    if (activeMode() !== 'home') switchTo('home');
    if (activeMode() !== 'home') return;
    find.setAttribute('aria-expanded', 'true');
    if (box.hidden) {
      box.hidden = false;
      query.value = lastTerm;
      if (lastTerm) search(lastIndex < 0 ? 0 : lastIndex + delta);
    }
    query.focus();
    query.select();
  }
  function status(text, error = false) {
    prev.disabled = next.disabled = cursor < 0;
    const total = String(hits.length) + (limited ? '+' : '');
    count.textContent = text ?? ((cursor + 1) + '/' + total + (task ? '…' : ''));
    count.title = limited ? t('仅显示部分结果', 'Showing partial results') : count.textContent;
    count.toggleAttribute('data-error', error);
  }
  function step(delta) {
    if (cursor >= 0) selectHit(cursor + delta);
  }
  function selectHit(index) {
    cursor = lastIndex = (index + hits.length) % hits.length;
    const {page, unitRect} = hits[cursor][0];
    navigate(page, unitRect);
    status();
    layout();
  }
  function layout() {
    if (frame || !hits.length || box.hidden) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const fragment = document.createDocumentFragment();
      const height = marks.clientHeight;
      for (const [page, indices] of pages) {
        if (page >= toolbar.docLength) continue;
        const rect = viewport.getPageScreenRect(page);
        if (rect.y >= height || rect.y + rect.height <= 0) continue;
        for (const index of indices) {
          for (const region of hits[index]) {
            const [l, top, r, b] = transformed(region.unitRect);
            const mark = el('span');
            if (index === cursor) mark.className = 'current';
            mark.style.left = (rect.x + rect.width * l) + 'px';
            mark.style.top = (rect.y + rect.height * top) + 'px';
            mark.style.width = rect.width * (r - l) + 'px';
            mark.style.height = rect.height * (b - top) + 'px';
            fragment.append(mark);
          }
        }
      }
      marks.replaceChildren(fragment);
    });
  }

  function search(target) {
    if (box.hidden || composing) return;
    clearSearch();
    const term = lastTerm = query.value;
    if (target === undefined) lastIndex = -1;
    if (!term) return;
    if (new TextEncoder().encode(term).length > 512) {
      status(t('关键词过长', 'Too long'), true);
      return;
    }
    status('…');
    timer = setTimeout(() => scan(term, target ?? 0), 160);
  }
  async function scan(term, target) {
    const total = toolbar.docLength;
    if (!total) return status(t('尚未加载', 'Not ready'), true);
    task = new AbortController();
    const {signal} = task;
    let remaining = 8192;
    try {
      for (let page = 0; page < total; ++page) {
        const result = await request('search', {page, term, matchCase:matchCase()}, signal);
        signal.throwIfAborted();
        const indices = [];
        limited ||= result.truncated;
        for (const match of result.matches) {
          if (!match.length || !match.every(r => r.page === page &&
              r.unitRect?.length === 4 && r.unitRect.every(Number.isFinite))) continue;
          if (match.length > remaining) {
            remaining = 0;
            break;
          }
          remaining -= match.length;
          indices.push(hits.length);
          hits.push(match);
        }
        if (indices.length) {
          pages.set(page, indices);
          // Do not jump through match 1 when restoring a later result. A
          // wraparound needs the final count, so defer it until scan finishes.
          if (cursor === -1 && target >= 0 && target < hits.length) selectHit(target);
          else if (cursor >= 0) status();
          layout();
        }
        if (!remaining) {
          limited = true;
          break;
        }
      }
      task = undefined;
      if (hits.length && cursor === -1) return selectHit(target);
      status(hits.length ? undefined : t('未找到', 'No matches'));
    } catch (e) {
      if (signal.aborted) return;
      clearSearch();
      status(e.message === 'permission' ? t('受限', 'Restricted') : t('查找失败', 'Find failed'), true);
    }
  }

  function closeMenu() {
    menu.hidden = true;
    more?.setAttribute('aria-expanded', 'false');
  }

  // Match the native toolbar's commands. In particular, clicking its original
  // show-annotations button updates Chromium's own state as well as the plugin.
  const more = native('more');
  const tools = root.getElementById('arupa-pdf-tools')?.shadowRoot;
  const glyphs = {
    password:'M6 10V8a6 6 0 0 1 12 0v2M4 10h16v11H4ZM12 14v3',
    annotations:'M3 4h18v13H9l-6 4ZM8 10h8m-4-4v8',
    present:'M3 5h18v14H3ZM10 9l5 3-5 3Z',
    properties:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM12 11v6m0-10v.5',
    settings:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0ZM18 17a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0Z',
  };
  function add(id, label, run, checked, disabled = false) {
    const option = button('arupa-read-' + id, label, () => {
      closeMenu();
      run();
    });
    option.disabled = disabled;
    option.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (checked !== undefined) option.setAttribute('aria-checked', String(checked));
    if (glyphs[id]) {
      const icon = read.querySelector('svg').cloneNode(true);
      icon.querySelector('path').setAttribute('d', glyphs[id]);
      option.prepend(icon);
    }
    menu.append(option);
  }
  function viewOptions() {
    const send = (name, detail) => toolbar.dispatchEvent(new CustomEvent(name, {detail}));
    function fit(type) {
      send('fit-to-changed', type);
      toolbar.forceFit?.(type);
    }
    add('actual', t('实际大小', 'Actual size'), () => send('zoom-changed', 100));
    add('width', t('适合宽度', 'Fit to width'), () => fit('fit-to-width'));
    add('page', t('适合页面', 'Fit to page'), () => fit('fit-to-page'));
    if (!read.hidden)
      add('two', readLabel, () => read.click(), read.getAttribute('aria-pressed') === 'true', read.disabled);
    const show = native('show-annotations-button');
    if (show && !show.disabled)
      add('show', t('显示文档批注', 'Show annotations'), () => show.click(),
          show.getAttribute('aria-checked') === 'true');
  }
  function moreOptions() {
    add('password', passwordLabel, documentSecurity);
    const comments = native('arupa-tools-button');
    if (comments) add('annotations', t('注解', 'Comments'), () => {
      if (activeMode() !== 'annotations') switchTo('annotations');
      else if (!viewer.hasAttribute('data-comments')) tools?.getElementById('annotations-tab')?.click();
    }, undefined, comments.disabled);
    const present = native('presentButton');
    if (present && !present.disabled && document.fullscreenEnabled)
      add('present', t('播放', 'Present'), () => present.click());
    const properties = native('properties-button');
    if (properties && !properties.disabled)
      add('properties', t('文档属性', 'Document properties'), () => properties.click());
    add('settings', settingsLabel, () => openMenu(true));
  }
  function openMenu(settings = false) {
    reset();
    menu.replaceChildren();
    if (settings) {
      menu.append(el('h3', '', t('当前文档显示设置', 'Current document view')));
      viewOptions();
    } else {
      moreOptions();
    }
    menu.setAttribute('aria-label', settings ? settingsLabel : more.getAttribute('aria-label') || t('更多','More'));
    menu.hidden = false;
    more.setAttribute('aria-expanded', 'true');
    const bounds = more.getBoundingClientRect();
    const view = viewer.getBoundingClientRect();
    const right = view.right - bounds.right;
    menu.style.right = Math.max(8, Math.min(view.width - menu.offsetWidth - 8, right)) + 'px';
    menu.style.top = (bounds.bottom - view.top + 4) + 'px';
    // Keep the underlying PDF selection intact for mouse-triggered markup.
    if (more.matches(':focus-visible')) menu.querySelector('button:enabled')?.focus({preventScroll:true});
  }
  more?.setAttribute('aria-haspopup', 'menu');
  more?.addEventListener('click', e => {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (menu.hidden) openMenu();
    else closeMenu();
  }, true);
  menu.addEventListener('mousedown', e => e.preventDefault());
  document.addEventListener('pointerdown', e => {
    if (!menu.hidden && !e.composedPath().includes(menu) && !e.composedPath().includes(more)) closeMenu();
  }, true);
  window.addEventListener('resize', closeMenu);
  menu.addEventListener('keydown', e => {
    if (e.key === 'Tab') return closeMenu();
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    e.stopPropagation();
    const items = [...menu.querySelectorAll('button:enabled')];
    if (!items.length) return;
    const nextIndex = items.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1);
    items[(nextIndex + items.length) % items.length].focus();
  });
  query.addEventListener('compositionstart', () => {
    composing = true;
    clearSearch();
  });
  query.addEventListener('input', e => {
    if (e.isComposing || composing) clearSearch();
    else search();
  });
  query.addEventListener('compositionend', () => {
    composing = false;
    search();
  });
  query.addEventListener('keydown', e => {
    if (composing || e.isComposing || e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    step(e.shiftKey ? -1 : 1);
  });
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || composing || e.isComposing || e.altKey || document.fullscreenElement || security.open) return;
    if (e.key === 'Escape' && (!menu.hidden || !box.hidden)) {
      const control = box.hidden ? more : find;
      reset();
      control.focus({preventScroll:true});
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
      openFind();
      if (box.hidden) return;
    } else if ((e.ctrlKey || e.metaKey) ? e.key.toLowerCase() === 'g' : e.key === 'F3') {
      const delta = e.shiftKey ? -1 : 1;
      if (box.hidden) openFind(delta);
      else if (!query.value) query.focus();
      else step(delta);
      if (box.hidden) return;
    } else return;
    e.preventDefault();
  });
  reset();
  return {reset, layout, navigate, pageRestored};
};
