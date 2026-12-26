// Another line for the cover, as a small state machine. No DOM. One press puts one of the AI's other lines on the cover (POST …/hook), on the version he saw;
// another order or words that are not saved yet go out first. A lost reply is never sent again: the app is asked which line it holds.
import { lostReply } from '../../core/write-guard.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';

const L = MAKE.line;
const LINES = 3;
const lineOf = (doc) => String(doc?.slides?.[0]?.hook ?? '');

/** The other lines of a post, newest swap first; never the one the cover has now, never one twice. */
export function otherLines(raw, doc) {
  const all = Array.isArray(raw?.spec?.hookOptions) ? raw.spec.hookOptions : [];
  const now = lineOf(doc).trim();
  return [...new Set(all.filter((x) => typeof x === 'string' && x.trim() && x.trim() !== now))].slice(0, LINES);
}

/** A line in its parts: the words between stars are the ones the cover draws in colour. */
export const partsOf = (line) => String(line).split(/(\*[^*]+\*)/).filter(Boolean).map((part) => ({ text: part.replace(/\*/g, ''), star: /^\*[^*]+\*$/.test(part) }));

/** editor = { saveNow(), hash(), doc(), state() }; send({ hook, expectedHash }); reload() reads the post again (throws when it cannot); drawing() = a drawing runs. */
export function createLine({ editor, send, reload, drawing, onChange = () => {} }) {
  let st = Object.freeze({ busy: '', say: '', bad: false });
  const set = (busy, say = '', bad = false) => { st = Object.freeze({ busy, say, bad }); onChange(); };
  const read = async () => { try { await reload(); return true; } catch { return false; } };

  async function use(line) {
    if (st.busy || !line || drawing()) return;
    set(line);
    if (!(await editor.saveNow())) { set('', L.notSaved, true); return; }
    if (drawing() || editor.state().phase === 'drawing') { set('', L.wait); return; } // his other change went out just now, and the slides are being drawn for it
    try {
      await send({ hook: line, expectedHash: editor.hash() });
    } catch (err) {
      const known = await read(); // the newest version, whatever the answer was
      if (!lostReply(err)) set('', fmt(L.failed, { why: whyText(err) }), true);
      else if (!known) set('', L.unknown, true);
      else if (lineOf(editor.doc()).trim() === line.trim()) set('', L.done);
      else set('', L.lost, true);
      return;
    }
    await read();
    set('', L.done);
  }

  return Object.freeze({ state: () => st, use, /** He opened the slides again: an old sentence is not news. */ quiet() { st = Object.freeze({ busy: st.busy, say: '', bad: false }); } });
}
