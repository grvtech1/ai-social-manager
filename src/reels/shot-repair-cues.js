// The sound cues of a 3D repair shot (P07): a whoosh while the part slides in, a thud on the contact frame, a click when the latch closes.
//   repairCues({ spec, names }) -> frozen { durationS, seatFrame, cues, dropped, droppedAnon }
//     spec   the checked spec of the shot (src/reels/spec-from-line.js): one beat, its contact time `params.seatT` and the same time as its one event
//     names  the effect names of the audio engine (the vendored sfxcues.mjs `fxNames(audio_reel.py)`)
//   `cues` are the entries audio_receipt.render_events takes: exactly three, all pinned, in time order: guide, seat, latch.
// The contact rules are the engine's own (vendored lib/repair-seat.mjs): the contact is on the frame grid, the frame is rendered and the latch has its frames to close.
// Pure: nothing is read or written. A spec this cannot give three cues for is an error: the caller keeps the picture and makes no sound.
import { toCuesWithReport } from './engine/lib/sfxcues.mjs';
import { contactFrame, latchFrames, latestSeat } from './engine/lib/repair-seat.mjs';

const FPS = 30;
const GUIDE_LEAD_S = 1;
const GUIDE_FIRST_S = 0.2;
const LEVELS = Object.freeze({ guide: -16, seat: -10, latch: -12 });
const EFFECTS = Object.freeze({ guide: 'whoosh', seat: 'thud', latch: 'click' });
const MS = (s) => Math.round(s * 1000) / 1000;

const refuse = (why) => new Error(`No sound for this shot: ${why}`);

/** The one beat of the shot and its contact time, or an error saying what is wrong. */
function seatOf(spec) {
  if (spec?.fps !== FPS) throw refuse(`it is not ${FPS} frames a second`);
  const duration = spec.duration;
  if (!(typeof duration === 'number' && duration >= 1 && duration <= 15)) throw refuse('its length is not 1 to 15 seconds');
  if (!Array.isArray(spec.beats) || spec.beats.length !== 1) throw refuse('it is not one beat');
  const [beat] = spec.beats;
  const seat = beat?.params?.seatT;
  if (typeof seat !== 'number' || !Number.isFinite(seat)) throw refuse('it has no contact (seat) time');
  if (!Array.isArray(beat.events) || beat.events.length !== 1 || beat.events[0] !== seat) throw refuse('its one event is not the contact time');
  const at = seat * FPS;
  if (Math.abs(at - Math.round(at)) > 1e-6) throw refuse(`the contact time ${seat} s is not on a frame`);
  const frames = Math.round(duration * FPS);
  const frame = contactFrame(seat, FPS);
  if (frame < 1 || frame >= frames) throw refuse('the contact frame is not in the shot');
  if (frame + latchFrames(FPS) > frames - 1) throw refuse(`the latch cannot close (the latest contact is ${latestSeat(duration, FPS)} s)`);
  if (seat < GUIDE_FIRST_S + 0.05) throw refuse('the contact comes too early for the slide');
  return { duration, seat: Math.round(at) / FPS, frame }; // the contact on its frame exactly (a time up to 1e-6 off the grid is the same frame)
}

export function repairCues({ spec, names }) {
  const { duration, seat, frame } = seatOf(spec);
  const latchAt = MS(seat + latchFrames(FPS) / FPS);
  const events = [
    { id: 'guide', t: MS(Math.max(GUIDE_FIRST_S, seat - GUIDE_LEAD_S)) },
    { id: 'seat', t: seat },
    { id: 'latch', t: latchAt },
  ].map((e) => ({ ...e, kind: 'event', sfx: EFFECTS[e.id], lvl: LEVELS[e.id], pin: true }));
  const { cues, dropped, droppedAnon } = toCuesWithReport(events, { names });
  const ids = cues.map((c) => c.id).join(',');
  if (ids !== 'guide,seat,latch' || dropped.length || droppedAnon.length) throw refuse('the three sounds could not be placed');
  return Object.freeze({
    durationS: duration,
    seatFrame: frame,
    cues: Object.freeze(cues.map((c) => Object.freeze(c))),
    dropped: Object.freeze([...dropped]),
    droppedAnon: Object.freeze([...droppedAnon]),
  });
}

/** The effects the recipe uses: the check at save time needs no audio engine to know them. */
export const RECIPE_NAMES = Object.freeze(new Set(['whoosh', 'thud', 'click']));

/**
 * The same cues from the two numbers a finished job records (the length of the shot and its contact frame), for the save step, which does not hold the spec:
 * the spec of the shot is rewritten by the next start of the line, the job's result is not.
 */
export function repairCuesAt({ durationS, seatFrame, names = RECIPE_NAMES }) {
  const seat = seatFrame / FPS;
  return repairCues({ spec: { fps: FPS, duration: durationS, beats: [{ params: { seatT: seat }, events: [seat] }] }, names });
}
