// App v5 P1D (PR D8): "Next: Post" on the Make screen (pure). The button is on only when every line has a look the video can take,
// every shot is made and none is being made. Otherwise it is off and `why` says what to do, in the words the screen already uses.
import { STRINGS, fmt } from '../../strings/en.js';
import { notReadyNumbers } from './board.model.js';

const M = STRINGS.make;
// The looks that can go into the video today: the server's own list (src/looks/availability.js SHOT_ADAPTERS), which also refuses
// the others with a plain reason. 3D, Paper drawing and AI clip follow when their shot makers do.
export const APPLY_LOOKS = Object.freeze(['face', 'text', 'screen']);

/** '7' | '7 and 8' | '5, 7 and 8'. */
export const listText = (ns) => (ns.length < 2 ? String(ns[0] ?? '') : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);

/** { can, why }: `why` is the sentence under the button (what to do when it is off). */
export function nextState(state) {
  if (!state.lines.length) return Object.freeze({ can: false, why: '' });
  if (!state.canWrite) return Object.freeze({ can: false, why: M.laptop });
  const bad = state.lines.filter((l) => l.look && !APPLY_LOOKS.includes(l.look));
  if (bad.length === 1) {
    const look = state.looks.find((l) => l.key === bad[0].look)?.label ?? bad[0].look;
    return Object.freeze({ can: false, why: fmt(M.cannotOne, { n: bad[0].n, look }) });
  }
  if (bad.length) return Object.freeze({ can: false, why: fmt(M.cannotMany, { list: listText(bad.map((l) => l.n)) }) });
  const notMade = notReadyNumbers(state);
  if (notMade.length) return Object.freeze({ can: false, why: fmt(notMade.length === 1 ? M.notMadeOne : M.notMadeMany, { list: listText(notMade) }) });
  return Object.freeze({ can: true, why: M.nextReady });
}
