// JS contract v1 is scoped to the current, full-page native PDF viewer.
// Keep Chromium implementation details, requests and binary replies here.
// Tool modules own their UI and never send requests to the embedding page.
function pdfViewerAdapterV1(pageRestored) {
  if (typeof arupaPdfToolsVersion === 'undefined' || arupaPdfToolsVersion !== 1 ||
      !arupaPdfStrings.pdfInk2Enabled || arupaPdfStream.embedded !== false) return null;
  const strings = arupaPdfStrings;
  const stream = arupaPdfStream;
  const pending = new Map();
  const error = key => new Error(key);
  let sequence = 0, viewer, plugin;

  function receive(event) {
    const reply = event.data;
    if (reply?.type === 'goToPage') pageRestored();
    if (reply?.type !== 'arupaPdfToolsReply') return;
    // Chromium's PluginController must still receive its own messages.
    event.stopImmediatePropagation();
    const entry = pending.get(reply.requestId);
    if (!entry) return;
    pending.delete(reply.requestId);
    clearTimeout(entry.timer);
    if (reply.ok) entry.resolve(reply);
    else entry.reject(error(reply.error || 'failed'));
  }

  // Some builds bind the embed to a MessagePort instead of DOM message events.
  // Match the viewer's connect token. Never accept operation replies on window.
  window.addEventListener('message', event => {
    if (event.data?.type === 'connect' && stream.streamUrl &&
        event.data.token === stream.streamUrl) {
      event.ports[0]?.addEventListener('message', receive, true);
    }
  }, true);

  function request(action, args = {}, signal) {
    const requestId = 'arupa-' + (++sequence);
    signal?.throwIfAborted();
    const cancel = () => {
      const entry = pending.get(requestId);
      if (!entry) return;
      pending.delete(requestId);
      clearTimeout(entry.timer);
      entry.reject(signal.reason);
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(error('timeout'));
      }, action === 'state' ? 8000 : 60000);
      pending.set(requestId, {resolve, reject, timer});
      signal?.addEventListener('abort', cancel, {once:true});
      try {
        plugin.postMessage({type: 'arupaPdfTools', requestId, action, ...args});
      } catch {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(error('unavailable'));
      }
    }).finally(() => signal?.removeEventListener('abort', cancel));
  }

  function bytes(reply, mime) {
    if (!(reply.data instanceof ArrayBuffer) || reply.mime !== mime) throw error('failed');
    const data = new Uint8Array(reply.data);
    const signature = mime === 'image/png' ? [137,80,78,71,13,10,26,10] : [37,80,68,70,45];
    if (!signature.every((byte, i) => data[i] === byte)) throw error('failed');
    return data;
  }

  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    for (const {reject, timer} of pending.values()) {
      clearTimeout(timer);
      reject(error('unavailable'));
    }
    pending.clear();
  });

  // The viewer and Lit toolbar may become ready on different animation frames.
  function bind() {
    viewer = window.viewer;
    const root = viewer?.shadowRoot;
    plugin = root?.querySelector('#plugin') || viewer?.plugin_;
    const toolbar = root?.querySelector('viewer-toolbar');
    const bar = toolbar?.shadowRoot;
    const scroller = root?.querySelector('#scroller');
    if (!bar?.querySelector('#toolbar > #end') || !bar.getElementById('center') ||
        !plugin || !scroller || !root.querySelector('#container') || !viewer.viewport) return null;
    plugin.addEventListener('message', receive, true);
    viewer.currentController?.port_?.addEventListener('message', receive, true);
    return {viewer, root, toolbar, scroller};
  }

  // Ask for the current viewport on each access. Fullscreen and layout changes
  // can replace its state. Document tools must agree on page and zoom.
  const viewport = {
    get fittingType() { return viewer.viewport.fittingType; },
    get position() { return viewer.viewport.position; },
    get size() { return viewer.viewport.size; },
    get fitToPage() { return viewer.viewport.fitToPage?.bind(viewer.viewport); },
    fitToHeight: () => viewer.viewport.fitToHeight(),
    getMostVisiblePage: () => viewer.viewport.getMostVisiblePage(),
    getPageAtPoint: point => viewer.viewport.getPageAtPoint?.(point),
    getPageScreenRect: page => viewer.viewport.getPageScreenRect(page),
    getClockwiseRotations: () => viewer.viewport.getClockwiseRotations?.() ?? 0,
    getZoom: () => viewer.viewport.getZoom?.() ?? 1,
    goToPage: page => viewer.viewport.goToPage(page),
    scrollBy: delta => viewer.viewport.scrollBy(delta),
    setFittingType: (type, options) => viewer.viewport.setFittingType(type, options),
    setPosition: position => viewer.viewport.setPosition(position),
    setZoom: zoom => viewer.viewport.setZoom(zoom),
    twoUpViewEnabled: () => viewer.viewport.twoUpViewEnabled?.() === true,
  };

  return {
    strings, stream, bind, viewport, request, bytes,
    setBackgroundColor(argb) {
      if (plugin.isConnected) viewer.currentController?.setBackgroundColor?.(argb);
    },
    get connected() { return plugin.isConnected; },
    get progress() { return viewer.loadProgress_; },
    get loadState() {
      // Chromium's loaded promise is null on first load. Its progress counter
      // also stays at zero for #toolbar=0, even after PDFium is ready.
      if (viewer.loadState_) return viewer.loadState_;
      if (viewer.showErrorDialog || viewer.loadProgress_ < 0) return 'failed';
      return viewer.toolbarEnabled_ !== false && viewer.loadProgress_ < 100 ? 'loading' : 'success';
    },
    get fileName() { return viewer.fileName_; },
    thumbnail: page => viewer.currentController.requestThumbnail(page),
    get nativeDirty() { return !!viewer?.showBeforeUnloadDialog_; },
    beginCopy: () => viewer.beginArupaCopy?.(),
    commitText: () => viewer.maybeCommitActiveTextbox_?.(),
    print: () => viewer.onPrint_(),
    save: () => viewer.onSave_(stream.streamUrl),
    setCommandHandler(handler) { window.__arupaPdfCommand = handler; },
  };
}
