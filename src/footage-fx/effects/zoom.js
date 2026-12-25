// Zoom in: a soft punch-in on the word, around his face. It eases in over 8 frames so that the first frame of the word is at
// full size, holds until the last word ends (at least 0.8 s), and eases back over 12 frames. The first and last frame of the
// part are at 1.00, so its edges cannot be seen. It never runs across a change of picture or of the automatic zoom.
import { z } from 'zod';
import { zoomGraph } from '../graphs/camera.js';
import { zoomRoom } from '../rules.js';

const SIZES = { small: 1.08, medium: 1.15, big: 1.25 };
const IN_FRAMES = 8;
const OUT_FRAMES = 12;
const MIN_HOLD = 24;
const MIN_RAMP = 4; // the shortest ease that still reads as a move

/** The frames on which the picture or the automatic zoom changes. */
const changes = (clip) => [...clip.cuts, ...[...clip.zooms, ...clip.pages, ...clip.splits].flatMap((r) => [r.startFrame, r.startFrame + r.frames])];

/** The frames of the part, given the last frame it may use (`end`, exclusive); null when there is no room. */
function timing(span, startFrame, end) {
  const rise = Math.max(span.start - startFrame, MIN_RAMP);
  const full = startFrame + rise;
  const hold = Math.max(full, Math.min(Math.max(span.end - 1, full + MIN_HOLD - 1), end - 1 - OUT_FRAMES));
  const back = Math.min(OUT_FRAMES, end - 1 - hold);
  return back < MIN_RAMP ? null : { frames: hold - startFrame + back + 1, peak: rise, holdEnd: hold - startFrame };
}

function plan({ params, span, clip, face }) {
  const marks = changes(clip);
  const startFrame = Math.max(span.start - IN_FRAMES, ...marks.filter((f) => f <= span.start));
  const end = Math.min(clip.frames, ...marks.filter((f) => f > startFrame));
  const auto = clip.zooms.find((r) => startFrame >= r.startFrame && startFrame < r.startFrame + r.frames)?.scale ?? 1;
  const room = zoomRoom(auto);
  if (room <= 1.001) return { refuse: 'This shot is already zoomed in as far as it can go.' };
  const times = timing(span, startFrame, end);
  if (!times) {
    return { refuse: end === clip.frames ? 'This is too close to the end of the video to zoom and come back.' : 'The picture changes too soon after this word to zoom and come back.' };
  }
  const size = SIZES[params.size];
  const note = size > room ? { note: 'This shot is already zoomed in, so the zoom is smaller here.' } : {};
  return { startFrame, frames: times.frames, graph: zoomGraph({ ...times, scale: Math.min(size, room), face }), ...note };
}

export default {
  id: 'zoom',
  version: 1,
  name: 'Zoom in',
  hook: 'under',
  needs: [],
  params: z.object({ size: z.enum(Object.keys(SIZES)) }).strict(),
  defaults: { size: 'medium' },
  big: (params) => params.size !== 'small',
  plan,
  sounds: () => [],
  preview: (params) => ({ scale: SIZES[params.size], inFrames: IN_FRAMES, outFrames: OUT_FRAMES, minHoldFrames: MIN_HOLD }),
};
