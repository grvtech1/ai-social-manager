// repair-seat.mjs - the contact rules of a repair3d beat, in one place: the shot lint (lib/lint-shot.mjs), the reel lint (lib/lint.mjs) and the cue bridge (lib/sfxcues.mjs) all use them, so
// the picture, the lint and the sound cannot disagree. templates/repair3d.js draws the contact on frame ceil(seat * fps - 1e-6); the sound receipt puts a cue at time t on frame round(t * fps).
// Rules (a beat whose scene file is the repair3d template, in a shot AND in a reel): SHOT-SEAT = the seat time is on the frame grid, its frame is rendered and the latch has the frames it needs
// to close after it; SHOT-CONTACT = the beat lists a sound event on the contact frame (the bridge pins that event, so the contact sound never depends on its neighbours).
// The latch time is read from templates/repair3d.js (`export const LATCH_S`): a template is copied alone into a reel and node cannot import it (engine/ imports), so the one line is read as text.
import fs from 'node:fs';
import path from 'node:path';
import { TEMPLATE_DIR } from './templates.mjs';
import { matchesShotTemplate } from './shot-profile.mjs';
import { specFps, specDuration } from './spec.mjs';

const EPS = 1e-6;                                       // the tolerance of templates/repair3d.js contactFrame, in frames

/** true when the beat's scene file is the repair3d template as it ships (any line ends, any beat id); false for anything else, a missing file included (the scene rules say why) */
export function isRepairBeat(S, b) {
  const file = S.raw.scenes?.[b?.scene];
  if (typeof file !== 'string') return false;
  try { return matchesShotTemplate(fs.readFileSync(S.rel(file), 'utf8')) === 'repair3d'; } catch { return false; }
}

/** the contact time the scene uses: params.seatT, else the beat's first event (templates/repair3d.js seatLocal); undefined when there is neither */
export const seatOf = (b) => b?.params?.seatT ?? (Array.isArray(b?.events) ? b.events[0] : undefined);

let latchS = null;
function latchSeconds() {
  if (latchS === null) {
    const m = /^export const LATCH_S = ([0-9.]+);/m.exec(fs.readFileSync(path.join(TEMPLATE_DIR, 'repair3d.js'), 'utf8'));
    if (!m) throw new Error('templates/repair3d.js: "export const LATCH_S = <seconds>;" not found (lib/repair-seat.mjs reads the latch time from that line)');
    latchS = Number(m[1]);
  }
  return latchS;
}

/** the frames after the contact the latch needs to close (the template's LATCH_S at this fps) */
export const latchFrames = (fps) => Math.ceil(latchSeconds() * fps - EPS);

/** the latest contact time (s, on the frame grid) a repair of `durationS` seconds can have so that the latch is closed on its last frame: the clamp for a caller that picks the seat */
export const latestSeat = (durationS, fps) => (Math.round(durationS * fps) - 1 - latchFrames(fps)) / fps;

/** the frame the scene draws the contact on (templates/repair3d.js contactFrame, at the spec's fps) */
export const contactFrame = (seat, fps) => Math.ceil(seat * fps - EPS);

/** the index in b.events of the first sound event on the contact frame, or -1 (no seat time, no event list, or no event there) */
export function contactIndex(S, b) {
  const seat = seatOf(b), fps = specFps(S);
  if (!Number.isFinite(seat) || !Array.isArray(b.events)) return -1;
  const frame = contactFrame(seat, fps);
  return b.events.findIndex((e) => Number.isFinite(e) && Math.abs(e * fps - frame) <= EPS);
}

/** the contact rules of repair3d beat b, reported with E(code, msg, beatId). endS = where the beat's frames end (a shot: the spec duration; a reel beat: its b); what = 'shot' | 'beat' for the messages.
 *  SHOT-CONTACT is only judged for a seat that is on the grid and rendered: otherwise the SHOT-SEAT message already names the time to use. */
export function lintContact(S, b, E, { endS = specDuration(S), what = 'shot' } = {}) {
  const seat = seatOf(b), id = b.id, fps = specFps(S);
  if (!Number.isFinite(seat)) return;                    // not a time: the caller reports that (a shot: SHOT-PARAMS)
  const at = seat * fps, nearest = Math.round(at), frame = contactFrame(seat, fps), frames = Math.round(endS * fps);
  const bad = (code, msg) => E(code, `beat ${id}: ${msg}`, id), onGrid = Math.abs(at - nearest) <= EPS, rendered = frame < frames;
  if (!onGrid) bad('SHOT-SEAT', `the contact time ${seat} s is not on a frame (${fps} fps): use ${nearest / fps} s (frame ${nearest})`);
  if (!rendered) bad('SHOT-SEAT', `the contact frame ${frame} is not rendered: the ${what} has ${frames} frames (0 to ${frames - 1})`);
  else if (frame + latchFrames(fps) > frames - 1) bad('SHOT-SEAT', `the latch needs ${latchFrames(fps)} frames after the contact: the latest seat is ${latestSeat(endS, fps)} s (frame ${frames - 1 - latchFrames(fps)})`);
  if (onGrid && rendered && contactIndex(S, b) < 0) bad('SHOT-CONTACT', `the ${what} has no sound event at the contact time ${frame / fps} s: add ${frame / fps} to events`);
}
