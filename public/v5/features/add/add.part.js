// UI3: "add videos" on a page: the browser around add.control.js (what his presses do) and add.view.js (what he sees). One part for "Edit your
// recording", Record, Takes and Edit. His name for the video and his tick are drawn once; the files, where they go and the button are slots.
import { createRedraw } from '../../core/redraw.js';
import { onFileDrop } from '../../ui/file-drop.js';
import { ADD as A } from '../../strings/en.add.js';
import { addCalls } from './add.api.js';
import { createAddControl } from './add.control.js';
import { createStills } from './stills.js';
import { leftWords, shareWords } from './list.model.js';
import { filesView, frameView, goView, goWords, leaveView, phoneView, waitView, whereView } from './add.view.js';

/** The first row in this state comes into sight of a long list; the page itself never moves. */
function follow(rows, state) {
  const row = rows.querySelector(`[data-state="${state}"]`);
  if (!row) return;
  const [box, at] = [rows.getBoundingClientRect(), row.getBoundingClientRect()];
  if (at.bottom > box.bottom) rows.scrollTop += at.bottom - box.bottom;
  else if (at.top < box.top) rows.scrollTop += at.top - box.top;
}

/**
 * root = an empty element of the page; video = the id of the video the files are for, null = a new recording; back = the place a setting's link comes
 * back to; done({ id, last }) = they are saved. -> { count(), ask(n), last(), destroy() }: how many files are on their way, and the question before he
 * leaves with them (record/leave.js guardUnsaved); last() = what the app said about the last one saved, or null.
 */
export function createAddPart({ root, video = null, back = null, done, calls = addCalls, doc = document }) {
  const wired = new AbortController();
  const stills = createStills(doc);
  const $ = (selector) => root.querySelector(selector);
  const focus = (selector) => $(selector)?.focus();
  let slots = null; // before the first answer, and on a phone, there is nothing to draw again
  let answer = null; // the open question's
  let said = '';
  let stopDrop = () => {};
  // All is saved while the question stands there: nothing is lost, so he goes where he wanted to go.
  const finished = (out) => { if (answer) answer(true); else done(out); };
  const ctl = createAddControl({ calls, video, look: stills.look, free: stills.free, draw, share, done: finished });

  function draw() {
    if (!slots) return;
    const s = { ...ctl.state(), back };
    const top = $('.add-rows')?.scrollTop ?? 0;
    if (slots.files(String(filesView(s))) && $('.add-rows')) { $('.add-rows').scrollTop = top; follow($('.add-rows'), 'sending'); }
    slots.where(String(whereView(s)));
    slots.go(String(goView(s)));
    Object.assign($('[name="consent"]'), { checked: s.consent, disabled: s.busy });
    if ($('[name="about"]')) $('[name="about"]').disabled = s.locked;
    const words = [...leftWords(s.left), $('.add-note, .add-beside.bad')?.textContent, s.busy ? goWords(s) : ''].filter(Boolean).join(' ');
    if (words !== said) { said = words; $('[data-add-say]').textContent = words; }
  }

  /** The percent moves many times a second: only its words and its bar change. */
  function share(row) {
    const at = $(`[data-row="${row.id}"]`);
    if (!at?.querySelector('progress')) return;
    at.querySelector('progress').value = Math.floor(row.share * 100);
    at.querySelector('[data-share]').textContent = shareWords(row);
  }

  const name = () => $('[name="about"]')?.value ?? '';
  async function press() {
    if ($('[name="about"]') === doc.activeElement) focus('[data-focus="go"]'); // Enter in the name: the field is closed while they are saved
    leftToDo(await ctl.press(name()));
  }
  /** The press is over: he stands where something is missing, and sees the first file that was not saved. */
  function leftToDo(end) {
    if (end === 'files') focus('[data-focus="choose"]');
    if (end === 'consent') focus('[name="consent"]');
    if (end === 'some' || end === 'none') follow($('.add-rows'), 'failed');
  }
  /** A row is gone: the keyboard goes on at the next one. */
  function leaveOut(id) {
    const at = [...root.querySelectorAll('.add-row')].findIndex((row) => row.dataset.row === String(id));
    ctl.out(id);
    const next = root.querySelectorAll('.add-row')[at]?.querySelector('[data-add]');
    if (next) next.focus(); else focus('[data-focus="choose"]');
  }
  const acts = {
    choose: () => $('[data-add-field]').click(),
    out: leaveOut,
    again: async (id) => { focus('[data-focus="go"]'); leftToDo(await ctl.again(id, name())); },
    check: () => ctl.read(),
    seen: () => { ctl.seen(); focus('[data-focus="choose"]'); },
    stay: () => answer?.(false),
    leave: () => answer?.(true),
  };

  function wire() {
    const on = (type, handler, more = {}) => root.addEventListener(type, handler, { signal: wired.signal, ...more });
    on('click', (ev) => { const b = ev.target.closest('[data-add]'); if (b) acts[b.dataset.add](Number(b.dataset.id)); });
    on('submit', (ev) => { ev.preventDefault(); press(); });
    on('change', (ev) => {
      if (ev.target.name === 'consent') { ctl.tick(ev.target.checked); return; }
      if (!('addField' in ev.target.dataset)) return;
      const files = [...ev.target.files];
      ev.target.value = ''; // the same file can be chosen again
      ctl.add(files);
    });
    on('cancel', (ev) => { if (ev.target.matches('dialog')) { ev.preventDefault(); answer?.(false); } }, { capture: true }); // Esc = stay
    stopDrop = onFileDrop({ page: root, words: A.letGo, take: ctl.add, doc });
  }

  async function open() {
    root.classList.add('add');
    root.innerHTML = String(waitView());
    await ctl.read();
    if (wired.signal.aborted) return;
    const s = ctl.state();
    if (s.phone) { root.innerHTML = String(phoneView()); return; }
    root.innerHTML = String(frameView(s));
    slots = Object.fromEntries(['files', 'where', 'go'].map((slot) => [slot, createRedraw($(`[data-slot="${slot}"]`), doc)]));
    wire();
    draw();
  }
  open();

  return Object.freeze({
    count: ctl.onWay,
    last: ctl.last,
    ask: (n) => new Promise((resolve) => {
      answer?.(false); // one question at a time
      const slot = $('[data-slot="ask"]');
      slot.innerHTML = String(leaveView(n));
      const dialog = slot.firstElementChild;
      answer = (yes) => { answer = null; dialog.close(); slot.textContent = ''; resolve(yes); };
      dialog.showModal();
    }),
    destroy() {
      ctl.leave();
      wired.abort();
      stopDrop();
      stills.destroy();
      root.classList.remove('add');
      root.textContent = '';
    },
  });
}
