(async () => {
  const phase = 'PROBE_STAGE';
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const root = () => window.viewer?.shadowRoot;
  const $ = sel => root()?.querySelector('#arupa-pdf-tools')?.shadowRoot.querySelector(sel) ||
      root()?.querySelector('viewer-toolbar')?.shadowRoot.querySelector(sel) || root()?.querySelector(sel);
  const box = () => $('ink-text-annotations')?.shadowRoot.querySelector('ink-text-box')?.shadowRoot.querySelector('textarea');
  const feedback = () => $('#arupa-feedback')?.textContent;
  const wait = async (fn, what) => {
    for (let i = 0; i < 180; ++i) {
      if (fn()) return;
      await sleep(50);
    }
    throw Error(phase + ' timeout ' + what + ' ' + feedback());
  };
  const click = async sel => {
    await wait(() => $(sel) && !$(sel).disabled && $(sel).getBoundingClientRect().width, sel);
    $(sel).click();
    await sleep(150);
  };
  const insert = async text => {
    await wait(() => box()?.getBoundingClientRect().width, 'text box');
    box().focus();
    if (!document.execCommand('insertText', false, text)) throw Error('failed to enter ' + text);
    // The first edit can keep beforeunload armed while the second is still NEW.
    const edited = 2;  // TextBoxState.EDITED
    await wait(() => box()?.value === text && viewer.textboxState_ === edited, text);
  };
  switch (phase) {
    case 'highlight':
      await wait(() => window.viewer?.getLoadSucceededForTesting?.(), 'viewer');
      await click('#arupa-tools-button');
      await click('#shape-area');
      await wait(() => $('#markup-plane')?.isConnected, 'markup');
      break;
    case 'native-text':
    case 'text':
      await wait(() => window.viewer?.getLoadSucceededForTesting?.(), 'viewer');
      if (phase === 'text') await wait(() => $('#arupa-pdf-marks')?.childElementCount, 'highlight');
      await click('#arupa-edit-button');
      await click('#text-annotate');
      await wait(() => $('#text-annotate').getAttribute('aria-pressed') === 'true', 'text mode');
      break;
    case 'first':
      await insert('InkFirst');
      break;
    case 'native-start':
    case 'native-fail': {
      await wait(() => viewer.hasCommittedInk2Edits_, 'committed text');
      const attempt = window.nativeSaveTest = {fail: phase === 'native-fail'};
      viewer.addEventListener('save-completed-for-testing', () => attempt.done = true, {once:true});
      if (attempt.fail) {
        // Use a real picker and writer, but never publish the failed bytes.
        const proto = FileSystemWritableFileStream.prototype;
        const write = proto.write;
        proto.write = async function() {
          proto.write = write;
          attempt.attempted = true;
          await this.abort();
          throw new DOMException('Simulated write failure', 'NotWritableError');
        };
      }
      break;
    }
    case 'native-dirty':
    case 'native-clean': {
      const attempt = window.nativeSaveTest;
      await wait(() => attempt.done, 'native save completion');
      if (attempt.fail && !attempt.attempted) throw Error('write failure not exercised');
      const dirty = phase === 'native-dirty';
      if (viewer.showBeforeUnloadDialog_ !== dirty || viewer.hasUnsavedEdits_ !== dirty)
        throw Error(phase + ' incorrect dirty or beforeunload state');
      return {phase, failed:attempt.fail, dirty};
    }
    case 'extended-delay': {
      await wait(() => viewer.hasUnsavedEdits_, 'first text committed');
      // Delay only the first real close. Both saves still write to disk.
      const proto = FileSystemWritableFileStream.prototype;
      const close = proto.close;
      proto.close = async function(...args) {
        proto.close = close;
        await new Promise(resolve => window.resumeFirstCopy = resolve);
        return close.apply(this, args);
      };
      await click('#arupa-save');
      await wait(() => window.resumeFirstCopy, 'writer.close');
      break;
    }
    case 'type-and-release':
      await insert('InkLater');
      window.resumeFirstCopy();
      delete window.resumeFirstCopy;
      await wait(() => feedback()?.startsWith('已保存副本'), 'first copy saved');
      if (!box()?.matches(':focus') || box().value !== 'InkLater') throw Error('second field lost focus');
      return {phase, notice: feedback(), dirty: viewer.showBeforeUnloadDialog_ && !$('#arupa-unsaved').hidden,
        warning: !$('#arupa-feedback').hidden && feedback().includes('后续修改尚未保存')};
    case 'extended-resave':
      await click('#arupa-save');
      await wait(() => feedback() === '已保存副本' && $('#arupa-unsaved').hidden &&
          !viewer.showBeforeUnloadDialog_, 'second copy saved');
      break;
    default:
      throw Error('unknown phase ' + phase);
  }
  return {phase, notice: feedback()};
})()
