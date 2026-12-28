// "Preview this section" under his video on the Edit screen: the wiring (edit.window.js asks and follows the job, window.view.js draws). Browser only.
// A few seconds of the real video from the sentence he is at, or of the words he chose, asked in the queue's turn (after every earlier click is saved, so the
// newest rev). The last good section stays in view while the new one is made.
import { askWindow } from './edit.window.js';
import { IDLE, sectionAt, sectionOf } from './window.model.js';
import { windowParts } from './window.view.js';

/** state() -> { s, doc, clock, line (the sentence he is at) }; words(): what he chose, or null; quiet(): the player stops first. */
export function createSection({ root, id, calls, queue, signal, state, words, blocked, quiet, here }) {
  const $ = (sel) => root.querySelector(sel);
  let win = IDLE;
  let drawn = { box: null, key: '' };

  // Preview this section changes in parts: the same button (busy = aria-disabled, so it keeps the focus), the same status
  // line (only its words, so a screen reader reads each one) and the section, redrawn only when the section changes.
  function draw() {
    const [btn, say, box] = ['#e-winbtn', '#e-winsay', '#e-winsection'].map($);
    if (!btn || !say || !box) return;
    const part = windowParts(win);
    for (const name of ['aria-disabled', 'aria-busy']) { if (part.busy) btn.setAttribute(name, 'true'); else btn.removeAttribute(name); }
    if (say.textContent !== part.say) say.textContent = part.say;
    say.classList.toggle('bad', part.bad);
    if (box === drawn.box && part.key === drawn.key) return;
    box.innerHTML = String(part.section);
    drawn = { box, key: part.key };
  }
  function preview() {
    if (win.phase === 'making' || blocked()) return;
    quiet(); // an effect playing round and round would talk over the section
    const { s: { take }, doc, clock, line: at } = state();
    const chosen = words();
    const { line, from, until = null, over = false } = chosen ? sectionOf(doc, clock, chosen) : sectionAt(doc, clock, at);
    const last = until === null ? null : take.roll?.toTake(until) ?? { takeId: take.id, word: until };
    const kept = win.preview;
    win = { ...win, phase: 'making', from, why: '', over };
    draw();
    queue.add(() => (here() ? askWindow({
      ask: () => calls.windowPreview(id, state().s.draft.rev, line, last), job: calls.job, from, kept, signal,
      onState: (next) => { win = { ...next, over }; if (here()) draw(); },
    }) : undefined));
  }
  return Object.freeze({ draw, preview });
}
