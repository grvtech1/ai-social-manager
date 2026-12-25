// Whip: a fast blurred slide from one picture to the next, centred on a change of picture that is already there. 12 frames,
// 10 when another change is close. Only the two shots' own pixels are used. One whoosh on the change.
import { z } from 'zod';
import { whipGraph } from '../graphs/camera.js';

const LENGTHS = [12, 10];
const REACH = 15; // how far (frames) from its words a change may be

/** Which side of the change a full-screen page is on: that side must appear or leave at once, with no slide or fade. */
function hardEdge(pages, change) {
  const starts = pages.some((p) => p.startFrame === change);
  const ends = pages.some((p) => p.startFrame + p.frames === change);
  return starts && ends ? 'both' : (starts && 'start') || (ends && 'end') || null;
}

function plan({ span, clip }) {
  const away = (cut) => Math.max(span.start - cut, cut - span.end, 0);
  const change = [...clip.cuts].sort((a, b) => away(a) - away(b) || a - b)[0] ?? null;
  if (change === null || away(change) > REACH) return { refuse: 'No change of picture here', nearestCut: change };
  const fits = (n) => change + n / 2 <= clip.frames && !clip.cuts.some((c) => c !== change && c > change - n / 2 && c < change + n / 2);
  const frames = LENGTHS.find(fits);
  if (!frames) {
    const atEnd = change + LENGTHS.at(-1) / 2 > clip.frames;
    return { refuse: atEnd ? 'This is too close to the end of the video for a whip.' : 'Two changes of picture are too close together for a whip.' };
  }
  return { startFrame: change - frames / 2, frames, change, hardEdge: hardEdge(clip.pages, change), graph: whipGraph({ frames }) };
}

export default {
  id: 'whip',
  version: 1,
  name: 'Whip',
  hook: 'over',
  needs: [],
  params: z.object({}).strict(),
  defaults: {},
  big: () => true,
  plan,
  sounds: ({ change }) => [{ frame: change, name: 'whoosh' }],
  preview: () => ({ frames: LENGTHS[0] }),
};
