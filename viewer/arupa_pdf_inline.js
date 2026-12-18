// Inline editing stays inside the full-page viewer. Only the active block is
// rendered as editable DOM. Committed edits are painted by the PDF renderer.
function pdfInlineEditor({viewer, viewport, scroller, request, t, el, button, hint,
                          fail, error, state, onDraft, apply}) {
  const root = viewer.shadowRoot;
  const layer = el('div', 'arupa-pdf-inline');
  layer.hidden = true;
  root.querySelector('#main').append(layer);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    #arupa-pdf-inline {
      position:absolute;inset:0;overflow:clip;pointer-events:none;
      font:13px var(--doc-font);color:var(--doc-text);isolation:isolate;
      --inline-blue:#455bff;
    }
    #arupa-pdf-inline [hidden], #arupa-pdf-inline[hidden] {display:none!important}
    #arupa-pdf-inline .inline-page, #arupa-pdf-inline .inline-block,
    #inline-editor, #inline-cover {position:absolute;box-sizing:border-box}
    #arupa-pdf-inline .inline-block {
      appearance:none;background:none;margin:0;padding:0;pointer-events:auto;
      cursor:text;border:1px dashed #52637a50;border-radius:1px;
    }
    #arupa-pdf-inline .inline-block:is(:hover,:focus-visible) {
      outline:1px solid var(--inline-blue);border-color:transparent;
    }
    #inline-editor, #inline-cover {background:white;transform-origin:0 0;z-index:1}
    #inline-editor {
      pointer-events:auto;width:max-content;outline:1px solid var(--inline-blue);
      outline-offset:1px;z-index:2;cursor:text;
    }
    #inline-text {
      outline:0;white-space:pre-wrap;overflow-wrap:anywhere;
      user-select:text;caret-color:#202340;line-height:1.3;letter-spacing:normal;
      color-scheme:light;
    }
    #inline-text::selection, #inline-text span::selection {background:#c6d5ff;color:inherit}
    #inline-move, #inline-resize {
      position:absolute;top:50%;transform:translate(-50%,-50%) scale(var(--inverse));
      border:1px solid var(--inline-blue);border-radius:100%;background:white;
      width:9px;height:9px;padding:0;cursor:move;touch-action:none;
    }
    #inline-move {left:-1px}
    #inline-resize {left:calc(100% + 1px);cursor:ew-resize}
    #inline-move:after,#inline-resize:after {content:'';position:absolute;inset:-5px}
    #inline-toolbar {
      position:absolute;pointer-events:auto;z-index:3;box-sizing:border-box;
      display:flex;gap:3px;padding:5px;align-items:center;flex-wrap:wrap;
      width:max-content;max-width:calc(100% - 12px);border-radius:11px;
      background:var(--doc-surface);border:1px solid var(--doc-boundary);
      box-shadow:0 8px 24px #151a2928,0 2px 6px #1215290d;
    }
    #inline-toolbar :is(button,select,input) {
      font:inherit;color:inherit;box-sizing:border-box;cursor:pointer;
      border:0;border-radius:6px;height:28px;padding:0 6px;background:transparent;
    }
    #inline-toolbar button {min-width:27px;font-size:15px}
    #inline-toolbar :is(input,select) {background:var(--doc-control)}
    #inline-toolbar :is(input,button,select):hover {background:var(--doc-hover)}
    #inline-toolbar button[aria-pressed=true] {background:var(--doc-selection);color:var(--doc-accent)}
    #inline-toolbar #inline-font {max-width:144px}
    #inline-toolbar #inline-bold {font-weight:700}
    #inline-toolbar #inline-italic {font:italic 18px Georgia,serif}
    #inline-toolbar label {display:flex;background:var(--doc-control);border-radius:6px;align-items:center;padding-right:6px}
    #inline-toolbar #inline-size {width:50px;text-align:right;cursor:text;padding-right:1px}
    #inline-size::-webkit-inner-spin-button {appearance:none}
    #inline-toolbar #inline-color {display:grid;place-items:center}
    #inline-color:after {
      content:'';width:14px;height:14px;border-radius:50%;border:2px solid transparent;
      background:linear-gradient(var(--swatch),var(--swatch)) padding-box,
        conic-gradient(#746aff,#e367e6,#ff796f,#ffe260,#66ddb9,#746aff) border-box;
    }
    #inline-palette {
      position:absolute;right:0;top:calc(100% + 6px);padding:10px;display:grid;
      grid-template-columns:repeat(5,24px);gap:7px;z-index:1;
      border:1px solid var(--doc-boundary);border-radius:9px;background:var(--doc-surface);
      box-shadow:0 8px 24px #151a2928;
    }
    #inline-toolbar #inline-palette button {
      border-radius:50%;min-width:0;height:24px;border:1px solid #8891a244;
    }
    #inline-palette button[aria-pressed=true] {outline:2px solid var(--doc-accent);outline-offset:1px}
    #inline-toolbar #inline-hex {grid-column:1/-1;cursor:text}
    #inline-hex:invalid {outline:1px solid var(--doc-error)}
    #inline-toolbar #inline-apply {color:var(--doc-accent);border-left:1px solid var(--doc-boundary)}
  `);
  root.adoptedStyleSheets.push(sheet);

  const cache = new Map();
  const pages = new Map();
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
  const px = n => n + 'px';
  const sameStyle = (a, b) => a === b || (a.font === b.font && a.size === b.size &&
      a.bold === b.bold && a.italic === b.italic && a.color === b.color);
  const face = o => ({
    font:o.font || 'sans-serif', size:o.size, bold:!!o.bold, italic:!!o.italic,
    color:o.color || '#000000',
  });
  let session, saving, scheduled, rotated = false;
  const isEditing = () => !!session;
  const pending = () => !!(session?.dirty || session?.composing);

  // Bounding boxes describe ink, not glyph advance. Full-width punctuation
  // can therefore look like a word gap. Prefer the PDF's actual whitespace
  // and infer only unambiguous gaps (e.g. a missing space before CJK).
  function missingSpace(a, b, gap) {
    const last = a.at(-1), first = b[0];
    if (!/[\p{L}\p{N}]/u.test(last) || !/[\p{L}\p{N}]/u.test(first)) return false;
    const eastAsian = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u;
    if (eastAsian.test(last) !== eastAsian.test(first)) return gap > .24;
    return !eastAsian.test(first) && gap > .35 && (a.length > 1 || b.length > 1);
  }

  // A PDF text object can be as small as one glyph. Cluster on the baseline,
  // split at gutters, then join adjacent lines only within the same column.
  function group({objects, pageWidth:w, pageHeight:h}, used) {
    const rows = [];
    const chars = objects.filter(o => !used.has(o.index) && o.text && o.size > 0 &&
        o.unitRect?.length === 4 && Number.isFinite(o.baseline))
        .sort((a,b) => a.baseline - b.baseline);
    for (const o of chars) {
      const prev = rows.at(-1);
      if (prev && (o.baseline - prev[0].baseline)*h <= Math.min(prev[0].size, o.size)*.22)
        prev.push(o);
      else rows.push([o]);
    }
    const lines = [];
    for (const row of rows) {
      let line;
      for (const o of row.sort((a,b) => a.unitRect[0] - b.unitRect[0])) {
        const [l,top,r,b] = o.unitRect;
        const gap = line ? (l - line.right)*w : Infinity;
        const em = Math.min(o.size,line?.size ?? o.size);
        if (!line || gap > em*.85 || gap < -em*.45) {
          line = {left:l, origin:o.origin, right:r, top, bottom:b, size:o.size, y:o.baseline,
                  text:'', faces:[], sources:[]};
          lines.push(line);
        } else if (gap > em*.24 && missingSpace(line.text,o.text,gap/em)) {
          line.text += ' ';
          line.faces.push(line.faces.at(-1));
        }
        line.right = Math.max(line.right, r);
        line.top = Math.min(top, line.top);
        line.bottom = Math.max(b, line.bottom);
        line.size = Math.max(line.size, o.size);
        line.sources.push({index:o.index, original:o.text});
        line.text += o.text;
        line.faces.push(...Array(o.text.length).fill(face(o)));
      }
    }
    const groups = [];
    let lastRow = [], thisRow = [];
    for (const line of lines) {
      if (thisRow.length && thisRow[0].y !== line.y) {
        lastRow = thisRow;
        thisRow = [];
      }
      // Long lines of flowing prose often use 1.8em leading. Use a tighter
      // limit for narrow columns, labels and tables to avoid merging cells.
      const prev = lastRow.find(g =>
        (line.y - g.y)*h >= line.size*.9 &&
        (line.y - g.y)*h <= line.size*(g.right-g.left >= .6 ? 1.8 : 1.65) &&
        Math.abs(line.left - g.left)*w < line.size*.5 &&
        Math.abs(line.size/g.size - 1) < .12 &&
        (g.right-g.left)*w >= line.size*5 && !/[。！？；.!?;]\s*$/.test(g.text));
      if (prev) {
        prev.y = line.y;
        prev.right = Math.max(prev.right, line.right);
        prev.bottom = line.bottom;
        prev.sources.push(...line.sources);
        prev.text += '\n' + line.text;
        prev.faces.push(prev.faces.at(-1), ...line.faces);
        thisRow.push(prev);
      } else {
        line.baseline = line.y;
        groups.push(line);
        thisRow.push(line);
      }
    }
    for (const block of groups) {
      block.box = [block.left, block.top, block.right, block.bottom];
      block.align = 'left';
      block.auto = !block.text.includes('\n');
    }
    return groups;
  }

  function blocksFor(info, edits) {
    const used = new Set();
    const edited = [];
    for (const edit of edits) {
      if (!edit.sources?.length || !edit.box || !edit.styles) continue;
      edit.sources.forEach(o => used.add(o.index));
      const faces = [];
      for (const s of edit.styles) faces.push(...Array(s.end-s.start).fill(face(s)));
      edited.push({...edit, faces});
    }
    return [...group(info, used), ...edited];
  }

  function load(page) {
    const entry = {controller:new AbortController()};
    cache.set(page, entry);
    request('objects', {page}, entry.controller.signal).then(data => {
      if (cache.get(page) !== entry) return;
      if (!(data.pageWidth > 0 && data.pageHeight > 0 && Array.isArray(data.objects)))
        throw error('text_unavailable');
      entry.data = data;
      if (!data.objects.length && viewport.getMostVisiblePage() === page) fail(error('no_text'));
      layout();
    }).catch(reason => {
      if (cache.get(page) === entry && state().active) fail(reason);
    });
    return entry;
  }

  function boxStyle(box) {
    return {left:box[0]*100+'%',top:box[1]*100+'%',
            width:(box[2]-box[0])*100+'%',height:(box[3]-box[1])*100+'%'};
  }

  function paintPage(page, rect, current) {
    let node = pages.get(page);
    if (!node) {
      node = el('div');
      node.className = 'inline-page';
      layer.append(node);
      pages.set(page, node);
    }
    Object.assign(node.style, {left:px(rect.x), top:px(rect.y), width:px(rect.width), height:px(rect.height)});
    const info = (cache.get(page) || load(page)).data;
    if (!info || node.edits === current.textEdits) return;
    node.edits = current.textEdits;
    node.replaceChildren();
    for (const block of blocksFor(info, current.textEdits.filter(e => e.page === page))) {
      const mark = button('', '', async event => {
        if (saving || state().busy || (session && !(await commit()))) return;
        if (!state().active || !state().visible) return;
        begin(page, block, info, event);
      });
      mark.className = 'inline-block';
      mark.dataset.page = page;
      mark.dataset.index = block.sources[0].index;
      mark.setAttribute('aria-label', t('修改原文', 'Edit text') + ' ' + block.text.slice(0, 60));
      Object.assign(mark.style, boxStyle(block.box));
      node.append(mark);
    }
  }

  function paint() {
    scheduled = 0;
    const {active, visible, current} = state();
    const turned = !!viewport.getClockwiseRotations?.();
    if (active && turned && !rotated)
      hint(t('请先恢复页面原始方向，再修改原文。', 'Reset view rotation to edit text.'));
    rotated = active && turned;
    layer.hidden = !active || !visible || !current || turned;
    if (layer.hidden) return;
    const visibleSource = viewport.getMostVisiblePage();
    const center = viewport.positionOf?.(visibleSource) ?? visibleSource;
    const visiblePages = new Set();
    // Scan both directions from Chromium's current page so two-up mode,
    // small zoom levels and mixed paper sizes use exactly the plugin geometry.
    const total = root.querySelector('viewer-toolbar')?.docLength || Math.max(...current.order)+1;
    for (const step of [1,-1]) {
      for (let i = step === 1 ? center : center-1; i >= 0 && i < total; i += step) {
        const p = viewport.sourceAt?.(i) ?? i;
        const r = viewport.getPageScreenRect(p);
        if (!r?.width || !r.height || r.y > layer.clientHeight || r.y+r.height < 0) break;
        if (!current.order.includes(p)) continue;
        visiblePages.add(p);
        paintPage(p, r, current);
      }
    }
    for (const [p,node] of pages) {
      if (!visiblePages.has(p)) {
        node.remove();
        pages.delete(p);
      }
    }
    for (const [p,entry] of cache) {
      if (cache.size <= 8) break;
      if (visiblePages.has(p)) continue;
      cache.delete(p);
      entry.controller.abort();
    }
    if (session) position();
  }

  function layout() {
    if (!scheduled && (state().active || !layer.hidden)) scheduled = requestAnimationFrame(paint);
  }

  function refresh() {
    for (const node of pages.values()) node.edits = null;
    layout();
  }

  const cover = el('div','inline-cover');
  const editor = el('div','inline-editor');
  const text = el('div','inline-text');
  text.setAttribute('role','textbox');
  text.setAttribute('aria-label', t('修改原文','Edit text'));
  text.setAttribute('aria-multiline', 'true');
  text.contentEditable = 'plaintext-only';
  text.spellcheck = false;
  const bar = el('div','inline-toolbar');
  bar.setAttribute('role','toolbar');
  bar.setAttribute('aria-label', t('文字格式','Text formatting'));
  const title = (node, str) => {
    node.setAttribute('aria-label', str);
    node.title = str;
    return node;
  };
  const tool = (id, label, name, fn) => {
    const node = title(button('inline-'+id, label, fn), name);
    node.addEventListener('mousedown', e => e.preventDefault());
    return node;
  };
  const move = tool('move','',t('移动文字','Move text'), () => {});
  const resize = tool('resize','',t('调整文本框宽度','Resize text box'), () => {});
  editor.append(text, move, resize);
  const font = title(el('select','inline-font'), t('字体','Font'));
  const families = new Map([
    ['sans-serif',t('黑体','Sans serif')], ['serif',t('宋体','Serif')],
    ['monospace',t('等宽','Monospace')],
  ]);
  // Match the native writer's embeddable platform families. Keep a generic
  // choice available even on systems with no optional language packs.
  const platformFonts = /^Mac/.test(navigator.platform) ?
      ['Heiti SC','Songti SC','Arial','Arial Unicode MS','Times New Roman','Menlo'] :
      /^Win/.test(navigator.platform) ?
      ['Microsoft YaHei','SimSun','Arial','Times New Roman','Consolas'] :
      ['Noto Sans SC','WenQuanYi Zen Hei','WenQuanYi Micro Hei',
       'Liberation Sans','Liberation Serif','Liberation Mono',
       'DejaVu Sans','DejaVu Serif','DejaVu Sans Mono'];
  const labels = new Map([['Heiti SC','黑体-简'],['Songti SC','宋体-简'],
    ['Microsoft YaHei','微软雅黑'],['SimSun','中易宋体'],
    ['WenQuanYi Zen Hei','文泉驿正黑'],['WenQuanYi Micro Hei','文泉驿微米黑']]);
  let fontsReady = false;
  function loadFamilies() {
    if (fontsReady) return;
    const fontCheck = document.createElement('canvas').getContext('2d');
    for (const name of platformFonts) {
      const measure = fallback => {
        fontCheck.font = '24px "' + name + '", ' + fallback;
        return fontCheck.measureText('AiMW').width;
      };
      if (measure('serif') === measure('monospace')) families.set(name,t(labels.get(name) || name,name));
    }
    fontsReady = true;
  }
  const align = title(el('select','inline-align'), t('对齐方式','Alignment'));
  align.add(new Option(t('左对齐','Left'),'left'));
  align.add(new Option(t('居中','Center'),'center'));
  align.add(new Option(t('右对齐','Right'),'right'));
  const size = title(el('input','inline-size'), t('字号（磅）','Font size (pt)'));
  size.type = 'number';
  size.min = 1;
  size.max = 512;
  size.step = .1;
  const sizeBox = el('label');
  sizeBox.append(size,'pt');
  const smaller = tool('smaller','T−',t('减小字号','Decrease font size'), () => stepSize(-1));
  const larger = tool('larger','T+',t('增大字号','Increase font size'), () => stepSize(1));
  const bold = tool('bold','B',t('加粗','Bold'), () => format({bold:!activeFace().bold}));
  const italic = tool('italic','I',t('倾斜','Italic'), () => format({italic:!activeFace().italic}));
  // Keep color selection in the viewer: some offscreen hosts have no native
  // color dialog. Moving focus to the hex field must preserve the text range.
  const palette = el('div','inline-palette');
  const hex = title(el('input','inline-hex'),t('十六进制颜色','Hex color'));
  hex.pattern = '#[0-9a-fA-F]{6}';
  hex.maxLength = 7;
  hex.required = true;
  const color = tool('color','',t('文字颜色','Text color'),() => {
    palette.hidden = !palette.hidden;
    color.setAttribute('aria-expanded',String(!palette.hidden));
    if (!palette.hidden) position();
  });
  for (const value of ['#151923','#536179','#ffffff','#ff4050','#fb923c',
                       '#eab308','#16a34a','#119cba','#1849fb','#9333ea']) {
    const swatch = tool('color-'+value.slice(1),'',value,() => format({color:value}));
    swatch.dataset.color = value;
    swatch.style.background = value;
    palette.append(swatch);
  }
  palette.append(hex);
  function hidePalette() {
    color.setAttribute('aria-expanded','false');
    palette.hidden = true;
  }
  hidePalette();
  layer.addEventListener('pointerdown',e => {
    if (!color.contains(e.target) && !palette.contains(e.target)) hidePalette();
  });
  const accept = tool('apply','✓',t('应用修改','Apply'), () => commit());
  const discard = tool('cancel','×',t('取消修改','Cancel'), () => cancel());
  bar.append(font,align,sizeBox,smaller,larger,bold,italic,color,accept,discard,palette);
  editor.hidden = bar.hidden = cover.hidden = true;
  layer.append(cover,editor,bar);

  // Offsets use UTF-16, as in DOM ranges and IME input events. Keep the
  // selection independently of focus (menus and the color picker take focus).
  const selection = () => root.getSelection();
  function offset(node, at) {
    const r = document.createRange();
    r.setStart(text, 0);
    r.setEnd(node, at);
    return r.toString().length;
  }
  function readSelection() {
    const sel = selection();
    if (!session || !sel?.rangeCount || !text.contains(sel.anchorNode) || !text.contains(sel.focusNode)) return;
    session.start = offset(sel.anchorNode, sel.anchorOffset);
    session.end = offset(sel.focusNode, sel.focusOffset);
    syncTools();
  }
  function locate(n) {
    if (n === session.text.length && text.lastElementChild?.tagName === 'BR')
      return [text,text.childNodes.length-1];
    for (const span of text.children) {
      if (n <= span.textContent.length && span.firstChild) return [span.firstChild,n];
      n -= span.textContent.length;
    }
    return [text,text.childNodes.length];
  }
  function restoreSelection() {
    text.focus({preventScroll:true});
    selection().setBaseAndExtent(...locate(session.start),...locate(session.end));
  }
  function activeFace() {
    const i = Math.min(session.start, session.end);
    return session.faces[session.start === session.end ? Math.max(0, i-1) : i] || session.fallback;
  }
  function syncTools() {
    const s = activeFace();
    if (root.activeElement !== size) size.value = Number(s.size.toFixed(1));
    font.value = s.font;
    align.value = session.align;
    color.style.setProperty('--swatch',s.color);
    if (root.activeElement !== hex) hex.value = s.color;
    for (const swatch of palette.querySelectorAll('button'))
      swatch.setAttribute('aria-pressed',String(swatch.dataset.color === s.color));
    bold.setAttribute('aria-pressed',s.bold);
    italic.setAttribute('aria-pressed',s.italic);
  }
  function ranges({faces}) {
    const result = [];
    for (let start = 0; start < faces.length;) {
      let end = start+1;
      while (end < faces.length && sameStyle(faces[start],faces[end])) end++;
      result.push({start,end,...faces[start]});
      start = end;
    }
    return result;
  }
  function style(node, s) {
    node.style.fontFamily = families.has(s.font) ? s.font : JSON.stringify(s.font) + ', sans-serif';
    node.style.fontSize = px(s.size);
    node.style.fontWeight = s.bold ? 'bold' : 'normal';
    node.style.fontStyle = s.italic ? 'italic' : 'normal';
    node.style.color = s.color;
  }
  function render() {
    const s = session;
    style(text, s.faces[0] || s.fallback);
    text.style.textAlign = s.align;
    text.replaceChildren(...ranges(s).map(part => {
      const span = el('span', '', s.text.slice(part.start,part.end));
      style(span, part);
      return span;
    }));
    // Blink needs a real final line box for the insertion point after Enter.
    // An empty BR is not included in textContent or in the saved runs.
    if (s.text.endsWith('\n') || !s.text) text.append(el('br'));
    position();
    restoreSelection();
    syncTools();
  }

  // Editor coordinates are PDF points. Scaling the whole editing element
  // (including its selection) keeps wrapping invariant across zoom and DPI.
  function position() {
    const s = session;
    const {pageWidth:w,pageHeight:h} = s.info;
    const rect = viewport.getPageScreenRect(s.page);
    const sx = rect.width/w, sy = rect.height/h;
    const [l,t,r,b] = s.sourceBox;
    Object.assign(cover.style, {left:px(rect.x + l*rect.width-1), top:px(rect.y+t*rect.height-1),
        width:px((r-l)*rect.width+2),height:px((b-t)*rect.height+2)});
    editor.style.setProperty('--inverse',1/sx);
    Object.assign(editor.style, {
      left:px(rect.x+s.left*sx),top:px(rect.y+s.top*sy),
      transform:'scale('+sx+','+sy+')', width:s.auto ? 'max-content' : px(s.width),
      minWidth:px(Math.min(s.width,w-s.left)),maxWidth:px(w-s.left),
    });
    bar.hidden = false;
    const bounds = editor.getBoundingClientRect(), surface = layer.getBoundingClientRect();
    const x = bounds.x-surface.x+(bounds.width-bar.offsetWidth)/2;
    const y = bounds.y-surface.y-bar.offsetHeight-10;
    bar.style.left = px(clamp(x,6,layer.clientWidth-bar.offsetWidth-6));
    bar.style.top = px(clamp(y >= 6 ? y : bounds.bottom-surface.y+10,6,
        layer.clientHeight-bar.offsetHeight-6));
    if (!palette.hidden)
      palette.style.top = bar.offsetTop+bar.offsetHeight+palette.offsetHeight+8 > layer.clientHeight ?
          px(-palette.offsetHeight-6) : 'calc(100% + 6px)';
    bar.hidden = bounds.bottom < surface.top || bounds.top > surface.bottom ||
        bounds.right < surface.left || bounds.left > surface.right;
  }

  function begin(page, block, info, event) {
    const [l,top,r] = block.box;
    const fallback = block.faces[0] || face({size:12});
    const left = Math.max(0, block.origin ?? l) * info.pageWidth;
    const y = block.baseline != null ? block.baseline*info.pageHeight - block.size : top*info.pageHeight;
    const base = block.appendBase || (block.auto && block.baseline != null ? {
      text:block.text, styles:ranges(block), right:r, baseline:block.baseline, left, top:Math.max(0,y),
    } : null);
    session = {
      page,info,sources:block.sources,sourceBox:block.box,originalBox:block.originalBox || block.box, fallback,
      appendBase:base,
      text:block.text,faces:block.faces,align:block.align,auto:block.auto,
      left,top:Math.max(0,y),width:Math.max(8,r*info.pageWidth-left),
      start:0,end:block.text.length, undo:[],redo:[],dirty:false,composing:false,
    };
    loadFamilies();
    font.replaceChildren();
    const names = new Map(families);
    for (const s of block.faces) if (!names.has(s.font)) names.set(s.font,s.font);
    for (const [key,label] of names) font.add(new Option(label,key));
    cover.hidden = editor.hidden = bar.hidden = false;
    render();
    if (event.detail && document.caretPositionFromPoint) {
      const caret = document.caretPositionFromPoint(event.clientX,event.clientY,{shadowRoots:[root]});
      if (caret && text.contains(caret.offsetNode)) {
        session.start = session.end = offset(caret.offsetNode,caret.offset);
        restoreSelection();
      }
    }
    onDraft();
  }

  // Snapshots only share immutable style objects. Local undo stays local
  // until a successful Apply creates one entry in the document's history.
  function snapshot() {
    const {text,faces,start,end,left,top,width,auto,align,dirty,fallback} = session;
    return {text,faces,start,end,left,top,width,auto,align,dirty,fallback};
  }
  function record(before = snapshot()) {
    session.undo.push(before);
    if (session.undo.length > 64) session.undo.shift();
    session.redo.length = 0;
    session.dirty = true;
  }
  function undo(redo) {
    const from = redo ? session.redo : session.undo;
    if (!from.length) return;
    (redo ? session.undo : session.redo).push(snapshot());
    Object.assign(session,from.pop());
    render();
    onDraft();
  }
  function format(change) {
    if (!session || saving || session.composing) return;
    hidePalette();
    const s = session;
    record();
    const [a,b] = s.start === s.end ? [0,s.faces.length] :
        [Math.min(s.start,s.end), Math.max(s.start,s.end)];
    s.faces = s.faces.map((v,i) => i >= a && i < b ? {...v,...change} : v);
    if (!s.text) s.fallback = {...s.fallback,...change};
    render();
    onDraft();
  }
  function stepSize(dir) {
    format({size:clamp(Math.round(activeFace().size*10)/10 + dir, +size.min,+size.max)});
  }
  font.addEventListener('change',() => format({font:font.value}));
  size.addEventListener('change',() => {
    if (size.value && size.validity.valid) format({size:size.valueAsNumber});
    else if (session) size.value = Number(activeFace().size.toFixed(1));
  });
  size.addEventListener('keydown',e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      size.blur();
      restoreSelection();
    }
  });
  hex.addEventListener('keydown',e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (hex.validity.valid) format({color:hex.value.toLowerCase()});
  });
  align.addEventListener('change',() => {
    if (!session || saving || session.composing) return;
    record();
    session.align = align.value;
    render();
    onDraft();
  });

  // Do not replace a text node while the IME owns its composition range.
  // Reconcile after compositionend as a single undo step, preserving styles
  // on both sides even when autocomplete replaces more than the selection.
  function reconcile(next, cursor) {
    const s = session;
    const before = s.before || snapshot();
    s.before = null;
    if (next === s.text) {
      render();
      return;
    }
    if (next.length > 65536) {
      render();
      fail(error('too_large'));
      return;
    }
    let start = 0, end = 0;
    const caret = Math.min(before.start,before.end);
    while (start < caret && s.text[start] === next[start]) start++;
    while (end < Math.min(s.text.length,next.length)-start &&
           s.text.at(-end-1) === next.at(-end-1)) end++;
    const added = next.length-end-start;
    const inherit = s.faces[start === before.end && start === before.start ? start-1 : start] ||
        s.faces[start] || s.fallback;
    record(before);
    s.faces = [...s.faces.slice(0,start), ...Array(added).fill(inherit), ...s.faces.slice(s.text.length-end)];
    s.text = next;
    s.start = s.end = clamp(cursor ?? start+added,0,next.length);
    render();
    onDraft();
  }
  function insert(value) {
    const a = Math.min(session.start,session.end), b = Math.max(session.start,session.end);
    reconcile(session.text.slice(0,a) + value + session.text.slice(b), a+value.length);
  }
  function nativeInput() {
    if (!session || session.composing || saving) return;
    const sel = selection();
    const caret = sel?.focusNode && text.contains(sel.focusNode) ? offset(sel.focusNode,sel.focusOffset) : null;
    reconcile(text.textContent,caret);
  }
  document.addEventListener('selectionchange',() => {
    if (session && !session.composing) readSelection();
  });
  text.addEventListener('compositionstart',() => {
    if (!session) return;
    session.before = snapshot();
    session.composing = true;
    onDraft();
  });
  text.addEventListener('compositionend',() => {
    if (!session) return;
    session.composing = false;
    nativeInput();
    onDraft();
  });
  text.addEventListener('beforeinput',e => {
    if (saving || !session) return e.preventDefault();
    if (session.composing || e.isComposing) return;
    readSelection();
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
      e.preventDefault();
      undo(e.inputType === 'historyRedo');
    } else if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
      e.preventDefault();
      insert('\n');
    } else session.before = snapshot();
  });
  text.addEventListener('input',nativeInput);
  text.addEventListener('paste',e => {
    e.preventDefault();
    if (!session || session.composing || saving) return;
    readSelection();
    const plain = e.clipboardData.getData('text/plain');
    if (plain) insert(plain.replace(/\r\n?/g,'\n').replace(/\t/g,'    '));
  });
  text.addEventListener('drop',e => e.preventDefault());
  layer.addEventListener('keydown',e => {
    if (!session || saving || session.composing || e.isComposing) return;
    const cmd = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (key === 'escape' && !palette.hidden) {
      hidePalette();
      restoreSelection();
    } else if (key === 'escape') cancel();
    else if (cmd && key === 'enter') commit();
    else if (text.contains(e.target) && cmd && ['z','y','b','i','a'].includes(key)) {
      if (key === 'a') {
        session.start = 0;
        session.end = session.text.length;
        restoreSelection();
      } else if (key === 'b') bold.click();
      else if (key === 'i') italic.click();
      else undo(key === 'y' || e.shiftKey);
    } else {
      if (!cmd || (key !== 's' && key !== 'p')) e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  });

  function drag(handle, sizing) {
    let origin;
    handle.addEventListener('pointerdown',e => {
      if (e.button || !session || saving || session.composing) return;
      e.preventDefault();
      const rect = viewport.getPageScreenRect(session.page);
      const before = snapshot();
      const sx = session.info.pageWidth/rect.width;
      const sy = session.info.pageHeight/rect.height;
      const box = editor.getBoundingClientRect();
      origin = {before,sx,sy,x:e.clientX,y:e.clientY,w:box.width*sx,h:box.height*sy};
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove',e => {
      if (!origin || !session || !handle.hasPointerCapture(e.pointerId)) return;
      const {before,sx,sy,x,y,w,h} = origin;
      const dx = (e.clientX-x)*sx, dy = (e.clientY-y)*sy;
      const {pageWidth,pageHeight} = session.info;
      if (sizing) {
        session.width = clamp(w+dx,8,pageWidth-session.left);
        session.auto = false;
      } else {
        session.left = clamp(before.left+dx,0,pageWidth-w);
        session.top = clamp(before.top+dy,0,pageHeight-h);
      }
      position();
    });
    handle.addEventListener('lostpointercapture',() => {
      if (origin && session) {
        const before = origin.before;
        if (session.width !== before.width || session.left !== before.left || session.top !== before.top) {
          record(before);
          onDraft();
        }
        restoreSelection();
      }
      origin = null;
    });
  }
  drag(move,false);
  drag(resize,true);

  // Measure the browser's actual wrapped lines, including partial style runs.
  // The native writer takes normalized baseline coordinates (never screen px).
  function makeEdit() {
    const s = session, styles = ranges(s);
    if (layer.hidden || !state().active || !state().visible || viewport.getClockwiseRotations?.())
      throw error('text_unavailable');
    position();
    const page = viewport.getPageScreenRect(s.page);
    const layerRect = layer.getBoundingClientRect(), box = editor.getBoundingClientRect();
    const w = s.info.pageWidth, h = s.info.pageHeight;
    const left = layerRect.x+page.x, top = layerRect.y+page.y;
    if (!box.width || !box.height || !page.width || !page.height ||
        box.bottom > top+page.height+.5 || box.right > left+page.width+.5)
      throw error('text_unavailable');
    // Preserve the original embedded glyphs when only appending to one
    // unchanged line. The full layout remains available for subsequent edits.
    const base = s.appendBase;
    const append = base && s.auto && s.align === 'left' && s.text.length > base.text.length &&
        Math.abs(s.left-base.left) < .01 && Math.abs(s.top-base.top) < .01 &&
        !s.text.includes('\n') && s.text.startsWith(base.text) &&
        base.styles.every(part => s.faces.slice(part.start,part.end).every(f => sameStyle(part,f)));
    const suffix = [];
    const ctx = document.createElement('canvas').getContext('2d');
    const range = document.createRange();
    const encoder = new TextEncoder();
    const runs = [];
    for (let i=0; i<styles.length; i++) {
      const span = text.children[i], node = span.firstChild;
      const fmt = face(styles[i]);
      ctx.font = getComputedStyle(span).font;
      const ascent = ctx.measureText('H').fontBoundingBoxAscent;
      let start = 0, bytes = 0, lineTop;
      function flush(end) {
        if (end <= start) return;
        range.setStart(node,start);
        range.setEnd(node,end);
        const r = range.getBoundingClientRect();
        if (r.width <= 0) return;
        const x = Math.max(0,(r.left-left)/page.width);
        const y = (r.top-top)/page.height+ascent/h;
        const width = Math.min(1-x,r.width/page.width);
        if (y < 0 || y > 1 || width <= 0) throw error('text_unavailable');
        const run = {text:node.data.slice(start,end),x,y,width,...fmt};
        runs.push(run);
        if (append && styles[i].start+start >= base.text.length) suffix.push(run);
      }
      let offset = 0;
      for (const c of node.data) {
        if (c === '\n') {
          flush(offset);
          start = ++offset;
          bytes = 0;
          continue;
        }
        const len = encoder.encode(c).length;
        range.setStart(node,offset);
        range.setEnd(node,offset+c.length);
        const y = range.getBoundingClientRect().top;
        if (bytes && (Math.abs(y-lineTop) > .1 || bytes+len > 4096 ||
                      (append && styles[i].start+offset === base.text.length))) {
          flush(offset);
          start = offset;
          bytes = 0;
        }
        lineTop = y;
        bytes += len;
        offset += c.length;
      }
      flush(offset);
    }
    if (s.text.trim() && !runs.length) throw error('text_unavailable');
    if (runs.length > 512 || s.sources.length > 4096) throw error('too_large');
    const edit = {page:s.page,sources:s.sources,runs,text:s.text,styles,align:s.align,auto:s.auto,
      originalBox:s.originalBox,
      box:[s.left/w,s.top/h, Math.min(1,(box.right-left)/page.width), Math.min(1,(box.bottom-top)/page.height)]};
    if (suffix.length && runs.every(r => Math.abs(r.y-runs[0].y)*h < 1.5)) {
      const dx = base.right - suffix[0].x;
      const extra = suffix.filter(r => r.text.trim()).map(r => ({...r,x:r.x+dx,y:base.baseline}));
      if (extra.length && extra.every(r => r.x + r.width <= 1)) {
        edit.appendBase = base;
        edit.appendRuns = extra;
        edit.box[2] = Math.max(edit.box[2],...extra.map(r => r.x + r.width));
      }
    }
    return edit;
  }

  function finish() {
    session = null;
    hidePalette();
    bar.hidden = editor.hidden = cover.hidden = true;
    text.replaceChildren();
    onDraft();
    refresh();
  }
  function cancel() {
    if (session && !saving) finish();
  }
  function commit() {
    if (saving) return saving;
    if (!session) return Promise.resolve(true);
    if (session.composing || state().busy) return Promise.resolve(false);
    if (!pending()) {
      finish();
      return Promise.resolve(true);
    }
    // Reserve the in-flight promise before apply() can re-enter via update().
    saving = Promise.resolve().then(async () => {
      const edit = makeEdit();
      layer.inert = true;
      if (!await apply(edit)) return false;
      finish();
      return true;
    }).catch(reason => {
      fail(reason);
      return false;
    }).finally(() => {
      saving = null;
      layer.inert = false;
      if (session) restoreSelection();
    });
    return saving;
  }

  root.querySelector('#main').addEventListener('pointerdown', e => {
    if (!session || e.button || e.composedPath().includes(layer)) return;
    commit();
  }, true);
  layer.addEventListener('wheel',e => {
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientHeight : 1;
    scroller.scrollBy({left:e.deltaX*scale,top:e.deltaY*scale,behavior:'instant'});
  },{passive:false});
  scroller.addEventListener('scroll', layout, {passive:true});
  const observer = new ResizeObserver(layout);
  observer.observe(scroller);
  const sizer = root.querySelector('#sizer');
  if (sizer) observer.observe(sizer);
  window.addEventListener('pagehide',e => {
    if (e.persisted) return;
    observer.disconnect();
    cancelAnimationFrame(scheduled);
    for (const entry of cache.values()) entry.controller.abort();
    cache.clear();
  });
  const canUndo = redo => !!session && !session.composing &&
      !!(redo ? session.redo : session.undo).length;
  return {update:layout,layout,pending,commit,cancel,isEditing,refresh,canUndo,
          undo:redo => {if (canUndo(redo) && !saving) undo(redo);}};

}
