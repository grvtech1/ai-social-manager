// Puts "Change the slides" on the post page (browser only): its flow, its presses and its drag on the editor of the post, and the desk's markup while it is open.
import { createArrange } from './arrange.flow.js';
import { wireArrange } from './arrange.wire.js';
import { wireDrag } from './arrange.drag.js';
import { deskOf } from './arrange.prints.js';
import { arrangeView } from './arrange.view.js';
import { conflictView } from './picture.edit.view.js';

/** getRaw() = the post as last read; getShown() = its last good pictures (arrange.prints.js shownOf); repaint() draws the page again. */
export function mountArrange({ view, editor, getRaw, getShown, repaint, signal }) {
  const look = () => getRaw()?.spec?.template ?? getRaw()?.template ?? 'classic';
  let late = false; // something changed while a print was in his hand
  const flow = createArrange({ editor, look, onChange: repaint });
  const drag = wireDrag({ view, flow, signal, onEnd: () => { if (late) { late = false; repaint(); } } });
  wireArrange({ view, flow, total: () => editor.doc()?.slides.length ?? 0, dropped: drag.dropped, signal });

  let scrolled = 0; // where the page stood when he opened the slides
  return Object.freeze({
    /** A print is in his hand: the page waits with drawing until he lets it go. */
    held() { if (!drag.held()) return false; late = true; return true; },
    open: () => editor.view().arranging,
    /** Opening picks the slide he was looking at (0-based). */
    start(i) { scrolled = window.scrollY; flow.start(i); },
    /** The slide in his hand: the page shows it when he is done. */
    at: () => flow.state().at,
    /** After the draw that opened or closed the slides: the desk is in view with the picked print ready for the keys, or the page is back where it was. */
    settle(opened) {
      if (!opened) { window.scrollTo({ top: scrolled, behavior: 'instant' }); return; }
      view.querySelector('#pic-arr')?.scrollIntoView({ block: 'start', behavior: 'instant' });
      view.querySelector('.pic-pr[aria-selected="true"]')?.focus({ preventScroll: true });
    },
    /** The desk; `more` = what stands under the row. */
    markup(more) {
      const st = flow.state();
      return arrangeView(deskOf({ doc: editor.doc(), look: look(), shown: getShown(), at: st.at, drawing: Boolean(getRaw()?.job) }), { say: st, conflict: conflictView(editor.view()), more });
    },
  });
}
