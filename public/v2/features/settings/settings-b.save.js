// R4-V2 P7-S2: what the save bar does. createSaveController() turns the edit store into Save, Discard and Ctrl+S; guardLeaving() asks before a
// click on another page (or closing the tab) throws unsaved changes away. Every effect is passed in (api, say, paint, ...), so the rules run
// under node --test. Pure at import: no DOM, no network, no timer.
import { fmt, plural } from '../../ui/button.js';
import { STRINGS } from '../../strings/en.js';
import { buildPatch } from './settings-b.logic.js';

const B = STRINGS.settingsB.bar;
const F = STRINGS.settingsB.f;
const IN_APP = /^#\//;

const hashOf = (url) => { const text = String(url ?? ''); const at = text.indexOf('#'); return at < 0 ? '' : text.slice(at); };
const labelOf = (path) => F[path]?.label ?? path;
const isSaveKey = (ev) => (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && String(ev.key).toLowerCase() === 's';
const whyOf = (err) => {
  const text = String(err?.message ?? '').trim();
  return text && !/[.!?]$/.test(text) ? `${text}.` : text;
};

/**
 * deps: store, api(method, path, body), say(kind, text), paint(count), onSaved(n), onDiscarded(), showStatus(text, tone), focusPath(path), laptop.
 * save() resolves to 'saved' | 'invalid' | 'failed' | 'nothing' | 'busy' | 'readonly'.
 */
export function createSaveController({ store, api, say, paint, onSaved = () => {}, onDiscarded = () => {}, showStatus = () => {}, focusPath = () => {}, laptop = true }) {
  let saving = false;
  paint(store.count());
  store.subscribe((count, previous) => {
    paint(count);
    if (previous === 0 && count > 0) say('polite', plural(count, B.unsaved));
  });

  async function save() {
    if (!laptop) { say('polite', B.readonly); return 'readonly'; }
    if (saving) return 'busy';
    const count = store.count();
    if (count === 0) { say('polite', B.nothing); return 'nothing'; }
    const bad = store.errors();
    if (bad.length) {
      const text = plural(bad.length, B.fixFirst, { list: bad.map((b) => labelOf(b.path)).join(', ') });
      showStatus(text, 'error');
      say('assertive', text);
      focusPath(bad[0].path);
      return 'invalid';
    }
    saving = true;
    say('polite', B.saving);
    const { settings, memory } = buildPatch(store);
    let savedSettings = null;
    let step = 'settings'; // which request is running, so a failure names the right part
    try {
      if (settings) savedSettings = await api('PUT', '/api/settings', settings);
      step = 'memory';
      const savedMemory = memory ? await api('PUT', '/api/brand-memory', memory) : null;
      store.rebase({ settings: savedSettings ?? store.settings(), memory: savedMemory ?? store.memory() });
      const text = plural(count, B.saved);
      showStatus(text, 'ok');
      say('polite', text);
      onSaved(count);
      return 'saved';
    } catch (err) {
      if (savedSettings) store.rebase({ settings: savedSettings, memory: store.memory() }); // what did go through is saved: only the rest is still a change
      const template = step === 'settings' ? B.saveFailed : savedSettings ? B.savedPartly : B.memoryFailed;
      const text = fmt(template, { why: whyOf(err) }).replace(/\s{2,}/g, ' ');
      showStatus(text, 'error');
      say('assertive', text);
      if (savedSettings) onSaved(count - store.count()); // the settings did change: the shell must hear it
      return 'failed';
    } finally {
      saving = false;
    }
  }

  function discard() {
    store.discard();
    say('polite', B.discarded);
    onDiscarded();
  }

  /** Ctrl+S or Cmd+S: kept from the browser's own "save page" and turned into a save. Returns whether the key was ours. */
  function onKeydown(ev) {
    if (!isSaveKey(ev)) return false;
    ev.preventDefault();
    save();
    return true;
  }

  return Object.freeze({ save, discard, onKeydown });
}

/**
 * Holds a click on a link to another page, and a closing tab, while the store has changes. `ask()` resolves true when he chose to leave;
 * the default answer of the question is to stay. Returns a function that removes both listeners.
 */
export function guardLeaving({
  store, ask, go, doc, win, currentHash,
  restore = (hash) => win.history?.replaceState?.(null, '', hash || '#'),
  index = () => win.navigation?.currentEntry?.index ?? null, // the Navigation API (Chrome, Edge); null where it does not exist
  traverse = (delta) => win.history?.go?.(delta),
}) {
  let asking = false; // one question at a time
  const question = (target) => {
    if (asking) return;
    asking = true;
    ask().then((leave) => {
      if (!leave) return;
      store.discard(); // nothing left to lose, so the guard lets the next change of address through
      go(target);
    }).finally(() => { asking = false; });
  };
  const onClick = (ev) => {
    if (store.count() === 0) return;
    const href = ev.target?.closest?.('a[href]')?.getAttribute('href');
    if (!href || !IN_APP.test(href) || href === currentHash()) return;
    ev.preventDefault();
    ev.stopPropagation();
    question(href);
  };
  // A change of address without a click (G and a letter, Ctrl+K "Go to", N, the browser's Back and Forward). The router listens for the same event
  // and would close this page at once, so this listener runs first (capture: a capturing listener on the window goes before the router's), stops the
  // event, and undoes the move. With the Navigation API the entry index tells how far it moved, so history.go(-delta) walks back and every history
  // entry stays (a new page stays as a forward entry; Back and Forward are walked the other way). Without it the old address is put back with
  // replaceState (the entry that was moved to is overwritten). The page, and what he typed, stay.
  const heldIndex = index();
  let undoing = null; // the address our own history.go() is about to bring back; that one event is swallowed too
  const onHash = (ev) => {
    if (store.count() === 0) return;
    ev.stopImmediatePropagation?.();
    const back = hashOf(ev.oldURL);
    if (undoing !== null) {
      const expected = undoing;
      undoing = null;
      if (hashOf(ev.newURL) === expected) return; // the walk back we asked for
    }
    const now = index();
    if (now !== null && heldIndex !== null && now !== heldIndex) { undoing = back; traverse(heldIndex - now); } else restore(back);
    question(hashOf(ev.newURL) || currentHash());
  };
  const onUnload = (ev) => {
    if (store.count() === 0) return;
    ev.preventDefault();
    ev.returnValue = '';
  };
  doc.addEventListener('click', onClick, true);
  win.addEventListener('beforeunload', onUnload);
  win.addEventListener('hashchange', onHash, true);
  return () => {
    doc.removeEventListener('click', onClick, true);
    win.removeEventListener('beforeunload', onUnload);
    win.removeEventListener('hashchange', onHash, true);
  };
}
