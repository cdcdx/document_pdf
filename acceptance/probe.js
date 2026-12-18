(async()=>{
 const stage='PROBE_STAGE', sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const diag=()=>({viewer:!!window.viewer,tools:typeof window.__arupaPdfCommand,ready:window.viewer?.getLoadSucceededForTesting?.(),panel:!!panel(),open:!panel()?.hidden,btn:toolbar()?.textContent, status:$('#message')?.textContent, list:$('#list')?.childElementCount,save:$('#save')?.textContent,grid:$('#grid')?.childElementCount,
   mode:window.viewer?.dataset?.pdfMode,marks:$('#arupa-pdf-marks')?.childElementCount,
   find:$('#arupa-find-count')?.textContent,plane:!!$('#markup-plane'),original:$('#text-value')?.value});
 const until=async(fn,title,ms=8000)=>{
   const end=performance.now()+ms;
   do{
     if(stage.startsWith('extended-')&&$('#status')?.classList.contains('error'))break;
     if(fn())return;
     await sleep(50);
   }while(performance.now()<end);
   throw new Error(stage+'/'+title+' '+JSON.stringify(diag()));
 };
 const root=()=>window.viewer?.shadowRoot;
 const toolbar=()=>root()?.querySelector('viewer-toolbar')?.shadowRoot.querySelector('#arupa-tools-button');
 const panel=()=>root()?.querySelector('#arupa-pdf-tools');
 const $=sel=>panel()?.shadowRoot.querySelector(sel)||
     root()?.querySelector('viewer-toolbar')?.shadowRoot.querySelector(sel)||root()?.querySelector(sel);
 const click=async(sel)=>{
   await until(()=>$(sel)&&!$(sel).disabled&&$(sel).getBoundingClientRect().width>0,'click '+sel);
   $(sel).click();
   await sleep(75);
 };
 if(stage.startsWith('extended-')){
   return await extended(stage.slice('extended-'.length)) ?? {stage,...diag()};
 }
 async function extended(stage){
   const kinds=['square','circle','line','arrow','area','stamp','signature','watermark','image'];
   if(stage==='inline-edit'||stage==='inline-reopen'){
     await until(()=>viewer.viewport?.getPageScreenRect(0)?.width>0,'first page laid out');
     await click('#arupa-edit-button');
     const block='.inline-block[data-page="0"]';
     await click(block);
     const editor=$('#inline-text');
     const text=()=>editor.textContent.replace(/\s+/g,'');
     const reopen=stage==='inline-reopen';
     await until(()=>!$('#inline-editor').hidden&&
         text()===(reopen?'Samplepage1QA':'Samplepage1'),'first inline text');
     const checkStyle=()=>{
       const original=editor.firstElementChild, suffix=editor.lastElementChild;
       if(original===suffix||suffix.textContent.trim()!=='QA'||
          getComputedStyle(suffix).fontWeight!=='700'||
          getComputedStyle(suffix).color!=='rgb(255, 64, 80)'||
          getComputedStyle(original).fontWeight!=='400'||
          getComputedStyle(original).color!=='rgb(0, 0, 0)')
         throw Error('Formatting lost or leaked across selection: '+editor.innerHTML);
     };
     if(reopen){
       checkStyle();
       await click('#inline-cancel');
       return {stage,text:'Sample page 1QA',formatted:true};
     }
     const sel=root().getSelection();
     editor.focus();
     sel.collapse(editor,editor.childNodes.length);
     if(!document.execCommand('insertText',false,'QA'))throw Error('inline input rejected');
     await until(()=>text()==='Samplepage1QA','append text');
     const tail=editor.lastElementChild.firstChild;
     sel.setBaseAndExtent(tail,tail.length-2,tail,tail.length);
     await sleep(80);
     if(sel.toString()!=='QA')throw Error('wrong text selected');
     const font=$('#inline-font');
     font.value='monospace';
     font.dispatchEvent(new Event('change',{bubbles:true}));
     await click('#inline-bold');
     await click('#inline-color');
     await click('#inline-palette [data-color="#ff4050"]');
     checkStyle();
     if(!editor.lastElementChild.style.fontFamily.includes('monospace'))
       throw Error('font was not applied to selection');
     await click('#inline-apply');
     await until(()=>$('#inline-editor').hidden&&$('canvas[data-text-preview]')&&
         !$('#arupa-undo').disabled,'apply inline edit');
   } else if(stage==='inline-history'){
     const inEdit=()=>viewer.dataset.pdfMode==='edit';
     if(!inEdit())throw Error('edit tab closed on apply');
     await click('#arupa-undo');
     await until(()=>inEdit()&&!$('canvas[data-text-preview]')&&
         !$('#arupa-redo').disabled&&$('#arupa-save').disabled,'undo in edit tab');
     await click('#arupa-redo');
     await until(()=>inEdit()&&$('canvas[data-text-preview]')&&
         !$('#arupa-save').disabled&&$('#arupa-redo').disabled,'redo in edit tab');
   } else if(stage==='inline-save'){
     await click('#arupa-save');
     await until(()=>/已保存副本|Copy saved/.test($('#arupa-feedback')?.textContent),
         'save inline copy',20000);
   } else if(stage==='open'){
     await until(()=>!panel().hidden && !$('#work').hidden && !$('#highlight').disabled,'host command');
     const tabs=[...$('#arupa-tabs').querySelectorAll('button')];
     if(tabs.length!==5)throw Error('Expected five PDF tabs');
     for(const tab of tabs){
       await click('#'+tab.id);
       await click('#'+tab.id);
       if(tab.getAttribute('aria-pressed')!=='true'||tab.hasAttribute('aria-haspopup')||
          tab.hasAttribute('aria-expanded')||getComputedStyle(tab,'::before').content!=='none'||
          !$('#arupa-reading-menu').hidden)throw Error('Unexpected tab menu: '+tab.id);
     }
     await click('#more');
     await click('#arupa-read-settings');
     await until(()=>!$('#arupa-reading-menu').hidden&&$('#arupa-read-width'),'PDF settings');
     await click('#more');
     await click('#arupa-tools-button');
     const order=[...$('#annotation-tools').querySelectorAll('button')].map(b=>b.id).join(' ');
     if(order!=='highlight shape-area markup-pen markup-eraser markup-text note shape-tools underline strikeout stamp-tools signature-tools watermark-tools annotations-tab pages-tab') throw Error(order);
   } else if(stage.startsWith('arm-')){
     const kind=stage.slice(4), i=kinds.indexOf(kind);
     if(kind==='crop'){
       await click('#arupa-home-button');
       await click('#arupa-crop');
     }else if(i>=0&&i<4){
       await click('#shape-tools');
       await click('#shape-'+kind);
     }else if(kind==='area') await click('#shape-area');
     else if(kind==='image'){
       await click('#arupa-edit-button');
       await click('#arupa-insert-image');
     }else{
       await click('#'+kind+'-tools');
       if(kind==='signature'){
         const pen=$('#markup-signature').getContext('2d');
         pen.beginPath();pen.moveTo(20,110);pen.lineTo(160,40);pen.lineTo(140,145);
         pen.lineTo(280,50);pen.lineTo(410,125);pen.lineTo(690,80);pen.lineWidth=10;pen.stroke();
       }else{
         const field=$('#stamp-word');
         field.value=kind==='stamp'?'Checked':'DRAFT';
         field.dispatchEvent(new Event('input',{bubbles:true}));
         if(!$('#stamp-preview')?.width)throw Error('Missing stamp preview');
       }
       await click(kind==='watermark'?'#place-watermark':'#add-'+kind);
     }
     await until(()=>$('#markup-plane')?.isConnected,'drawing surface');
     await sleep(80);
     const p=viewer.viewport.getPageScreenRect(0),box=$('#markup-plane').getBoundingClientRect();
     if(kind==='crop'){
       // Surround the first rectangle, leaving a white margin on each edge.
       // Record the destination pixels independently of the crop output.
       const x=Math.round(box.x+p.x+p.width*.10),y=Math.round(box.y+p.y+p.height*.16);
       const u=Math.round(box.x+p.x+p.width*.40),v=Math.round(box.y+p.y+p.height*.26);
       const pageX=px=>(px-box.x-p.x)/p.width*1224, pageY=py=>(py-box.y-p.y)/p.height*1584;
       const rect=[Math.floor(pageX(x)),Math.floor(pageY(y)),Math.ceil(pageX(u)),Math.ceil(pageY(v))];
       return {stage,x,y,u,v,rect};
     }
     const x=box.x+p.x+p.width*(.14+.39*(i%2)),y=box.y+p.y+p.height*(.18+.093*Math.floor(i/2)),
        u=x+p.width*.23,v=y+p.height*(kind==='image' ? .10 : .057);
     if(x<box.x||u>box.right||y<box.y||v>box.bottom)throw Error(JSON.stringify({box,p,x,y,u,v}));
     return {stage,x:Math.round(x),y:Math.round(y),u:Math.round(u),v:Math.round(v)};
   } else if(stage==='drawn-crop'){
     await until(()=>!$('#markup-plane')&&/导出完成|Export complete/.test($('#message').textContent),
         'crop exported',20000);
     if($('#list').querySelectorAll('.markup-row').length!==kinds.length||
        $('#arupa-pdf-marks').childElementCount!==kinds.length)throw Error('crop changed annotations');
   } else if(stage.startsWith('drawn-')){
     const n=kinds.indexOf(stage.slice(6))+1;
     await until(()=>!$('#markup-plane')&&$('#list').querySelectorAll('.markup-row').length===n&&
       $('#arupa-pdf-marks').childElementCount===n,'drag');
   } else if(stage==='pages'){
     await click('#arupa-pages-button');
     await click('#grid [data-page="0"]');
   } else if(stage==='conversion'){
     await click('#arupa-convert-button');
     $('#convert-range').value='all';
   } else if(stage==='insert'){
     await click('#grid [data-page="0"]');
     await click('#insert-blank');
     await until(()=>$('#grid').childElementCount===4,'inserted');
   } else if(stage==='delete'){
     await click('#grid [data-page="1"]');
     await click('#delete-pages');
     await until(()=>$('#grid').childElementCount===3,'removed');
   } else if(stage==='external'){
     await click('#grid [data-page="0"]');
     await click('#insert-pdf');
     await until(()=>$('#grid').childElementCount===5&&!$('#save').disabled,'merged');
   } else if(stage==='search'){
     await click('#arupa-home-button');
     await click('#arupa-find');
     const query=$('#arupa-find-input');
     const count=()=>$('#arupa-find-count').textContent;
     query.value='sample';
     query.dispatchEvent(new Event('input',{bubbles:true}));
     await until(()=>count()==='1/3'&&$('#arupa-pdf-find-marks .current'),'3 matches');
     await click('#arupa-find-next');
     await until(()=>count()==='2/3'&&viewer.viewport.getMostVisiblePage()===1,'next');
     await click('#arupa-find-prev');
     await until(()=>count()==='1/3'&&viewer.viewport.getMostVisiblePage()===0,'previous');
     await click('#arupa-find-case');
     await until(()=>/未找到|No matches/.test(count()),'case');
     await click('#arupa-find-close');
     if($('#arupa-pdf-find-marks .current'))throw Error('search not closed');
   } else if(stage==='text'){
     await click('#arupa-edit-button');
     await click('#arupa-edit-text');
     await until(()=>!$('#apply-text').disabled&&$('#text-value').value==='Sample page 1','text loaded');
     $('#text-value').value='Sample page 7, intentionally far too wide for the existing text bounds';
     await click('#apply-text');
     for(let i=0;i<130&&!$('#status').classList.contains('error');++i)await sleep(50);
     if(!$('#status').classList.contains('error')||!/原文字体|[Ff]ont|bounds/.test($('#message').textContent))
       throw Error('oversized text not rejected '+JSON.stringify(diag()));
     $('#text-value').value='Page 7';
     $('#apply-text').click();
     for(let i=0;i<130&&$('#status').classList.contains('error');++i)await sleep(50);
     await until(()=>!$('#apply-text').disabled&&$('#text-value').value==='Page 7'&&
       !$('#object-preview canvas').hidden,'text changed');
   } else if(stage==='equal-width'){
     // Restore the untouched page object before testing the last glyph.
     await click('#undo');
     await until(()=>!$('#apply-text').disabled&&$('#text-value').value==='Sample page 1',
         'original text restored');
     $('#text-value').value='Sample page 7';
     await click('#apply-text');
     await until(()=>!$('#apply-text').disabled&&$('#text-value').value==='Sample page 7'&&
       !$('#object-preview canvas').hidden,'same advance, different ink bounds');
   } else {
     if(stage==='split')await click('#select-all');
     await click('#'+stage);
     const done=stage==='save'?/已保存副本|Copy saved/:/导出完成|Export complete/;
     await until(()=>done.test($('#message').textContent),'write',20000);
   }
 }
 if(stage==='ready'){
   await until(()=>window.viewer?.getLoadSucceededForTesting?.()&&toolbar()&&panel(),'loaded');
   if(!panel().hidden)throw Error('unexpected auto-open');
 }
 if(stage==='denied'){
   await until(()=>!panel().hidden&&$('#work').hidden&&/受保护|protected/.test($('#message').textContent),'deny protected PDF');
 }
 if(stage==='open'){
   await until(()=>!panel().hidden && !$('#work').hidden && !$('#highlight').disabled,'host command');
   await click('#highlight');await until(()=>$('#message').textContent,'selection required');
   if(!/选中|Select text/.test($('#message').textContent))throw Error(JSON.stringify(diag()));
 }
 if(stage==='annotate'){
   let i=0;
   for(const kind of ['highlight','underline','strikeout','note']){
     window.viewer.currentController.selectAll();
     await sleep(80);
     const selection=await window.viewer.currentController.getSelectedText();
     if(!selection.selectedText.includes('Sample page 3'))throw Error('selection missing');
     await click('#'+kind);
     if(kind==='note'){
       await until(()=>!$('#note-form').hidden,'note visible');
       $('#note-text').value='PDF tools QA';
       await click('#add-note');
     }
     i++;
     await until(()=>$('#list').querySelectorAll('button').length===i,'annotated '+kind);
   }
   await click('#undo');
   if($('#list').querySelectorAll('button').length!==3)throw Error('undo');
   await click('#redo');
   if($('#list').querySelectorAll('button').length!==4)throw Error('redo');
   await click('#list button');
 }
 if(stage==='pages'){
   await click('#pages-tab');
   await until(()=>$('#grid').childElementCount===3,'pages');
   await until(()=>$('#grid canvas'),'thumbnails');
   await click('[data-page="1"]');
   await click('#rotate-left');
   await click('#move-after');
   const order=Array.from($('#grid').children,n=>n.dataset.page).join();
   if(order!=='0,2,1')throw Error('page order '+order);
 }
 if(stage==='backToReading'){
   await click('#arupa-home-button');
   await until(()=>panel().hidden&&window.viewer.dataset.pdfMode==='home','reading mode');
   const {x,y}=window.viewer.viewport.position;
   window.readingPosition={x,y};
 }
 if(stage==='printed'||stage==='saved'){
   const position=window.readingPosition;
   if(stage==='printed'){
     await until(()=>!$('#arupa-save').disabled,'print released the toolbar');
     if($('#arupa-unsaved')?.hidden!==false)throw Error('print cleared unsaved edits');
   }else{
     const notice=position?$('#arupa-feedback'):$('#message');
     await until(()=>/已保存副本|Copy saved/.test(notice.textContent)&&notice.getBoundingClientRect().width>0,
         'copy saved',15000);
   }
   if(position){
     const {x,y}=window.viewer.viewport.position;
     if(!panel().hidden||window.viewer.dataset.pdfMode!=='home'||
        Math.abs(position.x-x)>1||Math.abs(position.y-y)>1)throw Error('Reading position changed');
   }
 }
 if(stage==='backToPages')await click('#arupa-pages-button');
 if(stage==='exportCancel'){
   await click('#select-all');
   const cancel=$('#cancel-export');
   if(!cancel) throw Error('Missing cancellation control');
   const watch=new MutationObserver(()=>{
     if(!cancel.hidden){
       watch.disconnect();
       cancel.click();
     }
   });
   watch.observe(cancel,{attributes:true,attributeFilter:['hidden']});
   await click('#export');
   await until(()=>/已取消导出|Export cancelled/.test($('#message').textContent)&&!$('#export').disabled,'abort');
   await click('#select-all');
 }
 if(stage==='exportPage'||stage==='exportAll'){
   if(stage==='exportAll')await click('#select-all');
   await click('#export');await until(()=>/导出完成|Export complete/.test($('#message').textContent)&&!$('#export').disabled,'PNG',15500);
 }
 return {stage,...diag()};
})()
