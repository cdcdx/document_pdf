// Local conversions in the full-page viewer. The caller owns the file picker,
// stream commit/abort, cancellation and the permission-checked PDFium channel.
const pdfConvert = ({t, root, button, el, request, write, selectedPages, edits, openPages, hint, error}) => {
  const encoder = new TextEncoder();
  const MiB = 1024 * 1024;
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = 'http://schemas.openxmlformats.org/';
  const rel = ns + 'officeDocument/2006/relationships';
  const office = 'application/vnd.openxmlformats-officedocument.';
  const word = office + 'wordprocessingml.document';
  const excel = office + 'spreadsheetml.sheet';

  function xml(text) {
    // XML 1.0 excludes most controls and isolated UTF-16 surrogates.
    return text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\ufffd')
        .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  }

  function relationships(items) {
    return '<Relationships xmlns="' + ns + 'package/2006/relationships">' +
        items.map(([type, target], i) =>
          '<Relationship Id="rId' + (i + 1) + '" Type="' + rel + '/' + type +
          '" Target="' + target + '"/>').join('') + '</Relationships>';
  }

  // Only static part names and internal relationships are emitted. PDF text
  // belongs in escaped text nodes, never in a relationship, field or formula.
  function officePackage({writer, signal, zip}) {
    const archive = zip(writer, signal);
    const types = [];
    let remaining = 48 * MiB;
    async function part(name, content, type) {
      signal.throwIfAborted();
      if (content.length > remaining) throw error('too_large');
      const data = encoder.encode(declaration + content);
      remaining -= data.byteLength;
      if (remaining < 0) throw error('too_large');
      if (type) types.push('<Override PartName="/' + name + '" ContentType="' + type + '"/>');
      await archive.add(name, data);
    }
    async function finish(main) {
      await part('_rels/.rels', relationships([['officeDocument', main]]));
      await part('[Content_Types].xml',
          '<Types xmlns="' + ns + 'package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' + types.join('') + '</Types>');
      await archive.finish();
    }
    return {part, finish};
  }

  function wordDocument(output) {
    const doc = officePackage(output);
    const body = [];
    // The existing ZIP writer takes one complete part at a time. Bound the
    // accumulated document.xml before joining or encoding its fragments.
    let available = 12 * MiB;
    return {
      async add(text, index) {
        let first = true;
        for (const line of text.split('\n')) {
          const properties = '<w:pPr>' + (first && index ? '<w:pageBreakBefore/>' : '') +
              '<w:spacing w:before="0" w:after="0"/></w:pPr>';
          const value = xml(line).replaceAll('\t', '</w:t><w:tab/><w:t xml:space="preserve">');
          const paragraph = '<w:p>' + properties + '<w:r><w:t xml:space="preserve">' +
              value + '</w:t></w:r></w:p>';
          available -= paragraph.length;
          if (available < 0) throw error('too_large');
          body.push(paragraph);
          first = false;
        }
      },
      async finish() {
        const path = 'word/document.xml';
        await doc.part(path, '<w:document xmlns:w="' + ns + 'wordprocessingml/2006/main"><w:body>' +
            body.join('') + '<w:sectPr><w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720" ' +
            'w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>',
            word + '.main+xml');
        await doc.finish(path);
      },
    };
  }

  function columnName(n) {
    let name = '';
    for (; n > 0; n = Math.floor((n - 1) / 26)) {
      name = String.fromCharCode(65 + (n - 1) % 26) + name;
    }
    return name;
  }

  function workbook(output) {
    const book = officePackage(output);
    const sheets = [], links = [];
    const attributes = ' xmlns="' + ns + 'spreadsheetml/2006/main"';
    return {
      async add(text, index, page) {
        const id = index + 1;
        const path = 'worksheets/sheet' + id + '.xml';
        const rows = [], widths = [];
        let available = 65536;
        for (const line of text.split('\n')) {
          const number = rows.length + 1;
          // PDFium may preserve explicit tabs or runs of horizontal spaces.
          // Preserve ordinary prose, including leading indentation, in one cell.
          const cells = line.includes('\t') ? line.split('\t') : line.split(/(?<=\S) {2,}(?=\S)/);
          available -= cells.length;
          if (available < 0 || cells.length > 16384) throw error('too_large');
          const values = cells.map((value, col) => {
            if (value.length > 32767) throw error('too_large');
            widths[col] = Math.min(100, Math.max(widths[col] || 12, value.length + 3));
            const literal = xml(value).replace(/_x[0-9a-f]{4}_/gi, match => '_x005F_' + match.slice(1));
            return '<c r="' + columnName(col + 1) + number + '" t="inlineStr">' +
                '<is><t xml:space="preserve">' + literal + '</t></is></c>';
          });
          rows.push('<row r="' + number + '">' + values.join('') + '</row>');
        }
        const columns = widths.map((width, i) => '<col min="' + (i+1) + '" max="' + (i+1) +
            '" width="' + width + '" customWidth="1"/>').join('');
        await book.part('xl/' + path, '<worksheet' + attributes + '><cols>' + columns +
            '</cols><sheetData>' + rows.join('') + '</sheetData></worksheet>',
            office + 'spreadsheetml.worksheet+xml');
        links.push(['worksheet', path]);
        sheets.push('<sheet name="Page ' + (page+1) + '" sheetId="' + id + '" r:id="rId' + id + '"/>');
      },
      async finish() {
        await book.part('xl/workbook.xml', '<workbook' + attributes + ' xmlns:r="' + rel + '">' +
            '<sheets>' + sheets.join('') + '</sheets></workbook>', excel + '.main+xml');
        await book.part('xl/_rels/workbook.xml.rels', relationships(links));
        await book.finish('xl/workbook.xml');
      },
    };
  }

  function progress(index, total) {
    hint(t('正在转换 ', 'Converting ') + (index + 1) + ' / ' + total);
  }

  async function convertText(output, pages, format) {
    const {writer, signal} = output;
    const changes = edits();
    const document = format === 'docx' ? wordDocument(output) :
        format === 'xlsx' ? workbook(output) : null;
    let available = 16 * MiB;
    let foundText = false;
    for (const [i, page] of pages.entries()) {
      progress(i, pages.length);
      const result = await request('pageText', {...changes, page}, signal);
      signal.throwIfAborted();
      if (typeof result.text !== 'string') throw error('failed');
      if (result.text.length > MiB || (available -= result.text.length) < 0) throw error('too_large');
      const text = result.text.replace(/\r\n?/g, '\n');
      foundText ||= !!text.trim();
      if (document) await document.add(text, i, page);
      else await writer.write(encoder.encode((i ? '\n\f\n' : '') + text));
    }
    signal.throwIfAborted();
    if (!foundText) throw error('no_text');
    if (document) await document.finish();
  }

  async function longImage({writer, signal}, pages, mime) {
    const changes = edits();
    let width = 0, height = 0, available = 24 * MiB;
    const images = [];
    // Read PNG dimensions before allocating the destination. Keep only bounded
    // compressed source data and decode a single page at a time.
    for (const [i, page] of pages.entries()) {
      progress(i, pages.length);
      const {data, mime: type} = await request('exportPage', {...changes, page, scale: 1}, signal);
      signal.throwIfAborted();
      if (type !== 'image/png' || !(data instanceof ArrayBuffer) || data.byteLength < 33) throw error('failed');
      const header = new DataView(data);
      if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
          header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) throw error('failed');
      const w = header.getUint32(16), h = header.getUint32(20);
      if (!w || !h) throw error('failed');
      width = Math.max(width, w);
      height += h;
      available -= data.byteLength;
      if (available < 0 || width > 8192 || height > 32767 || width * height > 16777216) {
        throw error('long_too_large');
      }
      images.push({blob:new Blob([data], {type}), w, h});
    }
    const canvas = el('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const context = canvas.getContext('2d', {alpha:false});
      if (!context) throw error('failed');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      let top = 0;
      for (const image of images) {
        signal.throwIfAborted();
        const bitmap = await createImageBitmap(image.blob);
        image.blob = null;
        try {
          if (bitmap.width !== image.w || bitmap.height !== image.h) throw error('failed');
          context.drawImage(bitmap, Math.floor((width - bitmap.width) / 2), top);
          top += bitmap.height;
        } finally {
          bitmap.close();
        }
      }
      signal.throwIfAborted();
      const result = await new Promise(resolve => canvas.toBlob(resolve, mime, 0.94));
      if (!result || result.type !== mime) throw error('failed');
      for (let offset = 0; offset < result.size; offset += MiB) {
        const chunk = await result.slice(offset, offset + MiB).arrayBuffer();
        signal.throwIfAborted();
        await writer.write(new Uint8Array(chunk));
      }
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  const section = el('section', 'conversion');
  section.hidden = true;
  const bar = el('div', 'conversion-tools');
  bar.className = 'ribbon';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('转格式', 'Convert PDF'));
  const range = el('select', 'convert-range');
  range.setAttribute('aria-label', t('转换范围', 'Page range'));
  const all = new Option(t('全部页面', 'All pages'), 'all');
  const selected = new Option(t('所选页', 'Selection'), 'selected');
  range.append(all, selected);
  const formats = [
    ['docx', t('转 Word', 'Word'), '.docx', word],
    ['xlsx', t('转 Excel', 'Excel'), '.xlsx', excel],
    ['long-png', t('长图 PNG', 'Long PNG'), '.png', 'image/png'],
    ['long-jpeg', t('长图 JPG', 'Long JPG'), '.jpg', 'image/jpeg'],
    ['images', t('转多图', 'Page images')],
    ['txt', t('提取文字', 'Extract text'), '.txt', 'text/plain'],
  ];
  function convert([id, label, ext, mime]) {
    if (id === 'images') return openPages();
    const pages = selectedPages(range.value === 'selected');
    if (!pages.length) return hint(t('请先在“页面”中选择要转换的页面。', 'Select pages in Pages first.'), true);
    const image = id.startsWith('long-');
    return write({ext, mime, suffix: image ? t('-长图', '-long') : t('-转换', '-converted'),
      build: output => image ? longImage(output, pages, mime) : convertText(output, pages, id)});
  }

  const notice = t('在本机转换。Word 和 Excel 仅提取文字，版式可能改变。扫描页需先识别文字。',
      'Converted locally. Word and Excel use the text layer. Layout may change. Scanned pages need OCR.');
  const info = el('div', 'conversion-info');
  info.append(el('span', '', notice));
  const dismiss = button('convert-dismiss', '×', () => {
    info.hidden = true;
    root.host.removeAttribute('data-notice');
  });
  new ResizeObserver(() => {
    if (info.offsetHeight)
      root.host.getRootNode().host?.style.setProperty('--conversion-notice', info.offsetHeight + 'px');
  }).observe(info);
  dismiss.setAttribute('aria-label', t('关闭提示', 'Dismiss'));
  info.append(dismiss);
  const choice = el('select', 'convert-format');
  choice.setAttribute('aria-label', t('转换格式', 'Output format'));
  bar.append(range);
  for (const format of formats) {
    const [id, title] = format;
    const action = button('convert-' + id, title, () => convert(format));
    action.title = id === 'images' ? t('前往页面管理导出图片', 'Choose images in Pages') :
        (id === 'docx' || id === 'xlsx' || id === 'txt' ? notice : title);
    bar.append(action);
    choice.append(new Option(title, id));
  }
  bar.append(choice, button('convert-go', t('转换', 'Convert'), () => convert(formats[choice.selectedIndex])));
  section.append(bar, info);
  root.append(section);
  const style = new CSSStyleSheet();
  style.replaceSync(`
    #conversion-tools select {font:inherit; color:var(--ink); padding:0 6px; border:1px solid var(--edge);
      height:30px; border-radius:6px; background:var(--doc-surface); cursor:pointer}
    #conversion-tools select:focus-visible {outline:2px solid var(--accent)}
    #convert-docx::before,#convert-xlsx::before {content:"W";border:1px solid;border-radius:3px;
      color:light-dark(#335fbf,#98baff);font:600 11px/15px system-ui;min-width:15px}
    #convert-xlsx::before {content:"X";color:light-dark(#197350,#77d8b3)}
    #conversion-info {position:absolute;top:calc(var(--strip) + 10px);left:50%;transform:translateX(-50%);
      width:max-content;max-width:90%;padding:5px 7px 5px 14px;display:flex;align-items:center;gap:6px;
      font-size:12px;color:var(--doc-subtle);background:var(--doc-surface);border:1px solid var(--edge);border-radius:10px;
      box-shadow:0 2px 10px #17244712;pointer-events:auto}
    #convert-dismiss {font-size:18px;width:28px;height:28px;min-width:28px}
    #convert-format,#convert-go {display:none}
    @media(max-width:900px) {
      #conversion-tools button:not(#convert-go) {display:none}
      #convert-format,#convert-go {display:inline-flex}
      #convert-go {background:var(--doc-primary);color:white}
    }
    @media(max-width:430px) {
      #conversion-tools {font-size:12px;gap:3px}
      #conversion-tools select {padding:0 2px;min-width:0;flex:1}
      #convert-go {padding:0 5px}
    }
  `);
  root.adoptedStyleSheets.push(style);
  return {
    update(visible, busy) {
      section.hidden = !visible;
      root.host.toggleAttribute('data-notice', visible && !info.hidden);
      if (!visible) return;
      selected.text = t('所选页', 'Selected') + ' (' + selectedPages(true).length + ')';
      for (const control of bar.querySelectorAll('button,select')) control.disabled = !!busy;
    },
  };
};
