// The heard words that are spelled right on the Edit screen: the wiring. Browser only.
//   createWords({ select, state(), send(commands, after), draw() }) -> { corrected, strip, click }
// state(): { s, doc }; send: one step, one Undo; draw(): the text.
import { morePlaces } from './words.model.js';
import { moreView } from './words.view.js';

export function createWords({ select: $, state, send, draw }) {
  let last = null; // the sentence whose caption he saved last
  const places = () => (last && !state().s.draft.stale ? morePlaces(state().s.captionLines, last) : null);
  const tell = (text) => { const line = $('#e-cssay'); if (line) line.textContent = text; };
  const lineOf = (id) => state().doc.lines.find((l) => l.id === id);
  const focusLine = (id) => { const k = lineOf(id)?.k; if (k !== undefined) $(`.ln[data-line="${k}"] [data-goline]`)?.focus({ preventScroll: true }); };

  function click(d) {
    if (!d.words) return false;
    const [id, found] = [last, places()];
    if (d.words === 'more' && found) {
      send(found.commands, () => { last = null; tell(found.said); globalThis.setTimeout(() => focusLine(id), 0); });
    } else { last = null; draw(); focusLine(id); }
    return true;
  }
  return Object.freeze({
    click,
    /** He saved the caption of this sentence. */
    corrected(lineId) { last = lineId; },
    /** What stands under a sentence: { k, markup }, or null. */
    strip() {
      const found = places();
      const line = found && lineOf(last);
      return line ? { k: line.k, markup: String(moreView(found)) } : null;
    },
  });
}
