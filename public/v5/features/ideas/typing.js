// The screen is drawn again while things arrive. He stays on the control he was on, and in a text box with his cursor where it was (what he
// typed is held by each part, so the new box has it). Browser only, no state.
const TEXT = 'textarea, input:not([type="checkbox"]):not([type="radio"])';

export function keepCaret(doc, redraw) {
  const box = doc.activeElement;
  const key = box?.getAttribute?.('data-focus') ?? null;
  if (!key) { redraw(); return; }
  const [from, to] = box.matches(TEXT) ? [box.selectionStart, box.selectionEnd] : [null, null];
  redraw();
  const now = doc.querySelector(`[data-focus="${key}"]`);
  if (!now) return;
  if (doc.activeElement !== now) now.focus();
  if (typeof from === 'number') now.setSelectionRange(from, to);
}
