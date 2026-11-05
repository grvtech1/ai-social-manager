// R4-V2 P3-B3: the keyboard map (plan 2.6) as ONE table, and the global keys that use it. The keys sheet draws KEYS;
// createKeys() binds the rows that are global. Rows that belong to a list, the Inbox or a tab are described here and bound by
// the part that owns them. No shortcut fires while typing in a field, while a dialog is open, or on the editor and recording pages.
// No DOM is touched when this file loads, so it runs under node --test.

const row = (id, scope, keys, seq = false) => Object.freeze({ id, scope, keys: Object.freeze(keys.map((k) => Object.freeze(k))), seq });

/** keys: alternatives; each alternative is the keys pressed together (or one after the other when seq). */
export const KEYS = Object.freeze([
  row('search', 'global', [['Ctrl', 'K'], ['/']]),
  row('goToday', 'global', [['G', 'T']], true),
  row('goVideos', 'global', [['G', 'V']], true),
  row('goIdeas', 'global', [['G', 'D']], true),
  row('goInbox', 'global', [['G', 'I']], true),
  row('goStats', 'global', [['G', 'S']], true),
  row('newVideo', 'global', [['N']]),
  row('keys', 'global', [['?']]),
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

// G then a letter: the letter -> the nav key (its page is '#/<nav key>').
const GO = Object.freeze({ t: 'today', v: 'videos', d: 'ideas', i: 'inbox', s: 'stats' });
const SEQUENCE_MS = 1500;
const NO_KEYS_ROUTES = new Set(['edit', 'record']); // the editor and recording mode own the keyboard

/** The shortcut of a nav item for aria-keyshortcuts ("G T"), or null. */
export function navShortcut(navKey) {
  const letter = Object.keys(GO).find((l) => GO[l] === navKey);
  return letter ? `G ${letter.toUpperCase()}` : null;
}

const TYPING = '[contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"]';
/** True when the key would be typed: any input, textarea or select, an editable region, or a text-like role. */
export function isTyping(target) {
  if (!target) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return true;
  return Boolean(target.closest?.(TYPING));
}

const dialogOpen = (doc) => Boolean(doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));

/**
 * @param {object} deps
 * @param {Document} deps.doc
 * @param {{search: Function, keys: Function, newVideo: Function, go: (hash: string) => void}} deps.actions
 * @returns {{destroy: () => void}}
 */
export function createKeys({ doc = document, actions, now = () => Date.now() }) {
  let armedAt = 0; // when "g" was pressed; 0 = not waiting for a second key
  const run = (e, fn) => { e.preventDefault(); fn(); };

  const onKey = (e) => {
    if (e.defaultPrevented || e.isComposing || e.altKey) return;
    if (isTyping(e.target) || dialogOpen(doc) || NO_KEYS_ROUTES.has(doc.documentElement.dataset.route)) { armedAt = 0; return; }
    const key = String(e.key);
    const lower = key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (lower === 'k' && !e.shiftKey) run(e, actions.search);
      armedAt = 0;
      return;
    }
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
