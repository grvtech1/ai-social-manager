// One guard for the whole app against a double click or double tap. The first press opens a question and the page redraws or scrolls; the
// second press then lands on a button that was not there when he aimed, and would answer before he has read a word. This listens on the
// document in the capture phase, so it runs before any screen's own handler, and swallows that second press. Keys are never touched.

export const WAIT_MS = 500;
export const NEAR_PX = 40;

const CONTROLS = 'button, [role="button"], [role="switch"], input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"], summary, label';
const QUESTIONS = '.confirm, .pa-step, [role="alertdialog"]';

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
 * The rule. last: the previous pointer press (null at first). press: { sig (null: not on a button), at, x, y, detail }. -> { swallow, last }.
 * A swallowed press does not become the previous button (a third tap would then pass); only its time and place do.
 */
export function judgePress(last, press) {
  if (press.detail === 0) return { swallow: false, last }; // a key, or code
  const { sig, at, x, y, detail } = press;
  if (!last) return { swallow: false, last: { sig, at, x, y } };
  const near = at - last.at <= WAIT_MS && Math.hypot(x - last.x, y - last.y) <= NEAR_PX;
  const swallow = sig !== null && sig !== last.sig && (detail > 1 || near);
  return { swallow, last: { sig: swallow ? last.sig : sig, at, x, y } };
}

/** The "keep" button of a question says so in its data marks: cancel, no, ...-cancel, or the bare data-ask of Approve. */
const isSafe = (button) => !button.disabled && Object.entries(button.dataset)
  .some(([key, value]) => value === 'cancel' || value === 'no' || value.endsWith('-cancel') || (key === 'ask' && value === ''));

/** The safe button of the question the press fell in, else of the only open one; null when that is not certain. */
function safeButton(doc, control) {
  const own = control.closest(QUESTIONS);
  const boxes = own ? [own] : [...doc.querySelectorAll(QUESTIONS)];
  const found = boxes.flatMap((box) => [...box.querySelectorAll('button')].filter(isSafe));
  return found.length === 1 ? found[0] : null;
}

/** The shell calls this once. */
export function installPressGuard(doc) {
  let last = null;
  doc.addEventListener('click', (ev) => {
    const control = controlOf(ev.target);
    const press = { sig: control ? signatureOf(control) : null, at: ev.timeStamp, x: ev.clientX, y: ev.clientY, detail: ev.detail };
    const verdict = judgePress(last, press);
    last = verdict.last;
    if (!verdict.swallow) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    safeButton(doc, control)?.focus();
  }, true);
}
