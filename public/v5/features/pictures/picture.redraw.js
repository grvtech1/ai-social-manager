// UI3 step 9 (S4): drawing the post page again without ever replacing the box he is typing in (browser only). While a text box has the focus the new markup is
// MORPHED into the page: the focused box (and everything that holds it) stays the very same element, so a Hindi word being composed, the phone keyboard, the
// caret and the browser's own Ctrl+Z are not cut; everything around it is changed to what the new markup says. With no text box in use the page is written
// whole, as before (core/redraw.js does the same for the other pages).
import { focusKeyOf } from '../../core/redraw.js';

const keyOf = (n) => (n.nodeType === 1 && n.id ? n.id : null);
const sameKind = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName;

function patchAttributes(from, to) {
  for (const { name, value } of [...to.attributes]) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  // a modal question is open because the page opened it, not because the markup says so: its `open` stays
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name) && !(name === 'open' && from.nodeName === 'DIALOG')) from.removeAttribute(name);
}

/** Where the caret goes when the text of the box changes from `before` to `after` (the same words keep it; inside a replaced part it goes to where that part starts). */
export function caretAfter(before, after, caret) {
  const at = Math.max(0, Math.min(caret, before.length));
  const room = Math.min(before.length, after.length);
  let head = 0;
  while (head < room && before[head] === after[head]) head += 1;
  if (at <= head) return Math.min(at, after.length);
  let tail = 0;
  while (tail < room - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return at >= before.length - tail ? after.length - (before.length - at) : head;
}

// The text the box in use shows is its owner's: it is changed only when the new markup says other words (the other tab's change, with nothing of his
// own unsaved) and no composition is open; the caret stays with the words.
function settleBox(box, next, composing) {
  if (composing.now || box.value === next || box.value.replace(/^\n/, '') === next) return; // (the page parser drops a first line break of a text box)
  const at = box.selectionStart; // null: this kind of box (a number, a date) has no caret, and placing one would throw
  const end = box.selectionEnd ?? at;
  const old = box.value;
  box.value = next;
  if (typeof at === 'number') box.setSelectionRange(caretAfter(old, next, at), caretAfter(old, next, end));
}

/** A box he types in takes the new words. A tick or a radio button has none, and no caret: only whether it is on. `inUse` = it has the focus. */
export function patchBox(from, to, inUse, composing) {
  if (from.type === 'checkbox' || from.type === 'radio') { from.checked = to.hasAttribute('checked'); return; }
  const next = from.nodeName === 'TEXTAREA' ? to.textContent : to.getAttribute('value') ?? '';
  if (inUse) settleBox(from, next, composing);
  else if (from.value !== next) from.value = next;
}

/** Makes `from` (a live element) look like `to` (the same element in the new markup). The box in use keeps its text, caret and composition. */
function patchElement(from, to, doc, composing) {
  patchAttributes(from, to);
  const tag = from.nodeName;
  if (tag === 'TEXTAREA' || tag === 'INPUT') { patchBox(from, to, from === doc.activeElement, composing); return; }
  patchChildren(from, to, doc, composing);
}

function patchChildren(from, to, doc, composing) {
  const olds = [...from.childNodes];
  const news = [...to.childNodes];
  const used = new Set();
  const matches = news.map((n) => {
    const key = keyOf(n);
    const found = olds.find((o) => !used.has(o) && sameKind(o, n) && (key ? keyOf(o) === key : !keyOf(o)));
    if (found) used.add(found);
    return found ?? null;
  });
  for (const o of olds) if (!used.has(o)) o.remove();
  let ref = from.firstChild;
  news.forEach((n, i) => {
    const match = matches[i];
    if (!match) { from.insertBefore(doc.importNode(n, true), ref); return; }
    if (match !== ref) from.insertBefore(match, ref); else ref = ref.nextSibling;
    if (match.nodeType === 1) patchElement(match, n, doc, composing);
    else if (match.data !== n.data) match.data = n.data;
  });
}

/** Writes `markup` into `slot` by patching what differs (the element of the box in use is never replaced). */
export function morphInto(slot, markup, doc = document, composing = { now: false }) {
  const template = doc.createElement('template');
  template.innerHTML = markup;
  patchChildren(slot, template.content, doc, composing);
}

/** The text box he is typing in, when there is one in `slot`. */
export const typingBox = (slot, doc = document) => {
  const a = doc.activeElement;
  return a && slot.contains(a) && a.dataset?.field ? a : null;
};

/** Returns draw(markup, patch) -> boolean: false when nothing changed since the last draw. The button that had the focus gets it back after a whole write.
 * patch = the page is changed around what stays (his prints on the desk keep their pictures and move), as while he types. */
export function createPictureRedraw(slot, doc = document) {
  let last = null;
  const composing = { now: false }; // a Hindi or other word still being composed is never touched
  slot.addEventListener('compositionstart', () => { composing.now = true; });
  slot.addEventListener('compositionend', () => { composing.now = false; });
  return (markup, patch = false) => {
    if (markup === last) return false;
    last = markup;
    if (patch || typingBox(slot, doc)) { morphInto(slot, markup, doc, composing); return true; }
    const active = doc.activeElement;
    const key = active && slot.contains(active) ? focusKeyOf(active) : null;
    slot.innerHTML = markup;
    if (key) [...slot.querySelectorAll('[data-more],[data-retry],[data-focus]')].find((el) => focusKeyOf(el) === key)?.focus();
    return true;
  };
}
