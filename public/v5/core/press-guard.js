// One guard for the whole app against a double click or double tap. The first press opens a question and the page redraws or scrolls; the
// second press then lands on an answer that was not there when he aimed, and would give it before he has read a word. This listens on the
// document in the capture phase, so it runs before any screen's own handler, and swallows that second press. Only a press inside a question
// box can be swallowed (or, on what is not a button, kept from moving the focus): every other press on every screen goes through untouched, and
// keys are never touched.

export const WAIT_MS = 500;
export const NEAR_PX = 40;

const CONTROLS = 'button, [role="button"], [role="switch"], input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"], summary, label';
/** Every box that asks him something (a test scans the views, so a new one is not forgotten): the confirms, a new recording's "delete it?", then the two pickers and "Set aside" on My videos. */
export const QUESTIONS = '.confirm, .pa-step, [role="alertdialog"], dialog, .fl-rec-ask, .mk-one, .lmenu, .vask, .vold-list';

/** Soon after the previous press on a button, and at its place: the second press of a double press. */
const near = (last, { at, x, y }) => Boolean(last) && at - last.at <= WAIT_MS && Math.hypot(x - last.x, y - last.y) <= NEAR_PX;

/** The button-like thing a click is on, or null. A label stands for its tick box. */
export function controlOf(target) {
  const el = target?.closest?.(CONTROLS) ?? null;
  if (el?.tagName !== 'LABEL') return el;
  return ['checkbox', 'radio'].includes(el.control?.type) ? el.control : null;
}

/** What a button is, not which node it is: a redrawn stepper or toggle keeps its signature. */
export function signatureOf(el) {
  const marks = [...el.attributes].filter(({ name }) => name.startsWith('data-') || name === 'id' || name === 'aria-label')
    .map(({ name, value }) => `${name}=${value}`).sort();
  return JSON.stringify([el.tagName, marks, el.textContent.trim()]);
}

/**
 * The rule. last: the previous press on a button (null at first). press: { sig (null: not on a button), boxed: inside a question box, at, x,
 * y, detail }. -> { swallow, last }. A press on plain page neither starts nor ends a window. A swallowed press does not become the previous
 * button (a third tap would then pass); only its time and place do.
 */
export function judgePress(last, press) {
  const { sig, boxed, at, x, y, detail } = press;
  if (detail === 0 || sig === null) return { swallow: false, last }; // a key or code (detail 0), or plain page
  const swallow = boxed && Boolean(last) && sig !== last.sig && (detail > 1 || near(last, press));
  return { swallow, last: { sig: swallow ? last.sig : sig, at, x, y } };
}

/** The "keep" button of a question says so in its data marks: cancel, no, ...-cancel, or the bare data-ask of Approve. */
const isSafe = (button) => !button.disabled && Object.entries(button.dataset)
  .some(([key, value]) => value === 'cancel' || value === 'no' || value.endsWith('-cancel') || (key === 'ask' && value === ''));

/** The safe button of this box, or null when there is not exactly one. */
function safeButton(box) {
  const found = [...box.querySelectorAll('button')].filter(isSafe);
  return found.length === 1 ? found[0] : null;
}

/** The shell calls this once. */
export function installPressGuard(doc) {
  let last = null;
  doc.addEventListener('click', (ev) => {
    const control = controlOf(ev.target);
    const box = control?.closest(QUESTIONS) ?? null;
    const sig = control ? signatureOf(control) : null;
    // A field's label passes the press on to its field: not on the second press of a double press.
    if (!control && ev.detail > 0 && ev.target?.closest?.('label')?.closest(QUESTIONS) && near(last, { at: ev.timeStamp, x: ev.clientX, y: ev.clientY })) ev.preventDefault();
    const verdict = judgePress(last, { sig, boxed: Boolean(box), at: ev.timeStamp, x: ev.clientX, y: ev.clientY, detail: ev.detail });
    last = verdict.last;
    if (!verdict.swallow) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    // The press has moved the focus onto the answer: to the keep button, else off it, so that Enter cannot answer the question either.
    // A question that holds the focus itself (data-hold: its keep button would drop his input) gets it back instead.
    const keep = box.dataset?.hold !== undefined ? box : safeButton(box);
    if (keep) keep.focus();
    else control.blur();
  }, true);
  // The second press can also land on the question's words or a field (the page moved them under the pointer). The browser would then move the
  // focus there, or to the page (and Escape would stop working): stop that when the mouse goes down, so it stays where the question put it.
  doc.addEventListener('mousedown', (ev) => {
    if (!ev.target?.closest?.(QUESTIONS) || controlOf(ev.target) || !near(last, { at: ev.timeStamp, x: ev.clientX, y: ev.clientY })) return;
    ev.preventDefault();
  }, true);
}
