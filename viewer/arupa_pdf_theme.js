// Styles stay inside the full-page PDF viewer. Reuse a single sheet across
// thumbnails rather than creating a CSS copy per page.
const pdfTheme = (() => {
  const sheets = new Map();
  function style(root, css) {
    if (!root) return;
    if (!sheets.has(css)) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      sheets.set(css, sheet);
    }
    const sheet = sheets.get(css);
    if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets.push(sheet);
  }

  // Adopt the same theme in the viewer, toolbar and tool panel shadow roots.
  const documentControls = `
    :host {
      color-scheme: light dark;
      --doc-surface: light-dark(#fff, #25272f);
      /* The native PDF plugin also consumes these two opaque RGB swatches. */
      --doc-workspace-light: #f6f7fa;
      --doc-workspace-dark: #1b1d24;
      --doc-workspace: light-dark(var(--doc-workspace-light), var(--doc-workspace-dark));
      --doc-control: light-dark(#eef0f4, #323540);
      --doc-hover: light-dark(#e8ebf1, #393d49);
      --doc-down: light-dark(#dfe3ec, #444957);
      --doc-boundary: light-dark(#e4e7ee, #383c48);
      --doc-line: light-dark(#cdd2dd, #515867);
      --doc-text: light-dark(#1c2233, #f1f3f8);
      --doc-subtle: light-dark(#616979, #b3bac9);
      --doc-icon: light-dark(#333c51, #d5daea);
      --doc-accent: light-dark(#4154e4, #abb6ff);
      --doc-selection: light-dark(#e9edff, #343c65);
      --doc-primary: #4154e4;
      --doc-primary-hover: #3445c8;
      --doc-error: light-dark(#b82932, #ff9b9f);
      --doc-error-bg: light-dark(#fff0f1, #48282e);
      --doc-font: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      --doc-bar: 44px;
      --doc-button: 32px;
      --doc-icon-size: 18px;
      --doc-radius: 6px;
    }
    @media (max-height:360px) {
      :host { --doc-bar: 36px }
    }

    #arupa-tabs {
      display: flex;
      align-items: stretch;
      height: 100%;
      gap: 2px;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: none;
    }
    #arupa-tabs button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      position: relative;
      flex: none;
      height: 100%;
      border-radius: 0;
      padding: 0 15px;
      font: 400 14px/1.3 var(--doc-font);
      color: var(--doc-subtle);
      background: transparent;
    }
    #arupa-tabs button:hover:enabled { color: var(--doc-accent); background: transparent }
    #arupa-tabs button[aria-pressed=true] { color: var(--doc-text); font-weight: 600 }
    #arupa-tabs button[aria-pressed=true]::after {
      content: "";
      position: absolute;
      height: 2px;
      inset: auto 10px 0;
      background: var(--doc-accent);
    }
    #arupa-unsaved:not([hidden]) {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex: none;
      color: var(--doc-subtle);
      font: 12px/1.3 var(--doc-font);
      white-space: nowrap;
    }
    #arupa-unsaved::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--doc-accent);
    }
    @media (max-width:900px) {
      #arupa-unsaved:not([hidden]) { font-size: 0; gap: 0 }
      #arupa-tabs button { padding-inline: 9px }
      #arupa-tabs button[aria-pressed=true]::after { inset-inline: 6px }
    }
    @media (max-width:510px) {
      #arupa-tabs button[aria-pressed=true]::after { inset-inline: 3px }
    }

    /* The tools panel and the reader use separate live regions. */
    #status, #arupa-feedback {
      pointer-events: none;
      bottom: 20px;
      left: 50%;
      transform: translateX(-50%);
      width: max-content;
      max-width: calc(100% - 32px);
      box-sizing: border-box;
      padding: 10px 16px;
      border-radius: 10px;
      border: 1px solid var(--doc-boundary);
      box-shadow: 0 4px 18px #141b3221;
      font: 13px/1.5 var(--doc-font);
      background: var(--doc-surface);
      color: var(--doc-text);
      overflow-wrap: anywhere;
    }
    #status.error, #arupa-feedback.error { color: var(--doc-error) }
    @media (forced-colors:active) {
      #arupa-tabs button[aria-pressed=true] { box-shadow: none; border-bottom: 2px solid Highlight }
      #arupa-unsaved::before { outline: 2px solid Highlight }
    }
  `;

  const controls = `
    button:not(.dropdown-item) {border:0; padding:0 8px; display:inline-flex; align-items:center; justify-content:center;
      gap:5px; flex:none; min-width:var(--doc-button); height:var(--doc-button); background:transparent; border-radius:var(--doc-radius);
      color:var(--doc-icon); font:inherit; line-height:1.25; cursor:pointer; white-space:nowrap}
    button:hover:enabled {background:var(--doc-hover)}
    button:active:enabled {background:var(--doc-down)}
    button:disabled {opacity:.45; cursor:default}
    button:focus-visible,textarea:focus-visible,input:focus-visible,select:focus-visible {outline:2px solid var(--accent);outline-offset:-2px}
    button svg {display:block; flex:none; width:var(--doc-icon-size); height:var(--doc-icon-size); color:var(--icon)}
    button[aria-pressed=true] svg {color:var(--accent)}
    [hidden] {display:none!important}
  `;

  const menus = `
    cr-action-menu,viewer-bookmark {
      --cr-menu-background-color:var(--doc-surface); --cr-primary-text-color:var(--doc-text);
      --cr-menu-background-focus-color:var(--doc-control); --cr-separator-line:1px solid var(--edge);
      --cr-menu-shadow:0 3px 16px #18234a21,0 0 0 1px #2735490d;
      --cr-icon-button-fill-color:var(--icon); color-scheme:inherit
    }
    cr-action-menu::part(dialog) {border-radius:10px}
    .dropdown-item {color:var(--ink);font-size:13px}
    cr-icon-button {--cr-icon-button-fill-color:var(--icon); --cr-icon-button-size:var(--doc-button);
      --cr-icon-button-icon-size:var(--doc-icon-size); --iron-icon-height:18px; --iron-icon-width:18px; border-radius:6px}
    cr-icon-button:not([disabled]):hover {background:var(--doc-hover); border-radius:6px}
  `;

  const viewer = `
    :host {
      --paper:var(--doc-workspace); --ink:var(--doc-text); --icon:var(--doc-icon);
      --muted:var(--doc-subtle); --edge:var(--doc-boundary); --accent:var(--doc-accent);
      --strip:var(--doc-bar); --rail:216px; --viewer-pdf-sidenav-width:var(--rail);
      --viewer-border-color:var(--edge); --viewer-text-input-selection-color:var(--doc-selection);
      --ui-font:13px/1.5 var(--doc-font);
      position:relative; background:var(--paper)
    }
    #toolbar,#sidenav {--pdf-toolbar-text-color:var(--icon); --active-button-bg:var(--doc-selection)}
    #toolbar {flex:none; z-index:2}
    #arupa-feedback {position:absolute;z-index:4}
    #arupa-copy-bar:not([hidden]), #copy-header {
      display:flex; align-items:center; justify-content:center; gap:10px; flex:none;
      padding:5px 10px; font:var(--ui-font); color:var(--ink); background:var(--doc-surface);
      border-bottom:1px solid var(--edge)
    }
    #arupa-copy-bar button, #copy-header button {
      flex:none; font:inherit; color:var(--accent); border:0; border-radius:6px;
      padding:5px 9px; background:var(--doc-selection); cursor:pointer
    }
    #copy-header button:disabled {opacity:.5;cursor:default}
    #copy-title {margin-inline-end:auto}
    #copy-close {margin-inline-start:auto}
    #arupa-copy-preview {padding:0; width:min(1000px,96vw); height:91vh; border:0;
      border-radius:12px; background:var(--paper); color:var(--ink); font:var(--ui-font)}
    #arupa-copy-preview[open] {display:flex; flex-direction:column}
    #arupa-copy-preview::backdrop {background:#0006}
    #copy-body {display:flex;flex:1;min-height:0;align-items:center;justify-content:center;padding:12px}
    #copy-page {max-width:100%;max-height:100%;object-fit:contain}
    @media (max-width:550px) {#copy-title {display:none} #copy-header {gap:4px}}
    #container {background:var(--paper)}
    #main {margin-block-start:10px}
    /* Older plugins only refresh the margins on a viewport resize. */
    :host([data-legacy-dark-workspace]) #main {border-block-end:1px solid var(--edge)}
    :host([data-pdf-mode=conversion]) #arupa-pdf-tools[data-notice] ~ #container #main {
      margin-block-start:calc(16px + var(--conversion-notice, 48px))
    }
    #sidenav-container {border-color:var(--edge);background:var(--paper)}
    #sidenav-container[closed] {border:0}
    #scroller {scrollbar-color:var(--doc-line) transparent; scrollbar-width:thin}
    :host([data-pdf-mode=pages]) #container {visibility:hidden}
    :host([data-pdf-mode=annotations]) #sidenav-container {display:none}
    :host([data-comments]) #main {margin-inline-start:var(--rail)}
    #side-panel {border-color:var(--edge)}
    @media(max-width:740px){:host([data-comments]) #main {margin-inline-start:0}}
    /* Chromium normally hides its sidebar below 500px. Keep it reachable
       from the compact toolbar without shrinking the document underneath. */
    @media(max-width:500px) and (min-height:251px) {
      #sidenav-container:not([hidden]) {display:block;position:absolute;inset-block:0;
        inset-inline-start:0;z-index:1;box-shadow:2px 0 10px #17244712}
    }
    :host(:fullscreen) #main {margin:0}
  `;

  const toolbar = controls + menus + `
    :host {display:block; --viewer-pdf-toolbar-height:var(--strip); color:var(--ink);
      height:calc(2 * var(--strip)); font:var(--ui-font); background:var(--paper);
      box-shadow:inset 0 -1px var(--edge); color-scheme:inherit; user-select:none}
    #toolbar {display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); color:inherit;
      position:relative; height:var(--strip); padding:0 10px; background:var(--doc-surface); box-shadow:inset 0 -1px var(--edge)}
    #start,#end {display:flex; align-items:center; padding:0; min-width:0; gap:5px}
    #end {grid-column:3; justify-content:flex-end}
    #start {grid-column:1}
    #title,#arupa-filename {display:block; margin-left:5px; font:500 14px/1.4 var(--doc-font); color:var(--doc-text);
      min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis}
    #title:has(+ #arupa-filename) {display:none}
    #sidenavToggle {flex:none;position:relative;--cr-icon-button-icon-size:0px}
    #sidenavToggle::after {content:"";position:absolute;inset:0;margin:auto;pointer-events:none;
      width:13px; height:11px; border:1.4px solid currentColor;
      border-radius:3px; background:linear-gradient(currentColor,currentColor) 3px center/1px 7px no-repeat}
    #sidenavToggle[aria-expanded=true] {color:var(--accent);background:var(--doc-selection)}
    #end #print {order:-1}
    #print,#more,#downloads::part(button) {margin:0}
    #arupa-tabs {grid-column:2}
    #arupa-tabs button svg {color:inherit}
    #center,#arupa-actions {position:absolute; top:100%; height:var(--strip); display:flex;
      align-items:center; gap:4px; box-sizing:border-box}
    #center {left:88px; right:132px; padding:0 4px; overflow-x:auto; scrollbar-width:none;
      justify-content:safe center}
    #center>* {flex:none}
    #center input {font:var(--ui-font); background:transparent; color:var(--ink); margin:0;
      font-variant-numeric:tabular-nums; height:26px; padding:0; border-radius:4px}
    #center input:focus {background:var(--doc-surface)}
    #zoom-controls,viewer-page-selector,#fit,#arupa-previous,#arupa-next {background:var(--doc-control);
      display:inline-flex; align-items:center; box-sizing:border-box; height:32px; margin:0}
    #zoom-controls,#arupa-previous {border-radius:8px 0 0 8px; padding:0}
    #fit,#arupa-next {border-radius:0 8px 8px 0; margin-left:-4px}
    #arupa-previous {margin-right:-4px; padding:0}
    #arupa-next {padding:0}
    #zoom-controls {order:1}
    #fit {order:2}
    #arupa-previous {order:4}
    viewer-page-selector {order:5; padding:0 1px}
    #arupa-next {order:6}
    #rotate {order:8}
    #arupa-export {order:10}
    #arupa-crop {order:11}
    @media(max-width:1050px) {#arupa-crop span {display:none}}
    #center>.vertical-separator {height:18px; background:var(--edge); margin:0 5px; order:7}
    #center>.vertical-separator:first-of-type {order:3}
    :host(:not([data-mode=edit])) #annotate-controls {display:none}
    :host([data-mode=edit]) #center>:not(#annotate-controls) {display:none}
    #annotate-controls {gap:8px; margin:0}
    #annotate-controls>.vertical-separator {display:none}
    #annotate-controls [data-pages-removed] {opacity:.5}
    #annotate-controls .annotate-button.active {--cr-icon-button-fill-color:var(--accent);
      background:var(--doc-selection); border-radius:6px}
    #annotate-controls :is(#annotate,#text-annotate) {display:flex;align-items:center;gap:6px;
      padding:0 9px; width:max-content;max-width:none}
    #annotate-controls :is(#annotate,#text-annotate)::after {
      content:attr(title); font:var(--ui-font);white-space:nowrap;flex:none}
    #arupa-actions {inset-inline:10px; pointer-events:none}
    #arupa-actions button {pointer-events:auto}
    #arupa-save {margin-inline-start:auto}
    #arupa-save:enabled,#arupa-save:enabled svg {color:var(--accent)}
    #arupa-save:enabled {background:var(--doc-selection)}
    #arupa-save:enabled:hover {background:color-mix(in srgb,var(--accent) 16%,var(--doc-surface))}
    :host([data-mode=edit]:not([data-inline])) #arupa-actions button:not(#arupa-save) {display:none}
    :host([data-mode=edit][data-inline]) #annotate-controls :is(#undo,#redo) {display:none}
    :host([data-mode=annotations]) #center,:host([data-mode=pages]) #center,
    :host([data-mode=annotations]) #arupa-actions,:host([data-mode=pages]) #arupa-actions,
    :host([loading_]) #arupa-actions,:host([loading_]) #arupa-tabs {visibility:hidden}
    :host([data-mode=conversion]) :is(#arupa-actions,#center),
    :host([data-mode=objects]) :is(#arupa-actions,#center) {visibility:hidden}
    #annotate-controls #text-annotate[data-label]::after {content:attr(data-label)}
    @media(max-width:925px) {
      #annotate-controls button span {display:none}
      #annotate-controls {gap:3px}
    }
    :host([data-mode=pages]) #sidenavToggle,:host([data-mode=objects]) #sidenavToggle {opacity:.35;pointer-events:none}
    cr-progress {bottom:0; --cr-progress-active-color:var(--accent); --cr-progress-height:2px}
    @media(max-width:780px){
      #arupa-tabs button {padding:0 9px!important}
      #arupa-save span,#arupa-export span {display:none}
      #center {right:86px}
      #title,#arupa-filename {font-size:13px}
      #end {gap:1px}
    }
    @media(max-width:610px){
      #toolbar {grid-template-columns:minmax(0,1fr) auto auto;padding:0 5px}
      #arupa-tabs button {padding:0 7px!important; font-size:13px}
      #arupa-tabs button svg {display:none}
      #arupa-tabs {margin-right:5px}
      #arupa-actions {inset-inline:4px}
      #center {left:72px; right:40px; gap:4px}
      #center>.vertical-separator {display:none}
      #title,#arupa-filename {margin:0}
      #annotate-controls :is(#annotate,#text-annotate)::after {display:none}
    }
    @media(max-width:510px){
      #title,#arupa-filename {display:none}
      #toolbar {display:flex;justify-content:space-between}
      #start {flex:none;gap:0} #end {flex:none}
      #arupa-tabs {margin:0}
      #arupa-tabs button {padding:0 4px!important; min-width:24px; font-size:12px}
      #arupa-export {display:none}
      #center {justify-content:flex-start}
    }
    @media(max-width:406px) {
      #toolbar {padding:0 2px}
      #end,#arupa-tabs {gap:0}
      #arupa-tabs button {font-size:11px;padding:0 3px!important}
      #end cr-icon-button,#downloads::part(button),#sidenavToggle {--cr-icon-button-size:26px}
      #start {flex:none}
    }
  `;

  const page = `
    #content,#pageSelector {color:var(--ink);font:var(--ui-font);font-variant-numeric:tabular-nums}
    #pageSelector {background:transparent; height:26px; padding:0 2px; border-radius:4px}
    #pageSelector:focus {outline:1px solid var(--accent); background:var(--doc-surface)}
    #divider {margin:0 1px} #pagelength {padding-inline:2px}
  `;
  const sidebar = menus + `
    :host {flex-direction:column; background:var(--paper); --sidenav-selected-tab-color:var(--accent)}
    #icons {flex-direction:row; justify-content:center; align-items:center; gap:3px; padding:7px 0}
    #icons:not([hidden])+#content {--viewer-thumbnail-bar-padding-inline-end:0px}
    .button-wrapper {margin:0; width:32px; height:30px; border-radius:6px}
    .button-wrapper.selected {background:var(--doc-selection)}
    .button-wrapper::before {display:none}
    #content {min-height:0; color:var(--ink)}
  `;
  const thumbnails = `
    #thumbnails {scrollbar-width:thin; scrollbar-color:var(--doc-line) transparent}
    viewer-thumbnail {padding-top:14px;font:var(--ui-font);color:var(--ink)}
  `;
  const thumbnail = `
    :host {--focus-border-color:var(--accent)}
    #thumbnail {border-radius:3px;box-shadow:0 2px 7px #18234120; margin-bottom:8px}
    canvas {opacity:1;border-radius:3px}
    :host([is-active]) #thumbnail,:host([is-active]:focus-visible) #thumbnail {
      box-shadow:0 0 0 1.5px var(--accent),0 2px 7px #18234120}
    #pageNumber {font-size:12px}
    :host([is-active]) #pageNumber {color:var(--accent);font-weight:600}
  `;
  const ink = `
    :host {background:var(--doc-surface);color:var(--ink);--viewer-side-background-color:var(--doc-surface);
      --viewer-icon-ink-fill-color:var(--icon);--viewer-icon-ink-selected-background-color:var(--doc-selection);
      --viewer-icon-ink-selected-fill-color:var(--accent);--viewer-border-color:var(--edge)}
  `;

  // Chromium renders nested Lit components asynchronously. Never move or
  // replace their event-bound nodes. Style only the relevant component roots.
  function attach(view, bar, adapter) {
    style(view, documentControls);
    style(bar, documentControls);
    style(view, viewer);
    style(bar, toolbar);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const syncWorkspace = () => {
      const token = dark.matches ? '--doc-workspace-dark' : '--doc-workspace-light';
      const rgb = getComputedStyle(view.host).getPropertyValue(token).trim();
      if (!/^#[a-f0-9]{6}$/i.test(rgb)) return;
      document.body.style.backgroundColor = rgb;
      adapter.setBackgroundColor(Number('0xff' + rgb.slice(1)));
      if (!adapter.strings.pdfRepaintsBackground) {
        view.host.toggleAttribute('data-legacy-dark-workspace', dark.matches);
      }
    };
    syncWorkspace();
    dark.addEventListener('change', syncWorkspace);
    window.addEventListener('pagehide', event => {
      if (!event.persisted) dark.removeEventListener('change', syncWorkspace);
    });
    const mount = (parent, selector, css, ready) => {
      const seen = new WeakSet();
      const apply = node => {
        if (seen.has(node)) return;
        seen.add(node);
        Promise.resolve(node.updateComplete).then(() => {
          if (!node.shadowRoot) return;
          style(node.shadowRoot, css);
          ready?.(node.shadowRoot);
        });
      };
      parent.querySelectorAll(selector).forEach(apply);
      const observer = new MutationObserver(changes => {
        for (const change of changes) for (const node of change.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.matches(selector)) apply(node);
          node.querySelectorAll(selector).forEach(apply);
        }
      });
      observer.observe(parent, {childList:true, subtree:true});
    };
    mount(bar, 'viewer-page-selector', page);
    mount(bar, '#annotate,#text-annotate', '#icon {width:18px;flex:none}');
    mount(bar, 'viewer-download-controls', menus);
    mount(view, 'viewer-pdf-sidenav', sidebar, root => {
      mount(root, 'viewer-thumbnail-bar', thumbnails, items => mount(items, 'viewer-thumbnail', thumbnail));
      mount(root, 'viewer-document-outline', menus);
    });
    mount(view, 'viewer-side-panel,viewer-text-side-panel', ink);
  }

  const panel = controls + `
    :host {position:absolute;top:var(--strip);bottom:0;left:0;right:0;pointer-events:none;z-index:3;
      font:var(--ui-font);color:var(--ink);user-select:none;--left:88px;--right:136px;
      --tile:192px;--gap:clamp(18px,3.1vw,48px)}
    :host([hidden]){display:none!important}
    * {box-sizing:border-box}
    #work,#annotations,#pages {position:absolute;inset:0}
    #history,.ribbon {position:absolute;left:0;right:0;top:0;height:var(--strip);
      display:flex;gap:4px;align-items:center}
    #history {padding:0 10px}
    #history button {pointer-events:auto}
    #save {margin-inline-start:auto;font-weight:500}
    #save:enabled,#save:enabled svg,#export:enabled,#export:enabled svg {color:var(--accent)}
    #save:enabled {background:var(--doc-selection)}
    #save:enabled:hover,#export:enabled:hover {background:color-mix(in srgb,var(--accent) 16%,var(--doc-surface))}
    .ribbon {pointer-events:auto;left:var(--left);right:var(--right);justify-content:safe center;
      overflow-x:auto;scrollbar-width:thin;scrollbar-color:var(--doc-line) transparent}
    .group,#actions {display:flex;align-items:center;gap:3px;flex:none}
    .rule {width:1px;height:17px;margin:0 6px;background:var(--edge);flex:none}
    #count {font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap;margin:0 5px}
    #pick {padding:0 3px;background:var(--doc-control);border-radius:7px}
    #select-all {color:var(--doc-icon)}
    #sidebar {position:absolute;top:var(--strip);bottom:0;inset-inline-start:0;pointer-events:auto;
      background:var(--paper);width:var(--rail);border-inline-end:1px solid var(--edge);
      display:flex;flex-direction:column;overflow:auto;scrollbar-width:thin}
    header {display:flex;align-items:center;gap:6px;padding:12px 10px 8px 17px;font-size:14px;font-weight:550}
    #total {color:var(--muted);font-weight:400;font-size:12px}
    #close {margin-inline-start:auto}
    #list {overflow:auto;min-height:65px;scrollbar-width:thin;padding:0 14px 14px}
    #list button,#note-form {border:1px solid var(--edge);border-radius:10px;padding:12px;background:var(--doc-surface);
      box-shadow:0 1px 3px #17244704}
    #list button {display:flex;flex-wrap:wrap;justify-content:flex-start;text-align:start;
      height:auto;width:100%;margin-bottom:9px;white-space:normal;gap:6px;font-size:13px}
    #list button:hover {border-color:var(--accent);box-shadow:0 2px 8px #343db00a}
    #list small {margin-inline-start:auto;font-size:11px;color:var(--muted)}
    #list span {width:100%;line-height:1.6;color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere}
    #list p,#sidebar>p {margin:0 0 10px;color:var(--muted);font-size:12px;line-height:1.7}
    #sidebar>p {padding:0 17px}
    #list p:only-child {text-align:center;color:var(--muted);margin:32px 0 0}
    #note-form {margin:0 12px 8px;padding:8px}
    textarea {font:inherit;display:block;box-sizing:border-box;width:100%;resize:vertical;min-height:70px;
      max-height:190px;border-radius:6px;padding:5px;border:0;background:var(--doc-surface);color:var(--ink)}
    #actions {justify-content:flex-end;margin-top:8px;font-size:12px}
    #add-note {background:var(--doc-primary);color:white}
    #add-note:hover {background:var(--doc-primary-hover)}
    #status {position:absolute;z-index:1}
    #cancel-export {display:inline-flex;pointer-events:auto;margin-left:12px;color:var(--accent);height:24px}
    #delete-confirm {pointer-events:auto;border:1px solid var(--edge);border-radius:12px;
      background:var(--doc-surface);color:var(--ink);text-align:end;padding:16px;max-width:min(90%,380px)}
    #delete-confirm::backdrop {background:#1d233139}
    #delete-question {text-align:start;margin:0 0 14px}
    #delete-confirmed {color:white;background:#bd352c;margin-left:12px}
    #object-preview {position:absolute;inset:var(--strip) 0 0;pointer-events:auto;
      overflow:auto;background:var(--paper);text-align:center}
    #object-preview p {margin:12px 14px;color:var(--muted)}
    #object-preview canvas {max-width:min(96%,850px);background:white;cursor:text;
      box-shadow:0 2px 10px #1724471a;margin-bottom:20px}
    #object-bar select,#object-bar input {min-width:0;width:36%;font:inherit;
      border:1px solid var(--doc-line);border-radius:6px;color:var(--ink);height:30px;
      padding:2px 6px;text-overflow:ellipsis;background:var(--doc-surface)}
    #apply-text {background:var(--doc-primary);color:white}
    #apply-text:hover:enabled {background:var(--doc-primary-hover)}
    #organizer {position:absolute;inset:var(--strip) 0 0;display:flex;flex-direction:column;
      background:var(--paper);pointer-events:auto}
    #organizer p {flex:none;margin:12px 12px 16px;color:var(--muted);font-size:12px;text-align:center}
    #grid {display:grid;min-height:0;flex:1;align-content:start;justify-content:center;
      grid-template-columns:repeat(auto-fill,minmax(min(100%,var(--tile)),var(--tile)));
      gap:34px var(--gap);padding:5px 22px 40px;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--doc-line) transparent}
    #grid button {position:relative; height:auto; min-width:0; width:100%; flex-direction:column;
      background:transparent; padding:0;gap:14px;cursor:pointer; font-variant-numeric:tabular-nums}
    #grid button>* {pointer-events:none}
    #grid button>div {--tall:1.29;position:relative;display:grid;place-items:center;width:100%;
      aspect-ratio:1/var(--tall);color:#bbc0ca}
    #grid canvas {display:block;width:min(100%,calc(100% * var(--ratio) * var(--tall)));height:auto;
      position:absolute;inset:-50%;margin:auto;background:white;border-radius:3px;
      box-shadow:0 3px 10px #1724471a,0 0 1px #17244730}
    #grid canvas.sideways {width:min(calc(100% * var(--tall)),calc(100% * var(--ratio)))}
    #grid button:hover canvas {box-shadow:0 3px 12px #17244729;outline:1px solid #adb4c2}
    #grid button[aria-pressed=true] canvas {outline:1.5px solid var(--accent)}
    #grid span {padding:2px 6px;line-height:17px;min-width:20px;border-radius:4px;color:var(--doc-text);font-weight:500}
    #grid button[aria-pressed=true] span {background:var(--doc-primary);color:white}
    #grid small {margin-left:6px;opacity:.8}
    #grid button[data-drop]::after {content:"";background:var(--accent);width:3px;
      position:absolute;inset-block:0;border-radius:4px}
    #grid button[data-drop=before]::after {left:-10px}
    #grid button[data-drop=after]::after {right:-10px}
    @media(max-width:1200px) {
      #reorder span,#page-actions #export span {display:none}
    }
    @media(max-width:960px) {
      #page-actions button>span {display:none}
      :host {--tile:162px;--gap:24px}
      #reorder span,#annotation-tools button span {display:none}
    }
    @media(max-width:780px) {
      :host {--right:47px;--left:77px}
      #history {padding:0 5px;gap:0}
      #save span,#export span,#count {display:none}
      #page-actions button {padding:0 5px;min-width:27px}
      #page-actions #select-all {font-size:12px}
      .ribbon {gap:0}
      .rule {margin:0 3px}
    }
    @media(max-width:740px) {
      #sidebar {box-shadow:2px 0 10px #17244712}
      :host {--tile:140px;--gap:20px}
      #grid {padding-inline:12px}
    }
    @media(max-width:515px) {
      :host {--tile:115px;--left:64px;--right:32px}
      #history {padding:0}
      .ribbon button {padding:0 5px;min-width:27px}
      #count,.rule {display:none}
      #page-actions #reorder {order:-1}
      #page-actions #pick {order:-2}
      .group {gap:0}
    }
    #page-actions #pick {gap:0;padding:0 2px;border-radius:8px}
    #page-actions #select-all {position:relative;width:26px;min-width:26px;padding:0;font-size:0;gap:0}
    #select-all::before {content:"";width:12px;height:12px;border:1.25px solid #858c9a;border-radius:3px}
    #select-all:is([aria-pressed=true],[aria-pressed=mixed])::before {
      background:var(--doc-primary);border-color:var(--doc-primary)}
    #select-all[aria-pressed=mixed]::after,#select-all[aria-pressed=true]::after {
      content:"";position:absolute;width:7px;border-bottom:1.5px solid white}
    #select-all[aria-pressed=true]::after {
      height:3px;border-left:1.5px solid white;transform:translateY(-1px) rotate(-45deg)}
    #page-actions #page-range-button {gap:7px;padding:0 8px 0 2px}
    #page-actions #page-range-button #count {display:inline;margin:0;font-size:12px}
    #page-range-button::after {content:"";width:5px;height:5px;margin:-2px 2px 0 0;
      border:solid currentColor;border-width:0 1.3px 1.3px 0;transform:rotate(45deg)}
    #page-range-button[aria-expanded=true]::after {transform:rotate(225deg);margin-top:3px}
    #page-range-button[aria-expanded=true] {background:var(--doc-selection);color:var(--accent)}
    #page-range-popover {position:fixed;inset:auto;pointer-events:auto;margin:0;
      color:var(--ink);background:var(--doc-surface);border:1px solid var(--edge);border-radius:12px;
      box-shadow:0 5px 20px #151e3921;padding:13px;width:min(310px,100vw - 16px);
      max-height:calc(100dvh - 16px);overflow:auto;font:var(--ui-font);color-scheme:inherit}
    #page-range-popover header {padding:0;justify-content:space-between;font-weight:600}
    #page-range-close {padding:0;min-width:24px;width:24px;height:24px}
    #page-range-close svg {width:15px;height:15px}
    #page-range-presets {display:flex;gap:3px;flex-wrap:wrap;margin:9px 0}
    #page-range-presets button {font-size:12px;background:var(--paper);padding:0 8px;min-width:0;height:28px}
    #page-range-presets button:enabled:hover {color:var(--accent);background:var(--doc-selection)}
    #page-range-input {font:inherit;font-variant-numeric:tabular-nums;display:block;width:100%;
      border:1px solid var(--doc-line);border-radius:6px;color:inherit;background:var(--doc-surface);padding:7px 9px}
    #page-range-input[aria-invalid=true] {border-color:var(--doc-error);outline-color:var(--doc-error)}
    #page-range-popover p {font-size:12px;line-height:1.5;margin:7px 0;color:var(--muted)}
    #page-range-feedback[data-error] {color:var(--doc-error)}
    #page-range-apply {display:flex;width:100%;color:white;background:var(--doc-primary);margin-top:10px}
    #page-range-apply:hover:enabled {background:var(--doc-primary-hover)}
    #grid button:focus-visible {outline:2px solid var(--accent);outline-offset:3px}
    @media(max-width:515px) {
      #page-actions #page-range-button {gap:4px;padding-right:5px}
      #page-actions #page-range-button #count {font-size:11px}
      #page-actions #select-all {min-width:22px;width:22px}
    }
  `;
  return {attach, panel(root) {
    style(root, documentControls);
    style(root, panel);
  }};
})();
