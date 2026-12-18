// Loaded by ViewerBootstrap in the internal, document-bound Chromium PDF viewer.
// Do not expose a generic file or plugin bridge to the outer browsing context.
(() => {
  'use strict';

  const adapter = pdfViewerAdapterV1(() => reading?.pageRestored());
  if (!adapter) return;
  const {strings, stream, viewport, request, bytes} = adapter;
  const zh = /^zh/i.test(strings.language);
  const t = (cn, en) => zh ? cn : en;
  const saveCopyLabel = t('保存副本', 'Save copy');
  let markup, converter, reading, textPanel, inline;
  // Old SDKs may report success while dropping Type 3 glyphs on serialization.
  // Require an explicit native capability even for single-object replacement.
  const supportsInline = strings.pdfInlineTextEditing === true;
  const messages = {
    removed_page:t('此页已从副本中删除，请先撤销删除或打开已保存的副本。',
        'This page was removed. Undo the deletion or open the saved copy first.'),
    unsupported_form:t('包含表单的页面暂不支持拆分或合并。','Cannot split or merge forms.'),
    font_unavailable:t('本机没有能嵌入并覆盖所选字符的字体，请更换字体或文字。','No embeddable local font covers this text. Change the font or characters.'),
    text_verification_failed:t('副本重新读取后文字与预期不符，已停止保存。原文件未修改。','Reopened text did not match the edit. No file was written.'),
    text_unavailable:t('原文字体、字形或边界不兼容。请缩短内容或使用插入文字。','Incompatible font or bounds. Shorten the text or use Insert text.'),
    no_text:t('所选页没有可提取的文字，扫描件需先识别文字。','No text layer. Scanned pages need OCR first.'),
    long_too_large:t('长图超限，请少选几页或使用分页导图。','Image too large. Select fewer pages or export individual images.'),
    picker: t('无法打开文件选择器，请在完整的 PDF 标签页中重试。', 'File picker unavailable. Open the PDF in a full tab and try again.'),
    denied: t('无法打开该链接，请直接点击有效的 HTTP 或 HTTPS 链接。','Cannot open this link. Click a valid HTTP or HTTPS link directly.'),
    unavailable: t('文档暂不可用，请稍后重试。', 'Document unavailable. Try again shortly.'),
    permission: t('受保护或带签名的文件不支持此操作。', 'This operation is restricted for protected or signed documents.'),
    too_large: t('文件、选区或图像过大，无法完成操作。', 'The document, selection or image is too large.'),
    invalid: t('操作无效，请检查所选文字或页面。', 'Check your text or page selection.'),
    no_selection: t('请先在 PDF 中选中文字。', 'Select text in the PDF first.'),
    failed: t('操作失败，原文档保持不变。', 'Could not complete the operation. The original is unchanged.'),
    io: t('无法保存文件，请检查文件权限和磁盘空间。', 'Cannot save. Check file permissions and available space.'),
    timeout: t('文档处理超时，请重试。', 'The operation timed out. Try again.'),
    note: t('请填写注解，最多 4096 字节。', 'Enter a comment of up to 4096 UTF-8 bytes.'),
    draft: t('请先添加或取消当前注解。', 'Add or cancel the current comment first.'),
    textDraft: t('请先应用原文修改，或按 Esc 放弃。', 'Apply the text change first or press Esc to discard it.'),
    print: t('请先保存副本，再打开该副本打印修改后的内容。', 'Save a copy and open it to print the edited document.'),
    printCopy: t('请打开已保存的副本，打印修改后的内容。', 'Open the saved copy to print the edited document.'),
  };
  const kinds = {
    Highlight: t('高亮', 'Highlight'), Underline: t('下划线', 'Underline'),
    StrikeOut: t('删除线', 'Strikeout'), Text: t('注解', 'Comment'),
  };
  const encoder = new TextEncoder();
  let viewer, toolbar, panel, overlay, scroller, readingFeedback;
  let caps, mode = 'annotations', busy = false, draft = null, existing = [], truncated = false;
  let original, current, saved, writing = false;
  let exportController;
  const undo = [], redo = [];
  const selected = new Set();
  let anchor = 0, dragging = false;
  const layoutChanged = () => current && (
      current.order.length !== original.order.length ||
      current.order.some((p, i) => i !== p || current.rotations[p] !== 0));
  const hasChanges = () => current && (current.annotations.length || current.textEdits.length || layoutChanged());
  const dirty = () => !!(hasChanges() && current !== saved);
  const pendingDraft = () => draft ? 'draft' : (textPanel.pending() || inline?.pending()) ? 'textDraft' : null;
  const hasUnsavedChanges = () => dirty() || inline?.pending() || textPanel.pending() || !!(draft && byId('note-text').value.trim());
  const error = key => new Error(key);

  const el = (tag, id, text) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    if (text) node.textContent = text;
    return node;
  };
  const button = (id, text, action) => {
    const node = el('button', id, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };
  const byId = id => panel.shadowRoot.getElementById(id);
  let hideHint;
  const hint = (text = '', failed = false) => {
    clearTimeout(hideHint);
    // Keep the reader and its viewport in place while saving from Home or Edit.
    const status = panel.hidden ? readingFeedback : byId('status');
    (panel.hidden ? byId('status') : readingFeedback).hidden = true;
    (panel.hidden ? readingFeedback : byId('message')).textContent = text;
    status.hidden = !text;
    status.classList.toggle('error', failed);
    // The status now floats over the document. Keep progress and capability
    // errors visible, but clear transient feedback once the action is done.
    if (text && (caps || panel.hidden)) hideHint = setTimeout(() => {
      if (!busy && !writing) hint();
    }, 5000);
  };
  function fail(reason) {
    if (reason?.name === 'AbortError') {
      hint();
      return;
    }
    const key = Object.hasOwn(messages, reason?.message) ? reason.message : 'failed';
    hint(messages[key], true);
  }
  let loadingTools = false;
  async function run(action, {preflight = false} = {}) {
    if (busy) return;
    busy = true;
    loadingTools = preflight;
    hint();
    update();
    try {
      await action();
    } catch (e) {
      fail(e);
    } finally {
      loadingTools = false;
      busy = false;
      update();
    }
  }

  function update() {
    const enabled = caps && (caps.canAnnotate || caps.canOrganize || caps.canExport);
    const editing = !!hasChanges();
    const locked = busy || !!pendingDraft();
    byId('work').hidden = !enabled;
    byId('history').hidden = !enabled || !caps.canAnnotate && !caps.canOrganize;
    byId('save').disabled = locked || !editing;
    byId('undo').disabled = locked || !undo.length;
    byId('redo').disabled = locked || !redo.length;
    byId('close').disabled = !!draft;
    byId('annotation-tools').hidden = !caps?.canAnnotate;
    byId('pages-tab').hidden = !caps?.canOrganize && !caps?.canExport;
    byId('reorder').hidden = !caps?.canOrganize;
    byId('export').hidden = !caps?.canExport;
    byId('export').disabled = busy || !selected.size || !!draft;
    const exportLabel = selected.size > 1 ?
        t('导出 PNG 压缩包', 'Export PNGs as ZIP') : t('导出 PNG', 'Export PNG');
    byId('export').querySelector('span').textContent = byId('export').title = exportLabel;
    byId('export').setAttribute('aria-label', exportLabel);
    byId('note-form').hidden = !draft;
    for (const node of byId('annotation-tools').querySelectorAll('button')) node.disabled = busy || !!draft;
    for (const node of byId('reorder').querySelectorAll('button')) node.disabled = busy || !selected.size;
    byId('add-note').disabled = busy;
    byId('cancel-note').disabled = busy;
    byId('select-all').disabled = byId('page-range-button').disabled = busy || !current;
    const range = byId('page-range-popover');
    if ((busy || mode !== 'pages' || panel.hidden) && range.matches(':popover-open'))
      range.hidePopover();
    byId('pages-tab').disabled = busy || !!draft;
    byId('annotations-tab').disabled = busy || !!draft;
    byId('annotations').hidden = mode !== 'annotations';
    byId('pages').hidden = mode !== 'pages';
    converter.update(!!caps?.canExport && mode==='conversion', busy || !!draft);
    textPanel.update();
    byId('extract').disabled = byId('split').disabled = busy || !selected.size;
    byId('delete-pages').disabled = busy || !selected.size || selected.size===current?.order.length;
    byId('insert-blank').disabled = busy || current?.order.length>=1000;
    byId('insert-pdf').disabled = busy || !!current?.external || current?.order.length>=1000;
    byId('insert-pdf').title = current?.external ? t('另存并打开副本后可继续合并。','Save and reopen the copy to merge more files.') : t('插入 PDF','Insert PDF');
    syncToolbar();
    byId('count').textContent = t('已选 ', 'Selected ') + selected.size + ' / ' + (current?.order.length || 0);
    const all = selected.size === current?.order.length;
    byId('select-all').textContent = byId('select-all').title =
        all ? t('取消全选', 'Deselect all') : t('全选', 'Select all');
    byId('select-all').setAttribute('aria-pressed', all ? 'true' : selected.size ? 'mixed' : 'false');
    byId('page-range-button').setAttribute('aria-label',
        byId('page-range-button').title + ' · ' + byId('count').textContent);
  }

  function show(tab) {
    mode = tab;
    update();
    if (tab === 'pages') renderGrid();
    else if (tab === 'objects') textPanel.load();
    else if (tab === 'annotations') renderList();
  }

  function openPanel() {
    panel.hidden = false;
    update();
  }

  function closePanel() {
    panel.hidden = true;
    hint();
    update();
  }

  function showTools(tab = mode, background = false) {
    if (!background) {
      mode = tab;
      openPanel();
    }
    if (caps) {
      hint();
      show(tab);
      return;
    }
    run(async () => {
      hint(t('正在读取文档…', 'Reading document…'));
      // Viewer bootstrap can precede the plugin's final document load event.
      // Retry only the read-only preflight, never a mutation or export.
      let info;
      for (let attempt = 0; ; ++attempt) {
        try {
          info = await request('state');
          break;
        } catch (e) {
          if (e.message !== 'unavailable' || attempt >= 30 || adapter.progress < 0 ||
              attempt > 0 && adapter.progress === 100) throw e;
          await new Promise(resolve => setTimeout(resolve, 200));
          if ((!background && panel.hidden) || !adapter.connected) return;
        }
      }
      if (info.pageCount > 1000) throw error('too_large');
      if (!Number.isInteger(info.pageCount) || info.pageCount < 1) throw error('unavailable');
      if (!info.canAnnotate && !info.canOrganize && !info.canExport) throw error('permission');
      original = {
        order: Array.from({length: info.pageCount}, (_, i) => i),
        rotations: Array(info.pageCount).fill(0),
        annotations: [], textEdits: [], extra: {}, external: null,
      };
      caps = info;
      current = saved = original;
      anchor = viewport?.getMostVisiblePage?.() || 0;
      selected.add(anchor);
      if (!background) show(tab==='annotations' && !info.canAnnotate ? 'pages' : tab);
      hint();
      if (info.canAnnotate) {
        const list = await request('list');
        existing = list.annotations || [];
        truncated = !!list.truncated;
        renderList();
      }
      const kind = pendingPlacement;
      if (kind && info.canAnnotate) {
        // The modal may only open after run() releases the preflight lock.
        setTimeout(() => {
          if (activeMode() === 'annotations' && adapter.connected) markup.place(kind);
        }, 0);
      }
    }, {preflight: true}).finally(() => { pendingPlacement = undefined; });
  }

  function change(next) {
    undo.push(current);
    redo.length = 0;
    current = next;
    refresh();
  }

  function history(from, to) {
    if (busy || pendingDraft() || !from.length) return;
    if (inline?.isEditing()) inline.cancel();
    to.push(current);
    current = from.pop();
    const ids = new Set(current.order);
    for (const page of selected) if (!ids.has(page)) selected.delete(page);
    if (!ids.has(anchor)) selectOnly([current.order[0]]);
    refresh();
  }

  // The reader addresses positions. PDFium edits, marks, links and thumbnails
  // always refer to the same source page, including during undo and redo.
  let displayOrder, requestedOrder, positions, orderTicket = 0;
  const sourceAt = position => displayOrder?.[position] ?? position;
  const positionOf = source => positions?.[source] ?? source;
  const sourceViewport = Object.assign(Object.create(viewport), {
    sourceAt, positionOf,
    getMostVisiblePage: () => sourceAt(viewport.getMostVisiblePage()),
    getPageAtPoint: point => sourceAt(viewport.getPageAtPoint(point)),
    getPageScreenRect: source => viewport.getPageScreenRect(positionOf(source)),
  });
  const sameOrder = (a,b) => a === b || (a?.length === b.length && b.every((page,i) => a[i] === page));
  const canReorder = () => current.order.length === original.order.length && current.order.every(p => p >= 0);
  async function syncReadingOrder() {
    if (!caps?.liveReadingOrder) return;
    // Inserted and removed pages require a composed document. Restore the
    // complete native source in that case and retain the exact copy preview.
    const order = canReorder() ? current.order : original.order;
    if (sameOrder(requestedOrder || original.order, order)) return;
    requestedOrder = order;
    const ticket = ++orderTicket;
    try {
      await request('readingOrder', {order});
    } catch (reason) {
      if (ticket === orderTicket) {
        requestedOrder = displayOrder;
        fail(reason);
      }
      return;
    }
    if (ticket !== orderTicket || !adapter.connected) return;
    displayOrder = order;
    positions = [];
    order.forEach((page,i) => { positions[page] = i; });
    reading.reset();
    const thumbnails = viewer.shadowRoot.getElementById('sidenav')?.shadowRoot?.querySelector('viewer-thumbnail-bar');
    thumbnails?.setReadingOrder?.(order);
    renderList();
    syncCopyBar();
    syncPageButtons();
    inline?.refresh();
    layoutMarks();
  }

  function refresh() {
    syncReadingOrder();
    hint();
    if (panel.hidden) update();
    else show(mode);
    inline?.refresh();
    layoutMarks();
  }

  // Selection coordinates remain in the document's original page space.
  // Resolve each region against its displayed sheet before applying view rotation.
  function transformed(rect) {
    let [x, y, right, bottom] = rect;
    const steps = viewport?.getClockwiseRotations?.() || 0;
    for (let i = 0; i < steps; ++i) [x, y, right, bottom] = [1-bottom, x, 1-y, right];
    return [x, y, right, bottom];
  }

  let scheduled = 0;
  function layoutMarks() {
    reading?.layout();
    if (current?.textEdits.length || previews.size) layoutPreviews();
    if (!scheduled && (current?.annotations.length || overlay.childElementCount))
      scheduled = requestAnimationFrame(paintMarks);
  }

  function paintMarks() {
    scheduled = 0;
    const fragment = document.createDocumentFragment();
    const pages = new Map();
    const present = new Set(current.order);
    for (const item of current.annotations) {
      for (const region of item.regions) {
        if (!region.unitRect || !present.has(region.page)) continue;
        if (!pages.has(region.page)) pages.set(region.page, sourceViewport.getPageScreenRect(region.page));
        const page = pages.get(region.page);
        if (page.y > overlay.clientHeight || page.y + page.height < 0) continue;
        const [l, top, r, b] = transformed(region.unitRect);
        const mark = el('span');
        const css = mark.style;
        css.position = 'absolute';
        css.left = (page.x + page.width * l) + 'px';
        css.top = (page.y + page.height * top) + 'px';
        css.width = page.width * (r - l) + 'px';
        css.height = page.height * (b - top) + 'px';
        if (item.kind === 'Highlight') css.background = '#ffe84070';
        else if (item.kind === 'Text') {
          mark.textContent = '✎';
          css.cssText += ';background:#ffe840;color:#332300;border-radius:3px;display:grid;place-items:center;overflow:hidden';
          css.fontSize = Math.max(1, Math.floor(Math.min(page.width * (r-l), page.height * (b-top)) * .8)) + 'px';
        } else {
          css.background = '#ff4050';
          css.top = (page.y + page.height * (item.kind === 'Underline' ? b : (top + b)/2)) + 'px';
          css.height = '2px';
        }
        markup.paint(item,region,mark);
        fragment.append(mark);
        if (item.kind === 'Text') break;
      }
    }
    overlay.replaceChildren(fragment);
  }

  function renderList() {
    const nodes = [];
    for (const item of [...current.annotations, ...existing]) {
      const target = item.regions?.find(r => current.order.includes(r.page)) || item;
      if (!current.order.includes(target.page)) continue;
      const kind = Object.hasOwn(kinds, item.kind) ? kinds[item.kind] : t('批注', 'Annotation');
      const row = button('', '', () => reading.navigate(positionOf(target.page), target.unitRect));
      row.append(icon(item.kind), kind, el('small', '', t('第 ' + (positionOf(target.page)+1) + ' 页', 'Page ' + (positionOf(target.page)+1))));
      if (item.text) row.append(el('span', '', item.text));
      nodes.push(markup.renderList(row,item));
    }
    byId('total').textContent = String(nodes.length) + (truncated ? '+' : '');
    if (truncated) nodes.push(el('p', '', t('仅列出部分批注。', 'Only some annotations are shown.')));
    byId('list').replaceChildren(...(nodes.length ? nodes : [el('p', '', t('暂无批注', 'No annotations'))]));
  }

  function capture(kind) {
    run(async () => {
      if (current.annotations.length >= 256) throw error('too_large');
      const info = await request('captureSelection');
      if (!info.regions?.length) throw error('no_selection');
      if (info.regions.some(r => !current.order.includes(r.page))) throw error('removed_page');
      const item = markup.decorate({kind, selectionId: info.selectionId, regions: info.regions});
      if (kind === 'Text') {
        if (!info.noteRegion?.unitRect) throw error('invalid');
        item.regions = [info.noteRegion];
        comments = true;
        draft = item;
        byId('note-text').value = '';
        update();
        byId('note-text').focus();
      } else change({...current, annotations: [...current.annotations, item]});
    });
  }

  function addNote() {
    const text = byId('note-text').value.trim();
    if (!text || encoder.encode(text).length > 4096) return fail(error('note'));
    const item = {...draft, text};
    draft = null;
    change({...current, annotations: [...current.annotations, item]});
  }

  // Request the same thumbnail pixels as Chromium's sidebar. Keep only
  // visible pages resident and bound the number of simultaneous requests.
  let pageTiles;
  const queue = new Set();
  let painting = 0;
  function orientThumbnail(canvas, page) {
    const angle = pageAngle(page);
    canvas.classList.toggle('sideways', angle % 180 !== 0);
    canvas.style.transform = 'rotate(' + angle + 'deg)';
  }
  async function paintThumbnail(tile) {
    tile.pending = true;
    try {
      const page = Number(tile.dataset.page);
      const canvas = el('canvas');
      if (page >= 0) {
        const response = await adapter.thumbnail(page);
        if (!tile.isConnected || !tile.visible) return;
        const data = new ImageData(new Uint8ClampedArray(response.imageData), response.width);
        canvas.width = data.width;
        canvas.height = data.height;
        canvas.getContext('2d').putImageData(data, 0, 0);
      } else if (current.extra[page].source === -1) {
        canvas.width=108;canvas.height=140;
      } else {
        const response=await request('previewExternal',{externalPdf:current.external,page:-2-current.extra[page].source,scale:0.25});
        const bitmap=await createImageBitmap(new Blob([response.data],{type:'image/png'}));
        if (!tile.isConnected || !tile.visible) {bitmap.close();return;}
        canvas.width=bitmap.width;canvas.height=bitmap.height;
        canvas.getContext('2d').drawImage(bitmap,0,0);
        bitmap.close();
      }
      canvas.addEventListener('contextmenu', event => event.preventDefault());
      canvas.style.setProperty('--ratio', canvas.width / canvas.height);
      orientThumbnail(canvas, page);
      tile.firstChild.replaceChildren(canvas);
    } catch {
      tile.firstChild.textContent = t('无缩略图', 'No preview');
    } finally {
      tile.pending = false;
      painting--;
      pump();
    }
  }
  function pump() {
    while (queue.size && painting < 2) {
      const tile = queue.values().next().value;
      queue.delete(tile);
      ++painting;
      paintThumbnail(tile);
    }
  }
  function select(page, event) {
    if (busy) return;
    if (event.shiftKey) {
      const a = current.order.indexOf(anchor), b = current.order.indexOf(page);
      if (!event.ctrlKey && !event.metaKey) selected.clear();
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(current.order[i]);
    } else {
      anchor = page;
      if (event.ctrlKey || event.metaKey) {
        if (selected.has(page)) selected.delete(page);
        else selected.add(page);
      } else {
        selected.clear();
        selected.add(page);
        // The double-click handler fits again after restoring the reading area.
        if (page >= 0 && event.detail !== 2) reading.navigate(positionOf(page));
      }
    }
    highlightTiles();
  }

  function highlightTiles() {
    for (const node of byId('grid').children)
      node.setAttribute('aria-pressed', String(selected.has(Number(node.dataset.page))));
    update();
  }

  function selectAll(toggle = true) {
    if (busy || !current) return;
    if (toggle && selected.size === current.order.length) selected.clear();
    else selectOnly(current.order);
    highlightTiles();
  }

  // Use positions in the current layout, not original page numbers. Imported
  // and blank pages have negative IDs. They are valid selection targets too.
  function selectedRanges() {
    const positions = selectedPages(true);
    const ranges = [];
    for (let i = 0; i < positions.length; ++i) {
      const start = positions[i] + 1;
      while (positions[i + 1] === positions[i] + 1) ++i;
      const end = positions[i] + 1;
      ranges.push(start === end ? String(start) : start + '-' + end);
    }
    return ranges.join(', ');
  }

  function parsePageRanges(text) {
    const total = current.order.length;
    const invalid = t('请输入页码或范围，用逗号分隔。', 'Separate page numbers or ranges with commas.');
    if (!text.trim()) return {error:t('请先输入页码。', 'Enter a page number.')};
    if (text.length > 8192)
      return {error:t('输入过长，请合并连续页码。', 'Too many characters. Combine consecutive pages.')};
    const positions = new Set();
    const parts = text.replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10)).split(/[,，、]/);
    for (const part of parts) {
      const match = /^\s*(\d+)(?:\s*[-－–—~～]\s*(\d+))?\s*$/.exec(part);
      if (!match) return {error:invalid};
      const from = Number(match[1]);
      const to = Number(match[2] ?? match[1]);
      if (from < 1 || from > total || to < 1 || to > total) {
        return {error:t('页码超出范围，请输入 1 至 ' + total + '。',
                        'Page numbers must be between 1 and ' + total + '.')};
      }
      if (to < from)
        return {error:t('起始页不能大于结束页。', 'The end page must not precede the start page.')};
      for (let n = from; n <= to; ++n) positions.add(n);
    }
    const pages = [...positions].map(n => current.order[n - 1]);
    return {pages, first:positions.values().next().value};
  }

  function buildPagePicker(section) {
    const open = el('button', 'page-range-button');
    open.type = 'button';
    open.title = t('选择页码范围', 'Select page range');
    open.append(el('span', 'count'));
    open.setAttribute('aria-haspopup', 'dialog');
    open.setAttribute('aria-expanded', 'false');
    const picker = el('div', 'page-range-popover');
    picker.popover = 'auto';
    picker.setAttribute('role', 'dialog');
    picker.setAttribute('aria-labelledby', 'page-range-title');
    open.popoverTargetElement = picker;
    const title = el('header');
    title.append(el('span', 'page-range-title', open.title),
        tool('page-range-close', 'close', t('关闭', 'Close'), () => picker.hidePopover()));
    const presets = el('div', 'page-range-presets');
    const input = el('input', 'page-range-input');
    input.type = 'text';
    input.autofocus = true;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', t('页码或范围', 'Page numbers or ranges'));
    input.setAttribute('aria-describedby', 'page-range-help page-range-feedback');
    const help = el('p', 'page-range-help');
    const feedback = el('p', 'page-range-feedback');
    feedback.setAttribute('role', 'status');
    const apply = button('page-range-apply', t('选中并定位', 'Select and locate'), () => {
      const result = preview();
      if (result.pages) commit(result.pages, true);
    });
    function preview(opening = false) {
      if (opening && !input.value) {
        apply.disabled = true;
        input.removeAttribute('aria-invalid');
        feedback.removeAttribute('data-error');
        feedback.textContent = t('输入单个页码可直接定位。', 'Enter one page number to go straight to it.');
        return;
      }
      const result = parsePageRanges(input.value);
      const {pages, first, error} = result;
      apply.disabled = !!error;
      input.setAttribute('aria-invalid', String(!!error));
      feedback.toggleAttribute('data-error', !!error);
      feedback.textContent = error || t('将选中 ' + pages.length + ' 页，定位到第 ' + first + ' 页。',
          'Select ' + pages.length + (pages.length === 1 ? ' page' : ' pages') + ' and go to page ' + first + '.');
      return result;
    }
    function commit(pages, locate = false) {
      if (busy || activeMode() !== 'pages') return;
      picker.hidePopover();
      if (pages.length) selectOnly(pages);
      else selected.clear();
      highlightTiles();
      if (locate) {
        const tile = byId('grid').querySelector('[data-page="' + anchor + '"]');
        tile?.scrollIntoView({block:'nearest'});
        tile?.focus({preventScroll:true});
        if (anchor >= 0) reading.navigate(positionOf(anchor));
      }
    }
    for (const [id, label, include] of [
      ['all', t('全选', 'All'), () => true],
      ['invert', t('反选', 'Invert'), page => !selected.has(page)],
      ['clear', t('清空', 'Clear'), () => false],
      ['odd', t('奇数页', 'Odd'), (_, i) => i % 2 === 0],
      ['even', t('偶数页', 'Even'), (_, i) => i % 2 === 1],
    ]) presets.append(button('page-range-' + id, label, () => commit(current.order.filter(include))));

    picker.append(title, presets, input, help, feedback, apply);
    section.append(picker);
    function position() {
      const rect = open.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.left - 20, innerWidth - picker.offsetWidth - 8));
      picker.style.left = left + 'px';
      picker.style.top = Math.max(8, Math.min(rect.bottom + 8, innerHeight - picker.offsetHeight - 8)) + 'px';
    }
    picker.addEventListener('beforetoggle', event => {
      const opening = event.newState === 'open';
      open.setAttribute('aria-expanded', String(opening));
      if (!opening) return;
      const last = current.order.length;
      const example = last >= 5 ? '1, 3-5' : last >= 3 ? '1, 3' : last === 2 ? '1-2' : '1';
      help.textContent = t('按当前顺序输入 1 至 ' + last + ' 的页码，例如 ' + example + '。',
          'Use current positions 1–' + last + ', e.g. ' + example + '.');
      input.value = selectedRanges();
      input.placeholder = example;
      input.setSelectionRange(0, input.value.length);
      byId('page-range-even').disabled = last === 1;
      preview(true);
    });
    picker.addEventListener('toggle', () => {
      if (!picker.matches(':popover-open')) return;
      position();
    });
    new ResizeObserver(() => { if (picker.matches(':popover-open')) position(); }).observe(picker);
    window.addEventListener('resize', () => { if (picker.matches(':popover-open')) position(); });
    open.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      event.stopPropagation();
      picker.showPopover({source:open});
    });
    input.addEventListener('input', event => {
      if (event.isComposing) apply.disabled = true;
      else preview();
    });
    input.addEventListener('compositionend', () => preview());
    picker.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        picker.hidePopover();
        open.focus({preventScroll:true});
      } else if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        const result = preview();
        if (result.pages) commit(result.pages, true);
      }
    });
    return group('pick', button('select-all', '', () => selectAll()), open);
  }

  function createTiles(grid) {
    grid.addEventListener('keydown', event => {
      if (busy || event.isComposing || event.altKey || event.defaultPrevented) return;
      const page = Number(event.target.dataset.page);
      const index = current.order.indexOf(page);
      if (index < 0) return;
      if (event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        select(page, {ctrlKey:!event.shiftKey, shiftKey:event.shiftKey});
        return;
      }
      const last = current.order.length - 1;
      let target;
      switch (event.key) {
        case 'Home': target = 0; break;
        case 'End': target = last; break;
        case 'ArrowLeft': target = index - 1; break;
        case 'ArrowRight': target = index + 1; break;
        case 'ArrowUp':
        case 'ArrowDown': {
          const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
          target = index + (event.key === 'ArrowUp' ? -columns : columns);
          break;
        }
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      target = Math.min(last, Math.max(0, target));
      grid.children[target].focus();
      if (event.shiftKey || !(event.ctrlKey || event.metaKey)) select(current.order[target], event);
    });
    const thumbnails = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const tile = entry.target;
        tile.visible = entry.isIntersecting;
        if (!tile.visible) {
          queue.delete(tile);
          tile.firstChild.textContent = '…';
        } else if (!tile.pending && !tile.firstChild.firstElementChild) {
          queue.add(tile);
        }
      }
      pump();
    }, {root: grid, rootMargin: '120px'});
    const tiles = new Map();
    function create(page) {
      const tile = button('', '', event => select(page, event));
      tile.dataset.page = page;
      tile.title = page < 0 ? current.extra[page].name : t('双击阅读第 ' + (page + 1) + ' 页', 'Double-click to read page ' + (page + 1));
      tile.addEventListener('dblclick', () => {
        if (busy) return;
        if (page < 0) return hint(t('请另存副本查看插入的页面。','Open the saved copy to read inserted pages.'));
        switchTo('home');
        reading.navigate(positionOf(page));
      });
      tile.append(el('div', '', '…'), el('span'));
      tile.draggable = !!caps.canOrganize;
      if (tile.draggable) {
        tile.addEventListener('dragstart', event => {
          if (busy) return event.preventDefault();
          if (!selected.has(page)) select(page, event);
          dragging = true;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', 'PDF');
        });
        tile.addEventListener('dragend', () => { dragging = false; });
        tile.addEventListener('dragover', event => {
          if (!dragging || busy || selected.has(page)) return;
          event.preventDefault();
          const box = tile.getBoundingClientRect();
          tile.dataset.drop = event.clientX < box.left + box.width/2 ? 'before' : 'after';
        });
        tile.addEventListener('dragleave', event => {
          if (!tile.contains(event.relatedTarget)) delete tile.dataset.drop;
        });
        tile.addEventListener('drop', event => {
          event.preventDefault();
          if (!dragging || busy || selected.has(page)) return;
          dragging = false;
          const order = current.order.filter(p => !selected.has(p));
          const index = order.indexOf(page) + (tile.dataset.drop === 'after' ? 1 : 0);
          order.splice(index, 0, ...current.order.filter(p => selected.has(p)));
          delete tile.dataset.drop;
          reorder(order);
        });
      }
      thumbnails.observe(tile);
      return tile;
    }
    return {
      get(id) {
        if (!tiles.has(id)) tiles.set(id,create(id));
        return tiles.get(id);
      },
      retain(order) {
        const keep=new Set(order);
        for (const [id,tile] of tiles) if (!keep.has(id)) {
          thumbnails.unobserve(tile);
          tile.visible=false;
          queue.delete(tile);
          tiles.delete(id);
        }
      },
    };
  }

  function renderGrid() {
    const grid = byId('grid');
    // A page keeps its tile and pending request across edits. Recreating the
    // canvases on rotation can leave every page blank until PDFium replies.
    pageTiles ??= createTiles(grid);
    pageTiles.retain(current.order);
    let reordered = grid.childElementCount !== current.order.length;
    const tiles = current.order.map((page, i) => {
      const tile = pageTiles.get(page);
      if (grid.children[i] !== tile) {
        reordered = true;
        const number = tile.lastChild;
        number.textContent = String(i + 1);
        if (page < 0) number.append(el('small','',current.extra[page].source===-1?t('空白','Blank'):t('导入','Imported')));
        else if (i !== page) number.append(el('small', '', t('原 ', 'from ') + (page+1)));
      }
      const canvas = tile.firstChild.firstElementChild;
      if (canvas) orientThumbnail(canvas, page);
      return tile;
    });
    if (reordered) {
      const top = grid.scrollTop;
      grid.replaceChildren(...tiles);
      grid.scrollTop = top;
    }
    highlightTiles();
  }

  function reorder(order) {
    if (!order.some((page, i) => current.order[i] !== page)) return;
    change({...current, order});
    byId('grid').querySelector('[aria-pressed=true]')?.scrollIntoView({block: 'nearest'});
  }
  function move(direction) {
    const order = current.order.slice();
    const last = order.length - 1;
    for (let i = 0; i < order.length; ++i) {
      const a = direction === -1 ? i : last-i;
      const b = a + direction;
      if (b < 0 || b > last || !selected.has(order[a]) || selected.has(order[b])) continue;
      [order[a], order[b]] = [order[b], order[a]];
    }
    reorder(order);
  }
  let nextInserted = -1;
  const pageAngle = page => page < 0 ? current.extra[page].angle : current.rotations[page];
  const selectedPages = onlySelected => current.order.flatMap((page, i) =>
      !onlySelected || selected.has(page) ? [i] : []);

  // IDs in the editor are stable even when the user moves or removes pages.
  // Only the output layout references imported pages, never viewer navigation.
  // Layout state (selection, faces, bounds) belongs to the editor. PDFium
  // receives only immutable source identities and measured output runs.
  const wireText = edits => edits.map(edit => edit.sources ?
    {page:edit.page, sources:edit.sources, ...(edit.appendRuns?.length ?
      {append:true,runs:edit.appendRuns} : {runs:edit.runs})} :
    {page:edit.page,index:edit.index,original:edit.original,replacement:edit.replacement});

  async function applyInline(edit) {
    if (busy || !current?.order.includes(edit.page)) throw error('removed_page');
    const ids = new Set(edit.sources.map(s => s.index));
    const keep = current.textEdits.filter(e => e.page !== edit.page ||
      !e.sources?.some(s => ids.has(s.index)));
    const textEdits = [...keep, edit];
    let applied = false;
    await run(async () => {
      // Validate and render the actual serialized edit before it enters history.
      const changes = textEdits.filter(e => e.page === edit.page);
      const bitmap = await renderTextPage(edit.page, changes);
      setPreview(edit.page, changes, bitmap);
      change({...current, textEdits});
      applied = true;
    });
    return applied;
  }

  // A preview is local to the visible page. It never replaces the source
  // document or becomes part of the saved PDF.
  const previews = new Map();
  let previewFrame = 0;
  async function renderTextPage(page, changes) {
    const scale = Math.min(3, Math.max(1, viewport.getZoom()*devicePixelRatio*4/3));
    const image = await request('exportPage',{page, textEdits:wireText(changes), scale});
    return createImageBitmap(new Blob([bytes(image,'image/png')], {type:'image/png'}));
  }
  function setPreview(page, edits, image) {
    const canvas = previews.get(page)?.canvas || el('canvas');
    canvas.dataset.textPreview = page;
    canvas.setAttribute('aria-hidden','true');
    canvas.style.cssText = 'position:absolute;pointer-events:none';
    canvas.width = image.width;
    canvas.height = image.height;
    if (edits.every(edit => edit.originalBox)) {
      // Keep the native viewer visible outside the old and new text boxes,
      // including its current form focus, selection and Ink2 strokes.
      const ctx = canvas.getContext('2d');
      ctx.beginPath();
      for (const edit of edits) {
        for (const [l,t,r,b] of [edit.originalBox, edit.box]) {
          ctx.rect(l*image.width-3,t*image.height-3,(r-l)*image.width+6,(b-t)*image.height+6);
        }
      }
      ctx.clip();
      ctx.drawImage(image,0,0);
      image.close();
    } else {
      canvas.getContext('bitmaprenderer').transferFromImageBitmap(image);
    }
    overlay.before(canvas);
    previews.set(page,{edits,canvas});
    layoutPreviews();
  }
  function layoutPreviews() {
    if (previewFrame) return;
    previewFrame = requestAnimationFrame(() => {
      previewFrame = 0;
      const pages = new Map();
      for (const edit of current.textEdits) {
        if (!pages.has(edit.page)) pages.set(edit.page, []);
        pages.get(edit.page).push(edit);
      }
      const angle = viewport.getClockwiseRotations();
      for (const [page, changes] of pages) {
        const r = sourceViewport.getPageScreenRect(page);
        if (!r.width || r.y+r.height < 0 || r.y >= overlay.clientHeight) {
          pages.delete(page);
          continue;
        }
        let entry = previews.get(page);
        if (!entry || changes.length !== entry.edits.length || changes.some((e,i)=>e!==entry.edits[i])) {
          entry?.canvas?.remove();
          entry = {edits:changes};
          previews.set(page,entry);
          const ticket = entry;
          renderTextPage(page,changes).then(bitmap => {
            if (previews.get(page) !== ticket) return bitmap.close();
            setPreview(page, changes, bitmap);
          }).catch(reason => {
            if (previews.get(page) === ticket) fail(reason);
          });
        }
        if (!entry.canvas) continue;
        const width = angle%2 ? r.height : r.width, height = angle%2 ? r.width : r.height;
        Object.assign(entry.canvas.style,{left:r.x+(r.width-width)/2+'px',top:r.y+(r.height-height)/2+'px',
          width:width+'px',height:height+'px',transform:'rotate('+angle*90+'deg)'});
      }
      for (const [page,entry] of previews) {
        if (pages.has(page)) continue;
        entry.canvas?.remove();
        previews.delete(page);
      }
    });
  }

  function edits(subset = null) {
    const {annotations, order, rotations, extra, textEdits} = current;
    const plain = !subset && order.length === original.order.length && order.every(p => p >= 0);
    const snapshot = {order:plain ? order : original.order, rotations,
      annotations:annotations.map(({regions, ...values}) => values)};
    if (textEdits.length) snapshot.textEdits = wireText(textEdits);
    if (!plain) {
      const ids = subset ? subset.map(i => order[i]) : order;
      snapshot.layout = ids.map(p => p >= 0 ? p : extra[p].source);
      snapshot.layoutRotations = ids.map(p => p >= 0 ? 0 : extra[p].angle);
      if (snapshot.layout.some(p => p < -1)) snapshot.externalPdf = current.external;
    }
    return snapshot;
  }

  function selectOnly(ids) {
    selected.clear();
    ids.forEach(p => selected.add(p));
    anchor = ids[0];
  }
  function insert(count, external, name) {
    if (current.order.length + count > 1000 || count < 1) throw error('too_large');
    const order = [...current.order], extra = {...current.extra};
    const index = selected.size ? Math.max(...selectedPages(true)) + 1 : order.length;
    const ids = Array.from({length:count}, (_,i) => {
      const id = nextInserted--;
      extra[id] = {source:external ? -2-i : -1,angle:0,name};
      return id;
    });
    order.splice(index, 0, ...ids);
    selectOnly([ids[0]]);
    change({...current,order,extra,external:external || current.external});
    byId('grid').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
  function insertPdf() {
    run(async () => {
      if (!window.showOpenFilePicker) throw error('picker');
      const [handle] = await window.showOpenFilePicker({
        multiple:false,types:[{description:'PDF',accept:{'application/pdf':['.pdf']}}],
        excludeAcceptAllOption:true});
      const file = await handle.getFile();
      if (!file.size || file.size > 50000000) throw error('too_large');
      const externalPdf = await file.arrayBuffer();
      const {pageCount} = await request('inspectPdf', {externalPdf});
      if (!Number.isInteger(pageCount)) throw error('invalid');
      insert(pageCount, externalPdf, file.name);
    });
  }
  function removePages() {
    const index = selectedPages(true)[0];
    const order = current.order.filter(id => !selected.has(id));
    if (index === undefined || !order.length) return;
    const previous = current;
    const removed = new Set(selected);
    const apply = () => {
      if (busy || current !== previous || activeMode() !== 'pages') return;
      // Keep cross-page selections on their remaining pages. PDFium applies
      // them before assembly, so a removed region never shifts to a new page.
      const annotations = current.annotations.filter(a => a.regions.some(r => !removed.has(r.page)));
      const textEdits = current.textEdits.filter(edit => !removed.has(edit.page));
      selectOnly([order[Math.min(index, order.length-1)]]);
      change({...current, order, annotations, textEdits});
    };
    const annotated = current.annotations.some(a => a.regions.some(r => removed.has(r.page))) ||
        current.textEdits.some(edit => removed.has(edit.page)) ||
        existing.some(a => removed.has(a.page)) ||
        (toolbar.hasInk2Edits && [...removed].some(p => p >= 0));
    if (!annotated) return apply();
    const dialog = el('dialog','delete-confirm');
    dialog.setAttribute('aria-labelledby','delete-question');
    const cancel = button('delete-cancel', t('取消','Cancel'), () => dialog.close());
    cancel.autofocus = true;
    dialog.append(el('p','delete-question',
        t('删除所选页面也会移除这些页上的批注和编辑。确定删除？',
          'Delete the selected pages and their annotations and edits?')),
        cancel,button('delete-confirmed',t('删除页面','Delete pages'), () => {
          dialog.close();
          apply();
        }));
    dialog.onclose = () => dialog.remove();
    panel.shadowRoot.append(dialog);
    dialog.showModal();
  }

  function rotate(step) {
    const rotateOne = angle => (angle+step+360)%360;
    const rotations = current.rotations.map((v,p) => selected.has(p) ? rotateOne(v) : v);
    const extra = {...current.extra};
    for (const p of selected) if (p < 0)
      extra[p] = {...extra[p],angle:rotateOne(extra[p].angle)};
    change({...current, rotations, extra});
  }

  // Convert and extract share the native temporary writer. A successful
  // export never acknowledges edits as saved in the active document.
  function writeExport({ext, mime, suffix, build}) {
    run(async () => {
      if (!caps?.canExport) throw error('permission');
      if (!window.showSaveFilePicker) throw error('picker');
      const handle = await window.showSaveFilePicker({
        suggestedName: baseName()+suffix+ext, excludeAcceptAllOption:true,
        types:[{description:ext.slice(1).toUpperCase(),accept:{[mime]:[ext]}}]});
      await adapter.commitText();
      let writer;
      writing = true;
      exportController = new AbortController();
      const signal = exportController.signal;
      try {
        hint(t('正在导出…','Exporting…'));
        byId('cancel-export').hidden = false;
        writer = await handle.createWritable();
        await build({writer,signal,zip});
        signal.throwIfAborted();
        byId('cancel-export').hidden = true;
        await writer.close();
        hint(t('导出完成','Export complete'));
      } catch (reason) {
        if (writer) await writer.abort().catch(()=>{});
        if (signal.aborted) return hint(t('已取消导出','Export cancelled'));
        throw Object.hasOwn(messages, reason?.message) ? reason : error('io');
      } finally {
        byId('cancel-export').hidden = true;
        writing = false;
        exportController = undefined;
      }
    });
  }
  function saveCrop({page, bounds}, turns) {
    // Match the reading surface, including the reader's temporary rotation.
    // Page organization only affects the output layout, not these coordinates.
    const mime = 'image/png';
    writeExport({ext:'.png', mime, suffix:t('-截图-', '-crop-') + (page + 1),
      build:async ({writer, signal}) => {
        const {annotations, textEdits} = edits();
        const image = await request('exportPage', {annotations, page, scale:2,
          ...(textEdits ? {textEdits} : {})}, signal);
        const bitmap = await createImageBitmap(new Blob([bytes(image,mime)], {type:mime}));
        try {
          signal.throwIfAborted();
          const [l, top, r, bottom] = bounds;
          const x = Math.floor(l * bitmap.width), y = Math.floor(top * bitmap.height);
          const w = Math.ceil(r * bitmap.width) - x, h = Math.ceil(bottom * bitmap.height) - y;
          if (w < 1 || h < 1) throw error('invalid');
          const canvas = el('canvas');
          canvas.width = turns % 2 ? h : w;
          canvas.height = turns % 2 ? w : h;
          const ctx = canvas.getContext('2d');
          ctx.translate(canvas.width/2, canvas.height/2);
          ctx.rotate(turns * Math.PI/2);
          ctx.drawImage(bitmap, x, y, w, h, -w/2, -h/2, w, h);
          const file = await new Promise(resolve => canvas.toBlob(resolve, mime));
          if (!file) throw error('failed');
          signal.throwIfAborted();
          await writer.write(new Uint8Array(await file.arrayBuffer()));
        } finally {
          bitmap.close();
        }
      }});
  }

  function extract(split) {
    const indices = selectedPages(true);
    if (!indices.length) return;
    const batch = split && indices.length > 1;
    return writeExport({ext:batch?'.zip':'.pdf',mime:batch?'application/zip':'application/pdf',
      suffix:batch?t('-拆分','-split'):t('-提取','-extracted'), build:async({writer,signal})=>{
        if (!batch) {
          const result = await request('compose',edits(indices),signal);
          await writer.write(bytes(result,'application/pdf'));
          return;
        }
        const archive = zip(writer,signal);
        for (const [index,i] of indices.entries()) {
          hint(t('正在拆分 ','Splitting ') + (index+1) + ' / ' + indices.length);
          const result = await request('compose',edits([i]),signal);
          await archive.add('page-' + String(i+1).padStart(3,'0') + '.pdf',bytes(result,'application/pdf'));
        }
        await archive.finish();
      }});
  }


  // Validate in a disposable PDFium snapshot before accepting a text edit.
  // The reader keeps the original PDF. This panel displays actual output
  // pixels and offers a non-destructive save, not a DOM text overlay.
  function buildTextPanel() {
    const edit = el('section','object-editor');
    const bar = el('div','object-bar');
    bar.className = 'ribbon';
    const object = el('select','text-object');
    object.setAttribute('aria-label',t('原文段落','Text object'));
    const field = el('input','text-value');
    field.maxLength = 2048;
    field.setAttribute('aria-label',t('替换为','Replace with'));
    let rows=[], index=-1, previewVersion=0, baseline='';
    const pending = () => activeMode()==='objects' && rows.length>0 && field.value!==baseline;
    const preview = el('div','object-preview');
    const msg = el('p','',t('仅支持可保留原字体与边界的单行文字。另存后打开副本查看修改。',
        'Single lines only. Font and bounds must match. Open the saved copy to see changes.'));
    const canvas = el('canvas');
    const selectRow = () => {
      const row = rows[object.selectedIndex];
      baseline = row ? current.textEdits.find(e=>e.page===index && e.index===row.index)?.replacement ?? row.text : '';
      field.value = baseline;
    };
    object.onchange = selectRow;
    // The replacement has not been validated by PDFium yet. Do not let a
    // command silently save or print the previous value, or switch away from it.
    field.addEventListener('input', () => {
      hint();
      update();
    });
    const discard = button('discard-text',t('放弃','Discard'),()=>{
      field.value=baseline;
      hint();
      update();
      field.focus();
    });
    bar.addEventListener('keydown', event=>{
      if (event.key!=='Escape' || event.isComposing || !pending() || busy) return;
      event.preventDefault();
      event.stopPropagation();
      discard.click();
    });
    function disable(value) {
      for (const control of bar.children) control.disabled = value || !rows.length;
      discard.hidden = !pending();
      if (pending()) object.disabled = true;
    }
    const apply = button('apply-text',t('应用','Apply'),()=>run(async()=>{
      if (!current.order.includes(index)) throw error('removed_page');
      const row = rows[object.selectedIndex];
      if (!row || !field.value.trim()) throw error('invalid');
      const textEdits=current.textEdits.filter(e=>e.page!==index || e.index!==row.index);
      if (row.text!==field.value)
        textEdits.push({page:index,index:row.index,original:row.text,replacement:field.value,
          originalBox:row.unitRect,box:row.unitRect});
      if (!pending()) return;
      await request('pageText',{page:index,textEdits:wireText(textEdits)});
      baseline=field.value;
      change({...current,textEdits});
    }));
    bar.append(object,field,apply,discard);
    preview.append(msg,canvas);
    edit.append(bar,preview);
    byId('work').append(edit);
    async function load() {
      const version = ++previewVersion;
      const selectedObject = object.value;
      const previousPage = index;
      index=sourceViewport.getMostVisiblePage();
      rows=[];
      object.replaceChildren();
      field.value='';
      canvas.hidden=true;
      disable(true);
      try {
        if (!current.order.includes(index)) {
          // Let any preflight hint finish before reporting the removed page.
          await Promise.resolve();
          throw error('removed_page');
        }
        const [items,page]=await Promise.all([
          request('objects',{page:index}),
          request('exportPage',{page:index,textEdits:wireText(current.textEdits),scale:1.5})]);
        if (version!==previewVersion || activeMode()!=='objects') return;
        const bitmap=await createImageBitmap(new Blob([page.data],{type:'image/png'}));
        if (version!==previewVersion || activeMode()!=='objects') {bitmap.close();return;}
        canvas.width=bitmap.width;
        canvas.height=bitmap.height;
        canvas.getContext('2d').drawImage(bitmap,0,0);
        bitmap.close();
        canvas.hidden=false;
        rows=items.objects;
        for (const row of rows) object.add(new Option(row.text,String(row.index)));
        if (previousPage===index && rows.some(row=>String(row.index)===selectedObject))
          object.value=selectedObject;
        selectRow();
        disable(busy);
        if (!rows.length) hint(messages.text_unavailable,true);
      } catch (reason) {
        if (version===previewVersion && activeMode()==='objects') hint(messages[reason.message] || messages.failed,true);
      }
    }
    canvas.addEventListener('click',event=>{
      if (busy) return;
      if (pending()) return fail(error('textDraft'));
      const rect=canvas.getBoundingClientRect();
      const x=(event.clientX-rect.x)/rect.width, y=(event.clientY-rect.y)/rect.height;
      const hit=rows.findIndex(({unitRect:r})=>r && x>=r[0] && x<=r[2] && y>=r[1] && y<=r[3]);
      if (hit<0) return;
      object.selectedIndex=hit;
      selectRow();
      field.select();
    });
    return {load,pending,update(){
      edit.hidden=mode!=='objects';
      if(!edit.hidden) disable(busy);
    }};
  }


  function baseName() {
    let name = adapter.fileName;
    if (!name) {
      try { name = decodeURIComponent(new URL(stream.originalUrl).pathname.split('/').pop()); } catch {}
    }
    return (name || '').replace(/\.pdf$/i, '').replace(/[\0-\x1f/\\:*?"<>|]/g, '_')
        .trim().replace(/[. ]+$/g, '').slice(0, 100) || 'document';
  }

  // Stream uncompressed PNG entries into a standard ZIP. No cross-origin
  // requests, shared file handles, or in-memory copies of all selected images.
  const crcTable = Uint32Array.from({length: 256}, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n>>>1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n;
  });
  function zip(writer, signal) {
    const directory = [];
    let offset = 0;
    function header(length, signature) {
      const bytes = new Uint8Array(length);
      const view = new DataView(bytes.buffer);
      const u16 = (i, v) => view.setUint16(i, v, true);
      const u32 = (i, v) => view.setUint32(i, v, true);
      u32(0, signature);
      return {bytes, u16, u32};
    }
    return {
      async add(name, data) {
        const encoded = encoder.encode(name);
        const local = header(30, 0x04034b50);
        local.u16(4, 20);
        local.u16(6, 0x800);
        local.u16(12, 33); // 1980-01-01, earliest DOS archive date
        let crc = -1;
        for (let i = 0; i < data.length; i++) crc = (crc>>>8) ^ crcTable[(crc ^ data[i]) & 255];
        local.u32(14, ~crc);
        local.u32(18, data.length);
        local.u32(22, data.length);
        local.u16(26, encoded.length);
        const central = header(46 + encoded.length, 0x02014b50);
        central.u16(4, 20);
        central.bytes.set(local.bytes.subarray(4), 6);
        central.u32(42, offset);
        central.bytes.set(encoded, 46);
        directory.push(central.bytes);
        offset += 30 + encoded.length + data.length;
        if (offset > 0xffffffff) throw error('too_large');
        await writer.write(local.bytes);
        signal.throwIfAborted();
        await writer.write(encoded);
        signal.throwIfAborted();
        await writer.write(data);
      },
      async finish() {
        const end = header(22, 0x06054b50);
        const size = directory.reduce((sum, part) => sum + part.length, 0);
        if (size + offset + 22 > 0xffffffff) throw error('too_large');
        end.u16(8, directory.length);
        end.u16(10, directory.length);
        end.u32(12, size);
        end.u32(16, offset);
        for (const part of directory) {
          signal.throwIfAborted();
          await writer.write(part);
        }
        await writer.write(end.bytes);
      },
    };
  }

  // The plug-in keeps its source page indices. Render a single page of the
  // composed layout on demand, or the exact bytes accepted by the last writer.
  // Never re-open a filesystem path derived from the document or its URL.
  let copyBar, copyLabel, previewCopy, lastCopy;
  function syncCopyBar() {
    if (!copyBar) return;
    const layout = layoutChanged();
    copyBar.hidden = !layout || ['pages','objects'].includes(activeMode());
    if (copyBar.hidden) return;
    const committed = lastCopy && saved === current && !adapter.nativeDirty;
    const live = displayOrder && sameOrder(displayOrder, current.order);
    if (live) {
      copyLabel.textContent = current.rotations.some(Boolean) ?
          t('已同步页序，单页旋转效果请查看预览。', 'Page order updated. Preview individual rotations in the copy.') :
          committed ? t('当前页序已保存到副本。', 'This page order is saved in the copy.') :
          t('已按调整后的页序显示，原文件未修改。', 'Showing the new page order. The original file is unchanged.');
    } else copyLabel.textContent = committed ?
        t('正在阅读原件，调整后的页序已保存到副本。', 'Reading the original. The new layout is saved in the copy.') :
        t('正在阅读原件，页面调整会应用到副本和导出文件。', 'Reading the original. Layout changes apply to copies and exports.');
    previewCopy.disabled = busy || !!pendingDraft();
    previewCopy.textContent = committed ? t('打开已保存副本', 'Open saved copy') :
        t('预览调整效果', 'Preview layout');
  }

  function showCopy() {
    if (busy || !layoutChanged() || pendingDraft()) return;
    const committed = lastCopy && saved === current && !adapter.nativeDirty ? lastCopy : null;
    const title = committed ? t('已保存副本', 'Saved copy') : t('调整预览', 'Layout preview');
    const modal = el('dialog', 'arupa-copy-preview');
    modal.setAttribute('aria-labelledby', 'copy-title');
    const count = current.order.length;
    const head = el('div','copy-header');
    const label = el('strong','copy-title',title);
    const counter = el('span','copy-counter');
    counter.setAttribute('aria-live','polite');
    const body = el('div','copy-body');
    let page = 0, pending;
    const prev = button('copy-prev', t('上一页','Previous'), () => render(page - 1));
    const next = button('copy-next', t('下一页','Next'), () => render(page + 1));
    const close = button('copy-close', t('返回原件','Back to original'), () => modal.close());
    head.append(label, prev, counter, next, close);
    modal.append(head, body);
    modal.addEventListener('close', () => {
      pending?.abort();
      modal.remove();
      previewCopy.focus();
    }, {once:true});
    modal.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        (e.key === 'ArrowLeft' ? prev : next).click();
      }
      if (e.ctrlKey || e.metaKey) e.stopPropagation();
    });
    viewer.shadowRoot.append(modal);
    modal.showModal();
    async function render(index) {
      if (index < 0 || index >= count || !modal.open) return;
      pending?.abort();
      pending = new AbortController();
      const {signal} = pending;
      page = index;
      prev.disabled = !index;
      next.disabled = index === count - 1;
      counter.textContent = (index + 1) + ' / ' + count;
      body.textContent = t('正在加载…', 'Loading…');
      const args = {page, scale: 1.5};
      try {
        const result = committed ?
            await request('previewExternal', {...args, externalPdf:committed}, signal) :
            await request('exportPage', {...edits(), ...args}, signal);
        const image = await createImageBitmap(new Blob([bytes(result, 'image/png')], {type:'image/png'}));
        try {
          if (signal.aborted) return;
          const canvas = el('canvas','copy-page');
          canvas.width = image.width;
          canvas.height = image.height;
          canvas.setAttribute('aria-label', title + ' ' + counter.textContent);
          canvas.getContext('2d').drawImage(image,0,0);
          body.replaceChildren(canvas);
        } finally {
          image.close();
        }
      } catch (reason) {
        if (!signal.aborted) body.textContent = committed ?
            t('无法在此预览该副本，请从本地打开已保存的文件。','Open the saved file locally to view this copy.') :
            (messages[reason?.message] || messages.failed);
      }
    }
    render(0);
  }

  function writeCopy(images) {
    if (pendingDraft()) return fail(error(pendingDraft()));
    run(async () => {
      if (!window.showSaveFilePicker) throw error('picker');
      const pages = images ? current.order.flatMap((p, i) => selected.has(p) ? [i] : []) : [];
      if (images && !pages.length) throw error('invalid');
      const ext = !images ? '.pdf' : pages.length === 1 ? '.png' : '.zip';
      const mime = !images ? 'application/pdf' : pages.length === 1 ? 'image/png' : 'application/zip';
      const suffix = !images ? t('-已编辑', '-edited') : pages.length === 1 ?
          '-' + (pages[0]+1) : t('-页面', '-pages');
      const handle = await window.showSaveFilePicker({
        suggestedName: baseName() + suffix + ext,
        types: [{description: ext.slice(1).toUpperCase(), accept: {[mime]: [ext]}}],
        excludeAcceptAllOption: true,
      });
      await adapter.commitText();
      // Keep the exact revision sent to PDFium until the file is committed.
      const submitted = current;
      const changeSet = edits();
      const keepCopy = layoutChanged();
      let writer, finishCopy, copy;
      try {
        writing = true;
        if (images) {
          exportController = new AbortController();
          byId('cancel-export').hidden = false;
        }
        writer = await handle.createWritable();
        if (images) {
          const signal = exportController.signal;
          const archive = pages.length > 1 ? zip(writer, signal) : null;
          for (const [index, page] of pages.entries()) {
            signal.throwIfAborted();
            hint(t('正在导出 ', 'Exporting ') + (index+1) + ' / ' + pages.length);
            const result = await request('exportPage', {...changeSet, page, scale: 2}, signal);
            signal.throwIfAborted();
            const data = bytes(result, 'image/png');
            if (!archive) await writer.write(data);
            else await archive.add('page-' + String(page + 1).padStart(3, '0') + '.png', data);
          }
          signal.throwIfAborted();
          if (archive) await archive.finish();
          signal.throwIfAborted();
          byId('cancel-export').hidden = true;
        } else {
          hint(t('正在保存…', 'Saving…'));
          finishCopy = adapter.beginCopy();
          const result = await request('compose', changeSet);
          const pdf = bytes(result, 'application/pdf');
          if (keepCopy) copy = pdf.buffer;
          await writer.write(pdf);
        }
        await writer.close();
      } catch (reason) {
        if (writer) await writer.abort().catch(() => {});
        finishCopy?.(false);
        if (exportController?.signal.aborted) {
          hint(t('已取消导出', 'Export cancelled'));
          return;
        }
        throw Object.hasOwn(messages, reason?.message) ? reason : error('io');
      } finally {
        byId('cancel-export').hidden = true;
        exportController = undefined;
        writing = false;
      }
      if (!images) {
        saved = submitted;
        lastCopy = copy;
        finishCopy?.(true);
        if (dirty() || adapter.nativeDirty) return hint(t('已保存副本，后续修改尚未保存。',
            'Copy saved. Your latest changes are unsaved.'));
      }
      hint(images ? t('导出完成', 'Export complete') : t('已保存副本', 'Copy saved'));
    });
  }

  // SVG paths are fixed UI assets. No document content is parsed as markup.
  const icons = {
    crop:'M3 9V4h5M16 4h5v5M3 15v5h5M16 20h5v-5M8 9h8v6H8Z',
    word:'M6 7V3h11l4 4v13h-4M17 3v5h4M2 8h14v13H2ZM5 11l2 7 2-5 2 5 2-7',
    watermark:'M3 21V3h18v18ZM3 8l5-5M3 15 15 3M4 21 21 4M11 21l10-10M18 21l3-3',
    extract:'M12 3v13l5-5m-5 5-5-5M3 16v5h18v-5',
    zoomOut:'M15 15l6 6 M4 10a6 6 0 1 1 12 0a6 6 0 1 1-12 0 M7 10h6',
    zoomIn:'M15 15l6 6 M4 10a6 6 0 1 1 12 0a6 6 0 1 1-12 0 M7 10h6 M10 7v6',
    insert:'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M8 12h8M12 8v8',
    blank:'M5 2h9l5 5v15H5zM14 2v5h5M9 14h6M12 11v6',
    trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
    back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
    close: 'M6 6l12 12M18 6L6 18',
    undo: 'M8 5l-5 5 5 5M4 10h11a5 5 0 0 1 0 10h-4',
    redo: 'M16 5l5 5-5 5m4-5H9a5 5 0 0 0 0 10h4',
    save: 'M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 3v6h9V3M7 21v-8h10v8',
    edit: 'M14 5l5 5M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1ZM13 21h8',
    image: 'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM3 17l6-6 5 5 3-3 4 4M17 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0',
    find: 'M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15 15l6 6',
    pages: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
    Highlight: 'M6 13 16 3l5 5-10 10-5-5ZM7 14l-3 4 2 2 4-3',
    Underline: 'M5 6V4h14v2M12 4v12M9 16h6',
    StrikeOut: 'M5 6V4h14v2M12 4v6m0 4v5M9 19h6',
    Text: 'M7 17l-4 4V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2ZM9 10h6m-3-3v6',
    rotateLeft: 'M3 7h5V2M3 7a9 9 0 1 1 0 10',
    rotateRight: 'M21 7h-5V2m5 5a9 9 0 1 0 0 10',
    before: 'M6 5v14m15-7H10m5-5-5 5 5 5',
    after: 'M18 5v14M3 12h11M9 7l5 5-5 5',
    list: 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
  };
  function icon(kind) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const draw = (path, color, width) => {
      const line = document.createElementNS(ns, 'path');
      line.setAttribute('d', path);
      line.setAttribute('stroke', color);
      line.setAttribute('stroke-width', width);
      svg.append(line);
    };
    draw(icons[kind] || icons.Text, 'currentColor', 1.6);
    if (kind === 'Highlight') draw('M4 21h16', '#ffcf22', 3);
    if (kind === 'StrikeOut') draw('M3 12h18', '#ed5361', 2);
    if (kind === 'Underline') draw('M4 20h16', '#ed5361', 2);
    return svg;
  }
  function tool(id, glyph, label, callback, caption = false) {
    const node = button(id, '', callback);
    node.append(icon(glyph));
    if (caption) node.append(el('span', '', label));
    node.title = label;
    node.setAttribute('aria-label', label);
    node.addEventListener('mousedown', ev => ev.preventDefault());
    return node;
  }
  function group(id, ...items) {
    const node = el('div', id);
    node.className = 'group';
    node.append(...items);
    return node;
  }
  function rule() {
    const node = el('span');
    node.className = 'rule';
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  const native = id => toolbar.shadowRoot.getElementById(id);
  let readingTab = 'home', comments = true;
  const activeMode = () => panel.hidden ? readingTab : mode;
  function switchTo(tab, showComments = true) {
    if (inline?.isEditing()) {
      inline.commit().then(ok => { if (ok) switchTo(tab, showComments); });
      return;
    }
    if (pendingDraft()) return fail(error(pendingDraft()));
    if (busy) return;
    reading?.reset();
    markup.reset();
    if (tab !== 'edit') {
      // Let Chromium finish text entry and close its own drawing panel.
      native('annotate-controls')?.querySelector('.annotate-button[aria-pressed=true]')?.click();
    }
    if (tab === 'home' || tab === 'edit') {
      readingTab = tab;
      closePanel();
      if (tab === 'edit' && supportsInline && !caps) showTools(tab,true);
      return;
    }
    if (tab === 'annotations') comments = showComments;
    showTools(tab);
  }
  // Lit can still report page 1 while the native viewport has restored
  // page 2. Read the page and layout from one source for both gating and clicks.
  function pageTargets() {
    const length = toolbar.docLength;
    if (!length || !viewer.isConnected) return {previous:-1, next:-1};
    const page = viewport.getMostVisiblePage();
    const step = viewport.twoUpViewEnabled?.() ? 2 : 1;
    const start = page - page%step;
    return {previous:start>=step ? start-step : -1, next:start+step<length ? start+step : -1};
  }
  function syncPageButtons() {
    const prev = native('arupa-previous');
    if (!prev) return;
    const next = native('arupa-next');
    const targets = pageTargets();
    if (prev.disabled !== (targets.previous<0)) prev.disabled = targets.previous<0;
    if (next.disabled !== (targets.next<0)) next.disabled = targets.next<0;
  }

  function syncSaveControls() {
    syncCopyBar();
    const edited = !!hasChanges() || !!inline?.pending();
    native('arupa-save').disabled = busy || !(edited || toolbar.hasEdits || toolbar.hasInk2Edits);
    const marker = native('arupa-unsaved');
    if (marker) {
      marker.hidden = !hasUnsavedChanges() && !adapter.nativeDirty;
      marker.title = messages[pendingDraft()] || t('修改尚未保存，请保存副本。', 'Unsaved edits. Save a copy to keep your changes.');
    }
    // Expose Chromium's existing original/edited menu even for edits known
    // only to these tools. Do not change the viewer's own form or Ink2 state.
    const downloads = native('downloads');
    if (downloads && typeof downloads.hasEdits === 'boolean')
      downloads.hasEdits = edited || !!toolbar.hasEdits;
  }

  function syncToolbar() {
    const tab = activeMode();
    const view = viewer.shadowRoot.getElementById('container');
    // Ink2 targets Chromium's original document. After a deletion, keep
    // its tools inactive until the saved layout is opened or deletion undone.
    const removed = current && current.order.filter(id => id >= 0).length < original.order.length;
    for (const id of ['annotate','text-annotate']) {
      const control = native(id);
      if (control) control.toggleAttribute('data-pages-removed', !!removed);
    }
    // Keep the document readable during preflight and on permission failures.
    const grid = (tab === 'pages' || tab === 'objects') && !!caps;
    viewer.dataset.pdfMode = panel.hidden || caps ? tab : 'home';
    toolbar.dataset.mode = tab;
    toolbar.toggleAttribute('data-inline', supportsInline);
    viewer.toggleAttribute('data-comments', tab === 'annotations' && comments && !!caps);
    view.inert = grid;
    const sidebar = native('sidenavToggle');
    if (sidebar) sidebar.inert = grid || !!draft;
    for (const item of native('arupa-tabs').children) {
      item.setAttribute('aria-pressed', String(item.dataset.tab === (tab==='objects' ? 'edit' : tab)));
      item.disabled = busy || !!draft;
    }
    const exportImages = native('arupa-export');
    if (exportImages) exportImages.hidden = !!caps && !caps.canExport;
    native('arupa-edit-button').hidden = !native('annotate-controls');
    byId('sidebar').hidden = !comments;
    byId('annotations-tab').setAttribute('aria-pressed', String(comments));
    syncSaveControls();
    inline?.update();
    const precision = native('arupa-edit-text');
    if (precision && precision.disabled !== busy) precision.disabled = busy;
    if (precision) precision.hidden = !strings.pdfVerifiedObjectEditing ||
        !!current?.textEdits.some(e => e.sources);
    for (const [key, stack] of [['undo', undo], ['redo', redo]]) {
      const control = native(key);
      const inkActive = native('annotate-controls')?.querySelector('.annotate-button[aria-pressed=true]');
      native('arupa-' + key).disabled = busy || (inline?.isEditing() ? !inline.canUndo(key === 'redo') :
          !(panel.hidden && !inkActive && stack.length || control && !control.disabled));
    }
    syncPageButtons();
  }

  function buildToolbar() {
    const bar = toolbar.shadowRoot;
    const heading = native('toolbar');
    // Local metadata can contain an unrelated title. Keep the original name
    // visible without overwriting Chromium's title or altering the save name.
    if (stream.originalUrl?.startsWith('file:') && adapter.fileName) {
      const filename = el('span', 'arupa-filename', adapter.fileName);
      filename.title = adapter.fileName;
      native('title')?.after(filename);
    }
    const unsaved = el('span', 'arupa-unsaved', t('未保存', 'Unsaved'));
    unsaved.setAttribute('role', 'status');
    unsaved.hidden = true;
    native('start')?.append(unsaved);
    const nav = el('nav', 'arupa-tabs');
    nav.setAttribute('aria-label', t('PDF 工具', 'PDF tools'));
    for (const [tab, id, title] of [
      ['home', 'home', t('主页', 'Home')],
      ['annotations', 'tools', t('批注', 'Annotate')],
      ['edit', 'edit', t('编辑', 'Edit')],
      ['pages', 'pages', t('页面', 'Pages')],
      ['conversion', 'convert', t('转格式', 'Convert')],
    ]) {
      const item = button('arupa-' + id + '-button', title, () => {
        if (activeMode() !== tab) switchTo(tab);
      });
      item.dataset.tab = tab;
      item.addEventListener('mousedown', ev => ev.preventDefault());
      if (tab === 'edit') item.prepend(icon('edit'));
      nav.append(item);
    }
    heading.insertBefore(nav, native('end'));
    const actions = el('div', 'arupa-actions');
    for (const [key, stack, other, label] of [
      ['undo', undo, redo, t('撤销','Undo')], ['redo', redo, undo, t('重做','Redo')]]) {
      actions.append(tool('arupa-' + key, key, label, () => {
        if (inline?.isEditing()) inline.undo(key === 'redo');
        else if (panel.hidden && stack.length &&
            !native('annotate-controls')?.querySelector('.annotate-button[aria-pressed=true]')) history(stack, other);
        else native(key)?.click();
      }));
    }
    actions.append(tool('arupa-save', 'save', saveCopyLabel, () => command(1), true));
    heading.append(actions);
    const center = native('center');
    // A vertical wheel reaches overflow actions on narrow windows even
    // with a mouse that does not have a horizontal wheel.
    for (const strip of [center, ...panel.shadowRoot.querySelectorAll('.ribbon')]) {
      strip.addEventListener('wheel', event => {
        if (event.ctrlKey || event.metaKey || event.deltaX || !event.deltaY ||
            strip.scrollWidth <= strip.clientWidth || event.target.closest('select,input')) return;
        strip.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
        event.preventDefault();
      }, {passive: false});
    }
    center.addEventListener('click', event => {
      if (!event.composedPath().some(node => node.hasAttribute?.('data-pages-removed'))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      switchTo('pages');
      hint(t('页面已删除。要使用原生绘制或插入文字，请撤销删除或打开已保存的副本。',
          'Pages removed. Undo the deletion or open the saved copy to draw or insert text.'), true);
    },true);
    const offset = delta => {
      const index = delta<0 ? pageTargets().previous : pageTargets().next;
      if (index >= 0) reading.navigate(index);
    };
    const insert = async kind => {
      if (busy || draft || (inline?.isEditing() && !await inline.commit())) return;
      switchTo('annotations', false);
      if (caps) markup.place(kind);
      else pendingPlacement = kind;
    };
    center.append(
        tool('arupa-previous', 'back', t('上一页','Previous page'), () => offset(-1)),
        tool('arupa-next', 'next', t('下一页','Next page'), () => offset(1)),
        tool('arupa-word', 'word', t('转 Word','Word'), () => switchTo('conversion'), true),
        tool('arupa-export', 'image', t('转图片','Export images'), () => switchTo('pages'), true),
        tool('arupa-crop', 'crop', t('截图','Screenshot'), () => insert('crop'), true));
    const selector = bar.querySelector('viewer-page-selector');
    // Ink2 changes the tool and may transfer focus to a different editor.
    // Commit the active block first and keep the current tool on failure.
    center.addEventListener('click',event => {
      const target = event.composedPath().find(n => n?.id==='annotate' || n?.id==='text-annotate');
      if (!target || !inline?.isEditing()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      inline.commit().then(ok => { if (ok && target.isConnected) target.click(); });
    },true);
    const observe = new MutationObserver(syncToolbar);
    // Observe only Chromium-owned controls. Our own updates must not create
    // another change cycle, including when a Lit subtree is replaced.
    const watchInk = () => {
      const ink = native('annotate-controls');
      if (ink && !native('arupa-edit-text')) {
        const textButton = native('text-annotate');
        if (textButton) textButton.dataset.label = t('插入文字', 'Insert text');
        ink.append(tool('arupa-edit-text','edit',supportsInline ? t('精确替换','Replace object') : t('修改原文','Edit text'),()=>switchTo('objects'),true),
            tool('arupa-insert-image','image',t('插入图片','Insert image'),()=>insert('image'),true),
            tool('arupa-watermark','watermark',t('水印','Watermark'),()=>insert('watermark'),true));
      }
      if (ink) observe.observe(ink, {attributes:true, subtree:true, attributeFilter:['disabled','aria-pressed']});
      syncToolbar();
    };
    new MutationObserver(watchInk).observe(center, {childList:true});
    watchInk();
    if (selector?.shadowRoot) observe.observe(selector.shadowRoot,
        {childList:true, subtree:true, characterData:true});
    toolbar.addEventListener('change-page', schedulePageSync);
    native('sidenavToggle')?.addEventListener('click', () => {
      if (activeMode() === 'annotations' && !draft) switchTo('home');
    });
    scroller.addEventListener('scroll', schedulePageSync, {passive:true});
    function schedulePageSync() {
      if (pageSync) return;
      pageSync = requestAnimationFrame(() => {
        pageSync = 0;
        syncPageButtons();
      });
    }
    let pageSync;
    // Switching layouts can leave the page number unchanged. Reconcile even
    // if Lit updated only the input property and no text node changed.
    toolbar.addController?.({hostUpdated() {
      schedulePageSync();
      syncSaveControls();
    }});
    schedulePageSync();
    pdfTheme.attach(viewer.shadowRoot, bar, adapter);
  }

  let pendingPlacement;
  function useInk(kind) {
    switchTo('edit');
    const control = native(kind==='text' ? 'text-annotate' : 'annotate');
    if(!control || control.disabled) return;
    if(control.getAttribute('aria-pressed')!=='true') control.click();
    if(kind==='text') return;
    const pick = attempts => {
      if(activeMode()!=='edit') return;
      for (const panel of viewer.shadowRoot.querySelectorAll('viewer-side-panel,viewer-bottom-toolbar')) {
        const brush=panel.shadowRoot?.querySelector('ink-brush-selector')?.shadowRoot?.getElementById(kind);
        if(brush) return brush.click();
      }
      if(attempts) requestAnimationFrame(()=>pick(attempts-1));
    };
    requestAnimationFrame(()=>pick(12));
  }

  function buildPanel() {
    panel = el('aside', 'arupa-pdf-tools');
    panel.hidden = true;
    panel.setAttribute('aria-label', t('PDF 工具', 'PDF tools'));
    const root = panel.attachShadow({mode:'open'});
    pdfTheme.panel(root);
    const work = el('div', 'work');
    const section = el('section', 'annotations');
    const tools = el('div', 'annotation-tools');
    tools.className = 'ribbon';
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', t('批注', 'Annotate'));
    for (const [kind, label] of Object.entries(kinds)) {
      if (kind === 'Text') tools.append(rule());
      tools.append(tool(kind === 'Text' ? 'note' : kind.toLowerCase(), kind, label, () => capture(kind), true));
    }
    tools.append(rule(), tool('annotations-tab', 'list', t('批注列表','Annotation list'), () => {
      comments = !comments;
      update();
    }), tool('pages-tab', 'pages', t('页面管理','Organize pages'), () => switchTo('pages')));

    const sidebar = el('div', 'sidebar');
    const header = el('header');
    header.append(t('批注', 'Annotations'), el('span','total'),
        tool('close', 'close', t('收起列表', 'Hide list'), () => {
          comments = false;
          update();
        }));
    const form = el('div', 'note-form');
    const input = el('textarea', 'note-text');
    input.placeholder = t('输入注解', 'Write a comment');
    input.setAttribute('aria-label', input.placeholder);
    input.maxLength = 4096;
    input.addEventListener('input', syncSaveControls);
    const actions = el('div', 'actions');
    actions.append(button('cancel-note', t('取消', 'Cancel'), () => {
      draft = null;
      hint();
      update();
    }), button('add-note', t('添加注解', 'Add comment'), addNote));
    form.append(input, actions);
    sidebar.append(header, form, el('p', '', t('选中文字后添加批注，点击列表定位。',
        'Select text to annotate. Click a comment to jump to it.')), el('div', 'list'));
    section.append(tools, sidebar);

    const pages = el('section', 'pages');
    const row = el('div', 'page-actions');
    row.className = 'ribbon';
    row.setAttribute('role', 'toolbar');
    row.setAttribute('aria-label', t('页面管理', 'Organize pages'));
    const pick = buildPagePicker(pages);
    const reorderButtons = group('reorder',
        tool('move-before', 'before', t('前移', 'Earlier'), () => move(-1), true),
        tool('move-after', 'after', t('后移', 'Later'), () => move(1), true),
        tool('rotate-left', 'rotateLeft', t('向左旋转', 'Rotate left'), () => rotate(-90)),
        tool('rotate-right', 'rotateRight', t('向右旋转', 'Rotate right'), () => rotate(90)));
    const zoomTiles = amount => {
      const size = parseFloat(getComputedStyle(panel).getPropertyValue('--tile'));
      panel.style.setProperty('--tile', Math.min(340,Math.max(90,size+amount))+'px');
    };
    row.append(tool('tiles-smaller','zoomOut',t('缩小缩略图','Smaller thumbnails'),()=>zoomTiles(-24)),
        tool('tiles-larger','zoomIn',t('放大缩略图','Larger thumbnails'),()=>zoomTiles(24)),
        pick, rule(),
        tool('extract','extract',t('提取页面','Extract'),()=>extract(false),true),
        tool('split','pages',t('拆分为单页 PDF','Split PDF'),()=>extract(true)),
        tool('insert-pdf','insert',t('插入 PDF','Insert PDF'),insertPdf,true),
        tool('insert-blank','blank',t('插入空白页','Blank page'),()=>insert(1,null,t('空白页','Blank page'))),
        reorderButtons,
        tool('delete-pages','trash',t('删除所选页面','Delete selected pages'),removePages),
        rule(),
        tool('export', 'image', t('导出 PNG','Export PNG'), () => writeCopy(true), true));
    const organizer = el('div', 'organizer');
    const warning=t('提取、拆分、删页或合并可能丢失目录、链接或标签，不能用于脱敏。',
        'Extraction, splitting, deletion or merging may lose outlines, links or tags. Not for redaction.');
    const modifier = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
    organizer.append(el('p', '', t('拖动可调整页面顺序，按住 ' + modifier + ' 或 Shift 多选',
        'Drag to reorder pages. Hold ' + modifier + ' or Shift to select multiple pages.') + ' · ' + warning), el('div', 'grid'));
    pages.append(row, organizer);
    // The active tab button is inside Chromium's toolbar, outside this panel.
    // Keep Select All in the organizer even before a tile receives focus.
    window.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'a' ||
          activeMode() !== 'pages' || !current || busy || byId('delete-confirm') ||
          byId('page-range-popover').matches(':popover-open') ||
          event.composedPath().some(node => node.matches?.('input,textarea,select,[contenteditable],dialog'))) return;
      event.preventDefault();
      event.stopPropagation();
      selectAll(false);
    }, true);
    const historyBar = el('div', 'history');
    historyBar.append(
        tool('undo', 'undo', t('撤销','Undo'), () => history(undo, redo)),
        tool('redo', 'redo', t('重做','Redo'), () => history(redo, undo)),
        tool('save', 'save', saveCopyLabel, () => writeCopy(false), true));
    const status = el('div', 'status');
    status.setAttribute('role', 'status');
    status.hidden = true;
    work.append(section, pages);
    const cancelExport = button('cancel-export', t('取消导出', 'Cancel export'), () => {
      exportController?.abort();
      cancelExport.hidden = true;
    });
    cancelExport.hidden = true;
    status.append(el('span', 'message'), cancelExport);
    root.append(work, status, historyBar);
    textPanel=buildTextPanel();
    markup=pdfMarkup({viewport:sourceViewport,stream,scroller,root,tools,t,el,button,change,hint,fail,error,transformed,ink:useInk,saveCrop,
        async previewPage(page, signal) {
          if (caps.canExport) {
            const {annotations, textEdits} = edits();
            try {
              const image = await request('exportPage', {page, annotations, scale:1, ...(textEdits ? {textEdits} : {})}, signal);
              return await createImageBitmap(new Blob([bytes(image,'image/png')], {type:'image/png'}));
            } catch {
              signal.throwIfAborted();
            }
          }
          const thumbnail = await adapter.thumbnail(page);
          signal.throwIfAborted();
          return createImageBitmap(new ImageData(new Uint8ClampedArray(thumbnail.imageData),thumbnail.width));
        },
        preparePlacement:()=>{
          // Below this width the comments rail floats over the actual page.
          if (comments && matchMedia('(max-width:740px)').matches) {
            comments = false;
            update();
          }
        },
        state:()=>({current,caps,busy,draft,active:activeMode()})});
    converter=pdfConvert({t,root,button,el,request,write:writeExport,selectedPages,edits,
        openPages:()=>switchTo('pages'),run,hint,error});
    root.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape' && !draft && !busy) switchTo('home');
      if (event.target.matches('input,textarea,select')) {
        event.stopPropagation();
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === 'z' || key === 'y') {
          event.preventDefault();
          event.stopPropagation();
          if (key === 'y' || event.shiftKey) history(redo, undo);
          else history(undo, redo);
        }
      }
    });
  }

  // Binding the toolbar can precede PDFium readiness. Hold at most one of
  // each command, only for this document, and never replay a dispatched job.
  const pendingCommands = new Map();
  const commandWaitMs = 4000;
  let commandTimer;
  function flushCommands() {
    clearTimeout(commandTimer);
    commandTimer = undefined;
    if (!adapter.connected) return pendingCommands.clear();
    for (const [id, deadline] of pendingCommands) {
      const expired = performance.now() >= deadline;
      if (!expired && id !== 3 && adapter.loadState === 'loading') continue;
      pendingCommands.delete(id);
      if (expired) fail(error('timeout'));
      else dispatchCommand(id);
    }
    if (pendingCommands.size) commandTimer = setTimeout(flushCommands, 50);
  }
  window.addEventListener('pagehide', () => {
    clearTimeout(commandTimer);
    pendingCommands.clear();
  });

  function command(id) {
    if (id !== 1 && id !== 2 && id !== 3) return false;
    if (id === 2 && !strings.printingEnabled) return false;
    if (!panel || (id !== 3 && adapter.loadState === 'loading')) {
      if (!pendingCommands.has(id)) pendingCommands.set(id, performance.now() + commandWaitMs);
      if (panel && commandTimer === undefined) commandTimer = setTimeout(flushCommands, 50);
      return true;
    }
    pendingCommands.delete(id);
    dispatchCommand(id);
    return true;
  }

  async function dispatchCommand(id) {
    if (id === 3) {
      switchTo('annotations');
      return;
    }
    if (!adapter.connected || adapter.loadState === 'failed') {
      fail(error('unavailable'));
      return;
    }
    // Opening tools reads state and annotations without changing the PDF.
    // Keep native commands in the original user gesture during those reads.
    // Mutations and exports still exclude a second chooser or print request.
    if (busy && (!loadingTools || hasChanges())) return;
    if (inline?.isEditing() && !await inline.commit()) return;
    if (pendingDraft()) fail(error(pendingDraft()));
    else if (hasChanges()) {
      if (id === 2 && caps.printLayout) {
        await run(async () => {
          await adapter.commitText();
          await request('printLayout', edits());
        });
      } else if (id === 2) fail(error(dirty() || toolbar.hasEdits || toolbar.hasInk2Edits ? 'print' : 'printCopy'));
      else writeCopy(false);
    } else {
      try {
        if (!busy) hint();
        await (id === 2 ? adapter.print() : adapter.save());
      } catch (reason) {
        fail(reason);
      }
    }
  }

  function intercept(event, id) {
    if (!pendingDraft() && !hasChanges() && (!busy || loadingTools) && adapter.loadState === 'success') return;
    // Chromium dispatches ORIGINAL before closing its menu. Only that explicit
    // choice may bypass composition, never a default download or Ctrl/Cmd+S.
    if (id === 1 && !busy && !pendingDraft() && adapter.loadState === 'success' && event.detail === 'ORIGINAL') {
      const downloads = native('downloads');
      if (downloads?.getMenu?.()?.open && event.composedPath()[0] === downloads) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    command(id);
  }

  function install() {
    const bound = adapter.bind();
    if (!bound) return false;
    ({viewer, toolbar, scroller} = bound);
    const {root} = bound;
    // Outlines store source destinations, including nested entries with XY
    // coordinates. Chromium's thumbnail and page selector already emit
    // visual positions. Translate only the bookmark event, never its model.
    const mapDestination = ({detail}) => {
      if (detail?.origin === 'bookmark' && Number.isInteger(detail.page)) {
        detail.page = positionOf(detail.page);
      }
    };
    root.addEventListener('change-page', mapDestination, true);
    root.addEventListener('change-page-and-xy', mapDestination, true);
    buildPanel();
    readingFeedback = el('div', 'arupa-feedback');
    readingFeedback.setAttribute('role', 'status');
    readingFeedback.hidden = true;
    root.prepend(panel, readingFeedback);
    overlay = el('div', 'arupa-pdf-marks');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
    root.querySelector('#main').append(overlay);
    scroller.addEventListener('scroll', layoutMarks, {passive: true});
    const sizes = new ResizeObserver(layoutMarks);
    sizes.observe(scroller);
    const sizer = root.querySelector('#sizer');
    if (sizer) sizes.observe(sizer);
    buildToolbar();
    copyBar = el('div', 'arupa-copy-bar');
    copyBar.hidden = true;
    copyLabel = el('span', 'copy-layout-label');
    copyLabel.setAttribute('role','status');
    previewCopy = button('preview-copy','',showCopy);
    copyBar.append(copyLabel, previewCopy);
    root.getElementById('container').before(copyBar);
    viewer.addEventListener('arupa-pdf-dirty-changed', syncSaveControls);
    window.addEventListener('arupa-pdf-link-denied', () => fail(error('denied')));
    window.addEventListener('arupa-pdf-save-error', () => fail(error(window.showSaveFilePicker ? 'io' : 'picker')));
    const readRequest = async (action,args,signal) => {
      if (action !== 'search') return request(action,args,signal);
      const page = sourceAt(args.page);
      const edits = current?.textEdits.filter(e => e.page === page);
      const result = await request(action, {...args,page,
        ...(edits?.length ? {textEdits:wireText(edits)} : {})}, signal);
      if (page !== args.page) {
        for (const match of result.matches) {
          for (const region of match) region.page = positionOf(region.page);
        }
      }
      return result;
    };
    reading=pdfReading({viewer,viewport,toolbar,overlay,button,el,tool,t,request:readRequest,transformed,native,activeMode,switchTo,syncToolbar});
    if (supportsInline) {
      inline = pdfInlineEditor({viewer,viewport:sourceViewport,scroller,request,t,el,button,hint,fail,error,transformed,
        state:()=>({active:activeMode()==='edit' && !!current &&
            !current.textEdits.some(e => !e.sources) &&
            !native('annotate-controls')?.querySelector('.annotate-button[aria-pressed=true]'),
          visible:panel.hidden,current,busy}),
        onDraft:update,apply:applyInline});
    }
    update();

    // Keep Chromium's own controls and Ink2 behavior when there are no
    // pending tool changes. Capture both mouse and keyboard toolbar events.
    toolbar.addEventListener('save', event => intercept(event, 1), true);
    toolbar.addEventListener('print', event => intercept(event, 2), true);
    window.addEventListener('keydown', event => {
      if (root.getElementById('arupa-copy-preview')?.open || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if ((key === 'z' || key === 'y') && panel.hidden && !inline?.isEditing() &&
          !event.composedPath().some(node => node.matches?.('input,textarea,select,[contenteditable]')) &&
          !native('annotate-controls')?.querySelector('.annotate-button[aria-pressed=true]')) {
        const backwards = key === 'z' && !event.shiftKey;
        const stack = backwards ? undo : redo;
        if (stack.length) {
          event.preventDefault();
          event.stopImmediatePropagation();
          history(stack, backwards ? redo : undo);
        }
      } else if (key === 's' || key === 'p') {
        event.preventDefault();
        event.stopImmediatePropagation();
        command(key === 's' ? 1 : 2);
      }
    }, true);
    window.addEventListener('beforeunload', event => {
      if (writing || hasUnsavedChanges()) {
        event.preventDefault();
        event.returnValue = true;
      }
    });
    flushCommands();
    return true;
  }

  // The viewer reads this preference in its constructor. Preserve both an
  // explicit sidebar choice and Chromium's per-document #navpanes override.
  try {
    if (localStorage.getItem('sidenavCollapsed') === null) localStorage.setItem('sidenavCollapsed', '1');
  } catch { /* Storage may be unavailable for a transient viewer. */ }
  adapter.setCommandHandler(command);
  function start() {
    if (install()) return;
    const timer = setInterval(() => {
      if (install()) clearInterval(timer);
    }, 100);
    window.addEventListener('pagehide', () => clearInterval(timer), {once: true});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();
})();
