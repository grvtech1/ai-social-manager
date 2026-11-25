// R4-V2 P7-S2: what the save bar does. createSaveController() turns the edit store into Save, Discard and Ctrl+S; guardLeaving() asks before a
// click on another page, a change of address (through the router's leave guard) or closing the tab throws unsaved changes away. Every effect is passed in (api, say, paint, ...), so the rules run
// under node --test. Pure at import: no DOM, no network, no timer.
import { fmt, plural } from '../../ui/button.js';
import { STRINGS } from '../../strings/en.js';
import { buildPatch } from './settings-b.logic.js';
import { setLeaveGuard } from '../../core/leave-guard.js';
import { failText } from '../../core/request.js';

const B = STRINGS.settingsB.bar;
const F = STRINGS.settingsB.f;
const IN_APP = /^#\//;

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
      const text = failText(err, fmt(template, { why: whyOf(err) }).replace(/\s{2,}/g, ' '));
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
 * Holds a click on a link to another page, a change of address without a click (G and a letter, Ctrl+K "Go to", N, Back and Forward) and a closing
 * tab, while the store has changes. `ask()` resolves true when he chose to leave; the default answer of the question is to stay.
 *
 * The change of address without a click is held at the ROUTER, not here: this registers a leave guard (core/leave-guard.js) that the router asks before
 * it destroys or replaces the page, and the router also puts the old address back (history.go with the Navigation API, else replaceState) and goes to
 * the new one only on a yes. The click guard stays: a click is stopped before the browser moves at all, so no history entry is made. One question at a
 * time across both. Returns a function that removes the guard and both listeners.
 */
export function guardLeaving({ store, ask, go, doc, win, currentHash, leave = setLeaveGuard }) {
  let asking = false; // one question at a time
  // true when he chose to leave (the changes are dropped then, so nothing asks twice); false when he stays, or when a question is already open
  const confirmLeave = async () => {
    if (asking) return false;
    asking = true;
    try {
      if (!(await ask())) return false;
      store.discard(); // nothing left to lose, so the next change of address goes through unasked
      return true;
    } finally {
      asking = false;
    }
  };
  const onClick = (ev) => {
    if (store.count() === 0) return;
    const href = ev.target?.closest?.('a[href]')?.getAttribute('href');
    if (!href || !IN_APP.test(href) || href === currentHash()) return;
    ev.preventDefault();
    ev.stopPropagation();
    confirmLeave().then((yes) => { if (yes) go(href); });
  };
  const onUnload = (ev) => {
    if (store.count() === 0) return;
    ev.preventDefault();
    ev.returnValue = '';
  };
  const offGuard = leave(() => (store.count() === 0 ? true : confirmLeave()));
  doc.addEventListener('click', onClick, true);
  win.addEventListener('beforeunload', onUnload);
  return () => {
    offGuard();
    doc.removeEventListener('click', onClick, true);
    win.removeEventListener('beforeunload', onUnload);
  };
}
