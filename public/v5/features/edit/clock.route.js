// Which clock the Edit screen shows (clock.model.js): the join's own plan of this very draft once the server has answered (GET .../editor/plan), an estimate until
// then. One question at a time; the answer to an older draft is dropped. A plan counts while nothing it is made of has changed (madeOf), so a new caption place
// or card style asks for none. It draws nothing itself.
import { outputClock, videoOrder } from './clock.model.js';
import { learnedFrom, madeOf, planClock } from './plan.model.js';

/** ask(): the server's answer. state(): { s: the screen's state (edit.data.js), waiting: a cut of his is not saved yet }. changed(): the plan is there. */
export function createClock({ ask, state, changed, signal }) {
  let edits = 0; // how often the edit was read anew: a revision only counts within one
  let plan = null; // the last plan, and `of`: the edit it is for
  let answered = ''; // the edit, or the draft, that needs no further question
  let busy = false;
  const draft = () => `${edits}:${state().s.draft.rev}`;
  let last = {};
  /** The edit as the join sees it: its package, and the pace and pauses of Setup it goes by. */
  function edit() {
    const { s } = state();
    const pkg = s.raw.editor?.project?.package ?? s.pkg;
    if (last.pkg !== pkg || last.edits !== edits) last = { pkg, edits, text: `${edits} ${JSON.stringify([s.speed, s.rules])} ${madeOf(pkg)}` };
    return last.text;
  }

  async function look() {
    const [asked, of, { rev }] = [draft(), edit(), state().s.draft];
    if (busy || signal.aborted || answered === asked || answered === of || state().waiting || state().s.draft.stale) return;
    busy = true;
    const answer = await ask().catch(() => null);
    busy = false;
    if (signal.aborted) return;
    if (edit() !== of) { look(); return; }
    if (!answer) return; // no answer: the next change asks again
    if (answer.rev !== rev && answer.rev !== state().s.draft.rev) { // made of a draft in between, or another screen changed it: the estimate stays
      if (draft() === asked) answered = asked; else look();
      return;
    }
    answered = of;
    if (!answer.pieces) return; // the join would refuse this edit: the estimate stays
    plan = { ...answer, of };
    changed();
  }

  /** What an estimate for this document goes by (outputClock). */
  const options = (doc) => {
    const { s } = state();
    const roll = s.take.roll ?? null;
    return { rules: s.rules, speed: s.speed, order: videoOrder(doc, s.pkg.takePlan), breaks: roll && new Set(roll.pieces.map((p) => p.first)), known: plan && learnedFrom(plan, doc, roll) };
  };

  return Object.freeze({
    options,
    of(doc) {
      if (plan && !state().waiting && plan.of === edit()) return planClock(plan, doc, state().s.take.roll);
      look();
      return outputClock(doc, options(doc));
    },
    /** The edit is read anew: nothing of the one before counts. */
    forget() { edits += 1; plan = null; },
  });
}
