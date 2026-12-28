// "Loose ends" in Edit: the two buttons of a slip. "Put it back" is the sentence's own command (one Undo, listed in
// What changed like any other). "Fine as it is" writes one row on the server and the slip is gone here at once.
import { looseSlips } from './loose.view.js';

/**
 * state(): { s, doc }; keep(lineId): the server call; send(command): the draft command in its turn; draw(): the
 * document; time(k): the time button of sentence k; why(err): the words of a failure.
 */
export function createLoose({ state, keep, send, draw, time, why }) {
  const gone = new Set();
  const errors = new Map();
  // The pressed button is gone with its slip: the focus goes to the sentence, without moving the page.
  const focusLine = (lineId) => {
    const line = state().doc.lines.find((l) => l.id === lineId);
    if (line && document.activeElement === document.body) time(line.k)?.focus({ preventScroll: true });
  };
  async function fine(lineId) {
    errors.delete(lineId);
    try {
      await keep(lineId);
      gone.add(lineId);
    } catch (err) {
      errors.set(lineId, why(err));
    }
    draw();
    if (gone.has(lineId)) focusLine(lineId);
  }
  return Object.freeze({
    slips: () => looseSlips(state().doc, state().s.draft.looseEnds, { gone, errors }),
    /** The sentences may have other names now: what is kept here by name is about the old ones. */
    renamed() { gone.clear(); errors.clear(); },
    /** The press on a slip's button (d = its dataset): the promise of what it started. */
    press(d) {
      if (d.loosefine) return fine(d.loosefine);
      return send({ type: 'line.decision', lineId: d.looseback, decision: null })?.then(() => focusLine(d.looseback));
    },
  });
}
