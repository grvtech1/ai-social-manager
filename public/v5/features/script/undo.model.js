// App v5 P1B (PR B5): what the screen says after POST /api/ai-picks/:id/undo answers
// { pickId, kind, restored, kept, version?, approvalRevoked? }. Pure.
import { STRINGS, fmt } from '../../strings/en.js';

const U = STRINGS.script.undo;

const keptCount = (kept) => (Array.isArray(kept) ? kept.length : Number.isInteger(kept) ? kept : 0);

/** One plain sentence. A look Undo keeps the lines he changed since, and says how many. */
export function undoText(answer) {
  switch (answer?.kind) {
    case 'look': {
      const n = keptCount(answer.kept);
      return `${U.looks}${n === 1 ? U.keptOne : n > 1 ? fmt(U.keptMany, { n }) : ''}`;
    }
    case 'hook': return answer.approvalRevoked ? U.hookOk : U.hook;
    case 'cover': return U.cover;
    default: return U.done;
  }
}
