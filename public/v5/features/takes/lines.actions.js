// His presses in "Your lines". Every change goes into the draft of Edit (editor/command), never into a new version, so an OK
// he gave stays. Only one write at a time, shared with the rest of the screen (ui.busy).
import { LINES } from '../../strings/en.takes-lines.js';
import { TAKES } from '../../strings/en.takes.js';
import { likeliestTake, needsDraft, pressWord, startChoosing, takesWithWords } from './lines.model.js';

const why = (err) => (err?.status ? [err.message, err.hint].filter(Boolean).join(' ') : TAKES.noAnswer);

/**
 * id: the video. get() -> { model, data, ui }, where model.lines is the lines model. setUi(patch) draws. focus(name):
 * data-focus. hear(start, end): play that part of the chosen take.
 */
export function createLinesActions({ id, calls, get, setUi, focus, hear }) {
  let readFor = null; // what the draft was last read for

  /** Reads the draft of Edit. A stale one with nothing of his in it is put on the video as it is now. */
  async function readDraft() {
    try {
      let draft = await calls.editor(id);
      if (draft.stale && !draft.dirty) {
        const fresh = await calls.draftReset(id, draft.rev).catch(() => null);
        if (fresh) draft = { ...fresh, takes: draft.takes };
      }
      setUi({ draft, draftFailed: '' });
      return draft;
    } catch (err) {
      setUi({ draft: null, draftFailed: why(err) });
      return null;
    }
  }

  /** After a reading of the takes: the draft is read again only when the choice or the words changed. */
  async function sync() {
    const { data, ui } = get();
    if (!needsDraft(data.answer?.plan)) {
      readFor = null;
      if (ui.draft || ui.draftFailed) setUi({ draft: null, draftFailed: '', choosing: null, lineSaid: null });
      return;
    }
    const key = JSON.stringify([data.key, data.answer.plan.lines]);
    if (key === readFor) return;
    readFor = key;
    if (!(await readDraft())) readFor = null;
  }

  async function write(lineId, command, done) {
    if (get().ui.busy) return;
    setUi({ busy: true, lineSaid: null });
    // The draft he sees: when Edit changed it meanwhile the server says so (409), and he presses again on what is read then.
    const draft = get().ui.draft ?? await readDraft();
    let patch = {};
    if (draft && !draft.stale) {
        try {
        const next = await calls.command(id, draft.rev, command);
        patch = { draft: { ...next, takes: draft.takes }, choosing: null, lineSaid: { line: lineId, text: done, tone: 'ok', edit: true } };
      } catch (err) {
        if (err?.status === 409) await readDraft();
        patch = { lineSaid: { line: lineId, text: err?.status === 409 ? LINES.moved : why(err), tone: 'bad' } };
      }
    }
    setUi({ ...patch, busy: false });
    focus(patch.draft ? `line-said:${lineId}` : 'line-use');
  }

  async function open(lineId) {
    if (get().ui.busy) return;
    setUi({ busy: true, lineSaid: null });
    const draft = get().ui.draft ?? await readDraft();
    setUi({ busy: false });
    const row = get().model.lines?.rows.find((r) => r.id === lineId);
    if (!draft || draft.stale || !row) return;
    const takeId = likeliestTake(takesWithWords(draft, get().model.strips), row.text);
    setUi({ choosing: startChoosing(lineId, takeId), ask: null, marking: null });
    focus(takeId ? `line-take:${takeId}` : 'line-close');
  }

  async function press(index) {
    const before = get().ui.choosing;
    if (!before || get().ui.busy) return;
    const choosing = pressWord(before, index);
    setUi({ choosing, lineSaid: null });
    if (choosing.last === null) return;
    const { lineId, takeId, first, last } = choosing;
    const check = await calls.lineWords(id, { lineId, takeId, firstWord: first, lastWord: last }).catch((err) => ({ holds: false, failed: why(err) }));
    if (get().ui.choosing === choosing) setUi({ choosing: Object.freeze({ ...choosing, check }) });
  }

  const close = () => {
    const lineId = get().ui.choosing?.lineId;
    setUi({ choosing: null });
    if (lineId) focus(`line-choose:${lineId}`);
  };

  const decide = (lineId, decision, done) => write(lineId, { type: 'line.decision', lineId, decision }, done);

  const presses = {
    'line-choose': (d) => open(d.line),
    'line-leave': (d) => decide(d.line, 'leave', LINES.leftKept),
    'line-back': (d) => decide(d.line, null, LINES.backKept),
    'line-take': (d) => { const c = get().ui.choosing; if (c && c.takeId !== d.take) setUi({ choosing: startChoosing(c.lineId, d.take) }); },
    'line-word': (d) => press(Number(d.i)),
    'line-hear': () => { const span = get().model.lines?.chooser?.span; if (span) hear(span.start, span.end); },
    'line-use': () => {
      const c = get().ui.choosing;
      return c?.check?.holds ? write(c.lineId, { type: 'line.take', lineId: c.lineId, takeId: c.takeId, firstWord: c.first, lastWord: c.last }, LINES.kept) : undefined;
    },
    'line-close': () => close(),
    'line-read': () => readDraft(),
  };

  return Object.freeze({ sync, close, has: (act) => Object.hasOwn(presses, act), run: (act, dataset) => presses[act](dataset) });
}
