// "Change the slides" as a small state machine: which slide he has picked and what was said last. No DOM, nothing is sent from here: the document, its undo
// history and its saving are the editor's (picture.editor.js), so another order is one more step beside the words he types.
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { copied, copyProblem, moved, moveProblem, outProblem, without } from './arrange.model.js';

const A = MAKE.slides;
const QUIET = Object.freeze({ say: '', bad: false });

/** editor = { doc(), rearrange(doc) }; look() = the post's template; onChange() = the page draws the desk again. */
export function createArrange({ editor, look, onChange = () => {} }) {
  let st = Object.freeze({ at: 0, ...QUIET });
  const slides = () => editor.doc()?.slides ?? [];
  const clamp = (i) => Math.max(0, Math.min(Number(i) || 0, slides().length - 1));
  const at = () => clamp(st.at);
  const set = (patch) => { st = Object.freeze({ ...st, ...patch }); };
  const tell = (say) => { set({ say, bad: true }); onChange(); return false; };

  /** One change: refused with the app's rule in one line, or made, said, and saved by the editor. The page is drawn again once. */
  function change(problem, make, to, said) {
    if (problem) return tell(problem);
    const before = st;
    set({ at: to, say: said, bad: false });
    if (editor.rearrange(make(editor.doc()))) return true;
    st = before;
    return tell(A.notNow);
  }

  function move(from, to) {
    if (from === to || !slides()[from]) return false;
    return change(moveProblem(editor.doc(), look(), from, to), (d) => moved(d, from, to), to, fmt(A.moved, { from: from + 1, to: to + 1 }));
  }

  return Object.freeze({
    state: () => Object.freeze({ ...st, at: at() }),
    /** The slide in his hand. The last sentence goes: it was about something else. */
    pick(i) { set({ at: clamp(i), ...QUIET }); onChange(); },
    /** He opens the slides: the one he was looking at is picked. */
    start(i) { set({ at: clamp(i), ...QUIET }); },
    move,
    /** Why the slide at `from` cannot stand at `to` ('' = it can): said while he drags. */
    problem: (from, to) => moveProblem(editor.doc(), look(), from, to),
    refuse: tell,
    earlier: () => (at() === 0 ? tell(A.firstStays) : move(at(), at() - 1)),
    later: () => (at() === slides().length - 1 ? tell(A.lastStays) : move(at(), at() + 1)),
    copy: () => { const i = at(); return change(copyProblem(editor.doc(), look(), i), (d) => copied(d, i), i + 1, fmt(A.copied, { from: i + 1, to: i + 2 })); },
    out: () => { const i = at(); return change(outProblem(editor.doc(), look(), i), (d) => without(d, i), i, fmt(A.gone, { from: i + 1 })); },
  });
}
