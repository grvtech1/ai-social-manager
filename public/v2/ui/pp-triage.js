// R4-V2 P6-B2: pp-triage, the queue that Inbox and Ideas share: one item in focus, a short queue beside it, one key per decision
// (plan 2.6: Enter keeps or sends, L later, X drops, E edits, U undoes, J / K move), the 80 px swipe, and "N done, N left".
// This part is the MODEL: pure functions on an immutable queue { items, cat, cur, done }; no DOM, no timer, no network. An item is any
// object with a unique `id` and a `cat` (the group the filter uses). The page decides what keep / drop mean (send a reply, start a video)
// and draws the item; this file knows only the queue. Every function returns a new queue (or the same one when nothing changed).
// Below the model: the markup of the frame and the row (triageFrame, queueRow) and the wiring of keys, clicks and swipes (bindTriage).
import { html } from '../core/dom.js';
import { isTyping } from '../core/keys.js';
import { attr, safeLang } from './button.js';
import { progressBar } from './progress.js';

export const QUEUE_ROWS = 9; // plan 3.4: 9 rows shown, then "And N more"
export const SWIPE_MIN_PX = 80; // plan 2.6: swipe right = keep, left = drop
export const SWIPE_DRIFT_PX = 60; // more sideways than this and it was a scroll, not a swipe

const freezeItem = (x) => (Object.isFrozen(x) ? x : Object.freeze({ ...x }));
const build = (items, cat, cur, done) => Object.freeze({ items: Object.freeze(items), cat, cur, done });
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** A queue of open items. `cat` is the group being shown ('all' shows every item); `cur` the id in focus (null = the first one). */
export const makeQueue = (items = [], { cat = 'all', cur = null } = {}) => build(items.map(freezeItem), cat, cur, 0);

/** The items the filter lets through, in queue order. */
export const visible = (q) => (q.cat === 'all' ? q.items : q.items.filter((x) => x.cat === q.cat));

/** The item in focus: `cur` when it is shown, else the first shown one, else null (an empty queue). */
export function current(q) {
  const list = visible(q);
  return list.find((x) => x.id === q.cur) ?? list[0] ?? null;
}

/** Focus the item `id`; an id that is not shown changes nothing. */
export const select = (q, id) => (visible(q).some((x) => x.id === id) ? build(q.items, q.cat, id, q.done) : q);

/** J (+1) and K (-1): move inside the shown items and stop at both ends. */
export function step(q, dir) {
  const list = visible(q);
  if (!list.length) return q;
  const at = list.findIndex((x) => x.id === current(q)?.id);
  return select(q, list[clamp(at + dir, 0, list.length - 1)].id);
}

/** Show one group. The focus goes back to the first item of it. */
export const setCat = (q, cat) => build(q.items, cat, null, q.done);

// the item that comes after `id` in the shown list, else the one before it
const neighbour = (list, id) => {
  const at = list.findIndex((x) => x.id === id);
  return at < 0 ? null : (list[at + 1] ?? list[at - 1] ?? null);
};

/**
 * Takes an item out of the queue (sent, dropped): done counts up, the focus moves to the next one in line.
 * Returns { queue, record } (keep the record to put the item back with untake), or null for an id that is not in the queue.
 */
export function take(q, id) {
  const index = q.items.findIndex((x) => x.id === id);
  if (index < 0) return null;
  const item = q.items[index];
  const focus = current(q)?.id === id ? (neighbour(visible(q), id)?.id ?? null) : q.cur;
  const queue = build(q.items.filter((x) => x.id !== id), q.cat, focus, q.done + 1);
  return { queue, record: Object.freeze({ item, index }) };
}

/** Undo of take: the item is back at its place (or at the end when the queue got shorter), done counts down, it is in focus again. */
export function untake(q, record) {
  if (q.items.some((x) => x.id === record.item.id)) return q;
  const at = Math.min(record.index, q.items.length);
  return build([...q.items.slice(0, at), record.item, ...q.items.slice(at)], q.cat, record.item.id, Math.max(0, q.done - 1));
}

/** Later (L): the item goes to the back of the queue; nothing is done yet. */
export function defer(q, id) {
  const item = q.items.find((x) => x.id === id);
  if (!item) return q;
  const focus = current(q)?.id === id ? (neighbour(visible(q), id)?.id ?? id) : q.cur;
  return build([...q.items.filter((x) => x.id !== id), item], q.cat, focus, q.done);
}

/** One item with changed fields (a draft that arrived, a new status). */
export function patchItem(q, id, fields) {
  const at = q.items.findIndex((x) => x.id === id);
  if (at < 0) return q;
  return build(q.items.map((x, i) => (i === at ? Object.freeze({ ...x, ...fields }) : x)), q.cat, q.cur, q.done);
}

/** Comments that arrived while the page was open go on top; known ids and `skip` (just sent or dropped) do not. The focus stays. */
export function mergeIn(q, incoming, skip = []) {
  const known = new Set([...q.items.map((x) => x.id), ...skip]);
  const fresh = incoming.filter((x) => !known.has(x.id)).map(freezeItem);
  if (!fresh.length) return q;
  return build([...fresh, ...q.items], q.cat, current(q)?.id ?? null, q.done);
}

/** { all, byCat: { <cat>: n } }: the numbers on the filter, the day line and the badge come from here only. */
export const counts = (q) => ({ all: q.items.length, byCat: q.items.reduce((m, x) => ({ ...m, [x.cat]: (m[x.cat] ?? 0) + 1 }), {}) });

/** The rows to draw: a window of `size` shown items that contains the focus, and how many are not drawn ("And N more"). */
export function queueWindow(list, curId, size = QUEUE_ROWS) {
  const at = Math.max(0, list.findIndex((x) => x.id === curId));
  const start = clamp(at - Math.floor(size / 2), 0, Math.max(0, list.length - size));
  const rows = list.slice(start, start + size);
  return { rows, hidden: list.length - rows.length };
}

/** A touch drag of (dx, dy) px on the focus card: 'keep' (right), 'drop' (left) or null. */
export function swipeIntent(dx, dy) {
  if (Math.abs(dx) <= SWIPE_MIN_PX || Math.abs(dy) >= SWIPE_DRIFT_PX) return null;
  return dx > 0 ? 'keep' : 'drop';
}

const LETTER = new Map([['l', 'later'], ['x', 'drop'], ['e', 'edit'], ['u', 'undo']]);

/**
 * What a key press means in the queue: 'keep' | 'later' | 'drop' | 'edit' | 'undo' | 'next' | 'prev' | 'cancelEdit' | null.
 * ev: { key, ctrlKey, metaKey, altKey, shiftKey, repeat, isComposing, defaultPrevented }.
 * ctx: { typing (a field has focus), editing (the draft editor has focus), overlay (a dialog is open), singleKeys (the WCAG 2.1.4 switch),
 *   onControl (a button, link or field has focus), onRow (that control is a queue row), arrowWidget (a radio group, select or slider has focus) }.
 */
export function keyIntent(ev, ctx) {
  if (ev.isComposing || ev.altKey || ev.defaultPrevented) return null;
  const mod = ev.ctrlKey || ev.metaKey;
  if (ctx.editing) {
    if (ev.key === 'Enter' && mod) return 'keep';
    return ev.key === 'Escape' && !mod ? 'cancelEdit' : null;
  }
  if (ctx.typing || ctx.overlay || mod || ev.shiftKey) return null;
  // the arrows are not character keys (WCAG 2.1.4): they work with the letter shortcuts off, so every comment stays reachable; a widget that uses them keeps them
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') return ctx.arrowWidget ? null : (ev.key === 'ArrowDown' ? 'next' : 'prev');
  if (!ctx.singleKeys) return null;
  const key = String(ev.key ?? '').toLowerCase();
  if (key === 'j') return 'next';
  if (key === 'k') return 'prev';
  if (ev.repeat) return null; // holding Enter must not send a second reply
  if (ev.key === 'Enter') return ctx.onControl && !ctx.onRow ? null : 'keep'; // on a button, Enter does that button's job
  return LETTER.get(key) ?? null;
}

// ---------- markup ----------
// The frame is the same for every kind of queue: the item in focus FIRST in the document (a keyboard or screen-reader user reaches the
// primary action at once), then the progress and the queue. CSS puts the queue on the left on a wide screen. The page draws the item and the
// row contents; the words come from the page (strings/en.js), so Inbox and Ideas can each say their own.

/** One row of the queue. leadHtml is markup only as a raw() value. Roving tabindex: the row in focus is the one tab stop of the queue. */
export function queueRow({ id, selected = false, leadHtml = '', title, lang, sub = '', age = '' }) {
  return html`<button type="button" class="pp-trow" data-pick="${id}" tabindex="${selected ? '0' : '-1'}"${attr('aria-current', selected ? 'true' : null)}>${leadHtml}<span class="pp-trow-body"><span class="pp-trow-t"${attr('lang', safeLang(lang))}>${title}</span><span class="pp-trow-s">${sub}</span></span><span class="pp-trow-age">${age}</span></button>`;
}

/** triageFrame({ kind, done, left, progressText, queueLabel, rows, moreText, focusHtml }); rows and focusHtml are markup (raw) values. */
export function triageFrame({ kind, done = 0, left = 0, progressText, queueLabel, rows = '', moreText = '', focusHtml = '' }) {
  const more = moreText ? html`<p class="pp-tq-more">${moreText}</p>` : '';
  return html`<div class="pp-triage" data-triage="${kind}">${focusHtml}<div class="pp-tqpane">${progressBar({ value: done, max: done + left, label: progressText })}<div class="pp-tq" role="group" aria-label="${queueLabel}">${rows}</div>${more}</div></div>`;
}

// ---------- wiring ----------
const OVERLAY = 'dialog[open], [role="dialog"][aria-modal="true"], .prompter, [data-keys="off"]'; // the same list core/keys.js stops for
const CONTROL = 'button, a[href], summary, select, input, textarea, [role="button"]';
const NOT_A_SWIPE = 'button, a, textarea, input';
const ARROW_WIDGET = 'input, select, [role="radiogroup"], [role="listbox"], [role="slider"], [role="tablist"]'; // these use the arrows themselves
const NO_TEXT = new Set(['radio', 'checkbox']); // a focused filter radio takes arrow keys, not letters: J / K must still move the queue
const typingIn = (t) => isTyping(t) && !(t.tagName === 'INPUT' && NO_TEXT.has(t.type));

/**
 * Listens for the queue's keys (document), a click on a row and a touch swipe on the card ([data-swipe]); every one becomes
 * intent(name, arg?): 'keep' | 'later' | 'drop' | 'edit' | 'undo' | 'next' | 'prev' | 'cancelEdit' | ['pick', id].
 * The page decides what each means. The keys obey the WCAG 2.1.4 switch (<html data-single-keys="off">) and stay quiet while typing or in a dialog.
 * @returns {{destroy: () => void}}
 */
export function bindTriage(root, { doc = root.ownerDocument, intent }) {
  const onKey = (e) => {
    const t = e.target;
    const ctx = {
      typing: typingIn(t), editing: Boolean(t?.closest?.('[data-draft-editor]')), overlay: Boolean(doc.querySelector(OVERLAY)),
      singleKeys: doc.documentElement?.dataset?.singleKeys !== 'off', onControl: Boolean(t?.closest?.(CONTROL)), onRow: Boolean(t?.closest?.('[data-pick]')),
      arrowWidget: Boolean(t?.closest?.(ARROW_WIDGET)),
    };
    const what = keyIntent(e, ctx);
    if (!what) return;
    e.preventDefault();
    intent(what);
  };
  const onClick = (e) => {
    const row = e.target?.closest?.('[data-pick]');
    if (row) intent('pick', row.dataset.pick);
  };
  let start = null;
  const onDown = (e) => {
    const t = e.target;
    start = e.pointerType === 'touch' && t?.closest?.('[data-swipe]') && !t.closest(NOT_A_SWIPE) ? { x: e.clientX, y: e.clientY } : null;
  };
  const onUp = (e) => {
    if (!start) return;
    const what = swipeIntent(e.clientX - start.x, e.clientY - start.y);
    start = null;
    if (what) intent(what);
  };
  const onCancel = () => { start = null; };
  doc.addEventListener('keydown', onKey);
  root.addEventListener('click', onClick);
  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onCancel);
  return {
    destroy: () => {
      doc.removeEventListener('keydown', onKey);
      for (const [type, fn] of [['click', onClick], ['pointerdown', onDown], ['pointerup', onUp], ['pointercancel', onCancel]]) root.removeEventListener(type, fn);
    },
  };
}
