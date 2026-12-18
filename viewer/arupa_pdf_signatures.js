// Handwritten signatures are images, never credentials or signing certificates.
// Use the viewer's existing storage key (profile and top-level partition).
// Do not request access to another partition or send history to the embedder.
const pdfSignatures = ({stream, root, dialog, t, el, action, footer, display,
                        active, hint, warn, place}) => {
  const viewerPage = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html';
  const persistent = location.origin + location.pathname === viewerPage &&
      stream.embedded === false && stream.isOffTheRecord === false;
  const limit = 10, w = 720, h = 190;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    #signature-tools {anchor-name:--pdf-signatures}
    #markup-dialog:has(#signature-history) {position:fixed;position-anchor:--pdf-signatures;
      width:min(302px,96vw);margin:6px 0 0;top:anchor(bottom);
      left:clamp(6px,calc(anchor(center) - min(151px,48vw)),calc(100vw - min(302px,96vw) - 6px));
      max-height:calc(100vh - 105px);padding:10px 12px}
    #markup-dialog:has(#signature-history)::backdrop {background:transparent}
    #markup-dialog #signature-history {max-height:46vh;overflow:auto;scrollbar-width:thin}
    #markup-dialog .signature-item {display:flex;gap:4px;align-items:center;margin-top:6px}
    #markup-dialog .signature-use {background:#f7f8fa;flex:1;min-width:0;padding:4px 12px}
    #markup-dialog .signature-use:hover {background:#edf0ff;outline:1px solid var(--accent)}
    #markup-dialog .signature-use canvas {border:none;cursor:pointer;background:transparent}
    #markup-dialog .signature-remove {color:var(--doc-subtle);font-size:17px}
    #markup-dialog .signature-remove:hover {background:var(--doc-error-bg);color:var(--doc-error)}
    #markup-dialog #signature-new {width:100%;color:var(--accent);background:var(--doc-selection);margin-top:10px}
    #markup-dialog #signature-new:hover {background:var(--doc-selection)}
    #markup-dialog #signature-remember {margin:0;width:16px;height:16px}
    #markup-dialog #signature-note {margin-top:-6px}
    #markup-dialog #signature-back {margin-inline-end:auto}
  `);
  root.adoptedStyleSheets.push(sheet);
  dialog.addEventListener('close',()=>{
    if (!dialog.open && dialog.querySelector('#markup-signature,#signature-history'))
      dialog.replaceChildren();
  });

  // Each addition counts and inserts in the same transaction. Another tab
  // cannot race the ten-item limit or cause an older signature to be evicted.
  function access(live, {add, remove}={}) {
    return new Promise((resolve,reject)=>{
      let done = false, tx, result;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (ok) return resolve(result);
        try { tx?.abort(); } catch {}
        reject();
      };
      const timer = setTimeout(()=>finish(false),3000);
      let opening;
      try {
        if (!persistent || !live()) return finish(false);
        opening = indexedDB.open('arupa-pdf-signatures',1);
      } catch { return finish(false); }
      opening.onerror = opening.onblocked = ()=>finish(false);
      opening.onupgradeneeded = ()=>{
        if (done || !live()) return opening.transaction.abort();
        opening.result.createObjectStore('marks',{keyPath:'id',autoIncrement:true});
      };
      opening.onsuccess = ()=>{
        const db = opening.result;
        try {
          if (done || !live()) return finish(false);
          tx = db.transaction('marks',add || remove ? 'readwrite' : 'readonly');
          tx.onabort = tx.onerror = ()=>finish(false);
          tx.oncomplete = ()=>finish(true);
          const store = tx.objectStore('marks');
          if (add) {
            const count = store.count();
            count.onsuccess = ()=>{
              if (!live()) return finish(false);
              result = count.result < limit;
              try { if (result) store.add({pixels:add}); }
              catch { finish(false); }
            };
          } else {
            if (remove) store.delete(remove);
            const items = store.getAll(undefined,limit);
            items.onsuccess = ()=>{result = items.result.reverse();};
          }
        } catch { finish(false); }
        finally { db.close(); }
      };
    });
  }

  const unavailable = t('本机存储不可用，仍可手写并放置签名。','Storage unavailable. You can still draw and place a signature.');
  const title = t('手写签名','Signature');
  const historyLabel = t('历史签名','Signature history');
  const live = element => dialog.open && element.isConnected && active();

  function history(rows, style) {
    const list = el('div','signature-history');
    for (const [index,{id,pixels}] of rows.entries()) {
      const number = String(index+1);
      const entry = el('div');
      entry.className = 'signature-item';
      const preview = el('canvas');
      preview.width = w;
      preview.height = h;
      const use = action('', '', ()=>{ if (live(list)) place(preview); },'signature-use');
      use.setAttribute('aria-label',t('使用签名 ','Use signature ')+number);
      if (pixels instanceof Uint8ClampedArray && pixels.length === w*h*4) {
        preview.getContext('2d').putImageData(new ImageData(pixels,w,h),0,0);
        use.append(preview);
      } else {
        use.disabled = true;
        use.textContent = t('签名无法读取','Unreadable signature');
      }
      const remove = action('', '×', async ()=>{
        if (!live(list)) return;
        remove.disabled = true;
        try {
          const next = await access(()=>live(list),{remove:id});
          if (live(list)) history(next,style);
        } catch {
          remove.disabled = false;
          if (live(list)) warn(t('未能删除签名，请重试。','Could not delete this signature. Try again.'));
        }
      },'signature-remove');
      remove.title = t('删除签名 ','Delete signature ')+number;
      remove.setAttribute('aria-label',remove.title);
      entry.append(use,remove);
      list.append(entry);
    }
    display(historyLabel+' '+rows.length+'/'+limit,list,
        action('signature-new',t('＋ 创建签名','＋ Create signature'),()=>create(style,rows)));
  }

  function create(style, previous) {
    const sign = el('canvas','markup-signature');
    sign.width = w;
    sign.height = h;
    sign.setAttribute('aria-label',title);
    const pen = sign.getContext('2d');
    pen.lineWidth = style.width;
    pen.lineCap = 'round';
    pen.strokeStyle = style.color;
    let touched = false, saving = false;
    const xy = (e, rect = sign.getBoundingClientRect()) => {
      return [(e.clientX-rect.left)*w/rect.width,(e.clientY-rect.top)*h/rect.height];
    };
    sign.onpointerdown = e => {
      if (saving || !e.isPrimary || e.button!==0) return;
      touched = true;
      sign.setPointerCapture(e.pointerId);
      pen.beginPath();
      pen.moveTo(...xy(e));
    };
    sign.onpointermove = e => {
      if (saving || !sign.hasPointerCapture(e.pointerId)) return;
      // A busy renderer can deliver several pen samples together. Drawing
      // only the last point would replace curves with straight lines.
      const samples = e.getCoalescedEvents?.();
      const rect = sign.getBoundingClientRect();
      for (const point of samples?.length ? samples : [e]) {
        const pt = xy(point,rect);
        pen.lineTo(...pt);
        pen.stroke();
        pen.beginPath();
        pen.moveTo(...pt);
      }
    };
    const remember = el('input','signature-remember');
    remember.type = 'checkbox';
    remember.autocomplete = 'off';
    remember.checked = false;
    remember.disabled = true;
    const consent = el('label');
    consent.append(remember,t('保存到历史签名','Save to signature history'));
    const note = el('p','signature-note');
    const clear = action('clear-signature',t('清空','Clear'),()=>pen.clearRect(0,0,w,h));
    const add = action('add-signature',t('放置签名','Place signature'),async ()=>{
      if (!live(sign) || saving) return;
      if (!remember.checked || remember.disabled) return place(sign);
      const pixels = pen.getImageData(0,0,w,h).data;
      if (!pixels.some((value,i)=>i%4===3 && value)) return warn(t('请先签名。','Draw a signature first.'));
      saving = clear.disabled = remember.disabled = add.disabled = true;
      let saved = false;
      try { saved = await access(()=>live(sign),{add:pixels}); } catch {}
      if (!live(sign)) return;
      saving = clear.disabled = add.disabled = false;
      remember.checked = false;
      place(sign);
      if (!saved) {
        const message = t('未能保存到历史签名，可继续放置本次签名。',
            'History was not saved. You can still place this signature.');
        if (live(sign)) warn(message);
        else hint(message);
      }
    },'primary');
    const buttons = footer(clear,add);
    display(title,style.tip,el('p','',t('在下框签名。手写内容仅作图像印记，不含证书。',
        'Draw below. This mark is a picture without a certificate.')),sign,consent,note,buttons);
    if (!persistent) {
      note.textContent = stream.isOffTheRecord ?
          t('无痕窗口不读取或保存历史签名。','Private windows do not read or save signature history.') : unavailable;
      return;
    }
    const ready = rows => {
      if (!live(sign)) return;
      if (rows.length && previous === undefined && !touched) return history(rows,style);
      if (rows.length) buttons.prepend(action('signature-back',historyLabel,()=>history(rows,style),''));
      remember.disabled = rows.length >= limit;
      note.textContent = remember.disabled ?
          t('已保存 10 个签名。如需保存新签名，请先删除一个。','10 signatures saved. Delete one to save another.') :
          t('仅保存在本机当前浏览器配置中。不同网站的存储分区可能相互隔离。',
            'Saved locally in this browser profile only. Sites may use separate storage partitions.');
    };
    if (previous) return ready(previous);
    // Let the user sign immediately even when the storage service is slow.
    access(()=>live(sign)).then(ready,()=>{ if (live(sign)) note.textContent = unavailable; });
  }
  return style=>create(style);
};
