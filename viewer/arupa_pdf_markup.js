// Standalone tools for the trusted, editable full-page viewer. All geometry is
// stored in the original page's rotated crop box, never in window coordinates.
const pdfMarkup = ({viewport, stream, scroller, root, tools, t, el, button, change, state,
                    hint, fail, error, transformed, ink, saveCrop, preparePlacement, previewPage}) => {
  const labels = {
    Crop: t('截图','Screenshot'), Area: t('区域高亮', 'Area highlight'), Square: t('矩形', 'Rectangle'),
    Circle: t('椭圆', 'Ellipse'), Line: t('直线', 'Line'), Arrow: t('箭头', 'Arrow'),
    Stamp: t('图章', 'Stamp'), Signature: t('手写签名', 'Signature'),
    Watermark: t('水印', 'Watermark'),
  };
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    #annotation-tools {gap:4px}
    #annotation-tools button {gap:4px;padding:0 8px;min-width:36px}
    #annotation-tools button span {display:none}
    @media(min-width:1000px) {
      #annotation-tools :is(#stamp-tools,#signature-tools,#watermark-tools) span {display:inline}
    }
    #annotation-tools .rule {margin:0 4px}
    #annotation-tools button[aria-pressed=true] {background:var(--doc-selection);color:var(--accent)}
    #shape-tools {anchor-name:--pdf-shapes}
    #shape-tools::after {content:'';border:4px solid transparent;
      border-top-color:currentColor;border-bottom:0;margin-left:1px}
    #markup-dialog.dropdown {position:fixed;position-anchor:--pdf-shapes;
      top:anchor(bottom);left:clamp(6px,calc(anchor(center) - min(195px,48vw)),
      calc(100vw - min(390px,96vw) - 6px));
      margin:6px 0 0;max-height:calc(100vh - 110px)}
    #markup-dialog.dropdown::backdrop {background:transparent}
    @media(max-width:1230px) {
      #annotation-tools button {min-width:30px;padding:0 4px}
      #annotation-tools .rule {margin:0 2px}
    }
    #markup-dialog {pointer-events:auto;padding:16px 18px;width:min(390px,96vw);
      border:1px solid var(--edge);border-radius:14px;background:var(--doc-surface);color:var(--ink);
      max-height:calc(100vh - 26px);box-shadow:0 8px 36px #19264422;
      font:var(--ui-font);overflow:auto;scrollbar-width:thin}
    #markup-dialog::backdrop {background:#0a1a341a}
    #markup-dialog h2 {font:600 15px/1.6 system-ui;margin:0;flex:1}
    #markup-dialog button {font:inherit;min-width:32px;min-height:30px;height:auto;
      white-space:normal;padding:6px 10px;border-radius:7px}
    #markup-dialog .row {display:flex;align-items:center;flex-wrap:wrap;gap:6px}
    #markup-dialog .buttons {justify-content:flex-end;margin-top:15px}
    #markup-dialog label {display:flex;gap:8px;align-items:center;margin:12px 0;
      color:var(--doc-subtle);font-size:13px}
    #markup-dialog p {font-size:12px;margin:10px 0;line-height:1.55;color:var(--doc-subtle)}
    #markup-dialog input,#markup-dialog textarea {font:inherit;outline-offset:2px;
      accent-color:var(--accent);color:var(--ink)}
    #markup-dialog input[type=range] {flex:1;min-width:60px}
    #markup-dialog input[type=text],#markup-dialog textarea {width:100%;border-radius:6px;
      background:var(--doc-workspace);border:1px solid var(--doc-line);padding:8px;resize:vertical}
    #markup-dialog output {min-width:42px;text-align:end;font-variant-numeric:tabular-nums}
    #markup-dialog canvas {display:block;width:100%;touch-action:none;background:#f7f8fa;
      border-radius:6px;cursor:crosshair;border:1px solid var(--doc-line)}
    #markup-dialog .primary {background:var(--doc-primary);color:white}
    #markup-dialog .secondary {background:var(--doc-control)}
    #markup-dialog .primary:hover {background:var(--doc-primary-hover)}
    #markup-dialog .secondary:hover {background:var(--doc-hover)}
    #markup-dialog .swatch {min-width:25px;width:25px;min-height:25px;height:25px;
      border-radius:50%;padding:0;border:3px solid white;box-shadow:0 0 0 1px var(--edge)}
    #markup-dialog .swatch[aria-pressed=true] {box-shadow:0 0 0 1.5px var(--accent)}
    #markup-dialog #markup-delete {color:var(--doc-error);margin-right:auto}
    #markup-dialog #markup-warning {color:var(--doc-error)}
    #markup-dialog #stamp-preview {cursor:default;margin:10px 0;background:white}
    ${watermarkStyles}
    #list .markup-row {position:relative}
    #list .markup-row button {padding-bottom:34px}
    #list .markup-manage {position:absolute;bottom:5px;right:9px;padding:2px 5px;
      cursor:pointer;font:500 12px/1.5 system-ui;color:var(--accent)}
    #list .markup-manage:hover {text-decoration:underline}
    #list .markup-row small {margin-inline-start:auto}
  `);
  root.adoptedStyleSheets.push(sheet);
  const dialog = el('dialog', 'markup-dialog');
  dialog.setAttribute('aria-labelledby', 'markup-title');
  root.append(dialog);
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.setAttribute('closedby','any');
  const warning = el('p', 'markup-warning');
  warning.setAttribute('role', 'alert');
  const warn = text => {
    warning.textContent = text;
    warning.hidden = !text;
  };
  const action = (id, text, handler, className='secondary') => {
    const node = button(id, text, handler);
    node.className = className;
    return node;
  };
  const row = (...children) => {
    const node = el('div');
    node.className = 'row';
    node.append(...children);
    return node;
  };
  const footer = (...children) => {
    const node = row(...children);
    node.classList.add('buttons');
    return node;
  };
  const close = () => dialog.close();
  let plane, color, weight = 2, alpha = 255;
  const imageCache = new WeakMap();
  const active = () => {
    const s = state();
    return s.active === 'annotations' && s.caps?.canAnnotate && !s.busy && !s.draft;
  };
  const reset = () => {
    plane?.remove();
    plane = null;
    window.removeEventListener('keydown', cancelDrawing, true);
    if (dialog.open) close();
    for (const node of [area,shapes,stamps,signature,watermark]) {
      node.setAttribute('aria-pressed', 'false');
    }
  };
  function cancelDrawing(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    reset();
    hint();
  }
  function display(title, ...children) {
    reset();
    dialog.classList.remove('dropdown');
    warn('');
    const dismiss = action('markup-dismiss', '×', close, '');
    dismiss.title = t('关闭', 'Close');
    dismiss.setAttribute('aria-label', dismiss.title);
    dialog.replaceChildren(row(el('h2', 'markup-title', title), dismiss), ...children, warning);
    dialog.showModal();
  }
  const decorate = item => ({
    ...item, weight, alpha,
    rgb:color ?? (['Area','Highlight','Text'].includes(item.kind) ? 0xffe840 : 0xff4050),
  });
  const hex = value => '#' + value.toString(16).padStart(6,'0');
  const angle = () => (viewport.getClockwiseRotations?.() || 0) % 4;
  function turn(x, y, steps) {
    for (let i=0; i<steps; ++i) [x,y] = [1-y,x];
    return [x,y];
  }

  // The overlay is the same size as the scroller. Copy the unit rectangle to
  // the screen only for painting, so resize, DPI and view rotation stay live.
  function paint(item, region, mark) {
    if (item.rgb === undefined) return;
    const css = mark.style;
    const ink = hex(item.rgb);
    const scale = (viewport.getZoom?.() || 1) * 4/3;
    const stroke = item.weight * scale;
    css.opacity = item.alpha / 255;
    if (item.kind === 'Text') {
      css.background = ink;
      return;
    }
    const page = viewport.getPageScreenRect(region.page);
    const [left,top,right,bottom] = transformed(region.unitRect);
    const w = (right-left)*page.width, h = (bottom-top)*page.height;
    Object.assign(css, {position:'absolute',pointerEvents:'none',background:'transparent',
      boxSizing:'border-box', left:(page.x+page.width*left)+'px',top:(page.y+page.height*top)+'px',
      width:w+'px',height:h+'px'});
    switch (item.kind) {
      case 'Crop':
        css.border = '1px solid #475aff';
        css.background = '#4658ff13';
        css.opacity = 1;
        break;
      case 'Highlight':
      case 'Area':
        css.background = ink;
        css.opacity = .48 * item.alpha / 255;
        break;
      case 'StrikeOut':
      case 'Underline':
        css.background = ink;
        css.top = (page.y+page.height*top + (item.kind==='Underline' ? h : h/2) - scale/2)+'px';
        css.height = scale+'px';
        break;
      case 'Circle':
      case 'Square':
        css.border = stroke+'px solid '+ink;
        css.borderRadius = item.kind === 'Circle' ? '50%' : '0';
        break;
      case 'Line':
      case 'Arrow': {
        const [x,y,u,v] = item.bounds;
        const [x1,y1] = turn(x,y,angle()), [x2,y2] = turn(u,v,angle());
        const dx = page.width*(x2-x1), dy = page.height*(y2-y1);
        const width = Math.hypot(dx,dy);
        if (!width) return;
        Object.assign(css,{left:(page.x+x1*page.width)+'px',top:(page.y+y1*page.height-stroke/2)+'px',
          background:ink,width:width+'px',height:stroke+'px',transformOrigin:'0 50%',
          transform:'rotate('+Math.atan2(dy,dx)+'rad)'});
        if (item.kind === 'Arrow') {
          const size = Math.min(.45*width,(6+2*item.weight)*scale);
          for (const sign of [-1,1]) {
            const wing = el('i');
            Object.assign(wing.style,{position:'absolute',right:0,background:ink,
              width:Math.hypot(size,size/2)+'px',height:stroke+'px',transformOrigin:'100% 50%',
              transform:'rotate('+(sign*Math.atan(.5))+'rad)'});
            mark.append(wing);
          }
        }
        break;
      }
      case 'Stamp':
      case 'Watermark':
      case 'Signature': {
        let image = imageCache.get(item.pixels);
        if (!image) {
          image = el('canvas');
          image.width = item.pixelWidth;
          image.height = item.pixelHeight;
          const rgba = new Uint8ClampedArray(item.pixels.slice(0));
          swapRedBlue(rgba);
          image.getContext('2d').putImageData(new ImageData(rgba, image.width),0,0);
          imageCache.set(item.pixels,image);
        }
        const sideways = angle()%2;
        Object.assign(image.style,{width:(sideways?h:w)+'px',height:(sideways?w:h)+'px',
          position:'absolute',top:'50%',left:'50%',
          transform:'translate(-50%,-50%) rotate('+(angle()*90)+'deg)'});
        css.opacity = 1;
        mark.append(image);
        break;
      }
    }
  }

  // The center and width are relative to the original unrotated page.
  // Keep the bitmap's natural aspect ratio on mixed-size pages and at edges.
  function imageRect(rect, rotation, image, [cx,cy], desired) {
    const aspect = rotation%2 ? rect.height/rect.width : rect.width/rect.height;
    const ratio = image.pixelHeight*aspect/image.pixelWidth;
    const w = Math.min(desired, .95/ratio);
    const h = w*ratio;
    const x = Math.max(0,Math.min(1-w,cx-w/2));
    const y = Math.max(0,Math.min(1-h,cy-h/2));
    return [x,y,x+w,y+h];
  }
  function draw(kind, image) {
    if (!active()) return warn(t('批注暂不可用。','Annotations are unavailable.'));
    reset();
    preparePlacement();
    const stage = el('div','markup-plane');
    plane = stage;
    Object.assign(stage.style,{position:'absolute',inset:0,zIndex:1,overflow:'hidden',cursor:'crosshair',
      touchAction:'none',userSelect:'none'});
    scroller.parentElement.append(stage);
    const selected = {Stamp:stamps,Signature:signature,Watermark:watermark,Area:area};
    if (kind !== 'Crop') (selected[kind] || shapes).setAttribute('aria-pressed','true');
    hint(labels[kind]+(image ? t(' · 单击放置，拖动调整大小，Esc 取消',
        ' · Click to place, drag to size, Esc to cancel.')
        : t(' · 在页面拖动，Esc 取消',' · Drag on a page. Esc to cancel.')));
    window.addEventListener('keydown',cancelDrawing,true);
    let drag;
    const point = ev => {
      const box = stage.getBoundingClientRect();
      return {x:ev.clientX-box.left,y:ev.clientY-box.top};
    };
    const target = ev => {
      const p = point(ev);
      const vp = viewport;
      const page = vp.getPageAtPoint?.(p) ?? vp.getMostVisiblePage();
      if (page < 0 || page >= state().caps.pageCount) return;
      const rect = vp.getPageScreenRect(page);
      if (p.x<rect.x || p.y<rect.y || p.x>rect.x+rect.width || p.y>rect.y+rect.height) return;
      return {page,rect,start:p,pointerId:ev.pointerId,rotation:angle()};
    };
    stage.onpointerdown = ev => {
      if (drag || !active() || ev.button !== 0 || !ev.isPrimary) return;
      const at = target(ev);
      if (!at) return;
      if (!state().current.order.includes(at.page)) {
        reset();
        return fail(error('removed_page'));
      }
      ev.preventDefault();
      stage.setPointerCapture(ev.pointerId);
      drag = at;
    };
    const pending = ev => {
      const at = drag || (image && target(ev));
      if (!at || at.pointerId !== ev.pointerId || !state().current.order.includes(at.page)) return;
      const {page,rect,start,rotation} = at;
      const now = viewport.getPageScreenRect(page);
      if (angle()!==rotation || now.x!==rect.x || now.y!==rect.y ||
          now.width!==rect.width || now.height!==rect.height) return;
      const p = point(ev);
      const x = Math.max(rect.x,Math.min(rect.x+rect.width,p.x));
      const y = Math.max(rect.y,Math.min(rect.y+rect.height,p.y));
      const dx = Math.abs(x-start.x), dy = Math.abs(y-start.y);
      const line = kind==='Arrow' || kind==='Line';
      const click = image && Math.max(dx,dy)<4;
      if (!click && (line ? Math.hypot(dx,dy)<4 : Math.min(dx,dy)<4)) return;
      const unit = (a,b) => turn((a-rect.x)/rect.width,(b-rect.y)/rect.height,(4-rotation)%4)
          .map(n=>Math.min(1,Math.max(0,n)));
      const [x0,y0] = unit(start.x,start.y);
      const [x1,y1] = unit(x,y);
      const unitRect = click ? imageRect(rect,rotation,image,[x0,y0],kind==='Watermark' ? .5 : .28)
          : [Math.min(x0,x1),Math.min(y0,y1),Math.max(x0,x1),Math.max(y0,y1)];
      if (image && !click) {
        const width = (rotation%2 ? rect.height : rect.width);
        const height = (rotation%2 ? rect.width : rect.height);
        const ratio = image.pixelWidth*height/(image.pixelHeight*width);
        unitRect[2] = Math.min(unitRect[2],unitRect[0]+ratio*(unitRect[3]-unitRect[1]));
        unitRect[3] = Math.min(unitRect[3],unitRect[1]+(unitRect[2]-unitRect[0])/ratio);
      }
      return decorate({kind,page,bounds:line?[x0,y0,x1,y1]:unitRect,regions:[{page,unitRect}],...image});
    };
    stage.onpointermove = ev => {
      if (!ev.isPrimary || (!drag && !image)) return;
      const item = pending(ev);
      stage.replaceChildren();
      if (!item) return;
      const mark = el('span');
      paint(item,item.regions[0],mark);
      stage.append(mark);
    };
    stage.onpointerleave = () => { if (!drag) stage.replaceChildren(); };
    stage.onpointerup = ev => {
      if (!drag || drag.pointerId !== ev.pointerId) return;
      const item = pending(ev);
      drag = null;
      stage.replaceChildren();
      if (!item || !active()) return;
      reset();
      const current = state().current;
      if (!current.order.includes(item.page)) return fail(error('removed_page'));
      if (kind === 'Crop') return saveCrop(item,angle());
      const bytes = item.pixels?.byteLength || 0;
      if (current.annotations.length >= 256 || retainedBytes + bytes > imageLimit)
        return fail(error('too_large'));
      retainedBytes += bytes;
      change({...current,annotations:[...current.annotations,item]});
    };
    stage.onpointercancel = reset;
  }

  function range(id,label,min,max,value,suffix,changed) {
    const node = el('label','',label);
    const slider = el('input',id);
    Object.assign(slider,{type:'range',min,max,value});
    const out = el('output','',value+suffix);
    slider.oninput = () => {
      out.textContent = slider.value+suffix;
      changed(Number(slider.value));
    };
    node.append(slider,out);
    return node;
  }
  function options() {
    if (!active()) return;
    const palette = row();
    const setColor = rgb => {
      color = rgb;
      for (const child of palette.children) {
        child.setAttribute('aria-pressed',String(child.rgb === color));
      }
    };
    for (const [rgb,name] of [
      [undefined,t('自动','Auto')],[0xffe840,t('黄','Yellow')],[0xff4050,t('红','Red')],
      [0x32c488,t('绿','Green')],[0x5379ff,t('蓝','Blue')],[0xa354f7,t('紫','Purple')],
      [0x202230,t('黑','Black')],[0xff8b26,t('橙','Orange')],
    ]) {
      const auto = rgb === undefined;
      const swatch = action('',auto?name:'',()=>setColor(rgb),auto?'secondary':'swatch');
      swatch.rgb = rgb;
      swatch.title = name;
      swatch.setAttribute('aria-label',name);
      if (!auto) swatch.style.background = hex(rgb);
      palette.append(swatch);
    }
    setColor(color);
    const items = row();
    const symbols = ['□','○','╱','↗'];
    ['Square','Circle','Line','Arrow'].forEach((kind,i) =>
      items.append(action('shape-'+kind.toLowerCase(),symbols[i]+' '+labels[kind],()=>draw(kind))));
    display(t('形状和批注样式','Shapes and style'),items,
        el('p','',t('颜色和不透明度应用于后续批注，粗细应用于形状。',
                    'Color and opacity apply to new annotations. Width applies to shapes.')),
        palette,
        range('markup-weight',t('粗细','Width'),1,10,weight,' pt',value=>weight=value),
        range('markup-alpha',t('不透明度','Opacity'),10,100,Math.round(alpha*100/255),'%',
            value=>alpha=Math.round(value*255/100)),
        footer(action('markup-use',t('使用此样式','Use style'),close,'primary')));
    dialog.classList.add('dropdown');
  }

  function swapRedBlue(data) {
    for (let i=0; i<data.length; i+=4) {
      const r = data[i];
      data[i] = data[i+2];
      data[i+2] = r;
    }
  }
  // Count images retained by undo/redo as well as visible stamps.
  const imageLimit = 16*1024*1024;
  let retainedBytes = 0;
  function useImage(kind, canvas, opacity = alpha / 255) {
    const pixelWidth = canvas.width, pixelHeight = canvas.height;
    const data = canvas.getContext('2d').getImageData(0,0,pixelWidth,pixelHeight).data;
    if (retainedBytes + data.byteLength > imageLimit) {
      return warn(t('图章总量已达上限，请保存副本后重新打开。','Stamp size limit reached. Save and reopen the copy.'));
    }
    swapRedBlue(data);
    let visible = false;
    for (let i=3; i<data.length; i+=4) {
      data[i] = Math.round(data[i] * opacity);
      if (data[i]) visible = true;
    }
    if (!visible) return warn(t('内容为空。','Add content first.'));
    draw(kind,{pixelWidth,pixelHeight,pixels:data.buffer});
    return true;
  }
  function stamp(kind = 'stamp') {
    if (!active()) return;
    if (kind === 'watermark') {
      return pdfWatermark({viewport, swapRedBlue, t, el, action, dialog, display, close, range, previewPage,
        color:hex(color ?? 0x52617c), available:imageLimit-retainedBytes, current:state().current,
        manual:canvas=>useImage('Watermark',canvas,1),
        commit:(doc,marks,bytes)=>{
          if (!active() || state().current !== doc || !marks.length ||
              doc.annotations.length+marks.length>256 || retainedBytes+bytes>imageLimit) return false;
          retainedBytes += bytes;
          close();
          preparePlacement();
          change({...doc,annotations:[...doc.annotations,...marks.map(decorate)]});
          return true;
        }});
    }
    const tip = el('p','',t('单击页面放置，也可以拖动指定大小。','Click to place or drag to set the size.'));
    const input = el('input','stamp-file');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg';
    input.hidden = true;
    const image = action('insert-image',t('选择图片','Choose image'),()=>input.click());
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      input.value = '';
      const message = t('请选择不超过 8 MB 的 PNG 或 JPEG。','Choose a PNG or JPEG of at most 8 MB.');
      if (!['image/png','image/jpeg'].includes(file.type) || file.size>8*1024*1024) return warn(message);
      image.disabled = true;
      try {
        const bitmap = await createImageBitmap(file);
        try {
          if (!dialog.open || !input.isConnected || !active()) return;
          const canvas = el('canvas');
          const scale = Math.min(1,1024/Math.max(bitmap.width,bitmap.height));
          canvas.width = Math.max(1,Math.round(bitmap.width*scale));
          canvas.height = Math.max(1,Math.round(bitmap.height*scale));
          canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
          useImage('Stamp',canvas);
        } finally {
          bitmap.close();
        }
      } catch {
        if (input.isConnected) warn(message);
      } finally {
        image.disabled = false;
      }
    };
    const word = el('input','stamp-word');
    word.type = 'text';
    word.maxLength = 64;
    word.placeholder = t('输入图章文字','Type stamp text');
    word.setAttribute('aria-label',word.placeholder);
    if (kind === 'image') {
      display(t('插入图片','Insert image'),tip,
          el('p','',t('PNG 或 JPEG，最大 8 MB。','PNG or JPEG, up to 8 MB.')),footer(input,image));
      input.click();
      return;
    }
    if (kind !== 'signature') {
      const preview = el('canvas','stamp-preview');
      let opacity = Math.round(100*alpha/255);
      const slider = range('stamp-opacity',t('不透明度','Opacity'),1,100,opacity,'%',value=>{
        opacity = value;
        paintPreview();
      });
      const add = action('add-stamp',t('添加图章','Add stamp'),()=>{
        if (paintPreview()) useImage('Stamp',preview,1);
      },'primary');
      function paintPreview() {
        const label = word.value.trim();
        const scale = [1,.75,.5].find(scale => retainedBytes+960*190*4*scale*scale<=imageLimit);
        const limited = !scale || state().current.annotations.length>=256;
        add.disabled = limited || !label;
        warn(limited ? t('批注或图像容量已达上限，请保存并重新打开副本。',
            'Annotation limit reached. Save and reopen the copy.') : '');
        preview.width = 960*(scale || 1);
        preview.height = 190*(scale || 1);
        const ctx = preview.getContext('2d');
        ctx.scale(scale || 1,scale || 1);
        ctx.fillStyle = ctx.strokeStyle = hex(color ?? 0xd32834);
        ctx.globalAlpha = opacity/100;
        ctx.font = 'bold 110px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label,480,95,890);
        if (label) {
          ctx.lineWidth = 7;
          ctx.strokeRect(5,5,950,180);
        }
        return !add.disabled;
      }
      word.oninput = paintPreview;
      word.onkeydown = event => {
        if (event.key==='Enter' && !event.isComposing) {
          event.preventDefault();
          add.click();
        }
      };
      display(labels.Stamp,tip,word,preview,slider,footer(input,image,add));
      paintPreview();
      word.focus();
      return;
    }
    openSignature({color:hex(color ?? 0x162136), width:weight*2, tip});
  }

  const openSignature = pdfSignatures({stream, root, dialog, t, el, action,
      footer, display, active, hint, warn, place:canvas=>useImage('Signature',canvas)});

  // Only entries created during this session are editable. Entries in the
  // original document remain read-only and are never rewritten on their own.
  function renderList(main,item) {
    if (labels[item.kind] && main.childNodes[1]?.nodeType === Node.TEXT_NODE) {
      main.childNodes[1].textContent = labels[item.kind];
    }
    if (!state().current.annotations.includes(item)) return main;
    const wrap = el('div');
    wrap.className = 'markup-row';
    const open = () => {
      if (!active()) return;
      const edit = el('textarea','markup-content');
      edit.placeholder = t('填写或补充注解','Add or edit a comment');
      edit.setAttribute('aria-label',edit.placeholder);
      edit.maxLength = 4096;
      edit.value = item.text || '';
      edit.rows = 4;
      const submit = remove => {
        const current = state().current;
        if (!active() || !current.annotations.includes(item)) return close();
        const text = edit.value.trim();
        if (!remove && ((item.kind==='Text' && !text) || new TextEncoder().encode(text).length>4096)) {
          return warn(t('检查注解内容，最多 4096 字节。','Check the comment. The limit is 4096 UTF-8 bytes.'));
        }
        const annotations = remove ? current.annotations.filter(x=>x!==item)
            : current.annotations.map(x=>x===item ? {...x,text} : x);
        close();
        change({...current,annotations});
      };
      display(t('管理批注','Manage annotation'),edit,footer(
          action('markup-delete',t('删除','Delete'),()=>submit(true),''),
          action('markup-apply',t('保存注解','Apply'),()=>submit(false),'primary')));
    };
    const manage = el('div','',t('编辑 / 删除','Edit / Delete'));
    manage.className = 'markup-manage';
    manage.tabIndex = 0;
    manage.setAttribute('role','button');
    manage.onclick = open;
    manage.onkeydown = e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      open();
    };
    wrap.append(main,manage);
    return wrap;
  }

  function control(id, path, label, handler, popup = false) {
    const node = button(id,'',handler);
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns,'svg');
    icon.setAttribute('viewBox','0 0 24 24');
    icon.setAttribute('aria-hidden','true');
    const line = document.createElementNS(ns,'path');
    line.setAttribute('d',path);
    line.setAttribute('stroke','currentColor');
    line.setAttribute('stroke-width','1.6');
    line.setAttribute('stroke-linejoin','round');
    line.setAttribute('stroke-linecap','round');
    line.setAttribute('fill','none');
    icon.append(line);
    node.append(icon,el('span','',label));
    node.title = label;
    node.setAttribute('aria-label',label);
    if (popup) node.setAttribute('aria-haspopup','dialog');
    node.onmousedown = event => event.preventDefault();
    return node;
  }
  const area = control('shape-area','M3 8V4h4m4 0h2m4 0h4v4m0 4v1m0 4v3h-4m-4 0h-2m-4 0H3v-3m0-4v-1M7 8h10v8H7Z',
      labels.Area,()=>draw('Area'));
  area.querySelector('path').setAttribute('fill','#ffe665');
  const pen = control('markup-pen','M6 15l-2 5 5-2L21 6l-3-3ZM15 6l3 3M2 22h9',
      t('画笔','Pen'),()=>ink('pen'));
  const eraser = control('markup-eraser','M3 15 14 4q1-1 2 0l5 5q1 1 0 2l-9 9H8Zm5-5 8 6m-4 4h9',
      t('橡皮','Eraser'),()=>ink('eraser'));
  const text = control('markup-text','M4 8V4h16v4M12 4v16M8 20h8M17 14h5m-2.5-2.5v5',
      t('插入文字','Add text'),()=>ink('text'));
  const shapes = control('shape-tools','M10 16H3V3h13v7M10 16a6 6 0 1 1 12 0 6 6 0 1 1-12 0Z',
      t('形状','Shapes'),options,true);
  const stamps = control('stamp-tools','M4 18v-3q0-2 3-2h2q2-1 0-5a4 4 0 1 1 6 0q-2 4 0 5h2q3 0 3 2v3ZM5 21h14',
      labels.Stamp,()=>stamp('stamp'),true);
  const signature = control('signature-tools','M2 17C11 11 14 3 10 4S1 22 8 17q8-9 5-2t3 0q0 4 6-1M3 21h18',
      t('签名','Sign'),()=>stamp('signature'),true);
  const watermark = control('watermark-tools','M3 21V3h18v18ZM3 8l5-5M3 15 15 3M4 21 21 4M11 21l10-10M18 21l3-3',
      labels.Watermark,()=>stamp('watermark'),true);
  const get = id => tools.querySelector('#'+id);
  const highlight = get('highlight');
  const label = t('文字高亮','Highlight text');
  highlight.title = label;
  highlight.setAttribute('aria-label',label);
  highlight.querySelector('span').textContent = label;
  const separator = () => {
    const divider = el('div');
    divider.className = 'rule';
    return divider;
  };
  // Reorder existing buttons without replacing their selection handlers.
  tools.replaceChildren(highlight,area,separator(),pen,eraser,text,get('note'),shapes,
      get('underline'),get('strikeout'),separator(),stamps,signature,watermark,
      separator(),get('annotations-tab'),get('pages-tab'));
  tools.addEventListener('click',event=>{
    if (plane && event.target.closest('button')) reset();
  },true);
  function place(kind) {
    if (kind === 'crop') draw('Crop');
    else stamp(kind);
  }
  return {decorate,paint,renderList,reset,place};
};
