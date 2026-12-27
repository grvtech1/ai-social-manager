// Puts "Change the slides" on the post page (browser only): its flow, its presses and its drag on the editor of the post, the AI's other lines for the cover,
// and the desk's markup while it is open.
import { createArrange } from './arrange.flow.js';
import { wireArrange } from './arrange.wire.js';
import { wireDrag } from './arrange.drag.js';
import { deskOf } from './arrange.prints.js';
import { arrangeView } from './arrange.view.js';
import { conflictView } from './picture.edit.view.js';
import { createLine, otherLines } from './line.flow.js';
import { lineIsLow, linesView } from './line.view.js';
import { html } from '../../core/html.js';

/**
 * getRaw() = the post as last read; getShown() = its last good pictures (arrange.prints.js shownOf); useLine({ hook, expectedHash }) sends one line for the
 * cover; reload() reads the post again; repaint() draws the page again.
 */
export function mountArrange({ view, editor, getRaw, getShown, useLine, reload, repaint, signal }) {
  const look = () => getRaw()?.spec?.template ?? getRaw()?.template ?? 'classic';
  let late = false; // something changed while a print was in his hand
  const flow = createArrange({ editor, look, onChange: repaint });
  const drag = wireDrag({ view, flow, signal, onEnd: () => { if (late) { late = false; repaint(); } } });
  const drawing = () => Boolean(getRaw()?.job);
  const lines = () => otherLines(getRaw(), editor.doc());
  const line = createLine({ editor, send: useLine, reload, drawing, onChange: repaint });
  wireArrange({ view, flow, total: () => editor.doc()?.slides.length ?? 0, line: (i) => line.use(lines()[i]), dropped: drag.dropped, signal });

  let scrolled = 0; // where the page stood when he opened the slides
  return Object.freeze({
    /** A print is in his hand: the page waits with drawing until he lets it go. */
    held() { if (!drag.held()) return false; late = true; return true; },
    open: () => editor.view().arranging,
    /** Opening picks the slide he was looking at (0-based). */
    start(i) { scrolled = window.scrollY; flow.start(i); line.quiet(); },
    /** The slide in his hand: the page shows it when he is done. */
    at: () => flow.state().at,
    /** After the draw that opened or closed the slides: the desk is in view with the picked print ready for the keys, or the page is back where it was. */
    settle(opened) {
      if (!opened) { window.scrollTo({ top: scrolled, behavior: 'instant' }); return; }
      view.querySelector('#pic-arr')?.scrollIntoView({ block: 'start', behavior: 'instant' });
      view.querySelector('.pic-pr[aria-selected="true"]')?.focus({ preventScroll: true });
    },
    /** The desk; `first` stands right under the row of slides, `more` under the other lines for the cover. */
    markup(more, first = '') {
      const st = flow.state();
      const doc = editor.doc();
      const desk = deskOf({ doc, look: look(), shown: getShown(), at: st.at, drawing: drawing() });
      const other = linesView({ lines: lines(), src: desk.slides[0].src, low: lineIsLow(look(), doc.slides[0]), drawing: desk.drawing, st: line.state() });
      return arrangeView(desk, { say: st, conflict: conflictView(editor.view()), more: html`${first}${other}${more}` });
    },
  });
}
