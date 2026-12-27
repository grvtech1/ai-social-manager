// The first edit on the Edit screen: the slip above the text (first.view.js) and what a press on it does. An answer is
// one request with every line in it, so one Undo takes it back.
import { FIRST as F } from '../../strings/en.first.js';
import { answerCommands, everythingBack, firstModel, lostMarks } from './first.model.js';
import { doneText, everythingButton, slipView } from './first.view.js';

/**
 * state(): { s, doc }; into(selector, markup); select(selector); send(commands, after): one request in its turn, `after`
 * only when it was saved; undo(): one step back; draw(): the whole screen; drawText(): the text only; closeMore(): puts the More menu away.
 */
export function createFirst({ state, into, select, send, undo, draw, drawText, closeMore }) {
  let done = null; // what the last answer did { cut, kept, now, rev }: shown while one Undo takes exactly that back
  let busy = false;
  let confirm = false; // the question of "Start from everything I said" is open
  let lost = 0;
  let opened = new Set(); // the lines (ids) of the places he opened
  let askOpen = null; // the line whose small question is open
  let read = { doc: null, plan: null, model: null };

  /** The first edit as the screen shows it now; null when this video has none. */
  function model() {
    const { s, doc } = state();
    const plan = s?.pkg?.takePlan;
    if (!doc || !plan) return null;
    if (read.doc !== doc || read.plan !== plan) {
      const { roll } = s.take;
      const wordsOf = roll ? roll.toWords : (_, a, b) => Array.from({ length: b - a + 1 }, (__, i) => a + i);
      read = { doc, plan, model: firstModel({ doc, plan, rate: { rules: s.rules, speed: s.speed }, wordsOf }) };
    }
    // Nothing is asked about a video that is approved as it is, nor on a draft that takes no change before a Reset.
    const quiet = s.draft.stale || (s.approved && !s.draft.dirty);
    return read.model && quiet ? { ...read.model, questions: [] } : read.model;
  }
  const asking = () => Boolean(model()?.questions.length);
  const lastDone = () => (done && done.rev === state().s.draft.rev ? done : null);
  const say = (text) => { const p = select('#e-firstsay'); if (p) p.textContent = text; };
  const drawSlip = () => { const m = model(); into('#e-first', m ? slipView(m, { done: lastDone(), busy, confirm, lost }) : ''); };
  /** The pressed button is gone with its question: the focus goes to the first button that is there. */
  const focusOn = (...names) => {
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    names.map((n) => select(`[data-first="${n}"]`)).find(Boolean)?.focus({ preventScroll: true });
  };
  const firstButton = () => { const q = model()?.questions[0]; return q ? [`keep:${q.kind}`, `cut:${q.kind}`] : []; };

  /** Sends an answer. `result`: what the slip says of it with an Undo; a plain sentence for one line, which only the screen reader hears. */
  async function answer(commands, result) {
    if (busy || !commands.length) return;
    busy = true; confirm = false; lost = 0;
    drawSlip();
    let saved = false;
    try {
      await send(commands, () => { saved = true; askOpen = null; done = typeof result === 'string' ? null : { ...result, now: model()?.now ?? 0, rev: state().s.draft.rev }; });
    } finally {
      busy = false;
    }
    draw();
    if (saved) say(typeof result === 'string' ? result : doneText(done));
    return saved;
  }
  const asked = async (commands, result) => { await answer(commands, result); focusOn('undo', ...firstButton()); };
  /** One line, answered in the text: the text must not move, so the slip says nothing more. */
  async function one(k, decision, text) {
    const line = state().doc.lines[k];
    if (!line) return;
    await answer(answerCommands({ [decision]: [line.id] }), text);
    const place = model()?.scissors.find((p) => p.lines.some((l) => l.id === line.id));
    if (document.activeElement === document.body) (place ? select(`[data-first="open:${place.key}"]`) : select(`.ln[data-line="${state().doc.lines.find((l) => l.id === line.id)?.k}"] [data-goline]`))?.focus({ preventScroll: true });
  }
  function put(kind, decision) {
    const q = model()?.questions.find((x) => x.kind === kind);
    if (!q) return undefined;
    return asked(answerCommands({ [decision]: q.ids }), decision === 'drop' ? { cut: q.n, kept: 0 } : { cut: 0, kept: q.n });
  }
  const PRESSES = {
    cut: (kind) => put(kind, 'drop'),
    keep: (kind) => put(kind, 'keep'),
    undo: async () => { await undo(); focusOn(...firstButton()); },
    cut1: (k) => one(k, 'drop', F.cutSay),
    keep1: (k) => one(k, 'keep', F.keepSay),
    back: (k) => one(k, 'keep', F.backSay),
    ask: (k) => { askOpen = askOpen === Number(k) ? null : Number(k); drawText(); },
    open: (key) => {
      const place = model()?.scissors.find((p) => p.key === Number(key));
      if (!place) return;
      const ids = place.lines.map((l) => l.id);
      const isOpen = ids.some((id) => opened.has(id));
      opened = new Set([...[...opened].filter((id) => !ids.includes(id)), ...(isOpen ? [] : ids)]);
      drawText();
    },
    all: (what) => {
      if (what === 'yes') return asked(everythingBack(state().s.pkg.takePlan), { all: true });
      confirm = what === 'ask';
      if (confirm) closeMore();
      drawSlip();
      select(confirm ? '[data-first="all:keep-cancel"]' : '#e-more')?.focus();
      return undefined;
    },
  };

  return Object.freeze({
    model, asking, draw: drawSlip,
    /** What the text shows of it (doc.view.js `first`). */
    text() {
      const m = model();
      if (!m) return null;
      const locked = state().s.draft.stale;
      return {
        locked,
        scissors: m.scissors.map((p) => ({ ...p, open: p.lines.some((l) => opened.has(l.id)) })),
        asks: locked ? {} : Object.fromEntries(Object.entries(m.asks).map(([k, kind]) => [k, { kind, open: askOpen === Number(k) }])),
      };
    },
    /** The entry in More, while there is something to put back. */
    entry: () => { const m = model(); return m && !state().s.draft.stale && (m.out.n || Object.keys(m.asks).length) ? everythingButton() : ''; },
    /** "Made from 3 takes.", for the line under the heading. */
    from: () => { const m = model(); return m ? (m.takes === 1 ? F.fromOne : F.from.replace('{n}', m.takes)) : ''; },
    /** The draft is another one: how many asked lines lost their question because their words changed. */
    changed(before, after) { const n = lostMarks(before, after); if (n) lost = n; },
    /** A press on the slip: true when it was one. */
    click(d) {
      if (!d.first) return false;
      const [what, which] = d.first.split(':');
      if (!busy) PRESSES[what]?.(which);
      return true;
    },
    key(ev) {
      if (ev.key !== 'Escape' || !confirm) return false;
      ev.preventDefault();
      PRESSES.all('no');
      return true;
    },
  });
}
