// Text watermarks stay inside the trusted PDF viewer. The preview and the
// PDFium stamp are rendered from the same local canvas and page coordinates.
const watermarkStyles = `
  #markup-dialog:has(#watermark-editor) {width:min(690px,calc(100vw - 24px));padding:0;border:0;
    border-radius:15px;max-height:calc(100dvh - 20px);color-scheme:inherit}
  #markup-dialog:has(#watermark-editor)>.row {position:absolute;inset:16px 20px auto 28px;z-index:1;pointer-events:none}
  #markup-dialog:has(#watermark-editor) #markup-title {font:600 19px/1.4 system-ui;color:var(--doc-text)}
  #markup-dialog:has(#watermark-editor) #markup-dismiss {pointer-events:auto;color:var(--doc-subtle);font-size:18px}
  #watermark-editor {display:grid;grid-template-columns:57% 43%;font:14px/1.45 system-ui;color:var(--doc-text)}
  #watermark-form {display:flex;flex-direction:column;gap:16px;padding:76px 24px 24px 28px;min-width:0}
  #watermark-form .wm-field {display:grid;grid-template-columns:76px minmax(0,1fr);align-items:center;min-height:35px}
  #watermark-form label {color:inherit;cursor:pointer;font:inherit;margin:0;gap:4px}
  #watermark-form input {color:inherit;box-sizing:border-box;min-width:0;accent-color:var(--accent)}
  #watermark-form #stamp-word {border:1px solid var(--doc-line);background:var(--doc-surface);height:35px;border-radius:8px;padding-inline:12px}
  #watermark-form :is(.wm-values,.wm-options,.wm-range,.wm-end) {display:flex;align-items:center;gap:8px;min-width:0}
  #watermark-form .wm-options {gap:clamp(6px,2vw,22px);flex-wrap:wrap}
  #watermark-form input[type=radio] {width:16px;height:16px;margin:0}
  #watermark-form .wm-color {position:relative;flex:none}
  #watermark-form #wm-color {min-width:29px;width:29px;border-radius:8px;padding:0;
    background:conic-gradient(#f58098,#ffe575,#84f5c7,#83c3ff,#d891ff,#f58098)}
  #wm-color::after {content:"";width:16px;height:16px;border-radius:5px;background:var(--swatch);box-shadow:0 0 0 1px #fff9}
  #wm-palette {position:absolute;right:0;top:36px;background:var(--doc-surface);z-index:3;border:1px solid var(--edge);
    display:grid;grid-template-columns:repeat(6,1fr);gap:8px;padding:12px;border-radius:12px;box-shadow:0 6px 24px #17244722}
  #wm-palette button {width:24px;min-width:24px;min-height:24px;height:24px;padding:0;border-radius:50%}
  #wm-palette button[aria-pressed=true] {outline:2px solid var(--accent);outline-offset:2px}
  #wm-palette #wm-hex {grid-column:1/-1;width:100%;background:var(--doc-surface)}
  #watermark-form label:has(input[type=range]) {display:grid;grid-template-columns:76px minmax(0,1fr) 50px;
    gap:0;min-height:36px}
  #watermark-form output,#watermark-form .wm-range input {font:13px/28px system-ui;font-variant-numeric:tabular-nums;
    border:0;text-align:center;min-width:0;display:block;border-radius:7px;background:var(--doc-control)}
  #watermark-form .wm-range input {width:58px;padding:0 2px;appearance:textfield}
  #watermark-form input[type=number]::-webkit-inner-spin-button {appearance:none}
  #watermark-form input[aria-invalid=true] {outline:1px solid var(--doc-error)}
  #watermark-form .wm-range small {color:var(--doc-subtle);font-size:12px}
  #watermark-form input[type=range] {appearance:none;width:calc(100% - 12px);height:25px;padding:2px;
    background:var(--doc-surface);border:1px solid var(--doc-line);border-radius:20px;margin:0;cursor:pointer}
  #watermark-form input[type=range]::-webkit-slider-thumb {appearance:none;width:17px;height:17px;
    border-radius:100%;border:1px solid #d1d4dd;background:white;box-shadow:0 1px 4px #13152e20;margin-top:1px}
  #watermark-form input[type=range]::-webkit-slider-runnable-track {height:19px;border-radius:18px;
    background:linear-gradient(90deg,transparent,#aeb2bd),repeating-conic-gradient(#e9eaf0 0 25%,white 0 50%) 0 0 / 10px 10px}
  #watermark-form #watermark-size::-webkit-slider-runnable-track {background:
    linear-gradient(to bottom right,#fff 48%,transparent 52%) top / 100% 40% no-repeat,
    linear-gradient(to top right,#fff 48%,transparent 52%) bottom / 100% 40% no-repeat,
    linear-gradient(90deg,#e2e4eb,#aeb2bd)}
  #watermark-form .wm-end {margin-top:auto;justify-content:flex-end;padding-top:6px}
  #watermark-form .wm-end button {min-height:35px;flex:1;border-radius:8px}
  #watermark-form .wm-end button:disabled {opacity:.35}
  #watermark-form #place-watermark {color:var(--accent);padding-inline:0;background:none;font-size:13px}
  #watermark-form #wm-note {font-size:12px;line-height:1.5;margin:0;color:var(--doc-subtle)}
  #watermark-form #wm-note[data-error] {color:var(--doc-error)}
  #watermark-sheet {min-width:0;padding:48px 12px 16px;background:var(--doc-workspace);display:flex;
    flex-direction:column;align-items:center;justify-content:center;gap:10px}
  #watermark-sheet .wm-page {width:100%;height:336px;position:relative}
  #watermark-sheet #wm-paper {position:absolute;transform:translate(-50%,-50%);left:50%;top:50%;
    box-shadow:0 1px 8px #0913310a;background:white;overflow:hidden}
  #watermark-sheet #wm-paper canvas {background:none;margin:0;border:0;border-radius:0;position:absolute;
    cursor:default;width:100%;height:100%;pointer-events:none}
  #watermark-sheet .wm-nav {display:flex;align-items:center;font:12px system-ui;gap:10px;color:var(--doc-subtle)}
  #watermark-sheet .wm-nav button {font:18px/1 system-ui;min-height:26px;padding:3px}
  #watermark-sheet .wm-nav button:disabled {opacity:.4}
  @media(max-width:640px) {
    #watermark-editor {display:flex;flex-direction:column-reverse}
    #watermark-sheet {padding:52px 12px 4px;gap:2px}
    #watermark-sheet .wm-page {height:clamp(80px,22vh,200px)}
    #watermark-form {padding:14px;gap:6px}
    #watermark-form .wm-options {font-size:13px}
    #watermark-form .wm-range {gap:5px;flex-wrap:wrap}
    #watermark-form .wm-range input {width:46px}
    #watermark-form .wm-end {flex-wrap:wrap}
    #watermark-form .wm-end button {min-width:74px}
  }
`;

function pdfWatermark({viewport,t,el,action,dialog,display,close,range,previewPage,
    current,color,available,commit,manual,swapRedBlue}) {
  const editor = el('div','watermark-editor');
  const form = el('div','watermark-form');
  const sheet = el('div','watermark-sheet');
  editor.append(form,sheet);
  function box(cls,...children) {
    const node = el('div');
    node.className = cls;
    node.append(...children);
    return node;
  }
  function field(text,control) {
    const label = el('span','',text);
    const row = box('wm-field',label,control);
    control.setAttribute('aria-label',text);
    control.setAttribute('role','group');
    form.append(row);
  }
  function radio(name,label,values,selected) {
    const choices = box('wm-options');
    field(label,choices);
    for (const [value,title] of values) {
      const input = el('input',name+'-'+value);
      input.type = 'radio';
      input.name = name;
      input.value = value;
      input.checked = value===selected;
      input.onchange = refresh;
      const choice = el('label');
      choice.append(input,title);
      choices.append(choice);
    }
    return ()=>choices.querySelector(':checked').value;
  }

  const text = el('input','stamp-word');
  text.type = 'text';
  text.autocomplete = 'off';
  text.maxLength = 64;
  text.placeholder = t('请填写内容','Enter watermark text');
  text.setAttribute('aria-label',t('水印文字','Watermark text'));
  text.oninput = refresh;
  const palette = el('div','wm-palette');
  const picker = action('wm-color','',()=>expand(palette.hidden));
  picker.setAttribute('aria-label',t('文字颜色','Text color'));
  picker.setAttribute('aria-expanded','false');
  picker.setAttribute('aria-controls',palette.id);
  palette.hidden = true;
  const hex = el('input','wm-hex');
  hex.type = 'text';
  hex.setAttribute('aria-label',t('自定义颜色','Custom color'));
  hex.maxLength = 7;
  hex.value = color;
  function expand(open) {
    picker.setAttribute('aria-expanded',String(open));
    palette.hidden = !open;
    hex.value = color;
    hex.removeAttribute('aria-invalid');
    if (open) hex.select();
  }
  function setColor(next) {
    color = next;
    picker.style.setProperty('--swatch',color);
    for (const swatch of palette.querySelectorAll('button'))
      swatch.setAttribute('aria-pressed',String(swatch.title===color));
  }
  for (const value of ['#52617c','#161925','#9da3b0','#d82a3c','#f37329','#dfa806',
                        '#169873','#119fab','#2670ec','#5639d9','#9023ad','#d32f88']) {
    const swatch = action('', '', ()=>{
      setColor(value);
      expand(false);
      picker.focus();
      refresh();
    });
    swatch.style.background = swatch.title = value;
    swatch.setAttribute('aria-label',value);
    palette.append(swatch);
  }
  hex.oninput = ()=>{
    const match = hex.value.trim().match(/^#?([0-9a-fA-F]{6})$/);
    hex.setAttribute('aria-invalid',String(!match));
    if (match) {
      setColor('#'+match[1].toLowerCase());
      refresh();
    }
  };
  palette.append(hex);
  setColor(color);
  const colorBox = box('wm-color',picker,palette);
  field(t('文本','Text'),box('wm-values',text,colorBox));
  editor.addEventListener('pointerdown',event=>{
    if (!palette.hidden && !colorBox.contains(event.target)) expand(false);
  },true);
  const mode = radio('watermark-layout',t('排列方式','Layout'),
      [['tile',t('平铺','Tile')],['center',t('居中','Center')]],'center');
  const rotation = radio('watermark-rotation',t('旋转','Rotate'),
      [['up',t('旋转45°','45°')],['down',t('旋转−45°','−45°')],['flat',t('水平','Horizontal')]],'up');
  let size = 50, opacity = 50;
  form.append(range('watermark-size',t('大小','Size'),10,100,size,'%',value=>{size=value;refresh();}),
              range('stamp-opacity',t('不透明度','Opacity'),1,100,opacity,'%',value=>{opacity=value;refresh();}));
  const total = current.order.length;
  const pageInput = (id,label,value)=>{
    const input = el('input',id);
    input.type = 'number';
    input.min = 1;
    input.max = total;
    input.value = value;
    input.setAttribute('aria-label',label);
    input.oninput = refresh;
    return input;
  };
  const from = pageInput('watermark-from',t('起始页','First page'),1);
  const to = pageInput('watermark-to',t('结束页','Last page'),total);
  field(t('应用范围','Pages'),box('wm-range',t('从','From'),from,t('至','to'),to,
      el('small','',t('共 '+total+' 页','of '+total))));
  const note = el('p','wm-note');
  note.setAttribute('role','status');
  const place = action('place-watermark', t('手动放置','Place manually'),()=>apply(true),'');
  place.title = t('仅在指定位置放置一枚水印','Place one watermark at a custom position');
  const add = action('add-watermark',t('确定','Apply'),()=>apply(false),'primary');
  const cancel = action('watermark-cancel',t('取消','Cancel'),close);
  form.append(note,box('wm-end',place,add,cancel));
  form.onkeydown = event=>{
    if (event.isComposing) return;
    if (!palette.hidden && ['Escape','Enter'].includes(event.key)) {
      event.preventDefault();
      expand(false);
      picker.focus();
    } else if (event.key==='Enter' && [from,to,text].includes(event.target)) {
      event.preventDefault();
      add.click();
    }
  };


  const original = el('canvas','wm-original');
  const preview = el('canvas','stamp-preview');
  const paper = box('',original,preview);
  paper.id = 'wm-paper';
  const holder = box('wm-page',paper);
  const count = el('span','wm-counter');
  const back = action('wm-prev','‹',()=>step(-1));
  const forward = action('wm-next','›',()=>step(1));
  back.setAttribute('aria-label',t('预览上一页','Preview previous page'));
  forward.setAttribute('aria-label',t('预览下一页','Preview next page'));
  sheet.append(holder,box('wm-nav',back,count,forward));
  let pages = [], selected = viewport.getMostVisiblePage(), request;
  function step(delta) {
    selected = pages[pages.indexOf(selected)+delta];
    refresh();
  }
  function dimensions(page) {
    const rect = viewport.getPageScreenRect(page);
    const sideways = (viewport.getClockwiseRotations?.() || 0)%2;
    const width = sideways ? rect.height : rect.width;
    const height = sideways ? rect.width : rect.height;
    const unit = Math.min(width,height)/1000;
    return [width/unit,height/unit];
  }
  function fit() {
    if (paper.hidden || selected==null) return;
    const [width,height] = dimensions(selected);
    const angle = current.rotations[selected];
    const [w,h] = angle%180 ? [height,width] : [width,height];
    const scale = Math.min(holder.clientWidth/w,holder.clientHeight/h);
    paper.style.width = width*scale+'px';
    paper.style.height = height*scale+'px';
    paper.style.transform = 'translate(-50%,-50%) rotate('+angle+'deg)';
  }
  async function loadPage(page) {
    request?.abort();
    request = new AbortController();
    const {signal} = request;
    original.hidden = true;
    original.dataset.page = page;
    let bitmap;
    try {
      bitmap = await previewPage(page,signal);
      if (signal.aborted) return;
      original.width = bitmap.width;
      original.height = bitmap.height;
      original.getContext('2d').drawImage(bitmap,0,0);
      original.hidden = false;
    } catch {
      if (!signal.aborted) count.textContent += t(' · 仅水印',' · Watermark only');
    } finally {
      bitmap?.close();
    }
  }

  // All layout is relative to the short side of the unrotated page. Crop a
  // single label tightly to avoid retaining a full page of transparent pixels.
  function render(page,canvas,budget) {
    const [width,height] = dimensions(page);
    const word = text.value.trim();
    const tiled = mode()==='tile';
    const angle = {up:-1,down:1,flat:0}[rotation()]*Math.PI/4;
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    ctx.font = 'bold 100px system-ui';
    const em = Math.max(.5,ctx.measureText(word).width/100)+.35;
    const c = Math.cos(angle), s = Math.abs(Math.sin(angle));
    const spanX = em*c+1.5*s, spanY = em*s+1.5*c;
    const font = size/100*Math.min(tiled ? 150 : 300,width*.92/spanX,height*.92/spanY);
    const w = tiled ? width : font*spanX;
    const h = tiled ? height : font*spanY;
    const scale = Math.min(1024/Math.max(w,h),Math.sqrt(budget/(w*h)));
    canvas.width = Math.max(1,Math.floor(w*scale));
    canvas.height = Math.max(1,Math.floor(h*scale));
    ctx.scale(canvas.width/w,canvas.height/h);
    ctx.translate(w/2,h/2);
    ctx.font = 'bold '+font+'px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.globalAlpha = opacity/100;
    if (word) {
      if (tiled) {
        const dx = Math.max(320,spanX*font+100);
        const dy = Math.max(240,spanY*font+90);
        for (let row=-Math.ceil(h/(2*dy));row<=h/(2*dy)+1;row++) {
          for (let col=-Math.ceil(w/(2*dx))-1;col<=w/(2*dx)+1;col++) {
            ctx.save();
            ctx.translate((col+(row%2)*.5)*dx,row*dy);
            ctx.rotate(angle);
            ctx.fillText(word,0,0);
            ctx.restore();
          }
        }
      } else {
        ctx.rotate(angle);
        ctx.fillText(word,0,0);
      }
    }
    const x = w/width/2, y = h/height/2;
    return [.5-x,.5-y,.5+x,.5+y];
  }
  const budget = () => Math.floor(available/(4*Math.max(1,pages.length)));
  function message(value,invalid) {
    note.textContent = value;
    note.hidden = !value;
    note.toggleAttribute('data-error',invalid);
  }
  function refresh() {
    const first = from.valueAsNumber, last = to.valueAsNumber;
    const valid = Number.isInteger(first) && Number.isInteger(last) &&
        first>=1 && first<=last && last<=total;
    for (const input of [from,to]) input.setAttribute('aria-invalid',String(!valid));
    pages = valid ? current.order.slice(first-1,last).filter(page=>page>=0) : [];
    const limited = current.annotations.length+pages.length>256 || budget()<480*95;
    const empty = !text.value.trim();
    add.disabled = !pages.length || limited || empty;
    place.hidden = mode()==='tile';
    place.disabled = !pages.length || empty || current.annotations.length>=256 || available<480*95*4;
    if (!valid) message(t('请填写有效的起止页码。','Enter a valid page range.'),true);
    else if (!pages.length) message(t('请先另存并重开新增页面。','Save and reopen new pages first.'),true);
    else if (limited) message(t('超出批注容量，请缩小范围或另存后重开。',
        'Reduce the range or save a copy and reopen it.'),true);
    else if (pages.length<last-first+1) message(t('将跳过新增页，另存并重开后可添加。',
        'New pages are skipped until you save and reopen.'),false);
    else message('',false);
    paper.hidden = !pages.length;
    if (!pages.includes(selected)) selected = pages[0];
    const index = pages.indexOf(selected);
    back.disabled = index<=0;
    forward.disabled = index<0 || index===pages.length-1;
    count.textContent = (index<0 ? '–' : current.order.indexOf(selected)+1)+' / '+total;
    if (!pages.length) return;
    fit();
    if (Number(original.dataset.page)!==selected) loadPage(selected);
    const [l,top,r,b] = render(selected,preview,Math.max(480*95,budget()));
    Object.assign(preview.style,{left:l*100+'%',top:top*100+'%',
      width:(r-l)*100+'%',height:(b-top)*100+'%'});
  }
  function apply(position) {
    if (position) return manual(preview);
    if (add.disabled) return;
    const canvas = el('canvas');
    const marks = [];
    let bytes = 0;
    for (const page of pages) {
      const bounds = render(page,canvas,budget());
      const {width:pixelWidth,height:pixelHeight} = canvas;
      const data = canvas.getContext('2d').getImageData(0,0,pixelWidth,pixelHeight).data;
      swapRedBlue(data);
      bytes += data.byteLength;
      marks.push({kind:'Watermark',page,bounds,regions:[{page,unitRect:bounds}],
                  pixelWidth,pixelHeight,pixels:data.buffer});
    }
    if (!commit(current,marks,bytes))
      message(t('文档状态已变化，请重新添加。','The document changed. Please try again.'),true);
  }
  display(t('添加水印','Add watermark'),editor);
  const observer = new ResizeObserver(fit);
  observer.observe(holder);
  dialog.addEventListener('close',()=>{
    observer.disconnect();
    request?.abort();
  },{once:true});
  refresh();
  text.focus();
}
