// App v5 P1D (PR D8): "Next: Post" on the Make screen (pure). The button is on only when every line has a look the video can take,
// every shot is made and none is being made. Otherwise it is off and `why` says what to do, in the words the screen already uses.
import { STRINGS, fmt } from '../../strings/en.js';
import { notReadyNumbers, recordingGone, threeDSaved } from './board.model.js';

const M = STRINGS.make;
// The looks that could go into the video before the server told us what each look can do (an old server). The live answer is
// state.capabilities[look].canApply (make.data.js uses this list only as the fallback for a missing or damaged entry).
export const APPLY_LOOKS = Object.freeze(['face', 'text', 'screen', 'clip']);

/** '7' | '7 and 8' | '5, 7 and 8'. */
export const listText = (ns) => (ns.length < 2 ? String(ns[0] ?? '') : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);

/**
 * The server's sentences for the 3D, Paper, AI clip and Real screen lines that show his own media or open a face-first video (`block`, src/looks/shot-blocks.js): for the 3D lines, then
 * Paper, AI clip and Real screen, his media first, then the opening; '' for none. Each look says what could not go in (a 3D shot, a Paper drawing, an AI clip, a captured page).
 */
export function blockedSentence(lines) {
  return Object.entries(M.blockWhat).flatMap(([look, what]) => {
    const numbers = (block) => lines.filter((l) => l.look === look && l.block === block).map((l) => l.n);
    const media = numbers('media');
    const opening = numbers('opening');
    return [
      ...(media.length ? [fmt(media.length === 1 ? M.blockMediaOne : M.blockMediaMany, { list: listText(media), what })] : []),
      ...(opening.length ? [fmt(M.blockOpening, { list: listText(opening), what })] : []),
    ];
  }).join(' ');
}

/** { can, why }: `why` is the sentence under the button (what to do when it is off). */
export function nextState(state) {
  if (!state.lines.length) return Object.freeze({ can: false, why: '' });
  if (!state.canWrite) return Object.freeze({ can: false, why: M.laptop });
  const capture = state.lines.filter((l) => l.evidence?.status === 'capture_required').map((l) => l.n); // the server refuses these too
  if (capture.length) return Object.freeze({ can: false, why: fmt(capture.length === 1 ? M.captureOne : M.captureMany, { list: listText(capture) }) });
  const shut = blockedSentence(state.lines); // a look the video would never play (3D, Paper, AI clip, Real screen): the server refuses it too, before anything is asked to be made
  if (shut) return Object.freeze({ can: false, why: shut });
  // A 3D line goes in only with its saved full-size shot (the server's `canApply`, sent while the switch is on); a look that cannot go in at all is named first.
  const bad = state.lines.filter((l) => l.look && !threeDSaved(state, l) && !(state.capabilities?.[l.look]?.canApply ?? APPLY_LOOKS.includes(l.look)));
  const unsaved = bad.filter((l) => l.look === '3d' && state.shotPromotion === true);
  const blocked = bad.filter((l) => !unsaved.includes(l));
  if (blocked.length === 1) {
    const look = state.looks.find((l) => l.key === blocked[0].look)?.name ?? blocked[0].look;
    return Object.freeze({ can: false, why: fmt(M.cannotOne, { n: blocked[0].n, look }) });
  }
  if (blocked.length) return Object.freeze({ can: false, why: fmt(M.cannotMany, { list: listText(blocked.map((l) => l.n)) }) });
  if (unsaved.length) return Object.freeze({ can: false, why: fmt(unsaved.length === 1 ? M.notSavedOne : M.notSavedMany, { list: listText(unsaved.map((l) => l.n)) }) });
  const gone = state.lines.filter(recordingGone).map((l) => l.n); // the server refuses these too
  if (gone.length) return Object.freeze({ can: false, why: fmt(gone.length === 1 ? M.recordingGoneOne : M.recordingGoneMany, { list: listText(gone) }) });
  const notMade = notReadyNumbers(state);
  if (notMade.length) return Object.freeze({ can: false, why: fmt(notMade.length === 1 ? M.notMadeOne : M.notMadeMany, { list: listText(notMade) }) });
  return Object.freeze({ can: true, why: M.nextReady });
}
