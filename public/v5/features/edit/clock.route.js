// Which clock the Edit screen shows (clock.model.js): the join's own plan of this very draft once the server has answered (GET .../editor/plan), an estimate until
// then. One question at a time; the answer to an older draft is dropped. It draws nothing itself.
import { outputClock, videoOrder } from './clock.model.js';
import { learnedFrom, planClock } from './plan.model.js';

/** ask(): the server's answer. state(): { s: the screen's state (edit.data.js), waiting: a cut of his is not saved yet }. changed(): the plan is there. */
export function createClock({ ask, state, changed, signal }) {
  let edits = 0; // how often the edit was read anew: a revision only counts within one
  let plan = null; // the last plan, and `of`: the draft it is for
  let answered = '';
  let busy = false;
  const draft = () => `${edits}:${state().s.draft.rev}`;

  async function look() {
    const asked = draft();
    if (busy || signal.aborted || answered === asked || state().waiting || state().s.draft.stale) return;
    busy = true;
    const answer = await ask().catch(() => null);
    busy = false;
    if (signal.aborted) return;
    if (draft() !== asked) { look(); return; }
    if (!answer) return; // no answer: the next change asks again
    answered = asked;
    if (answer.rev !== state().s.draft.rev || !answer.pieces) return; // the join would refuse this edit, or another screen changed it: the estimate stays
    plan = { ...answer, of: asked };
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
      if (plan?.of === draft() && !state().waiting) return planClock(plan, doc, state().s.take.roll);
      look();
      return outputClock(doc, options(doc));
    },
    /** The edit is read anew: nothing of the one before counts. */
    forget() { edits += 1; plan = null; },
  });
}
