// App v5 P1D (PR D8): "Next: Check" on the Make screen (pure). The button is on only when every line has a look the video can take,
// every shot is made and none is being made. Otherwise it is off and `why` says what to do, in the words the screen already uses.
import { STRINGS, fmt } from '../../strings/en.js';
import { APPLY_LOOKS, canPickFile, notReadyNumbers, stoppers } from './board.model.js';
import { WAYS as W } from '../../strings/en.make-ways.js';

const M = STRINGS.make;
export { APPLY_LOOKS }; // board.model.js: the looks that could go into the video before the server said what each look can do

/** The way into the paper reel of the whole video (#/riso): only where Paper drawing works for it, '' otherwise. */
export const paperReelHref = (state) => (state.availability?.riso?.available === true && state.id ? `#/riso/video/${encodeURIComponent(state.id)}` : '');

/** '7' | '7 and 8' | '5, 7 and 8'. */
export const listText = (ns) => (ns.length < 2 ? String(ns[0] ?? '') : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);

/**
 * The server's sentences for the 3D, Paper, AI clip and Real screen lines that show his own media or open a face-first video (`block`, src/looks/shot-blocks.js): for the 3D lines, then
 * Paper, AI clip and Real screen, his media first, then the opening; '' for none. Each look says what could not go in (a 3D shot, a Paper drawing, an AI clip, a captured page).
 */
/** The key of M.blockWhat for a line: a Real screen line that plays his recording is "a screen recording", not "a captured page" (apply-looks.js whatOf says the same). */
const whatKey = (l) => (l.look === 'screen' && l.evidence?.kind === 'recording' ? 'recording' : l.look);

export function blockedSentence(lines) {
  return Object.entries(M.blockWhat).flatMap(([key, what]) => {
    const numbers = (block) => lines.filter((l) => whatKey(l) === key && l.block === block).map((l) => l.n);
    const media = numbers('media');
    const opening = numbers('opening');
    const first = numbers('first');
    const demo = numbers('demo');
    return [
      ...(media.length ? [fmt(media.length === 1 ? M.blockMediaOne : M.blockMediaMany, { list: listText(media), what })] : []),
      ...(opening.length ? [fmt(M.blockOpening, { list: listText(opening), what })] : []),
      ...(first.length ? [fmt(M.blockFirst, { list: listText(first), what })] : []),
      ...(demo.length ? [fmt(demo.length === 1 ? M.blockDemoOne : M.blockDemoMany, { list: listText(demo), what })] : []),
    ];
  }).join(' ');
}

/** The button that takes his own file, named after the sentence "cannot go into the video yet" where it is on the shot (a Paper line with no drawing yet). '' = none. */
const pickClause = (state, line) => (line.look === 'riso' && canPickFile(state, line) ? ` ${fmt(M.orPick, { button: M.reuse.drawingButton })}` : '');

/** Where Next goes, as { label, href }: Edit when it has his own takes to cut, else Check. The same press puts the shots into the video first. */
export const nextTarget = (state) => (state.editable
  ? Object.freeze({ label: W.nextEdit, href: `#/edit/${encodeURIComponent(state.id)}` })
  : Object.freeze({ label: M.next, href: `#/review/${encodeURIComponent(state.id)}` }));

/** { can, why }: `why` is the sentence under the button (what to do when it is off). The lines it stops on are `stoppers` (board.model.js): the headline counts the same ones. */
export function nextState(state) {
  if (!state.lines.length) return Object.freeze({ can: false, why: '' });
  if (!state.canWrite) return Object.freeze({ can: false, why: M.laptop });
  const stop = stoppers(state);
  if (stop.capture.length) return Object.freeze({ can: false, why: fmt(stop.capture.length === 1 ? M.captureOne : M.captureMany, { list: listText(stop.capture.map((l) => l.n)) }) }); // the server refuses these too
  const shut = blockedSentence(state.lines); // a look the video would never play (3D, Paper, AI clip, Real screen): the server refuses it too, before anything is asked to be made
  if (shut) return Object.freeze({ can: false, why: shut });
  // A 3D line goes in only with its saved full-size shot (the server's `canApply`, sent while the switch is on); a look that cannot go in at all is named first.
  const { cannot, unsaved } = stop;
  if (cannot.length === 1) {
    const look = state.looks.find((l) => l.key === cannot[0].look)?.name ?? cannot[0].look;
    return Object.freeze({ can: false, why: `${fmt(M.cannotOne, { n: cannot[0].n, look })}${pickClause(state, cannot[0])}` });
  }
  if (cannot.length) return Object.freeze({ can: false, why: fmt(M.cannotMany, { list: listText(cannot.map((l) => l.n)) }) });
  if (unsaved.length) return Object.freeze({ can: false, why: fmt(unsaved.length === 1 ? M.notSavedOne : M.notSavedMany, { list: listText(unsaved.map((l) => l.n)) }) });
  if (stop.gone.length) return Object.freeze({ can: false, why: fmt(stop.gone.length === 1 ? M.recordingGoneOne : M.recordingGoneMany, { list: listText(stop.gone.map((l) => l.n)) }) }); // the server refuses these too
  const notMade = notReadyNumbers(state);
  if (notMade.length) return Object.freeze({ can: false, why: fmt(notMade.length === 1 ? M.notMadeOne : M.notMadeMany, { list: listText(notMade) }) });
  return Object.freeze({ can: true, why: M.nextReady });
}
