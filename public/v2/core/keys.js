// R4-V2 P3-B3: the keyboard map (plan 2.6) as ONE table, and the global keys that use it. The keys sheet draws KEYS;
// createKeys() binds the rows that are global. Rows that belong to a list, the Inbox or a tab are described here and bound by
// the part that owns them. No shortcut fires while typing in a field, while a dialog, the v1 teleprompter or a data-keys="off" page is open, or on the editor and recording pages.
// No DOM is touched when this file loads, so it runs under node --test.

// bound: something in this release answers to the key. The sheet lists bound rows only; the rest stay here until their owner lands.
const row = (id, scope, keys, seq = false, bound = true) => Object.freeze({ id, scope, keys: Object.freeze(keys.map((k) => Object.freeze(k))), seq, bound });

/** keys: alternatives; each alternative is the keys pressed together (or one after the other when seq). */
export const KEYS = Object.freeze([
  row('search', 'global', [['Ctrl', 'K'], ['/']]),
  row('goToday', 'global', [['G', 'T']], true),
  row('goVideos', 'global', [['G', 'V']], true),
  row('goIdeas', 'global', [['G', 'D']], true),
  row('goInbox', 'global', [['G', 'I']], true),
  row('goStats', 'global', [['G', 'S']], true),
  row('goCalendar', 'global', [['G', 'C']], true),
  row('goAutomations', 'global', [['G', 'A']], true),
  row('newVideo', 'global', [['N']]),
  row('keys', 'global', [['?']]),
  // Wave 2: the pages that own these keys are in. J / K: Videos, Inbox, Ideas queue, Image posts. Enter, L, X, E, U: Inbox and the Ideas queue.
  row('next', 'lists', [['J']]),
  row('previous', 'lists', [['K']]),
  row('keep', 'triage', [['Enter']]),
  row('later', 'triage', [['L']]),
  row('drop', 'triage', [['X']]),
  row('edit', 'triage', [['E']]),
  row('undo', 'triage', [['U']]),
  row('tabs', 'tabs', [['←'], ['→'], ['Home'], ['End']]),
  row('close', 'dialog', [['Esc']]),
]);

/** The rows the keys sheet shows. */
export const BOUND_KEYS = Object.freeze(KEYS.filter((r) => r.bound));

// G then a letter: the letter -> the nav key (its page is '#/<nav key>').
const GO = Object.freeze({ t: 'today', v: 'videos', d: 'ideas', i: 'inbox', s: 'stats', c: 'calendar', a: 'automations' });
const SEQUENCE_MS = 1500;
const NO_KEYS_ROUTES = new Set(['edit', 'record']); // the editor and recording mode own the keyboard

export const SINGLE_KEYS_STORAGE = 'pp-single-keys';
const safeStorage = () => { try { return globalThis.localStorage; } catch { return null; } }; // reading it can throw when storage is blocked

/**
 * WCAG 2.1.4: the single-key shortcuts (N, /, ?, G then a letter, the list keys) can be turned off, per browser. On is the default and
 * stores nothing; off is stored as '0'. Blocked storage works for this page only. <html data-single-keys="on|off"> tells other key handlers.
 */
export function createSingleKeys({ storage = safeStorage(), root = globalThis.document?.documentElement } = {}) {
  const read = () => { try { return storage?.getItem(SINGLE_KEYS_STORAGE) !== '0'; } catch { return true; } };
  let on = read();
  const show = () => { if (root) root.dataset.singleKeys = on ? 'on' : 'off'; };
  show();
  return {
    isOn: () => on,
    set: (next) => {
      on = Boolean(next);
      try { if (on) storage?.removeItem(SINGLE_KEYS_STORAGE); else storage?.setItem(SINGLE_KEYS_STORAGE, '0'); } catch { /* blocked: lasts until the page closes */ }
      show();
    },
  };
}

const TYPING = '[contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"]';
/** True when the key would be typed: any input, textarea or select, an editable region, or a text-like role. */
export function isTyping(target) {
  if (!target) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return true;
  return Boolean(target.closest?.(TYPING));
}

// Anything that owns the keyboard: a dialog, v1's teleprompter (.prompter), or a page that marks itself data-keys="off".
const overlayOpen = (doc) => Boolean(doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"], .prompter, [data-keys="off"]'));

/**
 * @param {object} deps
 * @param {Document} deps.doc
 * @param {{isOn: () => boolean}} [deps.singleKeys]  when it says off, only Ctrl+K works (Esc is the browser's)
 * @param {{search: Function, keys: Function, newVideo: Function, go: (hash: string) => void}} deps.actions
 * @returns {{destroy: () => void}}
 */
export function createKeys({ doc = document, actions, singleKeys = null, now = () => Date.now() }) {
  let armedAt = 0; // when "g" was pressed; 0 = not waiting for a second key
  const run = (e, fn) => { e.preventDefault(); fn(); };

  const onKey = (e) => {
    if (e.defaultPrevented || e.isComposing || e.altKey) return;
    if (isTyping(e.target) || overlayOpen(doc) || NO_KEYS_ROUTES.has(doc.documentElement.dataset.route)) { armedAt = 0; return; }
    const key = String(e.key);
    const lower = key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (lower === 'k' && !e.shiftKey) run(e, actions.search);
      armedAt = 0;
      return;
    }
    if (singleKeys && !singleKeys.isOn()) { armedAt = 0; return; }
    const waiting = armedAt > 0 && now() - armedAt <= SEQUENCE_MS;
    armedAt = 0;
    if (waiting && GO[lower]) return run(e, () => actions.go(`#/${GO[lower]}`));
    if (lower === 'g') armedAt = now();
    else if (key === '/') run(e, actions.search);
    else if (key === '?') run(e, actions.keys);
    else if (lower === 'n') run(e, actions.newVideo);
  };

  doc.addEventListener('keydown', onKey);
  return { destroy: () => doc.removeEventListener('keydown', onKey) };
}
